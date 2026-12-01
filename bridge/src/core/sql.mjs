// SQL adapter: talks directly to the core tax database.
// Dialects: oracle (npm oracledb), mssql (npm mssql), postgres (npm pg), sqlite (built into Node – tests only).
// Queries are written with named parameters (:nid, :last_name …) in config.mjs.

// names used as :param in a statement (ignores Postgres "::" casts and text in quotes)
export function paramNames(sql) {
  const stripped = sql.replace(/'(?:[^']|'')*'/g, "''");
  const out = [];
  for (const m of stripped.matchAll(/(?<![:\w]):([A-Za-z_][A-Za-z0-9_]*)/g)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}
const lowerKeys = row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k.toLowerCase(), v instanceof Date ? v.toISOString().slice(0, 10) : v]));

export async function createSqlCore(cfg) {
  const dialect = cfg.dialect;
  let run, close;

  if (dialect === 'oracle') {
    const oracledb = (await import('oracledb')).default;
    oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
    const pool = await oracledb.createPool({ poolMin: 0, poolMax: 4, ...cfg.connection });
    run = async (sql, binds, outs = []) => {
      const conn = await pool.getConnection();
      try {
        const b = { ...binds };
        for (const o of outs) b[o] = { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 100 };
        const r = await conn.execute(sql, b, { autoCommit: true });
        return { rows: (r.rows || []).map(lowerKeys), out: r.outBinds || {} };
      } finally { await conn.close(); }
    };
    close = () => pool.close(5);

  } else if (dialect === 'mssql') {
    const mssql = (await import('mssql')).default;
    const pool = await new mssql.ConnectionPool(cfg.connection).connect();
    run = async (sql, binds, outs = []) => {
      const req = pool.request();
      for (const [k, v] of Object.entries(binds)) req.input(k, v);
      for (const o of outs) req.output(o, mssql.VarChar(100));
      const r = await req.query(sql.replace(/(?<![:\w]):([A-Za-z_]\w*)/g, '@$1'));
      return { rows: (r.recordset || []).map(lowerKeys), out: r.output || {} };
    };
    close = () => pool.close();

  } else if (dialect === 'postgres') {
    const pg = (await import('pg')).default;
    const pool = new pg.Pool(cfg.connection);
    run = async (sql, binds) => {
      const names = paramNames(sql);
      const text = sql.replace(/(?<![:\w]):([A-Za-z_]\w*)/g, (_, n) => '$' + (names.indexOf(n) + 1));
      const r = await pool.query(text, names.map(n => binds[n]));
      return { rows: r.rows.map(lowerKeys), out: {} };
    };
    close = () => pool.end();

  } else if (dialect === 'sqlite') {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(cfg.connection.filename);
    run = async (sql, binds) => ({ rows: db.prepare(sql).all(binds).map(lowerKeys), out: {} });
    close = () => db.close();

  } else {
    throw new Error(`Unknown core.dialect "${dialect}" (use oracle, mssql, postgres or sqlite)`);
  }

  // only pass the parameters a statement actually uses (Oracle rejects extra binds)
  const exec = (sql, all, outs) => {
    const binds = {};
    for (const n of paramNames(sql)) if (!outs || !outs.includes(n)) binds[n] = all[n] ?? null;
    return run(sql, binds, outs);
  };

  return {
    name: `sql/${dialect}`,
    async findMatches(appType, binds) {
      const checks = (cfg.duplicateChecks || {})[appType] || [];
      const found = new Map();
      for (const c of checks) {
        if ((c.needs || []).some(n => !binds[n])) continue;   // skip a rule when its data is missing
        const { rows } = await exec(c.sql, binds);
        for (const r of rows) {
          const tin = String(r.tin ?? '').trim();
          if (!tin) continue;
          const m = found.get(tin) || { tin, name: r.name ?? '', matched_on: [], status: r.status ?? null,
            reg_date: r.reg_date ? String(r.reg_date).slice(0, 10) : null, certificate_no: r.certificate_no ?? null };
          if (!m.matched_on.includes(c.label)) m.matched_on.push(c.label);
          found.set(tin, m);
        }
      }
      return [...found.values()].map(m => ({ ...m, matched_on: m.matched_on.join(', ') }));
    },
    async lookupByReference(appType, binds) {
      const q = cfg.lookupByRef || (cfg.register && cfg.register.lookupByRef);
      if (!q) return null;
      const { rows } = await exec(q, binds);
      return rows[0] ? { tin: String(rows[0].tin), core_ref: rows[0].core_ref ?? null, certificate_no: rows[0].certificate_no ?? null } : null;
    },
    canRegister: appType => !!(cfg.register && cfg.register[appType]),
    async register(appType, binds) {
      const spec = cfg.register[appType];
      const outs = spec.out || [];
      const { rows, out } = await exec(spec.sql, binds, outs.length ? outs : undefined);
      const src = outs.length ? out : (rows[0] || {});
      const tin = src.tin ?? src.TIN;
      return { tin: tin == null ? null : String(tin).trim(), core_ref: src.core_ref ?? src.CORE_REF ?? null,
               certificate_no: src.certificate_no ?? src.CERTIFICATE_NO ?? null };
    },
    async lookupTin(tin) {
      if (!cfg.confirmTin) throw new Error('core.confirmTin query is not configured');
      const { rows } = await exec(cfg.confirmTin, { tin });
      return rows[0] ? { tin: String(rows[0].tin), name: rows[0].name ?? '', core_ref: rows[0].core_ref ?? null } : null;
    },
    close,
  };
}
