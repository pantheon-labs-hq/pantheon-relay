// Public posts: a player shows a post to every player who is signed in, never to the open web. Off unless PUBLIC_POSTS is
// "on" (wrangler.jsonc). Unlike everything friends share, the relay reads and keeps these words, so that they can be
// reported and removed.
//   POST /v1/public { id, text, tag }   writes one. Text only: no links, pictures or cards
//   POST /v1/public { remove: id }      takes one's own away
//   GET  /v1/public                     one's own: { posts, left (today), max }
// They are read on the posts page only (src/posts), a page at a time, newest first.
// Who can't write: a new identity (new_key_days), and one that is limited or banned. Enough reports hide a post until a
// moderator has looked; a report of danger to a child hides it at once
// when an established player sends it.
import { DAY, type Env } from '../env';
import { isB64u } from '../bytes';
import { fail, json } from '../http';
import { sessionAuth } from '../auth';
import { countOf, getLimits, take } from '../limits';
import { everyPage } from '../hub';
import { getKey, isNewKey, standingOf } from '../store';
import { postsOpen } from '../posts/browsers';
import type { Ctx } from '../router';

export const publicOpen = (env: Env) => env.PUBLIC_POSTS === 'on' && postsOpen(env);
export const PUBLIC_MS = 90 * DAY, PUBLIC_TEXT = 500, TAGS = ['build', 'fashion', 'mission', 'riven', 'trade'];
const PAGE = 25, HIDE_AT = 2, HIDE_AGAIN_AT = 5, HIDES_MAX = 500;

// The words as they are shown: as the app's own cleanText (engine/social-posts.js), without marks that turn the reading
// direction around, and also without invisible or blank signs and piles of combining marks, since these come from strangers.
const UNSEEN = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e0fff}]/gu;
const unpiled = (s: string) => s.replace(/(\p{M}{3})\p{M}+/gu, '$1');
export const cleanWords = (s: string) => unpiled(s.replace(/\r\n?/g, '\n').replace(UNSEEN, ' ')).replace(/[ \u00a0]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const SEEN = /[^\p{C}\p{Z}\p{M}]/u;   // one sign that anyone can see
// A player's own name for themselves, without such signs.
export const plainName = (name: unknown) => unpiled(String(name ?? '').replace(UNSEEN, '').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ')).trim().slice(0, 40);
// The same as strangers see it. One that speaks for Pantheon or for the page is left out: the
// page then says "A player", with their friend code as always.
const LOOKS: Record<string, string> = { ...Object.fromEntries([...'\u0430\u0435\u043e\u0440\u0441\u0443\u0445\u0456\u0458\u0455\u0442\u043c\u043d\u043a\u0501\u03bf\u03b1\u03b9\u03c1\u03c4\u03bd'].map((x, i) => [x, [...'aeopcyxijstmhkdoaiptv'][i]])), 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '|': 'i' };
export function strangersName(name: unknown): string | null {
  const s = plainName(name);
  // Read as an eye reads it: lookalike letters and digits as the letters they pass for, without spaces and marks.
  const read = s.normalize('NFKD').toLowerCase().replace(/./gsu, x => LOOKS[x] ?? x).replace(/[^\p{L}\p{N}]/gu, '');
  return !SEEN.test(s) || /^(you|yourfriend|aplayer|pantheon|mitra|lotus|thelotus)$|moderat|admin|(pantheon|lotus|warframe).*(team|staff|support|official)|^(mod|staff|support|system)$|^(staff|support|system)(team|bot|pantheon)/.test(read) || /^(mod|staff|support|system)\b/i.test(s.normalize('NFKC')) ? null : s;
}
// Links and addresses, also with a dot of another kind or a space before it. It can't catch all: reports are for the rest.
const ENDS = 'com|net|org|gg|io|me|tv|ru|cn|xyz|shop|store|site|online|link|info|app|dev|co|cc|to|ly|gl|be|club|top|live|gift|de|uk|fr|pl|br|eu|us|ws|pro|biz|su|tk|vip|fun|page|cloud|space|website';
const LINK = new RegExp(String.raw`:\/\/|\bwww\.|\b[a-z0-9][a-z0-9-]*\.(${ENDS})\b|[a-z0-9]\s+\.(${ENDS})\b|[a-z0-9]\.[a-z]{2,}\/\S|\b\d{1,3}(\.\d{1,3}){3}\b|\S@\S+\.\S`, 'i');
export const hasLink = (s: string) => LINK.test(s.normalize('NFKC').replace(/[\u3002\u2027\u00b7]/g, '.'));

export async function postPublic(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now), o = c.json(), db = c.env.DB;
  // Taking away works also while public posts are off.
  if (o.remove !== undefined) {
    if (!isB64u(o.remove, 16)) fail(400, 'bad_request', 'Name the post in "remove".');
    return json({ removed: await dropPublic(c.env, 'id = ? AND fp = ?', o.remove as string, caller.fp) });
  }
  if (!publicOpen(c.env)) fail(403, 'closed', 'Public posts are not open on this relay.');
  if (!isB64u(o.id, 16) || typeof o.text !== 'string' || o.text.length > 4 * PUBLIC_TEXT || (o.tag && !TAGS.includes(o.tag as string))) fail(400, 'bad_request', 'Send "id" (16 bytes), "text" and a known "tag".');
  const text = cleanWords(o.text as string);
  if (!SEEN.test(text)) fail(400, 'empty', 'Write something first.');
  if (text.length > PUBLIC_TEXT) fail(400, 'too_long', 'A public post has at most ' + PUBLIC_TEXT + ' characters.');
  if (hasLink(text)) fail(400, 'no_links', 'Public posts can\'t hold links or addresses.');
  const key = await getKey(c.env, caller.fp), limits = await getLimits(c.env, c.now);
  if (!key) fail(404, 'not_found', 'This identity is not on the relay.');
  const standing = standingOf(key!, c.now);
  if (standing === 'banned' || standing === 'limited') fail(403, standing, 'This identity can\'t write public posts now: it is ' + standing + '.');
  if (isNewKey(key!, c.now, limits.new_key_days)) fail(403, 'new', 'Public posts open for you ' + limits.new_key_days + ' days after your first connection to the relay.');
  if ((await db.prepare('SELECT COUNT(*) AS n FROM public_posts WHERE fp = ? AND exp > ?').bind(caller.fp, c.now).first<{ n: number }>())!.n >= limits.public_kept) fail(400, 'limit', 'You have ' + limits.public_kept + ' public posts. Delete one first.', { max: limits.public_kept });
  await take(c.env, c.now, caller.fp, 'public', limits.public_day);
  const r = await db.prepare('INSERT OR IGNORE INTO public_posts (id, fp, text, tag, t, exp) VALUES (?, ?, ?, ?, ?, ?)').bind(o.id, caller.fp, text, o.tag || '', c.now, c.now + PUBLIC_MS).run();
  if (r.meta.changes) await everyPage(c.env, { t: 'public' });
  return json({ id: o.id, t: c.now, exp: c.now + PUBLIC_MS });
}
export async function getPublic(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now), limits = await getLimits(c.env, c.now);
  const posts = (await c.env.DB.prepare('SELECT id, text, tag, t, exp, hidden FROM public_posts WHERE fp = ? AND exp > ? ORDER BY n DESC').bind(caller.fp, c.now).all<{ hidden: number }>()).results;
  return json({ posts: posts.map(p => ({ ...p, hidden: !!p.hidden })), left: Math.max(0, limits.public_day - await countOf(c.env, c.now, caller.fp, 'public')), max: PUBLIC_TEXT });
}

