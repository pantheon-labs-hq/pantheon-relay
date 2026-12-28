// Answers: JSON, errors in one shape ({ error, message }), and the load header on every answer.
import type { Env } from './env';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) { super(message); }
}
export function fail(status: number, code: string, message: string, extra: Record<string, unknown> = {}): never {
  throw new HttpError(status, code, message, extra);
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
}
export function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return json({ error: e.code, message: e.message, ...e.extra }, e.status);
  // The relay's only log line: an unexpected error's message and stack. Never a request's headers, address or body.
  console.error('relay error', e instanceof Error ? e.stack || e.message : String(e));
  return json({ error: 'server', message: 'Something went wrong on the relay.' }, 500);
}

// The body, read once with a size cap. JSON bodies only.
export async function readBody(req: Request, max: number): Promise<Uint8Array> {
  const len = Number(req.headers.get('content-length') || '0');
  if (len > max) fail(413, 'too_large', 'The request is too large.', { max });
  if (!req.body) return new Uint8Array(0);
  // Read piece by piece and stopped at the cap: a body sent without its length is never held whole first.
  const parts: Uint8Array[] = [], reader = req.body.getReader();
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { await reader.cancel().catch(() => {}); fail(413, 'too_large', 'The request is too large.', { max }); }
    parts.push(value);
  }
  if (parts.length === 1) return parts[0];
  const buf = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { buf.set(p, at); at += p.length; }
  return buf;
}
export function parseJson(bytes: Uint8Array): Record<string, unknown> {
  if (!bytes.length) return {};
  let o: unknown;
  try { o = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { fail(400, 'bad_json', 'The body is not JSON.'); }
  if (!o || typeof o !== 'object' || Array.isArray(o)) fail(400, 'bad_json', 'The body must be a JSON object.');
  return o as Record<string, unknown>;
}

// ---- pages on an address of their own (the moderation page, the posts page) ----
// Sent with everything from such an address. A page may run only its own script and style and talk only to itself.
// pictures: the one folder elsewhere that a page may load pictures from, if any.
export const pageHeaders = (origin: string, { passkeys = false, pictures = '' } = {}): Record<string, string> => ({
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:" + (pictures && ' ' + pictures) + "; font-src 'self'; connect-src 'self' " + origin.replace(/^http/, 'ws')
    + "; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow',
  'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin', 'strict-transport-security': 'max-age=31536000',
  'permissions-policy': (passkeys ? 'publickey-credentials-get=(self), publickey-credentials-create=(self), ' : '') + 'camera=(), microphone=(), geolocation=()'
});
/** A file of one page: web/<folder>/. The other page's files are not reached from here. */
export async function pageFile(env: Env, req: Request, url: URL, folder: string): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') fail(405, 'method', 'That method is not allowed here.');
  const at = new URL(url);
  at.pathname = '/' + folder + url.pathname;
  const res = await env.ASSETS.fetch(new Request(at, { method: req.method })), to = res.headers.get('location');
  if (!to) return res;
  const out = new Response(res.body, res);
  out.headers.set('location', to.replace('/' + folder + '/', '/'));
  return out;
}
