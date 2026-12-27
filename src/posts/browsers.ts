// The browsers a player lets read posts (the posts page). Pantheon, signed in as always, makes a link that works once and
// for 10 minutes. The browser that opens it gets a cookie and a number, and nothing else yet: the player compares the
// number in Pantheon and lets it in there. So a link that somebody else opened first gives them nothing. A sign-in can read the player's friends' feeds
// and nothing else: it can't send, publish, read mail, or change the identity. What it reads is sealed; the keys for the
// posts reach it in a box that Pantheon seals for this one browser, and the relay can't open.
//   POST /v1/browsers { id, code }        a link. code: the SHA-256 of the link's code. { url, exp }
//   POST /v1/browsers { id, box }         lets the browser that opened it in; later, a newer box (new keys, other friends)
//   POST /v1/browsers { end: [id] | "all" }   signs browsers out
//   GET  /v1/browsers                     the player's browsers and when each was last used
import { DAY, type Env } from '../env';
import { b64u, isB64u, randomBytes } from '../bytes';
import { sha256Hex } from '../crypto';
import { fail, json } from '../http';
import { sessionAuth } from '../auth';
import { getLimits, take } from '../limits';
import { hubFor } from '../hub';
import { pagesPublished } from '../pages/render';
import type { Ctx } from '../router';

export const LINK_MS = 10 * 60_000, KEEP_MS = 30 * DAY, BOX_MAX = 400_000, HOUR = 3600_000;
const COOKIE = '__Host-posts';
export const cookie = (value: string, ms: number) => `${COOKIE}=${value}; Path=/; Max-Age=${Math.floor(ms / 1000)}; Secure; HttpOnly; SameSite=Strict`;
/** The page is offered only with an address of its own, and once the privacy notice is published. */
export const postsOpen = (env: Env) => !!env.POSTS_ORIGIN && pagesPublished(env);

const isBox = (v: unknown): v is string => typeof v === 'string' && v.length <= BOX_MAX && isB64u(v) && v.length > 38;

export async function postBrowsers(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now), o = c.json(), db = c.env.DB;
  if (o.end !== undefined) {
    const ids = o.end === 'all' ? null : Array.isArray(o.end) ? (o.end as unknown[]).filter((x): x is string => isB64u(x, 16)).slice(0, 50) : fail(400, 'bad_request', 'Send the ids to sign out in "end", or "all".');
    return json({ ended: await endBrowsers(c.env, caller.fp, ids) });
  }
  if (!postsOpen(c.env)) fail(403, 'closed', 'This relay has no page for posts.');
  if (!isB64u(o.id, 16)) fail(400, 'bad_request', 'Send the browser\'s "id" (16 bytes).');
  const limits = await getLimits(c.env, c.now), id = o.id as string;
  if (o.code === undefined) {
    if (!isBox(o.box)) fail(400, 'bad_request', 'Send the sealed "box" for this browser.');
    await take(c.env, c.now, caller.fp, 'browser_box', limits.browser_box);
    const r = await db.prepare('UPDATE browsers SET exp = CASE WHEN box IS NULL THEN ?5 ELSE exp END, box = ?1 WHERE id = ?2 AND fp = ?3 AND sess IS NOT NULL AND exp > ?4').bind(o.box, id, caller.fp, c.now, c.now + KEEP_MS).run();
    if (!r.meta.changes) fail(404, 'not_found', 'That browser is signed out.');
    await hubFor(c.env, caller.fp).tellBrowsers([id], { t: 'box' });
    return json({ ok: true });
  }
  if (typeof o.code !== 'string' || !/^[0-9a-f]{64}$/.test(o.code)) fail(400, 'bad_request', 'Send the SHA-256 of the link\'s code in "code".');
  await take(c.env, c.now, caller.fp, 'browser', limits.browser);
  const exp = c.now + LINK_MS;
  // Links nobody opened make room first. The count and the row are one statement: two calls together can't pass the limit.
  await db.prepare('DELETE FROM browsers WHERE fp = ? AND (exp <= ? OR box IS NULL)').bind(caller.fp, c.now).run();
  const r = await db.prepare('INSERT OR IGNORE INTO browsers (id, fp, dev, code, made, exp) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE (SELECT COUNT(*) FROM browsers WHERE fp = ?2) < ?7')
    .bind(id, caller.fp, caller.dev, o.code, c.now, exp, limits.browsers).run();
  if (!r.meta.changes) fail(409, 'full', 'You are signed in in ' + limits.browsers + ' browsers. Sign one out first.', { max: limits.browsers });
  return json({ url: c.env.POSTS_ORIGIN + '/', exp });
}
export async function getBrowsers(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  const rows = (await c.env.DB.prepare('SELECT id, about, made, seen, box IS NOT NULL AS used, number, exp FROM browsers WHERE fp = ? AND exp > ? AND sess IS NOT NULL ORDER BY made').bind(caller.fp, c.now).all<{ used: number, number: string }>()).results;
  // number: only while it waits to be let in
  return json({ browsers: rows.map(({ number, ...r }) => ({ ...r, used: !!r.used, ...(r.used ? {} : { number }) })) });
}
/** Signs a player's browsers out: those named, those a PC let in, or (null) all of them. */
export async function endBrowsers(env: Env, fp: string, ids: string[] | null, dev?: string): Promise<number> {
  const sql = 'DELETE FROM browsers WHERE fp = ?' + (ids ? ' AND id IN (' + ids.map(() => '?').join(',') + ')' : '') + (dev ? ' AND dev = ?' : '') + ' RETURNING id';
  if (ids && !ids.length) return 0;
  const gone = (await env.DB.prepare(sql).bind(fp, ...(ids || []), ...(dev ? [dev] : [])).all<{ id: string }>()).results.map(r => r.id);
  if (gone.length) await hubFor(env, fp).closeBrowsers(gone);
  return gone.length;
}
export const expireBrowsers = async (env: Env, now: number) => (await env.DB.prepare('DELETE FROM browsers WHERE exp <= ?').bind(now).run()).meta.changes;

