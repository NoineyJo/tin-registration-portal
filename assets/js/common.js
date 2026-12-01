// Shared helpers: escaping, formatting, page chrome, data view renderer.
(function () {
  const C = window.TIN_CONFIG || {};
  const U = {};
  U.demo = !C.SUPABASE_URL;
  U.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  U.$ = (sel, root = document) => root.querySelector(sel);
  U.$$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  U.qs = k => new URLSearchParams(location.search).get(k);
  U.fmtDate = (v, long) => {
    if (!v) return '';
    const d = new Date(v.length === 10 ? v + 'T00:00:00' : v);
    if (isNaN(d)) return v;
    return long ? d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
                : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  U.fmtDateTime = v => v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  U.STATUS = {
    submitted: 'Submitted', under_review: 'Under review', info_requested: 'More information needed',
    verified: 'Verified – awaiting issue', rejected: 'Rejected', issuing: 'Approved – being registered', issued: 'TIN issued',
  };
  U.badge = s => `<span class="badge s-${U.esc(s)}">${U.esc(U.STATUS[s] || s)}</span>`;
  U.typeLabel = t => t === 'individual' ? 'Individual (TIN2)' : 'Non-individual (TIN1)';
  U.base = () => {
    if (C.PUBLIC_BASE_URL) return C.PUBLIC_BASE_URL.replace(/\/$/, '');
    // site root = folder that contains /assets/
    const s = document.currentScript || U.$('script[src*="common.js"]');
    const src = s ? s.src : location.href;
    return src.replace(/\/assets\/js\/common\.js.*$/, '');
  };
  const BASE = U.base();
  U.url = p => BASE + '/' + p.replace(/^\//, '');

  U.chrome = (opts = {}) => {
    const head = document.createElement('header');
    head.className = 'site-head';
    head.innerHTML = `<div class="wrap">
      <a class="brand" href="${U.url('index.html')}">
        <span class="mark" aria-hidden="true"></span>
        <span><b>Internal Revenue Commission</b><small>Papua New Guinea · TIN Registration</small></span></a>
      <nav>${opts.officer ? `<a href="${U.url('officer/index.html')}">Dashboard</a><a href="#" id="logout-link" class="hidden">Sign out</a>`
        : `<a href="${U.url('apply.html?type=individual')}">Individual</a><a href="${U.url('apply.html?type=non_individual')}">Business / Entity</a><a href="${U.url('status.html')}">Check status</a><a href="${U.url('verify.html')}">Verify certificate</a>`}</nav></div>`;
    document.body.prepend(head);
    if (U.demo) {
      const b = document.createElement('div');
      b.className = 'demo-banner';
      b.textContent = 'TEST SYSTEM – DEMO MODE: data is stored only in this browser. Do not enter real personal information.';
      head.after(b);
    } else if (C.ENVIRONMENT !== 'production') {
      const b = document.createElement('div');
      b.className = 'demo-banner';
      b.textContent = 'TEST SYSTEM – applications submitted here are for testing only.';
      head.after(b);
    }
    const f = document.createElement('footer');
    f.className = 'site-foot';
    f.innerHTML = `<div class="wrap">PNG Internal Revenue Commission – Your Partner in Nation Building · <a href="https://www.irc.gov.pg" target="_blank" rel="noopener">www.irc.gov.pg</a></div>`;
    document.body.append(f);
  };

  // value -> display text using a field definition
  U.display = (f, v) => {
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return '';
    if (f.type === 'check') return v ? 'Yes' : '';
    if (f.type === 'date') return U.fmtDate(v);
    if (f.type === 'file') return Array.isArray(v) ? v.join(', ') : v;
    if (f.options) {
      const lab = x => (f.options.find(o => o.v === x) || { l: x }).l;
      return Array.isArray(v) ? v.map(lab).join(', ') : lab(v);
    }
    return String(v);
  };

  // Render a read-only view of submitted data, grouped by section.
  U.renderDataView = (schema, data) => {
    let h = '';
    for (const s of schema.sections) {
      let rows = '';
      for (const f of s.fields) {
        if (f.type === 'info') continue;
        if (f.show && !safeShow(f, data)) continue;
        if (f.type === 'repeat') {
          const arr = data[f.name] || [];
          if (!arr.length) continue;
          rows += `<dt>${U.esc(f.label)}</dt><dd><table class="data"><tr>${f.fields.map(x => `<th>${U.esc(x.label)}</th>`).join('')}</tr>` +
            arr.map(r => `<tr>${f.fields.map(x => `<td>${U.esc(U.display(x, r[x.name]))}</td>`).join('')}</tr>`).join('') + `</table></dd>`;
          continue;
        }
        const val = U.display(f, data[f.name]);
        if (!val) continue;
        rows += `<dt>${U.esc(f.label)}</dt><dd>${U.esc(val).replace(/\n/g, '<br>')}</dd>`;
      }
      if (rows) h += `<div class="dv-section"><h4>${U.esc(s.title)}</h4><dl class="dv">${rows}</dl></div>`;
    }
    return h || '<p class="muted">No data.</p>';
  };
  function safeShow(f, d) { try { return !!f.show(d); } catch { return false; } }
  U.isShown = safeShow;

  // Suggested certificate values derived from the application
  U.certDefaults = app => {
    const d = app.data || {};
    const S = window.TIN_FORMS;
    const lines = [];
    const join = (...a) => a.filter(x => x && String(x).trim()).join(' ');
    if (app.app_type === 'individual') {
      if (d.resident === 'no') {
        lines.push(d.foreign_address, join(d.foreign_city, d.foreign_postcode), d.foreign_country);
      } else if (d.mail_same || !d.mail_city) {
        lines.push(join(d.home_section && 'Section ' + d.home_section, d.home_lot && 'Lot ' + d.home_lot), d.home_street,
          [d.home_city, d.home_province].filter(Boolean).join(', '), d.home_country || 'Papua New Guinea');
      } else {
        lines.push(d.mail_care_of && 'C/- ' + d.mail_care_of, d.mail_pobox && 'P.O Box ' + d.mail_pobox,
          [join(d.mail_city, d.mail_postcode), d.mail_province].filter(Boolean).join(', '), d.mail_country || 'Papua New Guinea');
      }
      const sit = S.individual.sections.find(s => s.id === 'activity').fields.find(f => f.name === 'situation');
      return {
        name: [d.first_name, d.middle_name, d.last_name].filter(Boolean).join(' '),
        address: lines.filter(Boolean).join('\n'),
        nature: d.occupation_activity || U.display(sit, d.situation),
      };
    }
    lines.push(d.ho_care_of && 'C/- ' + d.ho_care_of,
      d.ho_pobox ? 'P.O Box ' + d.ho_pobox : join(d.ho_section && 'Section ' + d.ho_section, d.ho_lot && 'Lot ' + d.ho_lot, d.ho_street),
      [join(d.ho_city, d.ho_postcode), d.ho_province].filter(Boolean).join(', '), d.ho_country || 'Papua New Guinea');
    return { name: d.trading_name || d.registered_name, address: lines.filter(Boolean).join('\n'), nature: d.main_activity };
  };

  U.toast = (msg, kind = 'ok', el) => {
    const box = el || U.$('#msg');
    if (!box) return alert(msg);
    box.innerHTML = `<div class="alert ${kind}">${U.esc(msg)}</div>`;
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  window.U = U;
})();
