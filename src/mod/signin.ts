// Who may use the moderation page. A person is let in by a link that works once (a "door"), made with the relay's admin
// key or by an admin on the page; there their device makes a passkey. From then on the passkey signs them in. The cookie
// that follows lasts 12 hours, or one hour without use, and only opens the page for reading: every step that reaches a
// player or changes who has access needs the passkey again, for exactly that step (needProof).
import { b64u, concat, fromB64u, hex, isB64u, randomBytes, utf8 } from '../bytes';
import { sha256Hex } from '../crypto';
import type { Env } from '../env';
import { DAY } from '../env';
import { fail, HttpError } from '../http';
import { hmacHex, ipSalt } from '../iphash';
import type { Ctx } from '../router';
import { challengeOf, checkAnswer, readAnswer, readNew, siteOf, type Answer, type Passkey } from './passkey';

export const SIGNIN_MS = DAY / 2, IDLE_MS = 3600_000, DOOR_MS = 10 * 60_000, INVITE_MS = DAY, CHALLENGE_MS = 5 * 60_000, TOUCH_MS = 10 * 60_000;
const COOKIE = '__Host-moderation';
export const cookie = (value: string, ms: number) => `${COOKIE}=${value}; Path=/; Max-Age=${Math.floor(ms / 1000)}; Secure; HttpOnly; SameSite=Strict`;

export interface Staff { id: number, name: string, role: 'admin' | 'mod', handle: string }
export interface Me { staff: Staff, sess: string, passkey: string, made: number, touched: number }
type Key = Passkey & { staff: number };

// ---- the link that adds a device ----
// The code stands after the #, so no server or log ever sees it before the page sends it. A new link ends the person's last.
export async function makeDoor(env: Env, staff: number, now: number, ms = DOOR_MS): Promise<{ url: string, exp: number }> {
  const code = b64u(randomBytes(32)), exp = now + ms;
  await env.DB.batch([env.DB.prepare("DELETE FROM mod_codes WHERE kind = 'door' AND staff = ?").bind(staff),
    env.DB.prepare("INSERT INTO mod_codes (hash, kind, staff, exp) VALUES (?, 'door', ?, ?)").bind(await sha256Hex(code), staff, exp)]);
  return { url: env.MOD_ORIGIN + '/#' + code, exp };
}
export const addStaff = async (env: Env, name: string, role: string, now: number) =>
  (await env.DB.prepare('INSERT INTO mod_staff (name, role, handle, made) VALUES (?, ?, ?, ?) RETURNING id').bind(name, role, b64u(randomBytes(16)), now).first<{ id: number }>())!.id;
// The owner's way in, first and last: the relay's admin key makes a link for the first admin (made when there is none).
export async function ownerDoor(env: Env, now: number) {
  const row = await env.DB.prepare("SELECT id FROM mod_staff WHERE role = 'admin' AND ended IS NULL ORDER BY id LIMIT 1").first<{ id: number }>();
  const id = row ? row.id : await addStaff(env, 'Owner', 'admin', now);
  const door = await makeDoor(env, id, now);
  await env.DB.prepare("INSERT INTO mod_log (t, staff, what, detail, done) VALUES (?, NULL, 'door', 'Made with the relay''s admin key', 1)").bind(now).run();
  return door;
}

const readDoor = async (env: Env, code: unknown, now: number) => {
  const row = typeof code === 'string' && isB64u(code, 32) ? await env.DB.prepare("SELECT c.hash, s.* FROM mod_codes c JOIN mod_staff s ON s.id = c.staff WHERE c.hash = ? AND c.kind = 'door' AND c.exp > ? AND s.ended IS NULL")
    .bind(await sha256Hex(code), now).first<Staff & { hash: string }>() : null;
  return row || fail(401, 'door', 'This link has been used or is too old. Ask for a new one.');
};
// What the browser needs to make the passkey. The link is not used up yet.
export async function openDoor(c: Ctx) {
  const code = c.json().code, who = await readDoor(c.env, code, c.now);
  const had = (await c.env.DB.prepare('SELECT id FROM mod_passkeys WHERE staff = ?').bind(who.id).all<{ id: string }>()).results.map(x => x.id);
  return { name: who.name, role: who.role, handle: who.handle, rp: siteOf(c.env.MOD_ORIGIN).rp, had, challenge: await challengeOf('PNMOD-JOIN|' + code) };
}
export async function join(c: Ctx): Promise<string> {
  const o = c.json(), who = await readDoor(c.env, o.code, c.now), site = siteOf(c.env.MOD_ORIGIN);
  const label = cleanName(o.label) || 'A device';
  const k = await readNew(site, o, await challengeOf('PNMOD-JOIN|' + o.code));
  // Used up here, in one statement: of two answers sent together, one gets in.
  if (!(await c.env.DB.prepare('DELETE FROM mod_codes WHERE hash = ? RETURNING hash').bind(who.hash).first())) fail(401, 'door', 'This link has been used. Ask for a new one.');
  const put = await c.env.DB.prepare('INSERT INTO mod_passkeys (id, staff, label, alg, pub, count, made, used) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7) ON CONFLICT (id) DO NOTHING')
    .bind(k.id, who.id, label, k.alg, k.pub, k.count, c.now).run();
  if (!put.meta.changes) fail(409, 'passkey_known', 'This device already has a passkey here. Sign in with it.');
  await note(c, who.id, 'device', { detail: label });
  return openSession(c, who.id, k.id);
}
export const cleanName = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) : '');

