// The browsers a player lets read posts (the posts page). Pantheon, signed in as always, makes a link that works once and
// for 10 minutes. The browser that opens it hands in its own public key and then waits: the player compares a number, which
// both sides work out from that key, and lets it in from Pantheon. Until then it gets nothing. A sign-in reads the posts
// parts of the player's friends' feeds and nothing else: it can't send, publish, read mail, or change the identity. What it
// reads is sealed; the keys reach it in a box that Pantheon seals to that browser's key, and the relay can't open.
//   POST /v1/browsers { id, code }        a link. code: the SHA-256 of the link's code. { url, exp }
//   POST /v1/browsers { id, box, parts }  lets the browser that opened it in; later, a newer box (new keys, other friends)
//   POST /v1/browsers { end: [id] | "all" }   signs browsers out
//   GET  /v1/browsers                     the player's browsers, when each was last used, and one that waits, with its key
import { DAY, type Env } from '../env';
import { b64u, isB64u, randomBytes } from '../bytes';
import { sha256Hex } from '../crypto';
import { fail, json } from '../http';
import { sessionAuth } from '../auth';
import { getLimits, take } from '../limits';
import { hubFor } from '../hub';
import { pagesPublished } from '../pages/render';
import type { Ctx } from '../router';

export const LINK_MS = 10 * 60_000, KEEP_MS = 30 * DAY, LAST_MS = 90 * DAY, BOX_MAX = 400_000, HOUR = 3600_000;
// The second is the sign-in of a browser that waits: one it has already stays until the new one is let in.
const COOKIE = '__Host-posts', WAITS = '__Host-posts-new';
export const cookie = (value: string, ms: number, name = COOKIE) => `${name}=${value}; Path=/; Max-Age=${Math.floor(ms / 1000)}; Secure; HttpOnly; SameSite=Strict`;
/** The page is offered only with an address of its own, and once the privacy notice is published. */
export const postsOpen = (env: Env) => !!env.POSTS_ORIGIN && pagesPublished(env);

const isBox = (v: unknown): v is string => typeof v === 'string' && v.length <= BOX_MAX && isB64u(v) && v.length > 38;

/** Which parts of whose feeds a browser may be given. */
export type Parts = Record<string, string[]>;
const isParts = (v: unknown): v is Parts => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length <= 1000
  && Object.entries(v).every(([fp, ids]) => /^[0-9a-f]{64}$/.test(fp) && Array.isArray(ids) && ids.length <= 32 && ids.every(x => isB64u(x, 16)));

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
    if (!isBox(o.box) || !isParts(o.parts)) fail(400, 'bad_request', 'Send the sealed "box" for this browser, and which "parts" it may be given.');
    await take(c.env, c.now, caller.fp, 'browser_box', limits.browser_box);
    const r = await db.prepare('UPDATE browsers SET exp = CASE WHEN box IS NULL THEN ?5 ELSE exp END, box = ?1, parts = ?6 WHERE id = ?2 AND fp = ?3 AND sess IS NOT NULL AND exp > ?4')
      .bind(o.box, id, caller.fp, c.now, c.now + KEEP_MS, JSON.stringify(o.parts)).run();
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
  const rows = (await c.env.DB.prepare('SELECT id, about, made, seen, box IS NOT NULL AS used, pub, mac, exp FROM browsers WHERE fp = ? AND exp > ? AND sess IS NOT NULL ORDER BY made').bind(caller.fp, c.now).all<{ used: number, pub: string, mac: string }>()).results;
  // pub and mac: only while it waits to be let in
  return json({ browsers: rows.map(({ pub, mac, ...r }) => ({ ...r, used: !!r.used, ...(r.used ? {} : { pub, mac }) })) });
}
/** Signs a player's browsers out: those named, those a PC let in, or (null) all of them. */
export async function endBrowsers(env: Env, fp: string, ids: string[] | null, dev?: string): Promise<number> {
  const sql = 'DELETE FROM browsers WHERE fp = ?' + (ids ? ' AND id IN (' + ids.map(() => '?').join(',') + ')' : '') + (dev ? ' AND dev = ?' : '') + ' RETURNING id';
  if (ids && !ids.length) return 0;
  const gone = (await env.DB.prepare(sql).bind(fp, ...(ids || []), ...(dev ? [dev] : [])).all<{ id: string }>()).results.map(r => r.id);
  if (gone.length) await hubFor(env, fp).closeBrowsers(gone);
  return gone.length;
}
// On the hour: sign-ins that have ended go, and a page that is still open on one is told.
export async function expireBrowsers(env: Env, now: number): Promise<number> {
  const gone = (await env.DB.prepare('DELETE FROM browsers WHERE exp <= ? RETURNING id, fp').bind(now).all<{ id: string, fp: string }>()).results, by = new Map<string, string[]>();
  for (const b of gone) by.set(b.fp, (by.get(b.fp) || []).concat(b.id));
  for (const [fp, ids] of by) await hubFor(env, fp).closeBrowsers(ids);
  return gone.length;
}

