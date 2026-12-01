// Mock core system: a JSON file of taxpayers. Lets IRC test the whole link
// (duplicate checks, registration, TIN confirmation) before SIGTAS is connected.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

export async function createMockCore(cfg) {
  const file = cfg.file || './mock-core-taxpayers.json';
  const load = () => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { next_individual: 100900001, next_enterprise: 500900001, taxpayers: [] };
  const save = db => writeFileSync(file, JSON.stringify(db, null, 2));
  const RULES = {
    individual: [['National ID', 'nid'], ['Passport', 'passport'], ["Driver's licence", 'dl']],
    non_individual: [['Company extract no.', 'extract_no'], ['Certificate of incorporation no.', 'cert_reg_no'], ['Registered name', 'name_key']],
  };
  return {
    name: 'mock',
    async findMatches(appType, b) {
      const out = [];
      for (const t of load().taxpayers.filter(t => t.app_type === appType)) {
        const on = RULES[appType].filter(([, k]) => b[k] && t[k] === b[k]).map(([l]) => l);
        if (appType === 'individual' && b.dob && t.dob === b.dob && t.name_key === b.name_key) on.push('Name + date of birth');
        if (on.length) out.push({ tin: t.tin, name: t.name, matched_on: on.join(', ') });
      }
      return out;
    },
    async lookupByReference(appType, b) { const t = load().taxpayers.find(x => x.ref === b.ref); return t ? { tin: t.tin, core_ref: t.core_ref } : null; },
    canRegister: () => true,
    async register(appType, b) {
      const db = load();
      const tin = String(appType === 'individual' ? db.next_individual++ : db.next_enterprise++);
      const name = appType === 'individual' ? b.full_name : b.registered_name;
      db.taxpayers.push({ tin, core_ref: 'MOCK-' + tin, ref: b.ref, app_type: appType, name, name_key: b.name_key, dob: b.dob,
        nid: b.nid, passport: b.passport, dl: b.dl, extract_no: b.extract_no, cert_reg_no: b.cert_reg_no });
      save(db);
      return { tin, core_ref: 'MOCK-' + tin };
    },
    async lookupTin(tin) { const t = load().taxpayers.find(x => x.tin === tin); return t ? { tin: t.tin, name: t.name, core_ref: t.core_ref } : null; },
    close() {},
  };
}
