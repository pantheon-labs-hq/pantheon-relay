// Error reports: what went wrong in a player's Pantheon, so that it can be patched. Pantheon removes names, paths, ids
// and addresses before it sends anything (helper/Pantheon.ErrorReports.psm1); cleanText here does it a second time.
// No session, no signature and no tag on purpose: a report is never tied to a player or a PC, and only the day is kept.
// What it refuses: any report while the privacy page is not published; a field it does not know is never kept.
import { DAY } from '../env';
import { adminAuth } from '../auth';
import { utf8 } from '../bytes';
import { sha256Hex } from '../crypto';
import { fail, HttpError, json } from '../http';
import { dayKey, getLimits, ipHash, load, take } from '../limits';
import { pagesPublished } from '../pages/render';
import type { Env } from '../env';
import type { Ctx } from '../router';

export const MAX_ERRORS_BODY = 64 * 1024;
export const ERRORS_KEEP_MS = 180 * DAY;
const PER_REPORT = 20, FRAMES = 8, PAGE = 50;
const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,4}(-dev)?$/, WIN = /^(\d{1,2}\.\d{1,2}\.\d{1,6})?$/, ID = /^[0-9a-f]{32}$/;
const SOURCES = ['helper', 'page', 'crash'];
// A frame: a Pantheon command or function, its file and line ("Update-PantheonTrail Pantheon.Trail.psm1:120").
const FRAME = /^[A-Za-z0-9_$.<>-]{0,80} ?[A-Za-z0-9_.-]{1,60}\.(psm1|ps1|js|cs|html):\d{1,6}$/;
const STATES = ['open', 'fixed', 'ignored'];

// Places on the internet Pantheon itself talks to; any other address could say something about the player.
const HOSTS = /^https?:\/\/((?:[a-z0-9-]+\.)*(?:warframe\.com|warframe\.market|github\.com|pantheon-labs-hq\.com))(?![a-z0-9.-])/i;

