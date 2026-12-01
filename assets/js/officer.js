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
  let link = null;
  const MODE = { local: 'Test numbering (portal)', batch: 'SIGTAS overnight batch', core: 'Direct to core system', manual: 'TIN typed in from SIGTAS' };
  async function loadLink() {
    try { link = await API.integrationStatus(); } catch { link = null; }
    const el = U.$('#linkbar'); if (!el) return;
    if (!link) { el.classList.add('hidden'); return; }
    const seen = link.bridge_last_seen ? new Date(link.bridge_last_seen) : null;
    const on = seen && (Date.now() - seen) < 10 * 60 * 1000;
    let info = {}; try { info = JSON.parse(link.bridge_info || '{}'); } catch {}
    const copy = info.copy_loaded;
    el.classList.remove('hidden');
    el.innerHTML = link.demo
      ? '<span class="dot"></span> <b>SIGTAS link:</b> not available in demo mode'
      : `<span class="dot ${on ? 'on' : 'off'}"></span> <b>SIGTAS link:</b> ${on ? 'connected' : seen ? 'NOT CONNECTED – last seen ' + U.fmtDateTime(seen) : 'not installed'}
        · Mode: <b>${U.esc(MODE[link.tin_source] || link.tin_source)}</b>
        ${copy ? `· SIGTAS copy: ${U.esc(String(copy.rows))} records, extract ${U.esc(U.fmtDate(copy.extract_date))}` : ''}
        ${link.tin_source === 'batch' ? `· Tonight's batch: <b>${link.awaiting_batch}</b> · Awaiting extract: <b>${link.awaiting_extract}</b>${link.not_found ? ` · <span style="color:var(--red)">Not found in SIGTAS: <b>${link.not_found}</b></span>` : ''}` : ''}
        ${link.last_batch ? `· Last batch ${U.esc(link.last_batch.batch_no)} (${link.last_batch.rows}) ${U.fmtDateTime(link.last_batch.exported_at)}` : ''}`;
  }
  const FILTERS = [['open', 'Open'], ['submitted', 'New'], ['under_review', 'Under review'], ['info_requested', 'Info requested'],
    ['verified', 'Ready to issue'], ['issuing', 'Awaiting SIGTAS'], ['issued', 'Issued'], ['rejected', 'Rejected'], ['all', 'All']];
  async function loadList() {
    show('list'); loadLink();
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
    if (st === 'issuing') actions = '<span class="small">Approved – waiting for SIGTAS. The TIN is recorded automatically when it appears in the SIGTAS extract.</span>'
      + (canIssue() ? ` <button class="btn danger" id="unbatch">Take out of SIGTAS process</button>` : '');
    if (st === 'issued') actions = `<a class="btn primary" href="certificate.html?id=${encodeURIComponent(a.id)}" target="_blank">View / print certificate</a>`;

    el.innerHTML = `<p><a href="#" class="btn sm">← All applications</a></p>
      <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap"><h1 style="margin:0">${U.esc(a.applicant_name)}</h1>${U.badge(st)}</div>
      <p class="muted">${U.esc(a.reference_no)} · ${U.esc(U.typeLabel(a.app_type))} · Reason: ${U.esc(U.display(S.sections[0].fields[0], a.reason))} · Submitted ${U.fmtDateTime(a.submitted_at)}</p>
      ${a.tin ? `<div class="alert ok">TIN <b style="font-size:18px">${U.esc(a.tin)}</b> · Certificate ${U.esc(a.certificate_no)} · issued ${U.fmtDateTime(a.issued_at)} by ${U.esc(a.issued_by_name || '')}</div>` : ''}
      ${sigtasBanner(a)}
      <div id="msg"></div>
      <div class="detail-grid">
        <div class="card">${U.renderDataView(S, a.data || {})}</div>
        <div class="side">
          <div class="card"><h3 style="margin-top:0">Actions</h3><div class="actions">${actions || '<span class="muted small">No actions available.</span>'}</div>
            ${a.verified_by_name ? `<p class="small muted">Verified by ${U.esc(a.verified_by_name)} · ${U.fmtDateTime(a.verified_at)}</p>` : ''}</div>
          ${dupCard(a)}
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
  const DUP = { pending: ['Not checked yet', 's-submitted'], clear: ['No match in SIGTAS', 's-verified'],
    possible_duplicate: ['Possible duplicate in SIGTAS', 's-rejected'], error: ['Check failed', 's-info_requested'] };
  function dupCard(a) {
    const [lab, cls] = DUP[a.core_dup_status] || DUP.pending;
    const ms = a.core_dup_matches || [], pd = a.portal_duplicates || [];
    return `<div class="card"><h3 style="margin-top:0">Duplicate checks</h3>
      <p style="margin:0 0 6px"><b>SIGTAS copy:</b> <span class="badge ${cls}">${lab}</span>
        ${a.core_dup_checked_at ? `<br><span class="small muted">Checked ${U.fmtDateTime(a.core_dup_checked_at)}</span>` : ''}</p>
      ${ms.length ? `<table class="data"><tr><th>TIN</th><th>Name in SIGTAS</th><th>Matched on</th></tr>${ms.map(m =>
        `<tr><td><b>${U.esc(m.tin)}</b></td><td>${U.esc(m.name || '')}${m.status ? `<br><span class="small muted">${U.esc(m.status)}</span>` : ''}</td><td class="small">${U.esc(m.matched_on || '')}</td></tr>`).join('')}</table>
        <p class="small">If this is the same taxpayer, reject the application and tell the applicant their existing TIN.</p>` : ''}
      ${a.core_dup_status === 'error' && a.core_last_error ? `<p class="small" style="color:var(--red)">${U.esc(a.core_last_error)}</p>` : ''}
      ${!['issued', 'issuing', 'rejected'].includes(a.status) ? '<button class="btn sm" id="recheck">Check SIGTAS again</button>' : ''}
      <p style="margin:12px 0 6px"><b>Other portal applications:</b> ${pd.length ? '' : '<span class="small muted">none found</span>'}</p>
      ${pd.length ? `<ul class="audit">${pd.map(d => `<li><a href="#/app/${encodeURIComponent(d.id)}">${U.esc(d.reference_no)}</a> ${U.badge(d.status)} ${d.tin ? 'TIN ' + U.esc(d.tin) : ''}<br><span>${U.esc(d.applicant_name)} · ${U.esc(d.matched_on)}</span></li>`).join('')}</ul>` : ''}
    </div>`;
  }
  function sigtasBanner(a) {
    if (a.status === 'issuing') {
      if (a.core_link_status === 'not_found') return `<div class="alert err"><b>Not found in SIGTAS.</b> ${U.esc(a.core_last_error || '')}. Check the SIGTAS batch upload log. If SIGTAS rejected it, take it out of the SIGTAS process and correct or reject the application.</div>`;
      if (a.core_link_status === 'conflict') return `<div class="alert err"><b>Matching problem:</b> ${U.esc(a.core_last_error || '')}</div>`;
      if (a.batch_exported_at) return `<div class="alert info">Sent to SIGTAS in batch <b>${U.esc((a.batch && a.batch.batch_no) || '')}</b> on ${U.fmtDateTime(a.batch_exported_at)}. Waiting for the next SIGTAS extract.${a.core_last_error ? '<br><span class="small">' + U.esc(a.core_last_error) + '</span>' : ''}</div>`;
      return '<div class="alert info">Approved. It will be included in tonight\'s SIGTAS batch file.</div>';
    }
    if (a.status === 'verified' && a.core_last_error) return `<div class="alert err">${U.esc(a.core_last_error)}</div>`;
    if (a.status === 'issued' && a.core_link_status === 'registered') return '<div class="small muted" style="margin-bottom:8px">TIN taken from the SIGTAS extract. The official certificate is printed from SIGTAS.</div>';
    return '';
  }
  const labelFor = (S, k) => { for (const s of S.sections) for (const f of s.fields) if (f.name === k) return f.label; return k; };
  const SMS_BADGE = { sent: 's-verified', queued: 's-submitted', sending: 's-submitted', failed: 's-rejected', skipped: 's-under_review' };
  const actionLabel = a => a.startsWith('status:') ? 'Status → ' + (U.STATUS[a.slice(7)] || a.slice(7))
    : ({ approved_for_sigtas: 'Approved for SIGTAS registration', sent_to_sigtas: 'Sent to SIGTAS (batch)', sigtas_not_found: 'Not found in SIGTAS extract',
         returned_from_batch: 'Taken out of SIGTAS process', core_duplicate_check: 'SIGTAS duplicate check', core_check_requested: 'SIGTAS check requested',
         tin_requested_from_core: 'TIN requested from core system', core_registration_failed: 'Core registration failed', core_tin_confirmed: 'TIN checked in SIGTAS',
         submitted: 'Application submitted', notes_saved: 'Checklist / notes saved', tin_issued: 'TIN & certificate issued', certificate_printed: 'Certificate printed', sms_resent: 'SMS resent' }[a] || a);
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
    if (t.id === 'recheck') {
      try { await API.requestCoreCheck(cur.id); await openApp(cur.id); U.toast('Check requested. The result appears here within a minute (when the SIGTAS link is connected).'); }
      catch (err) { U.toast(err.message, 'err'); }
      return;
    }
    if (t.id === 'unbatch') {
      const why = prompt('Why is this application being taken out of the SIGTAS process? (e.g. rejected by SIGTAS batch upload: invalid ID number)');
      if (!why) return;
      try { await API.returnFromBatch(cur.id, why); await openApp(cur.id); U.toast('Returned to "verified". Correct and approve again, or reject.'); }
      catch (err) { U.toast(err.message, 'err'); }
      return;
    }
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
  async function issueModal() {
    const d = U.certDefaults(cur);
    if (!link) { try { link = await API.integrationStatus(); } catch {} }
    const mode = (link && link.tin_source) || 'local';
    const strict = mode !== 'local' || (link && link.require_core_check);
    const pdIssued = (cur.portal_duplicates || []).filter(x => x.status === 'issued' || x.status === 'issuing');
    const needOverride = pdIssued.length || (strict && cur.core_dup_status !== 'clear');
    const title = mode === 'batch' ? 'Approve for SIGTAS registration' : 'Issue TIN &amp; certificate';
    const intro = { batch: 'The application goes into tonight\'s SIGTAS batch file. SIGTAS creates the TIN and prints the certificate. The TIN is recorded here and texted to the taxpayer when it appears in the next SIGTAS extract. Check the details below, because they are sent to SIGTAS.',
      core: 'The TIN is requested from the core tax system.', manual: 'Register the taxpayer in SIGTAS first, then enter the TIN it gave.',
      local: 'TEST numbering: the TIN and certificate number are generated by the portal.' }[mode] || '';
    const r = modal(`<h2 style="margin-top:0">${title}</h2>
      <p class="small muted">${intro}</p>
      ${needOverride ? `<div class="alert err">${pdIssued.length ? `Another portal application for the same person / entity already has a TIN (${pdIssued.map(x => U.esc(x.reference_no)).join(', ')}).<br>` : ''}
        ${strict && cur.core_dup_status !== 'clear' ? `SIGTAS duplicate check: <b>${U.esc((DUP[cur.core_dup_status] || DUP.pending)[0])}</b>.` : ''}
        To continue anyway you must record why.</div>` : ''}
      <div class="fgrid">
        ${mode === 'manual' ? '<div class="f full"><label for="ctin">TIN from SIGTAS (9 digits)</label><input type="text" id="ctin" inputmode="numeric" maxlength="12"></div>' : ''}
        ${needOverride ? '<div class="f full"><label for="cover">Override reason (recorded in the audit trail)</label><textarea id="cover"></textarea></div>' : ''}
        <div class="f full"><label for="cn">Name of business / individual</label><input type="text" id="cn" value="${U.esc(d.name)}"></div>
        <div class="f full"><label for="ca">Registered address</label><textarea id="ca">${U.esc(d.address)}</textarea></div>
        <div class="f full"><label for="cnat">Nature of business / individual situation</label><input type="text" id="cnat" value="${U.esc(d.nature || '')}"></div>
        <div class="f full"><label for="cauth">Issuing authority</label><input type="text" id="cauth" value="${U.esc(officer.office || C.ISSUING_AUTHORITY_DEFAULT)}"></div>
      </div>
      <div class="actions" style="margin-top:14px"><button class="btn primary" id="iss-ok">${mode === 'batch' ? 'Approve for SIGTAS' : 'Issue TIN'}</button><button class="btn" data-close>Cancel</button></div>`);
    r.querySelector('#iss-ok').onclick = async ev => {
      const cert = { name: r.querySelector('#cn').value, address: r.querySelector('#ca').value, nature: r.querySelector('#cnat').value, authority: r.querySelector('#cauth').value,
        tin: r.querySelector('#ctin') ? r.querySelector('#ctin').value : null, override: r.querySelector('#cover') ? r.querySelector('#cover').value.trim() : null };
      if (needOverride && (cert.override || '').length < 10) return alert('Please give an override reason (at least a short sentence).');
      if (!cert.name.trim() || !cert.address.trim() || !cert.nature.trim()) return alert('Name, address and nature of business are required.');
      if (!confirm(mode === 'batch' ? `Approve ${cert.name.toUpperCase()} for registration in SIGTAS?` : `Issue a TIN to ${cert.name.toUpperCase()}? This cannot be undone.`)) return;
      ev.target.disabled = true;
      try { const res = await API.issueTin(cur.id, cert); r.innerHTML = ''; await openApp(cur.id); U.toast(res.status === 'issuing' ? 'Approved. It will go to SIGTAS in tonight\'s batch.' : `TIN ${res.tin} issued. Certificate ${res.certificate_no}.`); }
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
