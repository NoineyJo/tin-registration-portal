// Multi-step form engine driven by forms-schema.js
(function () {
  const type = U.qs('type') === 'non_individual' ? 'non_individual' : 'individual';
  const S = window.TIN_FORMS[type];
  const DRAFT = 'tinportal_draft_' + type;
  const MAX = 5 * 1024 * 1024, OK_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
  const state = { step: 0, maxStep: 0, data: {}, files: {}, errors: {} };
  try { Object.assign(state.data, JSON.parse(localStorage.getItem(DRAFT)) || {}); } catch {}
  // defaults
  for (const s of S.sections) for (const f of s.fields) {
    if (f.default && state.data[f.name] === undefined) state.data[f.name] = f.default;
    if (f.type === 'repeat' && !Array.isArray(state.data[f.name])) state.data[f.name] = Array.from({ length: f.min || 0 }, () => ({}));
  }
  const steps = [...S.sections, { id: '_review', title: 'Review & submit', fields: [] }];
  const root = U.$('#form-root');
  U.$('#form-title').textContent = S.title;
  U.$('#form-sub').textContent = S.subtitle;
  document.title = S.title + ' – IRC';

  const shown = (f, d) => !f.show || U.isShown(f, d);
  const saveDraft = () => { try { localStorage.setItem(DRAFT, JSON.stringify(state.data)); } catch {} };

  // ------------------------------------------------------------ rendering
  function fieldHtml(f, val, key, err) {
    const id = 'f_' + key.replace(/\./g, '_');
    const req = f.required ? ' <span class="req">*</span>' : '';
    const cls = ['f', f.w || '', f.type === 'check' ? 'check' : '', err ? 'invalid' : ''].join(' ');
    const help = f.help ? `<span class="help">${U.esc(f.help)}</span>` : '';
    const er = err ? `<span class="err">${U.esc(err)}</span>` : '';
    const a = `id="${id}" data-key="${key}"`;
    let input = '';
    switch (f.type) {
      case 'select':
        input = `<select ${a}><option value="">– Select –</option>${f.options.map(o => `<option value="${U.esc(o.v)}"${o.v === val ? ' selected' : ''}>${U.esc(o.l)}</option>`).join('')}</select>`; break;
      case 'radio':
        return `<div class="${cls}" data-wrap="${key}"><span class="lbl">${U.esc(f.label)}${req}</span><div class="opts" role="radiogroup">` +
          f.options.map((o, i) => `<label><input type="radio" name="${key}" data-key="${key}" value="${U.esc(o.v)}"${o.v === val ? ' checked' : ''}> ${U.esc(o.l)}</label>`).join('') +
          `</div>${help}${er}</div>`;
      case 'checks':
        return `<div class="${cls}" data-wrap="${key}"><span class="lbl">${U.esc(f.label)}${req}</span><div class="opts">` +
          f.options.map(o => `<label><input type="checkbox" data-key="${key}" data-multi="1" value="${U.esc(o.v)}"${(val || []).includes(o.v) ? ' checked' : ''}> ${U.esc(o.l)}</label>`).join('') +
          `</div>${help}${er}</div>`;
      case 'check':
        return `<div class="${cls}" data-wrap="${key}"><label><input type="checkbox" ${a}${val ? ' checked' : ''}> <span>${U.esc(f.label)}${req}</span></label>${help}${er}</div>`;
      case 'textarea':
        input = `<textarea ${a} maxlength="2000">${U.esc(val || '')}</textarea>`; break;
      case 'file': {
        const have = (state.files[key] || []).map(x => U.esc(x.name)).join(', ');
        input = `<input type="file" ${a} multiple accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png">` +
          (have ? `<span class="help">Selected: ${have}</span>` : ''); break;
      }
      default: {
        const t = { email: 'email', tel: 'tel', date: 'date', number: 'number' }[f.type] || 'text';
        const lst = f.list ? ` list="dl_${id}"` : '';
        const extra = (f.min !== undefined ? ` min="${f.min}"` : '') + (f.max !== undefined ? ` max="${f.max}"` : '');
        input = `<input type="${t}" ${a} value="${U.esc(val ?? '')}" maxlength="200"${lst}${extra}${t === 'tel' ? ' inputmode="tel"' : ''}>` +
          (f.list ? `<datalist id="dl_${id}">${f.list.map(x => `<option value="${U.esc(x)}">`).join('')}</datalist>` : '');
      }
    }
    return `<div class="${cls}" data-wrap="${key}"><label for="${id}">${U.esc(f.label)}${req}</label>${input}${help}${er}</div>`;
  }

  function renderFields(fields, data, prefix = '') {
    let h = '';
    for (const f of fields) {
      if (!shown(f, data)) continue;
      if (f.type === 'info') {
        const html = typeof f.html === 'function' ? f.html(data) : f.html;
        h += `<div class="info ${f.blue ? 'blue' : ''}">${html}</div>`; continue;
      }
      if (f.type === 'repeat') {
        const rows = data[f.name] || [];
        h += `<div class="repeat"><div class="lbl" style="font-weight:700;margin-bottom:6px">${U.esc(f.label)}</div>` +
          rows.map((r, i) => `<div class="repeat-row"><div class="rhead">${U.esc(f.itemLabel)} ${i + 1}` +
            (rows.length > (f.min || 0) ? ` <button type="button" class="btn sm danger" data-del="${f.name}" data-i="${i}">Remove</button>` : '') +
            `</div><div class="fgrid">${f.fields.map(sf => fieldHtml(sf, r[sf.name], `${f.name}.${i}.${sf.name}`, state.errors[`${f.name}.${i}.${sf.name}`])).join('')}</div></div>`).join('') +
          (rows.length < (f.max || 50) ? `<button type="button" class="btn sm" data-add="${f.name}">+ Add ${U.esc(f.itemLabel.toLowerCase())}</button>` : '') +
          (state.errors[f.name] ? `<div class="err" style="color:var(--red);font-size:13px">${U.esc(state.errors[f.name])}</div>` : '') + `</div>`;
        continue;
      }
      const key = prefix + f.name;
      if (f.copyFrom && !prefix && !data[f.name] && data[f.copyFrom]) data[f.name] = data[f.copyFrom];
      h += fieldHtml(f, f.type === 'file' ? null : data[f.name], key, state.errors[key]);
    }
    return h;
  }

  function render() {
    const s = steps[state.step];
    const stepper = steps.map((x, i) => `<li class="${i === state.step ? 'current' : i <= state.maxStep ? 'done' : ''}" data-go="${i}">${i + 1}. ${U.esc(x.title)}</li>`).join('');
    let body;
    if (s.id === '_review') {
      const fileList = Object.entries(state.files).filter(([, v]) => v.length)
        .map(([k, v]) => `<li><b>${U.esc(labelFor(k))}:</b> ${v.map(f => U.esc(f.name)).join(', ')}</li>`).join('');
      body = `<p class="section-intro">Check your details. Use the step buttons above to go back and correct anything.</p>
        <div class="card" style="box-shadow:none">${U.renderDataView(S, clean())}
        <div class="dv-section"><h4>Documents to upload</h4>${fileList ? `<ul class="tight">${fileList}</ul>` : '<p class="muted">None</p>'}</div></div>`;
    } else {
      body = (s.intro ? `<p class="section-intro">${U.esc(s.intro)}</p>` : '') + `<div class="fgrid">${renderFields(s.fields, state.data)}</div>`;
    }
    const gErr = state.errors._step ? `<div class="alert err">${state.errors._step.map(U.esc).join('<br>')}</div>` : '';
    root.innerHTML = `<ol class="stepper">${stepper}</ol>
      <div class="card"><h2 style="margin-top:0">${U.esc(s.title)}</h2>${gErr}${body}
      <div class="form-nav"><div class="actions">
        ${state.step > 0 ? '<button type="button" class="btn" id="prev">← Back</button>' : ''}
        <button type="button" class="btn" id="clear" title="Remove the saved draft from this device">Clear form</button></div>
        ${s.id === '_review' ? '<button type="button" class="btn primary" id="submit">Submit application</button>'
          : '<button type="button" class="btn primary" id="next">Continue →</button>'}</div></div>
      <p class="small muted">Your answers (except uploaded files) are saved as a draft on this device until you submit.</p>`;
    lastSig = sig();
  }

  function labelFor(key) {
    for (const s of S.sections) for (const f of s.fields) if (f.name === key) return f.label;
    return key;
  }

  // ------------------------------------------------------------ state
  function setPath(key, val) {
    const p = key.split('.');
    if (p.length === 3) { state.data[p[0]][+p[1]][p[2]] = val; } else state.data[key] = val;
  }
  root.addEventListener('input', onChange);
  root.addEventListener('change', onChange);
  function onChange(e) {
    const el = e.target, key = el.dataset.key;
    if (!key) return;
    if (el.type === 'file') {
      if (e.type !== 'change') return;
      state.files[key] = [...el.files]; delete state.errors[key]; render(); return;
    }
    let v;
    if (el.dataset.multi) v = U.$$(`input[data-key="${key}"]:checked`, root).map(x => x.value);
    else if (el.type === 'checkbox') v = el.checked;
    else if (el.type === 'radio') { if (!el.checked) return; v = el.value; }
    else v = el.value;
    setPath(key, v);
    // pre-fill dependent fields (e.g. SMS mobile from phone number 1) while they are still empty
    for (const f of steps[state.step].fields) {
      if (f.copyFrom === key && shown(f, state.data) && !state.data[f.name + '_touched']) {
        state.data[f.name] = v;
        const t = root.querySelector(`[data-key="${f.name}"]`); if (t) t.value = v;
      }
      if (f.copyFrom && f.name === key) state.data[key + '_touched'] = true;
    }
    saveDraft();
    delete state.errors[key];
    const w = root.querySelector(`[data-wrap="${CSS.escape(key)}"]`);
    if (w) { w.classList.remove('invalid'); const er = w.querySelector('.err'); if (er) er.remove(); }
    // re-render only when the set of visible fields (or dynamic help) actually changed
    if (sig() !== lastSig) {
      render();
      const again = el.id ? document.getElementById(el.id)
        : root.querySelector(`input[data-key="${CSS.escape(key)}"][value="${CSS.escape(el.value)}"]`);
      if (again) {
        again.focus();
        if (/^(text|email|tel)$/.test(again.type)) { const L = again.value.length; again.setSelectionRange(L, L); }
      }
    }
  }
  let lastSig = '';
  function sig() {
    const walk = fields => fields.filter(f => shown(f, state.data)).map(f =>
      f.type === 'info' ? (typeof f.html === 'function' ? f.html(state.data) : 'i')
        : f.type === 'repeat' ? f.name + ':' + (state.data[f.name] || []).length : f.name);
    return JSON.stringify(walk(steps[state.step].fields));
  }
  root.addEventListener('click', e => {
    const t = e.target.closest('button,li[data-go]');
    if (!t) return;
    if (t.dataset.add) { state.data[t.dataset.add].push({}); saveDraft(); render(); }
    else if (t.dataset.del) { state.data[t.dataset.del].splice(+t.dataset.i, 1); state.errors = {}; saveDraft(); render(); }
    else if (t.dataset.go !== undefined) { const i = +t.dataset.go; if (i <= state.maxStep) { state.step = i; state.errors = {}; render(); scrollTo(0, 0); } }
    else if (t.id === 'next') next();
    else if (t.id === 'prev') { state.step--; state.errors = {}; render(); scrollTo(0, 0); }
    else if (t.id === 'clear') { if (confirm('Clear all answers on this form?')) { localStorage.removeItem(DRAFT); location.reload(); } }
    else if (t.id === 'submit') submit();
  });

  // ------------------------------------------------------------ validation
  const today = new Date().toISOString().slice(0, 10);
  function checkField(f, v, key, errs) {
    const empty = v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length);
    if (f.type === 'file') {
      const files = state.files[key] || [];
      if (f.required && !files.length) errs[key] = 'Please attach at least one file.';
      for (const x of files) {
        if (x.size > MAX) errs[key] = `"${x.name}" is larger than 5 MB.`;
        else if (!OK_TYPES.includes(x.type)) errs[key] = `"${x.name}" must be a PDF, JPG or PNG.`;
      }
      return;
    }
    if (f.required && empty) { errs[key] = 'This field is required.'; return; }
    if (empty) return;
    if (f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) errs[key] = 'Enter a valid e-mail address.';
    if (f.type === 'tel' && !/^[+0-9 ()-]{5,20}$/.test(v)) errs[key] = 'Enter a valid phone number.';
    if (f.pattern && !new RegExp(f.pattern).test(String(v).trim())) errs[key] = f.patternMsg || 'Invalid format.';
    if (f.type === 'date' && f.past && v > today) errs[key] = 'Date cannot be in the future.';
    if (f.type === 'date' && f.future && v < today) errs[key] = 'This document has expired.';
    if (f.type === 'number' && f.min !== undefined && +v < f.min) errs[key] = `Minimum is ${f.min}.`;
    if (f.type === 'number' && f.max !== undefined && +v > f.max) errs[key] = `Maximum is ${f.max}.`;
    if (!errs[key] && f.validate) { const m = f.validate(v, state.data); if (m) errs[key] = m; }
  }
  function validateSection(s) {
    const errs = {};
    for (const f of s.fields) {
      if (f.type === 'info' || !shown(f, state.data)) continue;
      if (f.type === 'repeat') {
        const rows = state.data[f.name] || [];
        if (rows.length < (f.min || 0)) errs[f.name] = `Add at least ${f.min}.`;
        rows.forEach((r, i) => f.fields.forEach(sf => checkField(sf, r[sf.name], `${f.name}.${i}.${sf.name}`, errs)));
        continue;
      }
      checkField(f, state.data[f.name], f.name, errs);
    }
    const g = (S.validate(clean()) || []).filter(x => x[0] === s.id).map(x => x[1]);
    if (g.length) errs._step = g;
    return errs;
  }
  function next() {
    const errs = validateSection(steps[state.step]);
    state.errors = errs;
    if (Object.keys(errs).length) {
      render();
      const first = root.querySelector('.invalid, .alert.err'); if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    state.step++; state.maxStep = Math.max(state.maxStep, state.step); render(); scrollTo(0, 0);
  }

  // Only keep values for fields that are currently visible
  function clean() {
    const d = state.data, out = {};
    for (const s of S.sections) for (const f of s.fields) {
      if (f.type === 'info' || !shown(f, d)) continue;
      if (f.type === 'file') { const fs = state.files[f.name] || []; if (fs.length) out[f.name] = fs.map(x => x.name); continue; }
      if (f.type === 'repeat') {
        out[f.name] = (d[f.name] || []).map(r => Object.fromEntries(f.fields.map(sf => [sf.name, r[sf.name] ?? '']).filter(([, v]) => v !== '')))
          .filter(r => Object.keys(r).length);
        continue;
      }
      const v = d[f.name];
      if (v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && !v.length)) out[f.name] = typeof v === 'string' ? v.trim() : v;
    }
    out.form_code = S.code; out.submitted_channel = 'online';
    return out;
  }

  // ------------------------------------------------------------ submit
  async function submit() {
    // full validation of every step
    for (let i = 0; i < S.sections.length; i++) {
      const errs = validateSection(S.sections[i]);
      if (Object.keys(errs).length) { state.step = i; state.errors = errs; render(); scrollTo(0, 0); return; }
    }
    const btn = U.$('#submit'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Submitting…';
    let app;
    try { app = await API.submitApplication(type, clean()); }
    catch (err) { btn.disabled = false; btn.textContent = 'Submit application'; state.errors = { _step: ['Submission failed: ' + err.message] }; render(); return; }

    const failed = [];
    const all = Object.entries(state.files).flatMap(([k, fs]) => (shown(fieldDef(k), state.data) ? fs : []).map(f => [k, f]));
    let n = 0;
    for (const [k, f] of all) {
      btn.innerHTML = `<span class="spinner"></span> Uploading documents ${++n}/${all.length}…`;
      try { await API.uploadDocument(app, f, k); } catch (e) { failed.push(f.name + ' (' + e.message + ')'); }
    }
    localStorage.removeItem(DRAFT);
    const email = S.summary(state.data).email;
    root.innerHTML = `<div class="card">
      <h2 style="margin-top:0">Application received</h2>
      <p>Thank you. Your application has been submitted to the Internal Revenue Commission for review.</p>
      <p>Your reference number:</p><p><span class="refbox">${U.esc(app.reference_no)}</span></p>
      <p>Keep this number. You can check progress at any time using the reference number and the e-mail address <b>${U.esc(email)}</b>.</p>
      ${state.data.sms_opt_in && window.SMS && SMS.normalize(state.data.sms_mobile) ? `<p>We will also send SMS updates to <b>${U.esc(SMS.normalize(state.data.sms_mobile))}</b> when the status changes.</p>` : ''}
      ${failed.length ? `<div class="alert err"><b>Some documents could not be uploaded:</b><br>${failed.map(U.esc).join('<br>')}<br>Please bring these documents to your nearest IRC office and quote your reference number.</div>` : (all.length ? `<div class="alert ok">${all.length} document(s) uploaded.</div>` : '')}
      <h3>What happens next</h3>
      <ol class="tight"><li>An IRC officer reviews your details and proof of identity.</li>
      <li>If anything is missing we will contact you – the status page will say "More information needed".</li>
      <li>Once verified, a supervisor issues your TIN and Taxpayer Registration Certificate.</li></ol>
      <div class="actions" style="margin-top:16px"><a class="btn primary" href="status.html?ref=${encodeURIComponent(app.reference_no)}">Check status</a>
      <button class="btn" onclick="window.print()">Print this page</button><a class="btn" href="index.html">Home</a></div></div>`;
    scrollTo(0, 0);
  }
  function fieldDef(k) { for (const s of S.sections) for (const f of s.fields) if (f.name === k) return f; return {}; }

  render();
})();
