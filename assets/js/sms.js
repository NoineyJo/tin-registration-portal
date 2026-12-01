// SMS helpers shared by the forms and demo mode.
// The real messages are produced in the database (supabase/sms_notifications.sql);
// keep DEFAULT_TEMPLATES in step with the sms_settings rows there.
window.SMS = (function () {
  const DEFAULT_TEMPLATES = {
    submitted: 'IRC PNG: We received your TIN application {ref}. Track it at {status_url}',
    under_review: 'IRC PNG: Your TIN application {ref} is now being reviewed by an IRC officer.',
    info_requested: 'IRC PNG: More information is needed for TIN application {ref}. See {status_url}',
    verified: 'IRC PNG: Your TIN application {ref} has been verified and is awaiting final approval.',
    rejected: 'IRC PNG: TIN application {ref} was not approved. Reason: {status_url}',
    issued: 'IRC PNG: Your TIN is {tin} (certificate {cert}). Collect your certificate from {authority} or check your e-mail.',
  };
  // Same rules as normalize_png_mobile() in the database
  function normalize(p) {
    if (!p) return null;
    let d = String(p).replace(/[^0-9+]/g, '').replace(/^00/, '+');
    if (/^[0-9]{8}$/.test(d)) return '+675' + d;
    if (/^675[0-9]{8}$/.test(d)) return '+' + d;
    if (/^\+675[0-9]{8}$/.test(d)) return d;
    if (/^\+675/.test(d)) return null;
    if (/^\+[1-9][0-9]{7,14}$/.test(d)) return d;
    return null;
  }
  function render(t, a, base) {
    return t.replaceAll('{ref}', a.reference_no).replaceAll('{tin}', a.tin || '').replaceAll('{cert}', a.certificate_no || '')
      .replaceAll('{authority}', a.cert_authority || 'IRC HEAD OFFICE')
      .replaceAll('{name}', ((a.data && a.data.first_name) || a.applicant_name || '').slice(0, 30))
      .replaceAll('{status_url}', (base || '') + '/status.html');
  }
  // Build the notification the database trigger would create
  function build(app, base) {
    const d = app.data || {};
    const opt = d.sms_opt_in === true || d.sms_opt_in === 'true';
    const raw = d.sms_mobile || app.phone;
    const to = normalize(raw);
    return {
      event: app.status, recipient: to, body: render(DEFAULT_TEMPLATES[app.status], app, base),
      status: opt && to ? 'queued' : 'skipped',
      error: !opt ? 'Applicant did not opt in to SMS updates' : !to ? `No valid mobile number (${raw || 'none given'})` : null,
    };
  }
  return { DEFAULT_TEMPLATES, normalize, render, build };
})();