// ---- the browser's side ----
export interface Browser { id: string, fp: string, box: string | null, number: string }
const cookieOf = (req: Request) => new RegExp('(?:^|;\\s*)' + COOKIE + '=([A-Za-z0-9_-]{43})(?:;|$)').exec(req.headers.get('cookie') || '')?.[1];
const bySession = async (c: Ctx) => {
  const token = cookieOf(c.req);
  return token ? c.env.DB.prepare('SELECT id, fp, box, number, seen FROM browsers WHERE sess = ? AND exp > ?').bind(await sha256Hex(token), c.now).first<Browser & { seen: number }>() : null;
};
// Looked up anew for every request: a browser that is signed out reads nothing more.
export async function whoReads(c: Ctx): Promise<Browser> {
  const b = await bySession(c);
  if (!b) fail(401, 'signin', 'Sign in from Pantheon first.');
  if (b!.box && c.now - b!.seen >= HOUR) await c.env.DB.prepare('UPDATE browsers SET seen = ?, exp = ? WHERE id = ?').bind(c.now, c.now + KEEP_MS, b!.id).run();
  return b!;
}
// "Chrome on Android": enough to know one's own browser by, and all that is kept of what the browser says about itself.
export function about(agent: string): string {
  const first = (list: [string, RegExp][]) => list.find(([, r]) => r.test(agent))?.[0];
  const app = first([['Edge', /Edg(e|A|iOS)?\//], ['Opera', /OPR\//], ['Samsung Internet', /SamsungBrowser\//], ['Firefox', /(Firefox|FxiOS)\//], ['Chrome', /(Chrome|CriOS)\//], ['Safari', /Safari\//]]) || 'A browser';
  const on = first([['iPhone', /iPhone/], ['iPad', /iPad/], ['Android', /Android/], ['Windows', /Windows/], ['Mac', /Macintosh/], ['Linux', /Linux/]]);
  return on ? app + ' on ' + on : app;
}
/** The link's code, used once: the cookie for this browser, which waits to be let in. A sign-in it had before ends. */
export async function join(c: Ctx): Promise<string> {
  const code = c.json().code, old = await bySession(c), token = b64u(randomBytes(32));
  const number = String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(4, '0');
  // One statement: of two browsers that open the link together, one gets in.
  const b = isB64u(code, 32) ? await c.env.DB.prepare('UPDATE browsers SET code = NULL, sess = ?1, seen = ?2, exp = ?3, number = ?5, about = ?6 WHERE code = ?4 AND exp > ?2 RETURNING id')
    .bind(await sha256Hex(token), c.now, c.now + LINK_MS, await sha256Hex(code as string), number, about(c.req.headers.get('user-agent') || '')).first<{ id: string }>() : null;
  if (!b) fail(401, 'link', 'This link has been used or is more than 10 minutes old. Make a new one in Pantheon.');
  if (old) await endBrowsers(c.env, old.fp, [old.id]);
  return cookie(token, KEEP_MS);
}
/** The cookie again, so that it lasts as long as the sign-in does. */
export const again = (c: Ctx) => cookie(cookieOf(c.req)!, KEEP_MS);
