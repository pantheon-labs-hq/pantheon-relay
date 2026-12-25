// Who is asking: a device-key signature (X-Pnth-Auth), a relay session (Authorization: Bearer), or an admin or
// moderator key (X-Pnth-Admin). See the design, 20-relay.md, "Auth".
import type { Env } from './env';
import { DAY } from './env';
import { b64u, concat, fromB64u, hex, isB64u, lp, num, randomBytes, utf8 } from './bytes';
import { edVerify, sha256, sha256Hex } from './crypto';
import { checkDeviceList, DeviceList, verifyDeviceList } from './format';
import { fail } from './http';

export const SKEW_MS = 5 * 60 * 1000;
export const SESSION_MS = DAY;

export interface DeviceCaller { kind: 'dev', fp: string, rec: string, dev: string, known: boolean }
export interface SessionCaller { kind: 'sess', fp: string, dev: string, tok: string, exp: number }
export interface AdminCaller { kind: 'admin', pub: string, role: 'admin' | 'mod' }

// The bytes a device signs for one request.
export async function authBytes(domain: string, method: string, pathq: string, ms: number, nonce: Uint8Array, body: Uint8Array,
  host: string, who: Uint8Array[]): Promise<Uint8Array> {
  return concat(utf8(domain), lp(utf8(method.toUpperCase())), lp(utf8(pathq)), lp(num(ms)), lp(nonce), lp(await sha256(body)),
    lp(utf8(host.toLowerCase())), ...who.map(lp));
}
const pathOf = (url: URL) => url.pathname + url.search;

// A device-key signature. `bootstrap`: the device list in the body of a first card, used when the relay does not
// know this identity yet (the list is checked under its recovery key first).
export async function deviceAuth(env: Env, req: Request, url: URL, body: Uint8Array, now: number, bootstrap?: DeviceList): Promise<DeviceCaller> {
  const h = req.headers.get('x-pnth-auth') || '';
  const parts = h.split('.');
  if (parts.length !== 6 || parts[0] !== '1') fail(401, 'auth', 'This needs a device signature (X-Pnth-Auth).');
  const [, fpB, devB, msT, nonceB, sigB] = parts;
  const ms = Number(msT);
  if (!isB64u(fpB, 32) || !isB64u(devB, 32) || !isB64u(nonceB, 16) || !isB64u(sigB, 64) || !Number.isSafeInteger(ms)) fail(401, 'auth', 'The device signature is not in the right shape.');
  if (Math.abs(now - ms) > SKEW_MS) fail(401, 'auth_time', 'The device signature\'s time is more than 5 minutes off. Check the PC\'s clock.');
  const fp = hex(fromB64u(fpB)!);
  const row = await env.DB.prepare('SELECT rec_pub FROM keys WHERE fp = ?').bind(fp).first<{ rec_pub: string }>();
  let rec: string, known = true;
  if (row) {
    rec = row.rec_pub;
    const d = await env.DB.prepare('SELECT removed FROM devices WHERE fp = ? AND dev = ?').bind(fp, devB).first<{ removed: number | null }>();
    if (!d || d.removed) {
      // A PC restored from the kit is not on the relay's list yet: it may sign with its new device key when the
      // body carries a new list, signed by the recovery key, that names it.
      const ok = !!bootstrap && checkDeviceList(bootstrap) && !bootstrap.by && bootstrap.id === rec
        && bootstrap.devs.some(x => x.k === devB) && await verifyDeviceList(bootstrap);
      if (!ok) fail(401, 'auth_device', 'This device is not on the identity\'s device list.');
    }
  } else {
    if (bootstrap?.by) fail(401, 'auth_unknown', 'A first device list must be signed by the recovery key.');
    if (!bootstrap || !checkDeviceList(bootstrap)) fail(401, 'auth_unknown', 'The relay does not know this identity yet: publish its card first.');
    rec = bootstrap.id;
    if (await sha256Hex(fromB64u(rec)!) !== fp) fail(401, 'auth', 'The identity does not match its device list.');
    if (!bootstrap.devs.some(d => d.k === devB)) fail(401, 'auth_device', 'This device is not on the identity\'s device list.');
    known = false;
  }
  const signed = await authBytes('PNAUTH1', req.method, pathOf(url), ms, fromB64u(nonceB)!, body, url.host, [fromB64u(fpB)!, fromB64u(devB)!]);
  if (!(await edVerify(devB, signed, sigB))) fail(401, 'auth_sig', 'The device signature does not check.');
  // (Device nonce, 2026-12-23) As for admin requests: taken once, written only after the signature checks, refused
  // when the write fails. Pantheon signs each try anew, so a try after a lost reply carries a new nonce.
  let took = 0;
  try {
    took = (await env.DB.prepare('INSERT INTO device_nonce (nonce, t) VALUES (?, ?) ON CONFLICT (nonce) DO NOTHING')
      .bind(hex(fromB64u(nonceB)!), now).run()).meta.changes;
  } catch {
    fail(503, 'unavailable', 'The relay cannot check this request right now. Try again in a minute.');
  }
  if (took !== 1) fail(401, 'auth_replay', 'This request was already used. Sign it again.');
  return { kind: 'dev', fp, rec, dev: devB, known };
}

