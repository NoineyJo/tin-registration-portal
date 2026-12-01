// Turns a portal application into named values ("binds") the core-system queries can use.
export const idnorm = v => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const namekey = v => String(v ?? '').toLowerCase()
  .replace(/\b(limited|ltd|incorporated|inc|pty|the|and)\b/g, '').replace(/[^a-z0-9]/g, '');
const clean = v => (v === undefined || v === null) ? '' : String(v).trim();

export function bindsFor(app) {
  const d = app.data || {};
  const b = {
    ref: app.reference_no, app_type: app.app_type, email: clean(app.email), phone: clean(app.phone),
    mobile: clean(d.sms_mobile), tin: clean(app.tin),
    cert_name: clean(app.cert_name), cert_address: clean(app.cert_address), cert_nature: clean(app.cert_nature),
    cert_authority: clean(app.cert_authority), data_json: JSON.stringify(d),
  };
  if (app.app_type === 'individual') {
    Object.assign(b, {
      last_name: clean(d.last_name).toUpperCase(), first_name: clean(d.first_name).toUpperCase(),
      middle_name: clean(d.middle_name).toUpperCase(),
      full_name: [d.first_name, d.middle_name, d.last_name].map(clean).filter(Boolean).join(' ').toUpperCase(),
      dob: clean(d.dob), sex: clean(d.sex), nationality: clean(d.nationality),
      nid: idnorm(d.nid_no), passport: idnorm(d.passport_no), dl: idnorm(d.dl_no), birth_cert: idnorm(d.birth_cert_no),
      name_key: namekey([d.last_name, d.first_name].join(' ')),
    });
  } else {
    Object.assign(b, {
      registered_name: clean(d.registered_name).toUpperCase(), trading_name: clean(d.trading_name).toUpperCase(),
      extract_no: idnorm(d.extract_no), cert_reg_no: idnorm(d.cert_reg_no), entity_type: clean(d.entity_type),
      main_activity: clean(d.main_activity).toUpperCase(), name_key: namekey(d.registered_name),
    });
  }
  return b;
}

// Does the name held in the core system match the application? (used to confirm a typed-in TIN)
export function namesMatch(app, coreName) {
  const d = app.data || {};
  const core = namekey(coreName);
  if (!core) return false;
  if (app.app_type === 'individual') {
    const ln = namekey(d.last_name), fn = namekey(d.first_name);
    return !!ln && !!fn && core.includes(ln) && core.includes(fn);
  }
  const reg = namekey(d.registered_name), trade = namekey(d.trading_name);
  return (!!reg && (core === reg || core.includes(reg) || reg.includes(core))) || (!!trade && core === trade);
}
