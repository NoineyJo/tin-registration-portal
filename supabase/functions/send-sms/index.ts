// ---------------------------------------------------------------------------
//  Supabase Edge Function: send-sms
//  Drains the public.notifications outbox and sends each queued SMS through the
//  configured gateway. Called by a Database Webhook (INSERT on notifications)
//  and, optionally, every few minutes by pg_cron to retry failures.
//
//  Secrets (supabase secrets set KEY=value):
//    SMS_WEBHOOK_SECRET  required – callers must send header  x-webhook-secret
//    SMS_PROVIDER        log | twilio | http          (default: log = dry run)
//    SMS_SENDER          sender ID shown on phones, e.g. "IRC PNG"
//   Twilio:
//    TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM or TWILIO_MESSAGING_SERVICE_SID
//   Generic HTTP gateway (e.g. Digicel / Vodafone PNG bulk SMS API):
//    SMS_HTTP_URL            e.g. https://api.provider.com/sms/send  (may use {to} {to_local} {from} {message})
//    SMS_HTTP_METHOD         POST (default) or GET
//    SMS_HTTP_HEADERS        JSON, e.g. {"Authorization":"Bearer abc123"}
//    SMS_HTTP_BODY           body template, e.g. {"to":"{to}","from":"{from}","text":"{message}"}
//    SMS_HTTP_SUCCESS_REGEX  optional – response body must match this to count as sent
//  SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
// ---------------------------------------------------------------------------

type Note = { id: string; recipient: string; body: string; attempts: number };
type Result = { ok: boolean; provider: string; id?: string | null; error?: string | null };

// deno-lint-ignore no-explicit-any
const G = globalThis as any;
export const env = (k: string, d = ''): string => (G.Deno?.env.get(k) ?? G.process?.env?.[k] ?? d) || d;

async function rpc(fn: string, args: Record<string, unknown>) {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${env('SUPABASE_URL')}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${fn} failed: ${r.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

export async function sendViaProvider(n: Note): Promise<Result> {
  const provider = env('SMS_PROVIDER', 'log').toLowerCase();
  const sender = env('SMS_SENDER', 'IRC PNG');

  if (provider === 'log') {
    console.log(`[send-sms dry run] to ${n.recipient}: ${n.body}`);
    return { ok: true, provider: 'log', id: 'dry-run' };
  }

  if (provider === 'twilio') {
    const sid = env('TWILIO_ACCOUNT_SID'), token = env('TWILIO_AUTH_TOKEN');
    if (!sid || !token) return { ok: false, provider, error: 'Twilio credentials are not set' };
    const form = new URLSearchParams({ To: n.recipient, Body: n.body });
    const svc = env('TWILIO_MESSAGING_SERVICE_SID');
    if (svc) form.set('MessagingServiceSid', svc); else form.set('From', env('TWILIO_FROM', sender));
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + btoa(`${sid}:${token}`), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    const j = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, provider, id: j.sid } : { ok: false, provider, error: j.message || `HTTP ${r.status}` };
  }

  if (provider === 'http') {
    const url = env('SMS_HTTP_URL');
    if (!url) return { ok: false, provider, error: 'SMS_HTTP_URL is not set' };
    const method = env('SMS_HTTP_METHOD', 'POST').toUpperCase();
    let headers: Record<string, string> = {};
    try { headers = JSON.parse(env('SMS_HTTP_HEADERS', '{}')); } catch { return { ok: false, provider, error: 'SMS_HTTP_HEADERS is not valid JSON' }; }
    const ctype = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? 'application/json';
    const isJson = ctype.includes('json');
    const fill = (tpl: string, enc: (v: string) => string) => tpl
      .replaceAll('{to}', enc(n.recipient))
      .replaceAll('{to_local}', enc(n.recipient.replace(/^\+/, '')))
      .replaceAll('{from}', enc(sender))
      .replaceAll('{message}', enc(n.body));
    const jsonEnc = (v: string) => JSON.stringify(v).slice(1, -1);
    const body = method === 'GET' ? undefined
      : fill(env('SMS_HTTP_BODY', '{"to":"{to}","from":"{from}","message":"{message}"}'), isJson ? jsonEnc : encodeURIComponent);
    const r = await fetch(fill(url, encodeURIComponent), { method, headers: { 'Content-Type': ctype, ...headers }, body });
    const text = await r.text();
    const re = env('SMS_HTTP_SUCCESS_REGEX');
    const ok = r.ok && (!re || new RegExp(re).test(text));
    return ok ? { ok, provider, id: text.slice(0, 120) } : { ok: false, provider, error: `HTTP ${r.status}: ${text.slice(0, 300)}` };
  }

  return { ok: false, provider, error: `Unknown SMS_PROVIDER "${provider}"` };
}

export async function handler(req: Request): Promise<Response> {
  const secret = env('SMS_WEBHOOK_SECRET');
  if (!secret) return new Response('SMS_WEBHOOK_SECRET is not configured', { status: 500 });
  if (req.headers.get('x-webhook-secret') !== secret) return new Response('Forbidden', { status: 403 });

  const batch: Note[] = (await rpc('claim_sms_batch', { p_limit: 25 })) || [];
  let sent = 0, failed = 0;
  for (const n of batch) {
    let res: Result;
    try { res = await sendViaProvider(n); }
    catch (e) { res = { ok: false, provider: env('SMS_PROVIDER', 'log'), error: String((e as Error)?.message || e) }; }
    await rpc('complete_sms', { p_id: n.id, p_ok: res.ok, p_provider: res.provider,
      p_message_id: res.id ?? null, p_error: res.error ?? null });
    if (res.ok) sent++; else failed++;
  }
  return Response.json({ processed: batch.length, sent, failed });
}

if (G.Deno?.serve) G.Deno.serve(handler);