// Deletes posts, and takes them off every open page. where: of public_posts, with its values.
export async function dropPublic(env: Env, where: string, ...values: unknown[]): Promise<number> {
  const gone = (await env.DB.prepare('DELETE FROM public_posts WHERE ' + where + ' RETURNING id').bind(...values).all<{ id: string }>()).results.map(r => r.id);
  if (gone.length) await everyPage(env, { t: 'public', gone });
  return gone.length;
}
/** A player who is erased or forgotten: their posts, and what they hid. */
export async function forgetPublic(env: Env, fp: string): Promise<void> {
  await dropPublic(env, 'fp = ?', fp);
  await env.DB.prepare('DELETE FROM public_hides WHERE owner = ?1 OR fp = ?1').bind(fp).run();
}

// ---- reports (routes/reports.ts) ----
export interface PublicPost { id: string, fp: string, text: string, t: number, checked: number, name: string | null }
export const publicPost = (env: Env, id: unknown, now: number) => isB64u(id, 16)
  ? env.DB.prepare("SELECT p.id, p.fp, p.text, p.t, p.checked, json_extract(k.card, '$.name') AS name FROM public_posts p JOIN keys k ON k.fp = p.fp WHERE p.id = ? AND p.exp > ?").bind(id, now).first<PublicPost>() : Promise.resolve(null);
