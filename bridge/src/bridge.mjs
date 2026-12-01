#!/usr/bin/env node
// ---------------------------------------------------------------------------
//  IRC core tax bridge – runs on the ISOLATED SERVER inside the IRC network.
//
//  Daily cycle (IRC plan):
//   * all day   : every new portal application is checked for duplicates against
//                 the isolated server's copy of SIGTAS registrations
//   * evening   : approved applications are written to a batch file (outbox/) for
//                 the overnight SIGTAS upload; SIGTAS runs its checks and prints certificates
//   * next day  : the new SIGTAS extract is dropped into inbox/; the bridge loads it,
//                 matches yesterday's batch (TIN recorded in the portal, SMS sent to the
//                 taxpayer) and re-checks all open applications for duplicates
//  Only OUTBOUND HTTPS to the portal database is needed.
//
//  Usage:
//   node src/bridge.mjs                       run continuously (recommended, as a service)
//   node src/bridge.mjs --once                one pass of duplicate-check jobs
//   node src/bridge.mjs --export              write the batch file now
//   node src/bridge.mjs --load-extract FILE   load a SIGTAS extract now, then match and re-check
//   node src/bridge.mjs --reconcile           match pending applications against the current copy
//   node src/bridge.mjs --check               test the connections and exit
// ---------------------------------------------------------------------------
import { hostname } from 'node:os';
import { pathToFileURL } from 'node:url';
import { resolve, join, basename } from 'node:path';
import { readdirSync, statSync, mkdirSync, renameSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { bindsFor, namesMatch } from './normalize.mjs';
import { toCsv } from './csv.mjs';

export const VERSION = '1.1.0';
const log = (...a) => console.log(new Date().toISOString(), ...a);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// ----------------------------------------------------------------- portal db
export function supabaseRpc(url, key) {
  return async (fn, args = {}) => {
    let r;
    try {
      r = await fetch(`${url.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args), signal: AbortSignal.timeout(60000),
      });
    } catch (e) {
      throw new Error(`cannot reach the portal database at ${url} (${(e.cause && e.cause.code) || e.message}). ` +
        'Check the server has outbound HTTPS access (proxy: set NODE_USE_ENV_PROXY=1 and HTTPS_PROXY).');
    }
    const text = await r.text();
    if (!r.ok) throw new Error(`portal ${fn}: HTTP ${r.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  };
}

export async function createCore(coreCfg) {
  const t = coreCfg.type;
  if (t === 'mirror') return (await import('./core/mirror.mjs')).createMirrorCore(coreCfg);
  if (t === 'sql') return (await import('./core/sql.mjs')).createSqlCore(coreCfg);
  if (t === 'rest') return (await import('./core/rest.mjs')).createRestCore(coreCfg);
  if (t === 'mock') return (await import('./core/mock.mjs')).createMockCore(coreCfg);
  throw new Error(`Unknown core.type "${t}" (use mirror, sql, rest or mock)`);
}

// Columns of the batch file for the SIGTAS overnight upload.
// !! Replace with the layout in the SIGTAS batch-upload specification (ask IRC ICT).
//    Keep PORTAL_REF: if SIGTAS stores it and includes it in the daily extract,
//    matching is exact. Otherwise matching falls back to ID numbers + registration date.
export const DEFAULT_BATCH_COLUMNS = [
  ['PORTAL_REF', 'ref'], ['BATCH_NO', 'batch_no'], ['TAXPAYER_TYPE', a => a.app_type === 'individual' ? 'I' : 'N'],
  ['LAST_NAME', 'last_name'], ['FIRST_NAME', 'first_name'], ['MIDDLE_NAME', 'middle_name'], ['DATE_OF_BIRTH', 'dob'],
  ['SEX', 'sex'], ['NATIONALITY', 'nationality'], ['NID_NO', 'nid'], ['PASSPORT_NO', 'passport'], ['DL_NO', 'dl'],
  ['REGISTERED_NAME', 'registered_name'], ['TRADING_NAME', 'trading_name'], ['ENTITY_TYPE', 'entity_type'],
  ['IPA_EXTRACT_NO', 'extract_no'], ['INCORP_CERT_NO', 'cert_reg_no'],
  ['CERTIFICATE_NAME', 'cert_name'], ['REGISTERED_ADDRESS', a => (a.cert_address || '').replace(/\r?\n/g, ', ')],
  ['NATURE_OF_BUSINESS', 'cert_nature'], ['ISSUING_OFFICE', 'cert_authority'],
  ['EMAIL', 'email'], ['PHONE', 'phone'], ['MOBILE', 'mobile'],
  ['APPROVED_BY', 'approved_by'], ['APPROVED_DATE', a => (a.approved_at || '').slice(0, 10)],
];

// ----------------------------------------------------------------- bridge
export function createBridge({ rpc, core, cfg = {} }) {
  const batchCfg = cfg.batch || {};
  const strongLabels = (cfg.reconcile && cfg.reconcile.strongLabels) || core.strongLabels ||
    ['National ID', 'Passport', "Driver's licence", 'Company extract no.', 'Certificate of incorporation no.'];

  async function handle(job) {
    const app = job.application;
    const b = bindsFor(app);
    if (job.kind === 'duplicate_check') {
      const matches = await core.findMatches(app.app_type, b);
      return { ok: true, result: { matches, checked_by: core.name, copy_loaded: core.lastLoad ? core.lastLoad() : null } };
    }
    if (job.kind === 'register') {
      const prior = await core.lookupByReference(app.app_type, b);
      if (prior && prior.tin) return { ok: true, result: { tin: String(prior.tin), core_ref: prior.core_ref ?? null, recovered: true } };
      const matches = await core.findMatches(app.app_type, b);
      if (matches.length) return { ok: false, result: { matches }, error: `Not registered: ${matches.length} possible duplicate(s) (TIN ${matches.map(m => m.tin).join(', ')})` };
      if (!core.canRegister(app.app_type)) return { ok: false, error: 'Direct registration is not available with this setup. Use tin_source = batch.' };
      const r = await core.register(app.app_type, b);
      if (!r || !r.tin) return { ok: false, error: 'The core tax system did not return a TIN' };
      return { ok: true, result: { tin: String(r.tin), core_ref: r.core_ref ?? null, certificate_no: r.certificate_no ?? null } };
    }
    if (job.kind === 'confirm_tin') {
      const t = await core.lookupTin(app.tin);
      if (!t) return { ok: true, result: { outcome: 'not_found' } };
      return { ok: true, result: { outcome: namesMatch(app, t.name) ? 'confirmed' : 'mismatch', core_name: t.name } };
    }
    return { ok: false, error: `Unknown job kind ${job.kind}` };
  }

  async function heartbeat(extra = {}) {
    await rpc('bridge_heartbeat', { p_info: { version: VERSION, core: core.name, host: hostname(),
      copy_loaded: core.lastLoad ? core.lastLoad() : null, ...extra } });
  }

  async function runJobs() {
    const summary = { processed: 0, ok: 0, failed: 0 };
    for (;;) {
      const jobs = (await rpc('claim_core_jobs', { p_limit: cfg.batchSize || 25 })) || [];
      if (!jobs.length) break;
      for (const job of jobs) {
        let res;
        try { res = await handle(job); }
        catch (e) { res = { ok: false, error: String(e && e.message || e), retry: job.kind !== 'register' }; }
        await rpc('complete_core_job', { p_job_id: job.job_id, p_ok: res.ok, p_result: res.result ?? null,
          p_error: res.error ?? null, p_retry: !!res.retry });
        summary.processed++; res.ok ? summary.ok++ : summary.failed++;
        if (!res.ok) log(`${job.kind} ${job.application.reference_no}: FAILED – ${res.error}`);
      }
      if (jobs.length < (cfg.batchSize || 25)) break;
    }
    return summary;
  }

  // Evening: write approved registrations to a batch file for the SIGTAS overnight upload
  async function exportBatch() {
    const outDir = resolve(batchCfg.outbox || './outbox');
    mkdirSync(outDir, { recursive: true });
    const r = await rpc('claim_batch_export');
    if (!r || !r.batch) { log('Batch export: no approved applications waiting.'); return { rows: 0 }; }
    const cols = batchCfg.columns || DEFAULT_BATCH_COLUMNS;
    const rows = [cols.map(c => c[0])];
    for (const app of r.applications) {
      const v = { ...bindsFor(app), approved_by: app.approved_by, approved_at: app.approved_at, batch_no: r.batch.batch_no };
      rows.push(cols.map(([, f]) => typeof f === 'function' ? f({ ...app, ...v }) : (v[f] ?? '')));
    }
    const name = `${batchCfg.filePrefix || 'IRC_TIN_PORTAL_'}${r.batch.batch_no}.csv`;
    const tmp = join(outDir, '.' + name + '.tmp');
    writeFileSync(tmp, toCsv(rows, batchCfg.delimiter || ','));
    renameSync(tmp, join(outDir, name));
    await rpc('confirm_batch_export', { p_batch_id: r.batch.id, p_file_name: name });
    log(`Batch export: ${r.applications.length} registration(s) written to ${join(outDir, name)}`);
    return { rows: r.applications.length, file: join(outDir, name), batch_no: r.batch.batch_no };
  }

  // Next day: find each sent application in the latest SIGTAS copy
  async function reconcile(extractDate = today()) {
    const pending = (await rpc('pending_reconciliation')) || [];
    const out = { pending: pending.length, issued: 0, waiting: 0, conflict: 0 };
    for (const app of pending) {
      const b = bindsFor(app);
      const sentOn = String(app.batch_exported_at || '').slice(0, 10);
      let hit = await core.lookupByReference(app.app_type, b), how = 'Portal reference';
      if (!hit || !hit.tin) {
        // fall back to an ID-number match on a record registered on/after the batch date
        const ms = (await core.findMatches(app.app_type, b)).filter(m =>
          strongLabels.some(l => String(m.matched_on).includes(l)) && m.reg_date && m.reg_date >= sentOn);
        hit = ms.length === 1 ? ms[0] : null; how = hit ? hit.matched_on : null;
      }
      const res = await rpc('record_sigtas_result', { p_app_id: app.id, p_found: !!(hit && hit.tin), p_tin: hit ? String(hit.tin) : null,
        p_certificate_no: hit ? (hit.certificate_no || null) : null, p_core_ref: hit ? (hit.core_ref || null) : null,
        p_match: how, p_extract_date: extractDate });
      out[res] = (out[res] || 0) + 1;
    }
    log(`Matching: ${JSON.stringify(out)}`);
    return out;
  }

  // Next day: load the new SIGTAS extract, match yesterday's batch, re-check open applications
  async function loadExtract(file, opts = {}) {
    if (!core.loadExtract) throw new Error(`core.type "${core.name}" does not load files – load the extract with your own ETL, then run --reconcile`);
    const m = basename(file).match(/(20\d{2})-?(\d{2})-?(\d{2})/);
    const extractDate = opts.extractDate || (m ? `${m[1]}-${m[2]}-${m[3]}` : today());
    const { rows } = await core.loadExtract(file, { extractDate, force: !!opts.force, minRatio: cfg.extractMinRatio ?? 0.5 });
    log(`Extract ${basename(file)} loaded: ${rows} taxpayer records (extract date ${extractDate})`);
    await heartbeat({ last_extract: { file: basename(file), rows, extract_date: extractDate } });
    const matched = await reconcile(extractDate);
    const requeued = await rpc('requeue_open_duplicate_checks');
    const jobs = await runJobs();
    log(`Re-checked ${requeued} open application(s) against the new copy: ${JSON.stringify(jobs)}`);
    return { rows, matched, requeued, jobs };
  }

  // Watch the inbox folder for new extract files
  async function processInbox() {
    const inbox = resolve((cfg.extract && cfg.extract.inbox) || './inbox');
    if (!existsSync(inbox)) return;
    const pattern = new RegExp((cfg.extract && cfg.extract.filePattern) || '\\.csv$', 'i');
    const files = readdirSync(inbox).filter(f => pattern.test(f) && statSync(join(inbox, f)).isFile())
      .sort((a, b) => statSync(join(inbox, a)).mtimeMs - statSync(join(inbox, b)).mtimeMs);
    for (const f of files) {
      const full = join(inbox, f);
      if (Date.now() - statSync(full).mtimeMs < 60000) continue;     // still being copied
      let dest = 'processed';
      try { await loadExtract(full); }
      catch (e) { dest = 'failed'; log(`Extract ${f} FAILED: ${e.message}`); }
      mkdirSync(join(inbox, dest), { recursive: true });
      renameSync(full, join(inbox, dest, `${today()}_${f}`));
    }
  }

  // Export once a day at batch.exportAt (server local time, "HH:MM")
  const stateFile = resolve(cfg.stateFile || './data/bridge-state.json');
  async function maybeExport(now = new Date()) {
    if (!batchCfg.exportAt) return;
    const [h, mi] = batchCfg.exportAt.split(':').map(Number);
    let st = {}; try { st = JSON.parse(readFileSync(stateFile, 'utf8')); } catch {}
    const d = today();
    if (st.lastExport === d || now.getHours() * 60 + now.getMinutes() < h * 60 + mi) return;
    await exportBatch();
    mkdirSync(resolve(stateFile, '..'), { recursive: true });
    writeFileSync(stateFile, JSON.stringify({ ...st, lastExport: d }));
  }

  async function tick() {
    await heartbeat();
    await processInbox();
    const jobs = await runJobs();
    if (jobs.processed) log(`duplicate checks: ${JSON.stringify(jobs)}`);
    await maybeExport();
  }

  return { handle, runJobs, exportBatch, reconcile, loadExtract, processInbox, maybeExport, tick, heartbeat };
}

// ----------------------------------------------------------------- CLI
async function main() {
  const argv = process.argv.slice(2);
  const cfgPath = resolve(process.env.BRIDGE_CONFIG || './config.mjs');
  const cfg = (await import(pathToFileURL(cfgPath).href)).default;
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (see .env.example)');
  const rpc = supabaseRpc(url, key);
  const core = await createCore(cfg.core);
  const bridge = createBridge({ rpc, core, cfg });
  const arg = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };

  try {
    if (argv.includes('--check')) {
      await bridge.heartbeat({ check: true });
      log('Portal database: OK');
      const m = await core.findMatches('individual', bindsFor({ app_type: 'individual', reference_no: 'CHECK', data: { last_name: 'TEST', first_name: 'CONNECTION', nid_no: 'X0000000' } }));
      log(`Taxpayer copy (${core.name}): OK – ${core.lastLoad ? JSON.stringify(core.lastLoad()) : 'test query returned ' + m.length + ' row(s)'}`);
      return;
    }
    if (argv.includes('--export')) { await bridge.exportBatch(); return; }
    if (argv.includes('--load-extract')) { await bridge.loadExtract(resolve(arg('--load-extract')), { force: argv.includes('--force') }); return; }
    if (argv.includes('--reconcile')) { await bridge.reconcile(); return; }
    if (argv.includes('--once')) { await bridge.heartbeat(); log(JSON.stringify(await bridge.runJobs())); return; }

    const every = (cfg.pollSeconds || 15) * 1000;
    log(`IRC core tax bridge ${VERSION} started – copy: ${core.name}, polling every ${every / 1000}s, batch export at ${(cfg.batch || {}).exportAt || '(manual)'}`);
    let stop = false;
    for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { stop = true; log('stopping…'); });
    while (!stop) {
      try { await bridge.tick(); } catch (e) { log('ERROR', e.message); }
      for (let t = 0; t < every && !stop; t += 500) await new Promise(r => setTimeout(r, 500));
    }
  } finally { await core.close(); }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch(e => { log('FATAL', e.message); process.exit(1); });
}
