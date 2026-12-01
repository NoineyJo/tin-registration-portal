// ---------------------------------------------------------------------------
//  Data access layer. Two interchangeable back-ends with the same methods:
//   * SupabaseBackend – remote Postgres database + storage (real use)
//   * DemoBackend     – browser localStorage (demo / offline testing)
// ---------------------------------------------------------------------------
(function () {
  const C = window.TIN_CONFIG || {};

  // ============================ SUPABASE ===================================
  function SupabaseBackend() {
    const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
    const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
    const safe = n => n.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80);
    return {
      mode: 'supabase',
      async submitApplication(type, data) { return ok(await sb.rpc('submit_application', { p_type: type, p_data: data })); },
      async uploadDocument(app, file, docType) {
        const path = `${app.id}/${docType}-${Date.now()}-${safe(file.name)}`;
        ok(await sb.storage.from('poi-documents').upload(path, file, { contentType: file.type, upsert: false }));
        ok(await sb.rpc('attach_document', { p_app_id: app.id, p_reference: app.reference_no, p_path: path,
          p_doc_type: docType, p_file_name: file.name, p_mime: file.type, p_size: file.size }));
      },
      async getStatus(ref, email) { return (ok(await sb.rpc('get_application_status', { p_reference: ref, p_email: email })) || [])[0] || null; },
      async verifyCertificate(no) { return (ok(await sb.rpc('verify_certificate', { p_certificate_no: no })) || [])[0] || null; },

      // ---- officers ----
      async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); return this.currentOfficer(); },
      async signOut() { await sb.auth.signOut(); },
      async currentOfficer() {
        const { data } = await sb.auth.getUser();
        if (!data || !data.user) return null;
        const rows = ok(await sb.from('officers').select('*').eq('user_id', data.user.id).eq('active', true));
        if (!rows.length) { await sb.auth.signOut(); throw new Error('This account is not registered as an active IRC officer.'); }
        return { ...rows[0], id: data.user.id, email: data.user.email };
      },
      async listApplications() {
        return ok(await sb.from('applications')
          .select('id,reference_no,app_type,applicant_name,email,status,submitted_at,updated_at,tin,certificate_no,reason')
          .order('submitted_at', { ascending: false }).limit(1000));
      },
      async getApplication(id) {
        const app = ok(await sb.from('applications').select('*').eq('id', id).single());
        const [docs, audit, officers, sms] = await Promise.all([
          sb.from('application_documents').select('*').eq('application_id', id).order('uploaded_at'),
          sb.from('audit_log').select('*').eq('application_id', id).order('at'),
          sb.from('officers').select('user_id,full_name'),
          sb.from('notifications').select('*').eq('application_id', id).order('created_at'),
        ]);
        const names = Object.fromEntries((officers.data || []).map(o => [o.user_id, o.full_name]));
        const [pdup, batch] = await Promise.all([
          sb.rpc('portal_duplicates', { p_id: id }),
          app.batch_id ? sb.from('registration_batches').select('batch_no,exported_at').eq('id', app.batch_id).single() : Promise.resolve({ data: null }),
        ]);
        return { ...app, documents: ok(docs), audit: ok(audit), notifications: sms.error ? [] : sms.data,
          portal_duplicates: pdup.error ? [] : pdup.data, batch: batch.data,
          verified_by_name: names[app.verified_by], issued_by_name: names[app.issued_by] };
      },
      async documentUrl(doc) { return ok(await sb.storage.from('poi-documents').createSignedUrl(doc.storage_path, 300)).signedUrl; },
      async setStatus(id, status, { note, message, checklist } = {}) {
        ok(await sb.rpc('set_application_status', { p_id: id, p_status: status, p_internal_note: note || null,
          p_applicant_message: message || null, p_checklist: checklist || null }));
      },
      async issueTin(id, cert) {
        return ok(await sb.rpc('issue_tin', { p_id: id, p_name: cert.name, p_address: cert.address,
          p_nature: cert.nature, p_authority: cert.authority, p_tin: cert.tin || null, p_override_reason: cert.override || null }));
      },
      async integrationStatus() { return ok(await sb.rpc('integration_status')); },
      async requestCoreCheck(id) { ok(await sb.rpc('request_core_check', { p_id: id })); },
      async returnFromBatch(id, reason) { ok(await sb.rpc('return_from_batch', { p_id: id, p_reason: reason })); },
      async logPrint(id) { await sb.rpc('log_certificate_print', { p_id: id }); },
      async resendSms(notificationId, recipient) { ok(await sb.rpc('resend_sms', { p_notification_id: notificationId, p_recipient: recipient || null })); },
    };
  }

  // ============================== DEMO =====================================
  function DemoBackend() {
    const KEY = 'tinportal_demo_v1';
    const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
    const fresh = () => ({ apps: [], docs: [], audit: [], sms: [], seq: { ref: 0, tinI: 100000000, tinN: 500000000, cert: 130000000 } });
    let db = load() || fresh();
    db.sms = db.sms || [];
    // Simulates the database trigger + sender: messages are logged, NOT really sent in demo mode.
    // same rules as portal_duplicates() in the database
    const idn = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const nk = v => String(v || '').toLowerCase().replace(/\b(limited|ltd|incorporated|inc|pty|the|and)\b/g, '').replace(/[^a-z0-9]/g, '');
    const portalDups = a => db.apps.filter(o => o.id !== a.id && o.app_type === a.app_type).map(o => {
      const x = a.data, y = o.data, m = [];
      const eq = (k, l, f = idn) => { if (f(x[k]) && f(x[k]) === f(y[k])) m.push(l); };
      if (a.app_type === 'individual') {
        eq('nid_no', 'National ID'); eq('passport_no', 'Passport'); eq('dl_no', "Driver's licence");
        if (x.dob && x.dob === y.dob && nk(x.last_name) === nk(y.last_name) && nk(x.first_name) === nk(y.first_name)) m.push('Name + date of birth');
      } else { eq('extract_no', 'Company extract no.'); eq('cert_reg_no', 'Certificate of incorporation no.'); eq('registered_name', 'Registered name', nk); }
      return m.length ? { id: o.id, reference_no: o.reference_no, applicant_name: o.applicant_name, status: o.status, tin: o.tin, matched_on: m.join(', ') } : null;
    }).filter(Boolean);
    const queueSms = app => {
      const base = (window.U && U.url('')) ? U.url('').replace(/\/$/, '') : '';
      const n = window.SMS.build(app, base);
      db.sms.push({ id: uuid(), application_id: app.id, ...n, status: n.status === 'queued' ? 'sent' : 'skipped',
        provider: n.status === 'queued' ? 'demo (not actually sent)' : null, attempts: n.status === 'queued' ? 1 : 0,
        created_at: now(), sent_at: n.status === 'queued' ? now() : null });
    };
    const save = () => localStorage.setItem(KEY, JSON.stringify(db));
    const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2));
    const now = () => new Date().toISOString();
    const me = () => { try { return JSON.parse(sessionStorage.getItem(KEY + '_officer')); } catch { return null; } };
    const need = () => { const o = me(); if (!o) throw new Error('Not signed in'); return o; };
    const audit = (app_id, action, detail, actor) => db.audit.push({ id: db.audit.length + 1, application_id: app_id,
      actor: actor ? actor.id : null, actor_name: actor ? actor.full_name : 'Applicant (online)', action, detail, at: now() });
    const delay = v => new Promise(r => setTimeout(() => r(v), 150));
    const T = {
      submitted: ['under_review', 'rejected'], under_review: ['info_requested', 'verified', 'rejected'],
      info_requested: ['under_review', 'rejected'], verified: ['under_review'], rejected: ['under_review'], issued: [],
    };
    return {
      mode: 'demo',
      async submitApplication(type, data) {
        if (!data.declaration) throw new Error('The declaration must be accepted');
        const S = window.TIN_FORMS[type].summary(data);
        const ref = `TIN${type === 'individual' ? 2 : 1}-${new Date().getFullYear()}-${String(++db.seq.ref).padStart(6, '0')}`;
        const app = { id: uuid(), reference_no: ref, app_type: type, reason: data.reason, applicant_name: S.name,
          email: (S.email || '').toLowerCase(), phone: data.phone1 || data.main_contact_phone1, data, status: 'submitted',
          poi_checklist: {}, internal_notes: '', applicant_message: '', submitted_at: now(), updated_at: now() };
        db.apps.push(app); audit(app.id, 'submitted', { reference_no: ref }); queueSms(app); save();
        return delay({ id: app.id, reference_no: ref });
      },
      async uploadDocument(app, file, docType) {
        // store small files inline so the officer can open them in demo mode
        let dataUrl = null;
        if (file.size <= 400 * 1024) dataUrl = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
        db.docs.push({ id: uuid(), application_id: app.id, doc_type: docType, storage_path: `${app.id}/${file.name}`,
          file_name: file.name, mime_type: file.type, size_bytes: file.size, uploaded_at: now(), dataUrl });
        try { save(); } catch { db.docs[db.docs.length - 1].dataUrl = null; save(); }
      },
      async getStatus(ref, email) {
        const a = db.apps.find(x => x.reference_no.toUpperCase() === ref.trim().toUpperCase() && x.email === email.trim().toLowerCase());
        if (!a) return delay(null);
        return delay({ reference_no: a.reference_no, app_type: a.app_type, applicant_name: a.applicant_name, status: a.status,
          submitted_at: a.submitted_at, updated_at: a.updated_at, tin: a.status === 'issued' ? a.tin : null,
          certificate_no: a.status === 'issued' ? a.certificate_no : null,
          applicant_message: ['info_requested', 'rejected', 'issued'].includes(a.status) ? a.applicant_message : null });
      },
      async verifyCertificate(no) {
        const a = db.apps.find(x => x.certificate_no === String(no).trim() && x.status === 'issued');
        return delay(a ? { certificate_no: a.certificate_no, tin: a.tin, name: a.cert_name, issued_at: a.issued_at, authority: a.cert_authority } : null);
      },
      async signIn(email, password) {
        if (password !== 'demo1234') throw new Error('Demo password is demo1234');
        const e = email.toLowerCase();
        const role = e.startsWith('admin') ? 'admin' : e.startsWith('super') ? 'supervisor' : 'officer';
        const name = e.split('@')[0].replace(/[._]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
        const o = { id: 'demo-' + e, user_id: 'demo-' + e, email: e, full_name: name, role, office: 'IRC HEAD OFFICE' };
        sessionStorage.setItem(KEY + '_officer', JSON.stringify(o));
        return o;
      },
      async signOut() { sessionStorage.removeItem(KEY + '_officer'); },
      async currentOfficer() { return me(); },
      async listApplications() { need(); return delay([...db.apps].sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))); },
      async getApplication(id) {
        need(); const a = db.apps.find(x => x.id === id); if (!a) throw new Error('Application not found');
        return delay({ ...a, documents: db.docs.filter(d => d.application_id === id), audit: db.audit.filter(x => x.application_id === id),
          verified_by_name: a.verified_by_name, issued_by_name: a.issued_by_name,
          notifications: db.sms.filter(x => x.application_id === id), portal_duplicates: portalDups(a), core_dup_status: 'pending' });
      },
      async resendSms(nid, recipient) {
        const o = need(); const n = db.sms.find(x => x.id === nid);
        const to = window.SMS.normalize(recipient || n.recipient);
        if (!to) throw new Error('Enter a valid mobile number');
        db.sms.push({ ...n, id: uuid(), recipient: to, status: 'sent', error: null, provider: 'demo (not actually sent)', attempts: 1, created_at: now(), sent_at: now() });
        audit(n.application_id, 'sms_resent', { to }, o); save();
      },
      async documentUrl(doc) { if (!doc.dataUrl) throw new Error('In demo mode only files under 400 KB can be opened.'); return doc.dataUrl; },
      async setStatus(id, status, { note, message, checklist } = {}) {
        const o = need(); const a = db.apps.find(x => x.id === id);
        if (a.status === 'issued') throw new Error('Issued applications cannot be changed');
        if (status !== a.status && !T[a.status].includes(status)) throw new Error(`Cannot move application from ${a.status} to ${status}`);
        if (a.status === 'rejected' && status === 'under_review' && o.role === 'officer') throw new Error('Only a supervisor can re-open a rejected application');
        if (['info_requested', 'rejected'].includes(status) && status !== a.status && !message) throw new Error('A message to the applicant is required');
        const from = a.status;
        Object.assign(a, { status, updated_at: now() });
        if (checklist) a.poi_checklist = checklist;
        if (note) a.internal_notes = note;
        if (message) a.applicant_message = message;
        if (status === 'verified' && from !== 'verified') { a.verified_by = o.id; a.verified_by_name = o.full_name; a.verified_at = now(); }
        if (status === 'under_review') { a.verified_by = null; a.verified_by_name = null; a.verified_at = null; }
        audit(id, status === from ? 'notes_saved' : 'status:' + status, { from, to: status, note, message }, o);
        if (status !== from) queueSms(a);
        save();
      },
      async integrationStatus() { need(); return { tin_source: 'local', demo: true, bridge_last_seen: null }; },
      async requestCoreCheck() { throw new Error('Demo mode: there is no SIGTAS link. Duplicate checks against SIGTAS run once the core tax bridge is installed.'); },
      async returnFromBatch() { throw new Error('Not available in demo mode'); },
      async issueTin(id, cert) {
        const o = need(); const a = db.apps.find(x => x.id === id);
        if (!cert.override && portalDups(a).some(d => d.status === 'issued' || d.status === 'issuing'))
          throw new Error('Another application for the same person / entity already has a TIN in this portal. Review the duplicates, or give an override reason.');
        if (!['supervisor', 'admin'].includes(o.role)) throw new Error('Only a supervisor can issue a TIN');
        if (a.status !== 'verified') throw new Error('Application must be verified before a TIN is issued');
        if (a.verified_by === o.id && o.role !== 'admin') throw new Error('The officer who verified the application cannot also issue the TIN');
        a.tin = a.tin || String(a.app_type === 'individual' ? ++db.seq.tinI : ++db.seq.tinN);
        a.certificate_no = String(++db.seq.cert);
        Object.assign(a, { status: 'issued', cert_name: cert.name.trim().toUpperCase(), cert_address: cert.address.trim(),
          cert_nature: (cert.nature || '').trim().toUpperCase(), cert_authority: (cert.authority || 'IRC HEAD OFFICE').trim().toUpperCase(),
          issued_by: o.id, issued_by_name: o.full_name, issued_at: now(), updated_at: now(),
          applicant_message: (a.applicant_message ? a.applicant_message + '\n' : '') + `Your TIN has been issued. Collect your certificate from ${cert.authority || 'IRC HEAD OFFICE'} or check your e-mail.` });
        audit(id, 'tin_issued', { tin: a.tin, certificate_no: a.certificate_no }, o); queueSms(a); save();
        return { tin: a.tin, certificate_no: a.certificate_no };
      },
      async logPrint(id) { const o = need(); audit(id, 'certificate_printed', null, o); save(); },
      resetDemo() { db = fresh(); save(); },
    };
  }

  window.API = (!C.SUPABASE_URL) ? DemoBackend() : SupabaseBackend();
})();