// ---- sessions ----
const sessCache = new Map<string, { c: SessionCaller, at: number }>();
export function dropSessionCache(fp?: string) {
  if (!fp) { sessCache.clear(); return; }
  for (const [k, v] of sessCache) if (v.c.fp === fp) sessCache.delete(k);
}
export async function openSession(env: Env, caller: DeviceCaller, now: number): Promise<{ token: string, exp: number }> {
  const token = b64u(randomBytes(32)), exp = now + SESSION_MS;
  await env.DB.prepare('INSERT INTO sessions (tok_hash, fp, dev, made, exp) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256Hex(token), caller.fp, caller.dev, now, exp).run();
  return { token, exp };
}
export async function sessionAuth(env: Env, req: Request, now: number): Promise<SessionCaller> {
  const h = req.headers.get('authorization') || '';
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(h);
  if (!m) fail(401, 'auth', 'This needs a relay session (Authorization: Bearer).');
  const tok = await sha256Hex(m![1]);
  const hit = sessCache.get(tok);
  if (hit && now - hit.at < 60_000 && hit.c.exp > now) return hit.c;
  const row = await env.DB.prepare('SELECT fp, dev, exp FROM sessions WHERE tok_hash = ?').bind(tok).first<{ fp: string, dev: string, exp: number }>();
  if (!row || row.exp <= now) { sessCache.delete(tok); fail(401, 'auth_session', 'The relay session has ended. Open a new one.'); }
  const c: SessionCaller = { kind: 'sess', fp: row!.fp, dev: row!.dev, tok, exp: row!.exp };
  if (sessCache.size > 5000) sessCache.clear();
  sessCache.set(tok, { c, at: now });
  return c;
}

// ---- admin and moderator keys ----
const keyList = (s: string) => s.split(',').map(x => x.trim()).filter(x => isB64u(x, 32));
export async function adminAuth(env: Env, req: Request, url: URL, body: Uint8Array, now: number): Promise<AdminCaller> {
  const parts = (req.headers.get('x-pnth-admin') || '').split('.');
  if (parts.length !== 5 || parts[0] !== '1') fail(401, 'auth', 'This needs an admin or moderator signature (X-Pnth-Admin).');
  const [, pub, msT, nonceB, sigB] = parts;
  const ms = Number(msT);
  const role = keyList(env.ADMIN_KEYS || '').includes(pub) ? 'admin' : keyList(env.MOD_KEYS || '').includes(pub) ? 'mod' : null;
  if (!role) fail(403, 'not_admin', 'That key is not one of this relay\'s admin or moderator keys.');
  if (!isB64u(nonceB, 16) || !isB64u(sigB, 64) || !Number.isSafeInteger(ms) || Math.abs(now - ms) > SKEW_MS) fail(401, 'auth', 'The admin signature is not in the right shape or its time is off.');
  const signed = await authBytes('PNADM1', req.method, pathOf(url), ms, fromB64u(nonceB)!, body, url.host, [fromB64u(pub)!]);
  if (!(await edVerify(pub, signed, sigB))) fail(401, 'auth_sig', 'The admin signature does not check.');
  // (Admin nonce, 2026-12-23) Each signed admin request is taken once: its nonce is written only now, after the
  // signature checks (so a bad signature uses up nothing), and a second copy finds the row. One statement, so two
  // copies sent together cannot both pass. The row holds the nonce's bytes (as hex), the thing the signature covers.
  // If the write itself fails (the database is down), the request is refused: an admin action never goes through
  // unchecked.
  let took = 0;
  try {
    took = (await env.DB.prepare('INSERT INTO admin_nonce (nonce, pub, t) VALUES (?, ?, ?) ON CONFLICT (nonce) DO NOTHING')
      .bind(hex(fromB64u(nonceB)!), pub, now).run()).meta.changes;
  } catch {
    fail(503, 'unavailable', 'The relay cannot check this admin request right now. Try again in a minute.');
  }
  if (took !== 1) fail(401, 'auth_replay', 'This admin request was already used. Sign it again.');
  return { kind: 'admin', pub, role: role! };
}
