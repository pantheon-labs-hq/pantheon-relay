// The pairing box for linking a second PC (guided linking, 20-relay.md). The new PC makes a random 32-byte link
// secret S and shows it with its device key in a QR or short link; the box id is the first 16 bytes of SHA-256(S).
// The old PC (signed in) opens the box with that id; the new PC (not on the device list yet) reads and writes it
// by showing S. The box holds only sealed messages between the two PCs, at most 8, and is gone after 10 minutes.
import { b64u, fromB64u, isB64u } from '../bytes';
import { sha256 } from '../crypto';
import { fail, json } from '../http';
import { getLimits, ipHash, take } from '../limits';
import { sessionAuth } from '../auth';
import type { Ctx } from '../router';

const LINK_MS = 10 * 60 * 1000, MAX_MSGS = 8, MAX_MSG = 8192;
interface Msg { from: 'old' | 'new', t: number, m: string }

async function bySecret(c: Ctx, id: string) {
  const s = c.req.headers.get('x-pnth-link') || '';
  if (!isB64u(s, 32)) fail(401, 'auth', 'This needs the link secret (X-Pnth-Link).');
  await take(c.env, c.now, 'ip:' + await ipHash(c.env, c.req, c.now), 'link_get', (await getLimits(c.env, c.now)).link_get_per_ip);
  if (b64u((await sha256(fromB64u(s)!)).slice(0, 16)) !== id) fail(404, 'not_found', 'No such pairing box.');
}
function message(o: Record<string, unknown>): string {
  const m = o.msg;
  if (typeof m !== 'string' || !m.length || m.length > MAX_MSG) fail(400, 'bad_request', 'Send one sealed message (text, at most 8 KB) in "msg".');
  return m as string;
}
async function append(c: Ctx, id: string, from: 'old' | 'new', m: string) {
  // Written only if the box still holds what was read: both PCs writing at once lose neither message.
  for (let tries = 0; tries < 5; tries++) {
    const row = await c.env.DB.prepare('SELECT msgs FROM link WHERE id = ? AND exp > ?').bind(id, c.now).first<{ msgs: string }>();
    if (!row) fail(404, 'not_found', 'No such pairing box, or it has expired (10 minutes).');
    const msgs = JSON.parse(row!.msgs) as Msg[];
    if (msgs.length >= MAX_MSGS) fail(409, 'full', 'The pairing box is full.');
    msgs.push({ from, t: c.now, m });
    if ((await c.env.DB.prepare('UPDATE link SET msgs = ? WHERE id = ? AND msgs = ?').bind(JSON.stringify(msgs), id, row!.msgs).run()).meta.changes) return msgs.length;
  }
  return fail(503, 'busy', 'The pairing box is busy. Try again.');
}

// POST /v1/link { id, msg? } (old PC, session): opens the box (and puts a first message in it).
export async function postLink(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  const o = c.json();
  if (!isB64u(o.id, 16)) fail(400, 'bad_request', 'Send the pairing box "id" (16 bytes, base64url).');
  const id = o.id as string;
  const have = await c.env.DB.prepare('SELECT owner, exp FROM link WHERE id = ?').bind(id).first<{ owner: string, exp: number }>();
  if (have && have.exp > c.now && have.owner !== caller.fp) fail(409, 'taken', 'That pairing box belongs to someone else.');
  if (!have || have.exp <= c.now) {
    await take(c.env, c.now, caller.fp, 'link', (await getLimits(c.env, c.now)).link);
    await c.env.DB.prepare('INSERT OR REPLACE INTO link (id, owner, msgs, exp) VALUES (?, ?, ?, ?)').bind(id, caller.fp, '[]', c.now + LINK_MS).run();
  }
  const n = o.msg === undefined ? 0 : await append(c, id, 'old', message(o));
  const exp = (await c.env.DB.prepare('SELECT exp FROM link WHERE id = ?').bind(id).first<{ exp: number }>())!.exp;
  return json({ id, exp, msgs: n });
}

// GET /v1/link/:id : the box's messages, for the old PC (session) or the new PC (link secret).
export async function getLink(c: Ctx, id: string) {
  if (c.req.headers.get('authorization')) {
    const caller = await sessionAuth(c.env, c.req, c.now);
    const row = await c.env.DB.prepare('SELECT msgs, exp FROM link WHERE id = ? AND owner = ? AND exp > ?').bind(id, caller.fp, c.now).first<{ msgs: string, exp: number }>();
    if (!row) fail(404, 'not_found', 'No such pairing box, or it has expired (10 minutes).');
    return json({ id, exp: row!.exp, msgs: JSON.parse(row!.msgs) });
  }
  await bySecret(c, id);
  const row = await c.env.DB.prepare('SELECT msgs, exp FROM link WHERE id = ? AND exp > ?').bind(id, c.now).first<{ msgs: string, exp: number }>();
  if (!row) fail(404, 'not_found', 'No such pairing box yet, or it has expired (10 minutes).');
  return json({ id, exp: row!.exp, msgs: JSON.parse(row!.msgs) });
}

// POST /v1/link/:id { msg } (new PC, link secret): a message back to the old PC.
export async function postLinkMsg(c: Ctx, id: string) {
  await bySecret(c, id);
  const n = await append(c, id, 'new', message(c.json()));
  return json({ id, msgs: n });
}
