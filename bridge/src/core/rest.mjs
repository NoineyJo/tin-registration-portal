// REST adapter: use when the core tax system offers a web API instead of direct database access.
// Expected API (adapt the paths in config.mjs, or put a thin wrapper service in front of the core system):
//   POST {baseUrl}{paths.search}    body: { app_type, ...binds }   -> { matches: [{ tin, name, matched_on }] }
//   GET  {baseUrl}{paths.byRef}     ({ref} replaced)                -> 200 { tin, core_ref } | 404
//   POST {baseUrl}{paths.register}  body: { app_type, ...binds }   -> { tin, core_ref, certificate_no? }
//   GET  {baseUrl}{paths.taxpayer}  ({tin} replaced)                -> 200 { tin, name } | 404
export async function createRestCore(cfg) {
  const p = { search: '/taxpayers/search', byRef: '/registrations/{ref}', register: '/registrations', taxpayer: '/taxpayers/{tin}', ...(cfg.paths || {}) };
  const call = async (method, path, body) => {
    const r = await fetch(cfg.baseUrl.replace(/\/$/, '') + path, {
      method, headers: { 'Content-Type': 'application/json', ...(cfg.headers || {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(cfg.timeoutMs || 30000),
    });
    if (r.status === 404) return null;
    const text = await r.text();
    if (!r.ok) throw Object.assign(new Error(`Core API ${method} ${path}: HTTP ${r.status} ${text.slice(0, 200)}`), { status: r.status });
    return text ? JSON.parse(text) : {};
  };
  const strip = b => { const { data_json, ...rest } = b; return rest; };
  return {
    name: 'rest',
    async findMatches(appType, binds) { return ((await call('POST', p.search, { app_type: appType, ...strip(binds) })) || {}).matches || []; },
    async lookupByReference(appType, binds) { return p.byRef ? call('GET', p.byRef.replace('{ref}', encodeURIComponent(binds.ref))) : null; },
    canRegister: () => cfg.allowRegister !== false,
    async register(appType, binds) { return call('POST', p.register, { app_type: appType, ...strip(binds), data: JSON.parse(binds.data_json) }); },
    async lookupTin(tin) { return call('GET', p.taxpayer.replace('{tin}', encodeURIComponent(tin))); },
    close() {},
  };
}