// ---- signing in ----
// The challenge carries its own time and proof (an HMAC), so a stranger asking for one writes nothing to the database.
const mark = async (env: Env, head: Uint8Array) => utf8((await hmacHex(ipSalt(env), 'PNMOD-SIGNIN|' + hex(head))).slice(0, 32));
export async function newChallenge(env: Env, now: number): Promise<string> {
  const head = concat(utf8(String(now).padStart(16, '0')), randomBytes(16));
  return b64u(concat(head, await mark(env, head)));
}
export async function signIn(c: Ctx): Promise<string> {
  const site = siteOf(c.env.MOD_ORIGIN), a = await readAnswer(site, c.json());
  const raw = isB64u(a.challenge, 64) ? fromB64u(a.challenge)! : new Uint8Array(64), head = raw.slice(0, 32);
  const at = Number(new TextDecoder().decode(head.slice(0, 16)));
  if (b64u(raw.slice(32)) !== b64u(await mark(c.env, head)) || !(at <= c.now && c.now - at < CHALLENGE_MS)) fail(401, 'old', 'That took too long. Try again.');
  const k = await keyOf(c.env, a.id);
  await use(c, k, a);
  const once = await c.env.DB.prepare("INSERT INTO mod_codes (hash, kind, exp) VALUES (?, 'used', ?) ON CONFLICT (hash) DO NOTHING").bind(await sha256Hex(a.challenge), at + CHALLENGE_MS).run();
  if (!once.meta.changes) fail(401, 'used', 'That sign-in was already used. Try again.');
  await note(c, k.staff, 'signin');
  return openSession(c, k.staff, k.id);
}
async function keyOf(env: Env, id: string): Promise<Key> {
  const k = await env.DB.prepare('SELECT p.* FROM mod_passkeys p JOIN mod_staff s ON s.id = p.staff WHERE p.id = ? AND s.ended IS NULL').bind(id).first<Key>();
  return k || fail(401, 'unknown', 'This passkey is not on the moderators\' list (any more).');
}
async function use(c: Ctx, k: Key, a: Answer) {
  const count = await checkAnswer(siteOf(c.env.MOD_ORIGIN), k, a);
  await c.env.DB.prepare('UPDATE mod_passkeys SET count = ?, used = ? WHERE id = ?').bind(count, c.now, k.id).run();
}
async function openSession(c: Ctx, staff: number, passkey: string): Promise<string> {
  const token = b64u(randomBytes(32));
  await c.env.DB.prepare('INSERT INTO mod_sessions (hash, staff, passkey, made, seen, touched) VALUES (?1, ?2, ?3, ?4, ?4, ?4)').bind(await sha256Hex(token), staff, passkey, c.now).run();
  return cookie(token, SIGNIN_MS);
}
// Who is asking, looked up anew for every request: access taken away ends at once.
export async function whoIs(c: Ctx): Promise<Me> {
  const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([A-Za-z0-9_-]{43})(?:;|$)').exec(c.req.headers.get('cookie') || '');
  const hash = m && await sha256Hex(m[1]);
  const r = hash ? await c.env.DB.prepare('SELECT s.*, x.passkey, x.made AS opened, x.seen, x.touched FROM mod_sessions x JOIN mod_staff s ON s.id = x.staff JOIN mod_passkeys p ON p.id = x.passkey '
    + 'WHERE x.hash = ? AND x.made > ? AND x.seen > ? AND s.ended IS NULL').bind(hash, c.now - SIGNIN_MS, c.now - IDLE_MS)
    .first<Staff & { passkey: string, opened: number, seen: number, touched: number }>() : null;
  if (!r) fail(401, 'signin', 'Sign in first.');
  if (c.now - r!.seen > 60_000) await c.env.DB.prepare('UPDATE mod_sessions SET seen = ? WHERE hash = ?').bind(c.now, hash).run();
  return { staff: { id: r!.id, name: r!.name, role: r!.role, handle: r!.handle }, sess: hash!, passkey: r!.passkey, made: r!.opened, touched: r!.touched };
}