// An error's text without what could name a player: addresses, paths, e-mail, long ids and quoted values. A quoted word
// stays only where the language itself puts a name from the code there ("The property 'x' cannot be found").
// The same rules, in the same order, as ConvertTo-PantheonErrorText; test/fixtures/error-texts.json checks both.
export function cleanText(s: string, max: number): string {
  return s.slice(0, 4000).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/\bhttps?:\/\/[^\s'"<>)]*/gi, u => { const m = HOSTS.exec(u); return m ? '<' + m[1].toLowerCase() + '>' : '<address>'; })
    .replace(/(?:\b[A-Za-z]:[\\/]|\\\\|file:\/\/|\/(?:home|Users|mnt|tmp)\/).*?(?=['"](?:[\s.,;:)]|$)|$)/gi, '<path>')
    .replace(/[^\s'"]*\\[^\s'"]*/g, '<path>')
    .replace(/[^\s'"<>@]+@[^\s'"<>@]+/g, '<email>')
    // What a JSON reader puts after its own words is the file itself; and any JSON quoted in a text, whose quotes would not pair.
    .replace(/(\([0-9]+\): |\bInvalid JSON primitive: ).*$/gi, '$1<value>')
    .replace(/[\[{]\s*["{\[].*$/g, '<value>')
    .replace(/(\b(?:property|term|method|parameter|named|name|command|function|cmdlet|variable|type|reading|setting)s? \(?)(["'])([A-Za-z_$][A-Za-z0-9_$.-]{0,60})\2/gi, '$1`$3`')
    .replace(/"[^"]*"|(?<![A-Za-z0-9])'.*?'(?![A-Za-z0-9])|\u201c[^\u201d]*\u201d/g, '<value>')
    // The quotes other languages use.
    .replace(/[\u201e\u201c\u201f][^\u201c\u201d]*[\u201c\u201d]|\u00ab[^\u00bb]*\u00bb|\u2039[^\u203a]*\u203a|[\u2018\u201a].*?[\u2018\u2019](?![A-Za-z0-9])/g, '<value>')
    .replace(/(?<![A-Za-z0-9])['"\u201c][^'"]*$|[\u201e\u201c\u2018\u201a\u00ab\u2039].*$/g, '<value>')   // a quotation without its end: the text was cut inside it
    .replace(/\b[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\b/g, '<ip>')
    .replace(/\b(?:[0-9a-f]{0,4}:){3,}[0-9a-f]{0,4}/gi, '<ip>')
    .replace(/\b[0-9a-f]{16,}\b/gi, '<id>')
    .replace(/(?<![A-Za-z0-9_-])(?=[A-Za-z_-]*[0-9])(?=[0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}/g, '<id>')
    .replace(/ {2,}/g, ' ').trim().slice(0, max);
}
const fold = (s: string) => s.replace(/\d+/g, '#');

interface Report { src: string, step: string, type: string, msg: string, stack: string[], n: number, first: number }
// A report made again from its checked fields alone, or null.
export function cleanReport(v: unknown): Report | null {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  if (typeof r.src !== 'string' || !SOURCES.includes(r.src) || typeof r.step !== 'string' || typeof r.msg !== 'string') return null;
  if (typeof r.type !== 'string' || !/^[A-Za-z0-9_.+`-]{0,120}$/.test(r.type)) return null;
  if (!Array.isArray(r.stack) || r.stack.length > FRAMES || !r.stack.every(f => typeof f === 'string' && FRAME.test(f))) return null;
  if (!Number.isInteger(r.n) || (r.n as number) < 1 || (r.n as number) > 1e6 || (r.first !== 0 && r.first !== 1)) return null;
  const step = cleanText(r.step, 80), msg = cleanText(r.msg, 500);
  if (!step && !msg) return null;
  return { src: r.src, step, type: r.type, msg, stack: r.stack as string[], n: r.n as number, first: r.first };
}
// One kind of error: where it happened and its text, without the numbers in it (a line moves with every version).
const kindOf = async (r: Report) => (await sha256Hex(utf8(JSON.stringify(['PNERR1', r.src, fold(r.step), r.type, fold(r.msg), (r.stack[0] || '').replace(/:\d+$/, '')])))).slice(0, 32);

// Whether error reports are taken now: the privacy page is out, and the admin has not set the day's number to 0.
export async function errorsOpen(env: Env, now: number): Promise<boolean> {
  return pagesPublished(env) && (await getLimits(env, now)).errors_day > 0;
}

// 1, 0 or -1 for two versions; a "-dev" build counts as its number.
export function versionOrder(a: string, b: string): number {
  const x = a.split('-')[0].split('.').map(Number), y = b.split('-')[0].split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}

// POST /v1/errors { v: 1, app, win, errors: [{ src, step, type, msg, stack, n, first }] }
export async function postErrors(c: Ctx) {
  const limits = await getLimits(c.env, c.now), db = c.env.DB;
  if (!(await errorsOpen(c.env, c.now))) fail(403, 'errors_closed', 'This relay does not take error reports now.');
  // Reports give way to players' mail: past half the day's requests they wait for another day.
  if (await load(c.env, c.now) >= 0.5) fail(503, 'busy', 'The relay is busy. Send the report another day.');
  const o = c.json(), app = o.app, win = o.win;
  if (o.v !== 1 || typeof app !== 'string' || !VERSION.test(app) || typeof win !== 'string' || !WIN.test(win) || !Array.isArray(o.errors) || !o.errors.length || o.errors.length > PER_REPORT) {
    fail(400, 'bad_request', 'Send v 1, "app", "win" and 1 to ' + PER_REPORT + ' "errors".');
  }
  const list = (o.errors as unknown[]).map(cleanReport);
  if (list.includes(null)) fail(400, 'bad_error', 'A report is not in the right shape.');
  const net = await ipHash(c.env, c.req, c.now);
  await take(c.env, c.now, net, 'errors_net', limits.errors_net);
  await take(c.env, c.now, '*', 'errors_day', limits.errors_day, list.length);
  const byId = new Map<string, Report>();
  for (const r of list as Report[]) {
    const id = await kindOf(r), had = byId.get(id);
    if (had) { had.n += r.n; had.first = Math.max(had.first, r.first); } else byId.set(id, r);
  }
  // Kinds not seen before have a limit of their own for each network; past it only the known ones are counted.
  const all = [...byId.keys()], had = new Set((await db.prepare('SELECT id FROM errors WHERE id IN (' + all.map(() => '?').join(',') + ')').bind(...all).all<{ id: string }>()).results.map(x => x.id));
  const fresh = all.filter(id => !had.has(id));
  if (fresh.length) {
    try { await take(c.env, c.now, net, 'errors_new', limits.errors_new, fresh.length); } catch (e) {
      if (!(e instanceof HttpError && e.status === 429)) throw e;
      for (const id of fresh) byId.delete(id);
      if (!byId.size) return json({ ok: true, kept: 0 });
    }
  }
  const day = dayKey(c.now), stmts: D1PreparedStatement[] = [];
  for (const [id, r] of byId) {
    // A new kind only while there is room, so made-up errors cannot fill the storage; the text of a known one is that of
    // its newest report (its stack has the newest line numbers).
    stmts.push(db.prepare('INSERT INTO errors (id, src, step, type, msg, stack, first_day, last_day) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7 '
      + 'WHERE EXISTS (SELECT 1 FROM errors WHERE id = ?1) OR (SELECT COUNT(*) FROM errors) < ?8 '
      + 'ON CONFLICT (id) DO UPDATE SET step = excluded.step, msg = excluded.msg, stack = excluded.stack, last_day = excluded.last_day')
      .bind(id, r.src, r.step, r.type, r.msg, JSON.stringify(r.stack), day, limits.errors_kinds));
    stmts.push(db.prepare('INSERT INTO error_counts (id, app, win, n, pcs, last_day) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM errors WHERE id = ?1) '
      + 'AND (EXISTS (SELECT 1 FROM error_counts WHERE id = ?1 AND app = ?2 AND win = ?3) OR (SELECT COUNT(*) FROM error_counts WHERE id = ?1) < 100) '
      + 'ON CONFLICT (id, app, win) DO UPDATE SET n = n + excluded.n, pcs = pcs + excluded.pcs, last_day = excluded.last_day')
      .bind(id, app, win, r.n, r.first, day));
  }
  const done = await db.batch(stmts);
  // An error marked fixed that comes from that version or a later one is open again.
  const ids = [...byId.keys()];
  const back = (await db.prepare("SELECT id, fixed FROM errors WHERE state = 'fixed' AND id IN (" + ids.map(() => '?').join(',') + ')').bind(...ids).all<{ id: string, fixed: string }>()).results
    .filter(x => versionOrder(app as string, x.fixed) >= 0);
  if (back.length) await db.batch(back.map(x => db.prepare("UPDATE errors SET state = 'open' WHERE id = ?").bind(x.id)));
  return json({ ok: true, kept: done.filter((d, i) => i % 2 === 1 && d.meta.changes).length });
}

// POST /v1/admin/errors { state?, skip? }: the kinds in that state, the newest first, 50 at a time, with their counts.
// { set: [ids], to: 'open' | 'fixed' | 'ignored', version? }: marks some first ("fixed" names the version that has the fix).
export async function postAdminErrors(c: Ctx) {
  const caller = await adminAuth(c.env, c.req, c.url, c.body, c.now);
  if (caller.role !== 'admin') fail(403, 'not_admin', 'Only an admin can do that.');
  return listErrors(c);
}
// The same for the moderation page, which has checked who asks.
export async function listErrors(c: Ctx) {
  const o = c.json(), db = c.env.DB, state = o.state === undefined ? 'open' : o.state, skip = o.skip === undefined ? 0 : o.skip;
  if (typeof state !== 'string' || !STATES.includes(state) || !Number.isSafeInteger(skip) || (skip as number) < 0) fail(400, 'bad_request', 'Give a "state" (' + STATES.join(', ') + ') and how many to "skip".');
  if (o.set !== undefined) {
    if (!Array.isArray(o.set) || !o.set.length || o.set.length > 50 || !o.set.every(x => typeof x === 'string' && ID.test(x)) || typeof o.to !== 'string' || !STATES.includes(o.to)
      || (o.to === 'fixed' && !(typeof o.version === 'string' && VERSION.test(o.version)))) fail(400, 'bad_request', 'Send up to 50 ids in "set", "to", and for "fixed" the "version" with the fix.');
    await db.batch((o.set as string[]).map(id => db.prepare('UPDATE errors SET state = ?2, fixed = CASE WHEN ?2 = \'fixed\' THEN ?3 ELSE fixed END WHERE id = ?1').bind(id, o.to, o.to === 'fixed' ? o.version : null)));
  }
  const rows = (await db.prepare('SELECT * FROM errors WHERE state = ? ORDER BY last_day DESC, id LIMIT ? OFFSET ?').bind(state, PAGE, skip).all<Record<string, unknown>>()).results;
  const total = (await db.prepare('SELECT COUNT(*) AS n FROM errors WHERE state = ?').bind(state).first<{ n: number }>())!.n;
  const counts = rows.length ? (await db.prepare('SELECT id, app, win, n, pcs, last_day FROM error_counts WHERE id IN (' + rows.map(() => '?').join(',') + ')').bind(...rows.map(r => r.id)).all<{ id: string }>()).results : [];
  return json({ errors: rows.map(r => ({ ...r, stack: JSON.parse(r.stack as string), counts: counts.filter(x => x.id === r.id).map(({ id: _, ...rest }) => rest) })), total });
}

// Once a day: a kind that nobody has reported for 180 days, and its counts.
export async function expireErrors(env: Env, now: number): Promise<number> {
  const before = dayKey(now - ERRORS_KEEP_MS);
  const gone = (await env.DB.prepare('DELETE FROM errors WHERE last_day < ?').bind(before).run()).meta.changes;
  await env.DB.prepare('DELETE FROM error_counts WHERE last_day < ? OR id NOT IN (SELECT id FROM errors)').bind(before).run();
  return gone;
}
