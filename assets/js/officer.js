// Officer dashboard: sign-in, queue, review, verify, issue TIN
(function () {
  let officer = null, apps = [], filter = 'open';
  const C = window.TIN_CONFIG;
  const show = id => ['login', 'list', 'detail'].forEach(x => U.$('#' + x).classList.toggle('hidden', x !== id));
  if (U.demo) U.$$('.demo-only').forEach(e => e.classList.remove('hidden'));
  const canIssue = () => officer && ['supervisor', 'admin'].includes(officer.role);

  // ------------------------------------------------------------ auth
  async function boot() {
    try { officer = await API.currentOfficer(); } catch (e) { officer = null; U.$('#login-msg').innerHTML = `<div class="alert err">${U.esc(e.message)}</div>`; }
    if (!officer) { show('login'); return; }
    U.$('#who').textContent = `${officer.full_name} · ${officer.role} · ${officer.office || ''}`;
    const lo = U.$('#logout-link'); lo.classList.remove('hidden');
    lo.onclick = async e => { e.preventDefault(); await API.signOut(); location.hash = ''; location.reload(); };
    route();
  }
  U.$('#login-form').addEventListener('submit', async e => {
    e.preventDefault();
    const m = U.$('#login-msg'); m.innerHTML = '<span class="spinner"></span>';
    try { officer = await API.signIn(U.$('#em').value, U.$('#pw').value); m.innerHTML = ''; boot(); }
    catch (err) { m.innerHTML = `<div class="alert err">${U.esc(err.message)}</div>`; }
  });
  window.addEventListener('hashchange', () => officer && route());
  function route() {
    const m = location.hash.match(/^#\/app\/(.+)$/);
    if (m) openApp(decodeURIComponent(m[1])); else loadList();
  }

  // ------------------------------------------------------------ list
  const FILTERS = [['open', 'Open'], ['submitted', 'New'], ['under_review', 'Under review'], ['info_requested', 'Info requested'],
    ['verified', 'Ready to issue'], ['issued', 'Issued'], ['rejected', 'Rejected'], ['all', 'All']];
  async function loadList() {
    show('list');
    U.$('#tbl').innerHTML = '<tr><td><span class="spinner"></span> Loading…</td></tr>';
    try { apps = await API.listApplications(); } catch (e) { U.$('#tbl').innerHTML = `<tr><td class="alert err">${U.esc(e.message)}</td></tr>`; return; }
    drawList();
  }
  function drawList() {
    const cnt = s => s === 'all' ? apps.length : s === 'open' ? apps.filter(a => !['issued', 'rejected'].includes(a.status)).length : apps.filter(a => a.status === s).length;
    U.$('#chips').innerHTML = FILTERS.map(([k, l]) => `<span class="chip ${k === filter ? 'on' : ''}" data-f="${k}">${l}<b>${cnt(k)}</b></span>`).join('');
    const q = U.$('#q').value.trim().toLowerCase(), t = U.$('#ftype').value;
    const rows = apps.filter(a => (filter === 'all' || (filter === 'open' ? !['issued', 'rejected'].includes(a.status) : a.status === filter))
      && (!t || a.app_type === t)
      && (!q || [a.applicant_name, a.reference_no, a.email, a.tin].some(x => (x || '').toLowerCase().includes(q))));
    U.$('#tbl').innerHTML = `<tr><th>Reference</th><th>Applicant</th><th>Type</th><th>Submitted</th><th>Status</th><th>TIN</th></tr>` +
      (rows.length ? rows.map(a => `<tr class="click" data-id="${U.esc(a.id)}"><td><b>${U.esc(a.reference_no)}</b></td><td>${U.esc(a.applicant_name)}<br><span class="small muted">${U.esc(a.email || '')}</span></td>
        <td>${a.app_type === 'individual' ? 'TIN2' : 'TIN1'}</td><td>${U.fmtDateTime(a.submitted_at)}</td><td>${U.badge(a.status)}</td><td>${U.esc(a.tin || '')}</td></tr>`).join('')
        : `<tr><td colspan="6" class="muted">No applications.</td></tr>`);
  }
  U.$('#chips').addEventListener('click', e => { const c = e.target.closest('[data-f]'); if (c) { filter = c.dataset.f; drawList(); } });
  U.$('#q').addEventListener('input', drawList);
  U.$('#ftype').addEventListener('change', drawList);
  U.$('#refresh').addEventListener('click', loadList);
  U.$('#tbl').addEventListener('click', e => { const r = e.target.closest('tr[data-id]'); if (r) location.hash = '#/app/' + encodeURIComponent(r.dataset.id); });
  U.$('#export').addEventListener('click', () => {
    const cols = ['reference_no', 'app_type', 'applicant_name', 'email', 'status', 'submitted_at', 'tin', 'certificate_no'];
    const csv = [cols.join(','), ...apps.map(a => cols.map(c => `"${String(a[c] ?? '').replace(/"/g, '""')}"`).join(','))].join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `tin-applications-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  });
  U.$('#seed').addEventListener('click', async () => { await seed(); loadList(); });

  // ------------------------------------------------------------ detail
  let cur = null;
  async function openApp(id) {
    show('detail');
    const el = U.$('#detail'); el.innerHTML = '<p><span class="spinner"></span> Loading…</p>';
    try { cur = await API.getApplication(id); } catch (e) { el.innerHTML = `<div class="alert err">${U.esc(e.message)}</div><a class="btn" href="#">← Back</a>`; return; }
    const a = cur, S = window.TIN_FORMS[a.app_type], st = a.status, ck = a.poi_checklist || {};
    const locked = st === 'issued';
    const btn = (to, label, cls = '') => `<button class="btn ${cls}" data-to="${to}">${label}</button>`;
    let actions = '';
    if (st === 'submitted') actions = btn('under_review', 'Start review', 'dark') + btn('rejected', 'Reject', 'danger');
    if (st === 'under_review') actions = btn('verified', '✓ Mark as verified', 'ok') + btn('info_requested', 'Request more information') + btn('rejected', 'Reject', 'danger');
    if (st === 'info_requested') actions = btn('under_review', 'Information received – resume review', 'dark') + btn('rejected', 'Reject', 'danger');
    if (st === 'verified') actions = (canIssue() ? `<button class="btn primary" id="issue">Issue TIN &amp; certificate</button>` : '<span class="small muted">Waiting for a supervisor to issue the TIN.</span>') + btn('under_review', 'Send back to review');
    if (st === 'rejected' && canIssue()) actions = btn('under_review', 'Re-open application');
    if (st === 'issued') actions = `<a class="btn primary" href="certificate.html?id=${encodeURIComponent(a.id)}" target="_blank">View / print certificate</a>`;

    el.innerHTML = `<p><a href="#" class="btn sm">← All applications</a></p>
      <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap"><h1 style="margin:0">${U.esc(a.applicant_name)}</h1>${U.badge(st)}</div>
      <p class="muted">${U.esc(a.reference_no)} · ${U.esc(U.typeLabel(a.app_type))} · Reason: ${U.esc(U.display(S.sections[0].fields[0], a.reason))} · Submitted ${U.fmtDateTime(a.submitted_at)}</p>
      ${a.tin ? `<div class="alert ok">TIN <b style="font-size:18px">${U.esc(a.tin)}</b> · Certificate ${U.esc(a.certificate_no)} · issued ${U.fmtDateTime(a.issued_at)} by ${U.esc(a.issued_by_name || '')}</div>` : ''}
      <div id="msg"></div>
      <div class="detail-grid">
        <div class="card">${U.renderDataView(S, a.data || {})}</div>
        <div class="side">
          <div class="card"><h3 style="margin-top:0">Actions</h3><div class="actions">${actions || '<span class="muted small">No actions available.</span>'}</div>
            ${a.verified_by_name ? `<p class="small muted">Verified by ${U.esc(a.verified_by_name)} · ${U.fmtDateTime(a.verified_at)}</p>` : ''}</div>
          <div class="card"><h3 style="margin-top:0">Documents (${a.documents.length})</h3>
            ${a.documents.length ? `<ul class="audit">${a.documents.map((d, i) => `<li><a href="#" data-doc="${i}">${U.esc(d.file_name)}</a><br><span>${U.esc(labelFor(S, d.doc_type))} · ${Math.round((d.size_bytes || 0) / 1024)} KB</span></li>`).join('')}</ul>`
              : '<p class="small muted">No documents were uploaded. Ask the applicant to bring proof of identity to an IRC office.</p>'}</div>
          <div class="card checklist"><h3 style="margin-top:0">Verification checklist</h3>
            ${S.poiChecklist.map((c, i) => `<label><input type="checkbox" data-ck="${i}" ${ck[c] ? 'checked' : ''} ${locked ? 'disabled' : ''}> ${U.esc(c)}</label>`).join('')}
            <div class="f full" style="margin-top:10px"><label for="note">Internal notes (not visible to applicant)</label><textarea id="note" ${locked ? 'disabled' : ''}>${U.esc(a.internal_notes || '')}</textarea></div>
            ${locked ? '' : '<div class="actions" style="margin-top:8px"><button class="btn sm" id="save-notes">Save checklist &amp; notes</button></div>'}
            ${a.applicant_message ? `<p class="small"><b>Last message to applicant:</b><br>${U.esc(a.applicant_message).replace(/\n/g, '<br>')}</p>` : ''}</div>
          <div class="card"><h3 style="margin-top:0">SMS to taxpayer (${(a.notifications || []).length})</h3>
            ${(a.notifications || []).length ? `<ul class="audit">${a.notifications.slice().reverse().map(n => `<li>
              <span class="badge ${SMS_BADGE[n.status] || ''}">${U.esc(n.status)}</span> <b>${U.esc(U.STATUS[n.event] || n.event)}</b>
              ${n.recipient ? '→ ' + U.esc(n.recipient) : ''}<br><span>${U.fmtDateTime(n.sent_at || n.created_at)}${n.provider ? ' · ' + U.esc(n.provider) : ''}</span>
              <div class="small" style="margin:3px 0">${U.esc(n.body)}</div>
              ${n.error ? `<div class="small" style="color:var(--red)">${U.esc(n.error)}</div>` : ''}
              ${['failed', 'skipped', 'sent'].includes(n.status) ? `<button class="btn sm" data-resend="${U.esc(n.id)}">Resend</button>` : ''}</li>`).join('')}</ul>`
              : '<p class="small muted">No SMS messages yet.</p>'}</div>
          <div class="card"><h3 style="margin-top:0">History</h3><ul class="audit">${a.audit.map(x => `<li><b>${U.esc(actionLabel(x.action))}</b> – ${U.esc(x.actor_name || '')}<br><span>${U.fmtDateTime(x.at)}${x.detail && x.detail.message ? ' · “' + U.esc(x.detail.message) + '”' : ''}${x.detail && x.detail.note ? ' · note: ' + U.esc(x.detail.note) : ''}</span></li>`).join('')}</ul></div>
        </div>
      </div>`;
    el.onclick = onDetailClick;
  }
  const labelFor = (S, k) => { for (const s of S.sections) for (const f of s.fields) if (f.name === k) return f.label; return k; };
  const SMS_BADGE = { sent: 's-verified', queued: 's-submitted', sending: 's-submitted', failed: 's-rejected', skipped: 's-under_review' };
  const actionLabel = a => a.startsWith('status:') ? 'Status → ' + (U.STATUS[a.slice(7)] || a.slice(7))
    : ({ submitted: 'Application submitted', notes_saved: 'Checklist / notes saved', tin_issued: 'TIN & certificate issued', certificate_printed: 'Certificate printed', sms_resent: 'SMS resent' }[a] || a);
  const checklist = () => { const S = window.TIN_FORMS[cur.app_type]; const o = {}; U.$$('[data-ck]').forEach(c => { if (c.checked) o[S.poiChecklist[+c.dataset.ck]] = true; }); return o; };

  async function onDetailClick(e) {
    const t = e.target.closest('a,button'); if (!t) return;
    if (t.dataset.doc !== undefined) {
      e.preventDefault();
      const w = window.open('', '_blank'); // open synchronously so pop-up blockers allow it
      try {
        const url = await API.documentUrl(cur.documents[+t.dataset.doc]);
        if (url.startsWith('data:')) w.document.write(`<title>${U.esc(cur.documents[+t.dataset.doc].file_name)}</title><iframe src="${url}" style="border:0;width:100%;height:100vh"></iframe>`);
        else w.location.href = url;
      } catch (err) { if (w) w.close(); U.toast(err.message, 'err'); }
      return;
    }
    if (t.id === 'save-notes') return change(cur.status, {});
    if (t.dataset.resend) {
      const n = cur.notifications.find(x => x.id === t.dataset.resend);
      const to = prompt('Send this SMS again to which mobile number?', n.recipient || (cur.data && cur.data.sms_mobile) || cur.phone || '');
      if (to === null) return;
      try { await API.resendSms(n.id, to); await openApp(cur.id); U.toast('SMS queued for sending.'); } catch (err) { U.toast(err.message, 'err'); }
      return;
    }
    if (t.id === 'issue') return issueModal();
    if (t.dataset.to) {
      const to = t.dataset.to;
      if (to === 'verified') {
        const S = window.TIN_FORMS[cur.app_type], c = checklist();
        const missing = S.poiChecklist.filter(x => !c[x]);
        if (missing.length && !confirm('These checklist items are not ticked:\n\n• ' + missing.join('\n• ') + '\n\nMark as verified anyway?')) return;
      }
      if (to === 'info_requested' || to === 'rejected') return messageModal(to);
      return change(to, {});
    }
  }
  async function change(to, { message } = {}) {
    try {
      await API.setStatus(cur.id, to, { note: U.$('#note') ? U.$('#note').value : null, message, checklist: checklist() });
      await openApp(cur.id); U.toast(to === cur.status ? 'Saved.' : 'Status updated to "' + (U.STATUS[to] || to) + '".');
    } catch (err) { U.toast(err.message, 'err'); }
  }

  // ------------------------------------------------------------ modals
  function modal(html) {
    const r = U.$('#modal-root');
    r.innerHTML = `<div class="modal-bg"><div class="modal">${html}</div></div>`;
    r.querySelector('.modal-bg').addEventListener('click', e => { if (e.target.classList.contains('modal-bg') || e.target.dataset.close !== undefined) r.innerHTML = ''; });
    return r;
  }
  function messageModal(to) {
    const tpl = to === 'rejected'
      ? 'Your application could not be approved because: '
      : 'Please provide the following so we can continue processing your application: ';
    const r = modal(`<h2 style="margin-top:0">${to === 'rejected' ? 'Reject application' : 'Request more information'}</h2>
      <div class="f full"><label for="mm">Message to the applicant (shown on the status page)</label><textarea id="mm" style="min-height:120px">${tpl}</textarea></div>
      <div class="actions" style="margin-top:14px"><button class="btn primary" id="mm-ok">${to === 'rejected' ? 'Reject' : 'Send request'}</button><button class="btn" data-close>Cancel</button></div>
      <p class="small muted">Tip: also e-mail the applicant at ${U.esc(cur.email || '')}.</p>`);
    r.querySelector('#mm-ok').onclick = async () => {
      const m = r.querySelector('#mm').value.trim();
      if (m.length < 15) return alert('Please write a clear message to the applicant.');
      r.innerHTML = ''; await change(to, { message: m });
    };
  }
  function issueModal() {
    const d = U.certDefaults(cur);
    const r = modal(`<h2 style="margin-top:0">Issue TIN &amp; certificate</h2>
      <p class="small muted">Check the details exactly as they should appear on the Taxpayer Registration Certificate. The TIN and certificate number are generated automatically.</p>
      <div class="fgrid">
        <div class="f full"><label for="cn">Name of business / individual</label><input type="text" id="cn" value="${U.esc(d.name)}"></div>
        <div class="f full"><label for="ca">Registered address</label><textarea id="ca">${U.esc(d.address)}</textarea></div>
        <div class="f full"><label for="cnat">Nature of business / individual situation</label><input type="text" id="cnat" value="${U.esc(d.nature || '')}"></div>
        <div class="f full"><label for="cauth">Issuing authority</label><input type="text" id="cauth" value="${U.esc(officer.office || C.ISSUING_AUTHORITY_DEFAULT)}"></div>
      </div>
      <div class="actions" style="margin-top:14px"><button class="btn primary" id="iss-ok">Issue TIN</button><button class="btn" data-close>Cancel</button></div>`);
    r.querySelector('#iss-ok').onclick = async ev => {
      const cert = { name: r.querySelector('#cn').value, address: r.querySelector('#ca').value, nature: r.querySelector('#cnat').value, authority: r.querySelector('#cauth').value };
      if (!cert.name.trim() || !cert.address.trim() || !cert.nature.trim()) return alert('Name, address and nature of business are required.');
      if (!confirm(`Issue a TIN to ${cert.name.toUpperCase()}? This cannot be undone.`)) return;
      ev.target.disabled = true;
      try { const res = await API.issueTin(cur.id, cert); r.innerHTML = ''; await openApp(cur.id); U.toast(`TIN ${res.tin} issued. Certificate ${res.certificate_no}.`); }
      catch (err) { ev.target.disabled = false; alert(err.message); }
    };
  }

  // ------------------------------------------------------------ demo sample data
  async function seed() {
    await API.submitApplication('individual', { reason: 'register', title: 'Ms', sex: 'F', last_name: 'Kila', first_name: 'Mary', middle_name: 'Ruth',
      dob: '1991-04-12', place_of_birth: 'Alotau', province_of_birth: 'Milne Bay', nationality: 'Papua New Guinean', occupation: 'Nurse',
      marital_status: 'Single', phone1: '+675 7123 4567', email: 'mary.kila@example.com', sms_opt_in: true, sms_mobile: '7123 4567', nid_no: 'NID-0012345', nid_expiry: '2030-01-01',
      poi_files: ['national-id.pdf'], resident: 'yes', home_section: '45', home_lot: '12', home_street: 'Gerehu Stage 2', home_city: 'Port Moresby',
      home_province: 'National Capital District', home_country: 'Papua New Guinea', mail_pobox: '2231', mail_city: 'Boroko', mail_postcode: '111',
      mail_province: 'National Capital District', mail_country: 'Papua New Guinea', has_bank: 'yes', bank_account_name: 'Mary R Kila',
      bank_account_no: '1001234567', bank_name: 'BSP', bank_branch: 'Waigani', rep_type: 'self', situation: ['salary'],
      occupation_activity: 'Salary & wage earner', activity_start: '2015-02-01', declaration: true, signed_name: 'Mary Ruth Kila', form_code: 'TIN2' });
    await API.submitApplication('non_individual', { reason: 'register', entity_type: 'Company', main_enterprise: 'yes', registered_name: 'Kumul Freight Services Limited',
      trading_name: 'Kumul Freight', business_reg_date: '2025-08-01', activity_start: '2025-09-01', main_contact_name: 'Peter Wari',
      main_contact_title: 'Public Officer', main_contact_email: 'accounts@kumulfreight.example', main_contact_phone1: '+675 325 0000', sms_opt_in: true, sms_mobile: '7654 3210', has_agent: 'no',
      extract_no: '1-123456', extract_issue: '2025-08-01', extract_place: 'POM', entity_docs: ['certificate-of-incorporation.pdf'],
      ho_section: '38', ho_lot: '5', ho_street: 'Kennedy Road, Gordons', ho_pobox: '1437', ho_city: 'Port Moresby', ho_postcode: '121',
      ho_province: 'National Capital District', ho_country: 'Papua New Guinea', main_activity: 'Land transport', employees: '24',
      bank_accounts: [{ account_no: '7000123456', bank: 'Kina Bank', branch: 'Port Moresby' }], directors: [{ surname: 'Wari', given: 'Peter', tin: '100004321' }],
      shareholders: [{ surname: 'Wari', given: 'Peter', shares: '1000', percent: '100' }], auth_name: 'Peter Wari', auth_title: 'Director',
      auth_citizen: true, auth_nid_no: 'NID-0099887', declaration: true, signed_name: 'Peter Wari', form_code: 'TIN1' });
  }

  boot();
})();