// ---- the browser's side ----
export interface Browser { id: string, fp: string, box: string, parts: Parts }
const tokenIn = (req: Request, name: string) => new RegExp('(?:^|;\\s*)' + name + '=([A-Za-z0-9_-]{43})(?:;|$)').exec(req.headers.get('cookie') || '')?.[1];
interface Row { id: string, fp: string, box: string | null, parts: string | null, made: number, seen: number }
const signedIn = async (c: Ctx, name = COOKIE) => {
  const token = tokenIn(c.req, name);
  return token ? c.env.DB.prepare('SELECT id, fp, box, parts, made, seen FROM browsers WHERE sess = ? AND exp > ?').bind(await sha256Hex(token), c.now).first<Row>() : null;
};
// Looked up anew for every request: a browser that is signed out reads nothing more. 30 days from each visit, and 90 from
// the start however often it is used.
export async function whoReads(c: Ctx): Promise<Browser> {
  const b = await signedIn(c);
  if (!b || !b.box || !b.parts) fail(401, 'signin', 'Sign in from Pantheon first.');
  if (c.now - b!.seen >= HOUR) await c.env.DB.prepare('UPDATE browsers SET seen = ?, exp = ? WHERE id = ?').bind(c.now, Math.min(c.now + KEEP_MS, b!.made + LAST_MS), b!.id).run();
  return { id: b!.id, fp: b!.fp, box: b!.box!, parts: JSON.parse(b!.parts!) as Parts };
}
// "Chrome on Android": enough to know one's own browser by, and all that is kept of what the browser says about itself.
export function about(agent: string): string {
  const first = (list: [string, RegExp][]) => list.find(([, r]) => r.test(agent))?.[0];
  const app = first([['Edge', /Edg(e|A|iOS)?\//], ['Opera', /OPR\//], ['Samsung Internet', /SamsungBrowser\//], ['Firefox', /(Firefox|FxiOS)\//], ['Chrome', /(Chrome|CriOS)\//], ['Safari', /Safari\//]]) || 'A browser';
  const on = first([['iPhone', /iPhone/], ['iPad', /iPad/], ['Android', /Android/], ['Windows', /Windows/], ['Mac', /Macintosh/], ['Linux', /Linux/]]);
  return on ? app + ' on ' + on : app;
}
/** The link's code, used once, and this browser's own public key: it waits from now on, for 10 minutes. */
export async function join(c: Ctx): Promise<Response> {
  const { code, pub, mac } = c.json(), token = b64u(randomBytes(32));
  if (!isB64u(pub, 32) || !isB64u(mac, 32)) fail(400, 'bad_request', 'Send this browser\'s key in "pub", with its "mac".');
  // One statement: of two browsers that open the link together, one is taken.
  const b = isB64u(code, 32) ? await c.env.DB.prepare('UPDATE browsers SET code = NULL, sess = ?1, seen = ?2, exp = ?3, pub = ?5, mac = ?6, about = ?7 WHERE code = ?4 AND exp > ?2 RETURNING id')
    .bind(await sha256Hex(token), c.now, c.now + LINK_MS, await sha256Hex(code as string), pub, mac, about(c.req.headers.get('user-agent') || '')).first<{ id: string }>() : null;
  if (!b) fail(401, 'link', 'This link has been used or is more than 10 minutes old. Make a new one in Pantheon.');
  return json({ id: b!.id }, 200, { 'set-cookie': cookie(token, LINK_MS, WAITS) });
}
/** Has the player let it in? Then this is the browser's sign-in from now on, and the one it had before ends. */
export async function enter(c: Ctx): Promise<Response> {
  const b = await signedIn(c, WAITS);
  if (!b) fail(401, 'waited', 'Pantheon did not let this browser in. Make a new link there.');
  if (c.json().cancel === true) { await endBrowsers(c.env, b!.fp, [b!.id]); return json({ ok: true }, 200, { 'set-cookie': cookie('', 0, WAITS) }); }
  if (!b!.box) return json({ waiting: true });
  const old = await signedIn(c);
  if (old && old.id !== b!.id) await endBrowsers(c.env, old.fp, [old.id]);
  const res = json({ id: b!.id });
  res.headers.append('set-cookie', cookie(tokenIn(c.req, WAITS)!, KEEP_MS));
  res.headers.append('set-cookie', cookie('', 0, WAITS));
  return res;
}
/** The cookie again, so that it lasts as long as the sign-in does. */
export const again = (c: Ctx) => cookie(tokenIn(c.req, COOKIE)!, KEEP_MS);
