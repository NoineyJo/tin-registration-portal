// "Mirror" core: the isolated server's copy of SIGTAS registrations.
// Each day's SIGTAS extract (CSV) is loaded into a local SQLite database (built into Node),
// replacing the previous copy. Duplicate checks and next-day matching run against it.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, basename } from 'node:path';
import { readCsv, normDate } from '../csv.mjs';
import { idnorm, namekey } from '../normalize.mjs';

const COLS = ['tin', 'taxpayer_type', 'name', 'last_name', 'first_name', 'dob', 'nid', 'passport', 'dl',
  'extract_no', 'cert_reg_no', 'trading_name', 'name_key', 'trading_key', 'portal_ref', 'certificate_no', 'reg_date', 'status'];

export async function createMirrorCore(cfg) {
  const file = cfg.file || './data/sigtas-mirror.db';
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    create table if not exists taxpayers (${COLS.map(c => c + ' text').join(', ')});
    create table if not exists extract_loads (id integer primary key, file text, extract_date text, rows integer,
                                              loaded_at text default (datetime('now')));`);
  const ensureIndexes = t => {
    for (const c of ['tin', 'nid', 'passport', 'dl', 'extract_no', 'cert_reg_no', 'name_key', 'trading_key', 'portal_ref'])
      db.exec(`create index if not exists ${t}_${c} on ${t}(${c})`);
  };
  ensureIndexes('taxpayers');

  const map = { tin: 'TIN', taxpayer_type: 'TAXPAYER_TYPE', name: 'TAXPAYER_NAME', last_name: 'LAST_NAME', first_name: 'FIRST_NAME',
    dob: 'DATE_OF_BIRTH', nid: 'NID_NO', passport: 'PASSPORT_NO', dl: 'DL_NO', extract_no: 'IPA_EXTRACT_NO',
    cert_reg_no: 'INCORP_CERT_NO', trading_name: 'TRADING_NAME', portal_ref: 'PORTAL_REF', certificate_no: 'CERTIFICATE_NO',
    reg_date: 'REGISTRATION_DATE', status: 'STATUS', ...((cfg.extract || {}).columns || {}) };
  const individualTypes = ((cfg.extract || {}).individualTypes || ['I', 'IND', 'INDIVIDUAL', 'P', 'PERSON']).map(s => s.toUpperCase());
  const STRONG_IND = [['National ID', 'nid'], ['Passport', 'passport'], ["Driver's licence", 'dl']];
  const STRONG_ENT = [['Company extract no.', 'extract_no'], ['Certificate of incorporation no.', 'cert_reg_no']];

  function rowsFor(where, params) {
    return db.prepare(`select tin, name, status, reg_date, certificate_no, portal_ref from taxpayers where ${where}`).all(...params);
  }

  return {
    name: 'mirror',
    strongLabels: [...STRONG_IND, ...STRONG_ENT].map(x => x[0]),

    async loadExtract(path, { extractDate, minRatio = 0.5, force = false } = {}) {
      const delim = (cfg.extract || {}).delimiter || ',';
      let header = null, idx = {}, n = 0;
      db.exec('drop table if exists taxpayers_new');
      db.exec(`create table taxpayers_new (${COLS.map(c => c + ' text').join(', ')})`);
      const ins = db.prepare(`insert into taxpayers_new (${COLS.join(',')}) values (${COLS.map(() => '?').join(',')})`);
      db.exec('begin');
      try {
        for await (const r of readCsv(path, delim)) {
          if (!header) {
            header = r.map(h => h.trim().toUpperCase());
            for (const [k, h] of Object.entries(map)) idx[k] = header.indexOf(String(h).toUpperCase());
            if (idx.tin < 0) throw new Error(`Extract has no "${map.tin}" column. Columns found: ${header.join(', ')}`);
            continue;
          }
          const g = k => (idx[k] >= 0 ? (r[idx[k]] ?? '').trim() : '');
          const tin = g('tin').replace(/\s/g, '');
          if (!tin) continue;
          const t = g('taxpayer_type').toUpperCase();
          const ln = g('last_name'), fn = g('first_name');
          const isInd = individualTypes.includes(t) || (!t && !!(ln || fn));
          const name = g('name') || [fn, ln].filter(Boolean).join(' ');
          ins.run(tin, isInd ? 'individual' : 'non_individual', name.toUpperCase(), ln.toUpperCase(), fn.toUpperCase(),
            normDate(g('dob')), idnorm(g('nid')), idnorm(g('passport')), idnorm(g('dl')), idnorm(g('extract_no')),
            idnorm(g('cert_reg_no')), g('trading_name').toUpperCase(),
            isInd ? namekey(`${ln} ${fn}`) : namekey(name), namekey(g('trading_name')),
            g('portal_ref').toUpperCase(), g('certificate_no'), normDate(g('reg_date')), g('status'));
          n++;
        }
        const prev = db.prepare('select count(*) c from taxpayers').get().c;
        if (!force && prev > 100 && n < prev * minRatio)
          throw new Error(`Extract has ${n} rows but the current copy has ${prev}. It looks incomplete – not loaded (use --force to override).`);
        db.exec('drop table taxpayers; alter table taxpayers_new rename to taxpayers');
        ensureIndexes('taxpayers');
        db.prepare('insert into extract_loads (file, extract_date, rows) values (?,?,?)').run(basename(path), extractDate, n);
        db.exec('commit');
      } catch (e) { db.exec('rollback'); throw e; }
      return { rows: n };
    },

    lastLoad() { return db.prepare('select file, extract_date, rows, loaded_at from extract_loads order by id desc limit 1').get() || null; },

    async findMatches(appType, b) {
      const found = new Map();
      const add = (label, rows) => rows.forEach(r => {
        const m = found.get(r.tin) || { ...r, matched_on: [] };
        if (!m.matched_on.includes(label)) m.matched_on.push(label);
        found.set(r.tin, m);
      });
      if (appType === 'individual') {
        for (const [label, k] of STRONG_IND) if (b[k]) add(label, rowsFor(`${k} = ? and taxpayer_type = 'individual'`, [b[k]]));
        if (b.name_key && b.dob) add('Name + date of birth', rowsFor(`name_key = ? and dob = ? and taxpayer_type = 'individual'`, [b.name_key, b.dob]));
      } else {
        for (const [label, k] of STRONG_ENT) if (b[k]) add(label, rowsFor(`${k} = ? and taxpayer_type = 'non_individual'`, [b[k]]));
        if (b.name_key) add('Registered name', rowsFor(`(name_key = ? or trading_key = ?) and taxpayer_type = 'non_individual'`, [b.name_key, b.name_key]));
      }
      return [...found.values()].map(m => ({ ...m, matched_on: m.matched_on.join(', ') }));
    },

    async lookupByReference(appType, b) {
      if (!b.ref) return null;
      const r = db.prepare('select tin, certificate_no, reg_date from taxpayers where portal_ref = ?').get(String(b.ref).toUpperCase());
      return r ? { tin: r.tin, certificate_no: r.certificate_no || null, core_ref: null } : null;
    },
    canRegister: () => false,
    async lookupTin(tin) { const r = db.prepare('select tin, name from taxpayers where tin = ?').get(tin); return r || null; },
    close() { db.close(); },
  };
}