/** After a report: is it time to hide the post until a moderator has looked? */
export async function hideIfReported(env: Env, post: PublicPost): Promise<void> {
  // Once a moderator has cleared the post, only players who hadn't reported it before count.
  const r = (await env.DB.prepare("SELECT COALESCE(SUM(weight), 0) AS w, COALESCE(SUM(lane = 'child' AND weight > 0), 0) AS child, COALESCE(SUM(lane = 'child' AND weight >= 1), 0) AS sure FROM reports r WHERE post = ?1 AND state = 'open' "
    + "AND (?2 = 0 OR NOT EXISTS (SELECT 1 FROM reports o WHERE o.post = ?1 AND o.by_fp = r.by_fp AND o.state != 'open'))").bind(post.id, post.checked).first<{ w: number, child: number, sure: number }>())!;
  // Danger to a child: one report by an established player is enough, or two by others; on a cleared post, two by established ones.
  const child = post.checked ? r.sure >= 2 : r.sure >= 1 || r.child >= 2;
  if (!child && r.w < (post.checked ? HIDE_AGAIN_AT : HIDE_AT)) return;
  const done = await env.DB.prepare('UPDATE public_posts SET hidden = 1 WHERE id = ? AND hidden = 0').bind(post.id).run();
  if (done.meta.changes) await everyPage(env, { t: 'public', gone: [post.id] });
}
/** The last open report on it was closed without a step: it shows again, unless a moderator acted on another one. */
export async function showAgain(env: Env, id: string): Promise<void> {
  if (await env.DB.prepare("SELECT 1 FROM reports WHERE post = ? AND state IN ('open', 'actioned') LIMIT 1").bind(id).first()) return;
  await env.DB.prepare('UPDATE public_posts SET hidden = 0, checked = 1 WHERE id = ?').bind(id).run();
}

// ---- reading, for a browser on the posts page (src/posts); me: the player's fingerprint ----
interface Row { n: number, id: string, fp: string, text: string, tag: string, t: number, key: string, name: string | null }
// { before?, tag? }: a page of them, newest first. Left out: players this one blocked or hid, players who blocked this one,
// and posts that wait for a moderator (the writer still sees them in Pantheon).
export async function readPublic(c: Ctx, me: string) {
  const o = c.json(), limits = await getLimits(c.env, c.now), before = Number.isSafeInteger(o.before) && (o.before as number) > 0 ? o.before as number : Number.MAX_SAFE_INTEGER, tag = TAGS.includes(o.tag as string) ? o.tag as string : '';
  await take(c.env, c.now, me, 'public_read', limits.public_read);
  const rows = (await c.env.DB.prepare("SELECT p.n, p.id, p.fp, p.text, p.tag, p.t, k.rec_pub AS key, json_extract(k.card, '$.name') AS name FROM public_posts p JOIN keys k ON k.fp = p.fp "
    + "WHERE p.n < ?1 AND p.hidden = 0 AND p.exp > ?2 AND (?3 = '' OR p.tag = ?3) AND (k.state != 'banned' OR (k.standing_until IS NOT NULL AND k.standing_until <= ?2)) "
    + 'AND NOT EXISTS (SELECT 1 FROM refuse r WHERE (r.owner = ?4 AND r.fp = p.fp) OR (r.owner = p.fp AND r.fp = ?4)) '
    + 'AND NOT EXISTS (SELECT 1 FROM public_hides h WHERE h.owner = ?4 AND h.fp = p.fp) ORDER BY p.n DESC LIMIT ' + (PAGE + 1)).bind(before, c.now, tag, me).all<Row>()).results;
  const page = rows.slice(0, PAGE), hides = (await c.env.DB.prepare('SELECT COUNT(*) AS n FROM public_hides WHERE owner = ?').bind(me).first<{ n: number }>())!.n;
  return { posts: page.map(({ n: _, fp, ...p }) => ({ ...p, name: strangersName(p.name), mine: fp === me })), next: rows.length > PAGE ? page[page.length - 1].n : null, hides };
}
// { post }: no more of this post's writer here.
// { all: true }: everyone hidden here shows again.
export async function hidePublic(c: Ctx, me: string) {
  const o = c.json(), db = c.env.DB;
  if (o.all === true) { await db.prepare('DELETE FROM public_hides WHERE owner = ?').bind(me).run(); return json({ hides: 0 }); }
  await take(c.env, c.now, me, 'public_hide', (await getLimits(c.env, c.now)).public_hide);
  const post = await publicPost(c.env, o.post, c.now);
  if (!post || post.fp === me) fail(404, 'not_found', 'That post is gone.');
  await db.prepare('INSERT OR IGNORE INTO public_hides (owner, fp) SELECT ?1, ?2 WHERE (SELECT COUNT(*) FROM public_hides WHERE owner = ?1) < ?3').bind(me, post!.fp, HIDES_MAX).run();
  return json({ hides: (await db.prepare('SELECT COUNT(*) AS n FROM public_hides WHERE owner = ?').bind(me).first<{ n: number }>())!.n });
}