// ---- the passkey again, for one step ----
// The first try is answered with a challenge (428); the page shows it to the passkey and sends the same request again with
// the answer in X-Proof. The challenge belongs to this sign-in and to these exact bytes, works once and for 5 minutes. So
// a stolen cookie, or anything that got into the page, cannot act on a player without the person at the device.
export async function needProof(c: Ctx, me: Me): Promise<void> {
  const db = c.env.DB, what = await sha256Hex(concat(utf8(c.url.pathname + '\n'), c.body)), h = c.req.headers.get('x-proof');
  if (!h) {
    const challenge = b64u(randomBytes(32));
    await db.prepare("INSERT INTO mod_codes (hash, kind, staff, sess, what, exp) VALUES (?, 'act', ?, ?, ?, ?)").bind(await sha256Hex(challenge), me.staff.id, me.sess, what, c.now + CHALLENGE_MS).run();
    const allow = (await db.prepare('SELECT id FROM mod_passkeys WHERE staff = ?').bind(me.staff.id).all<{ id: string }>()).results.map(x => x.id);
    throw new HttpError(428, 'proof', 'Confirm this step with your passkey.', { challenge, allow, rp: siteOf(c.env.MOD_ORIGIN).rp });
  }
  let o: Record<string, unknown> | null = null;
  try { o = h.length < 8000 && isB64u(h) ? JSON.parse(new TextDecoder().decode(fromB64u(h)!)) : null; } catch { /* refused below */ }
  const a = await readAnswer(siteOf(c.env.MOD_ORIGIN), o && typeof o === 'object' ? o : {});
  const row = await db.prepare("DELETE FROM mod_codes WHERE hash = ? AND kind = 'act' AND staff = ? AND sess = ? AND what = ? AND exp > ? RETURNING hash")
    .bind(await sha256Hex(a.challenge), me.staff.id, me.sess, what, c.now).first();
  if (!row) fail(401, 'old', 'That confirmation is too old or was for another step. Try again.');
  const k = await keyOf(c.env, a.id);
  if (k.staff !== me.staff.id) fail(401, 'unknown', 'That is someone else\'s passkey.');
  await use(c, k, a);
  await db.prepare('UPDATE mod_sessions SET touched = ? WHERE hash = ?').bind(c.now, me.sess).run();
}
// For steps that reach nobody (closing a report): the passkey once every 10 minutes is enough.
export const needRecent = async (c: Ctx, me: Me) => { if (c.req.headers.get('x-proof') || c.now - me.touched > TOUCH_MS) await needProof(c, me); };

// ---- the log ----
// A line is written before the step, so nothing is done without one, and marked done after it. A refused step's line goes.
export async function note(c: Ctx, staff: number, what: string, x: { fp?: string | null, report?: number | null, detail?: string | null } = {}, done = 1): Promise<number> {
  return (await c.env.DB.prepare('INSERT INTO mod_log (t, staff, what, fp, report, detail, done) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(c.now, staff, what, x.fp ?? null, x.report ?? null, x.detail ?? null, done).first<{ id: number }>())!.id;
}

// Hourly: used-up and old codes, ended sign-ins. Daily: log lines a year old, and the people no line names any more.
export async function expireMod(env: Env, now: number, daily: boolean): Promise<number> {
  const run = async (sql: string, ...v: unknown[]) => (await env.DB.prepare(sql).bind(...v).run()).meta.changes;
  let n = await run('DELETE FROM mod_codes WHERE exp <= ?', now) + await run('DELETE FROM mod_sessions WHERE made <= ? OR seen <= ?', now - SIGNIN_MS, now - IDLE_MS);
  if (daily) {
    n += await run('DELETE FROM mod_log WHERE t <= ?', now - 365 * DAY);
    n += await run('DELETE FROM mod_staff WHERE ended IS NOT NULL AND id NOT IN (SELECT staff FROM mod_log WHERE staff IS NOT NULL)');
  }
  return n;
}
