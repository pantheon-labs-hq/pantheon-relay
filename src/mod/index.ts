// The moderation page's server side: everything on the page's own address (MOD_ORIGIN). The page itself is plain files
// (web/mod/). It has nothing of the players' API, and the players' address has nothing of this one.
//   POST /v1/mod/<step>, JSON, from the page itself only. Before signing in: challenge, signin, door, join.
//   Reading: me, reports, player, traffic, stats, log, staff, errors, tilesets, tiles, reviews. Steps: warn, limit, ban, unban, erase, remove (a public post), resolve,
//   grant, and changes to staff, errors, tilesets and reviews.
// The review of players' map tiles is the owner's alone (Me.owner): other admins see the tilesets, not the tiles.
// Two roles. An admin may do everything. A moderator warns, limits, bans for up to 30 days and closes reports; does not
// see child-safety reports or who made a report; and cannot lift a ban for good, erase, see the log, or
// see how much a player sends.
import { fromHex, friendCode, isB64u, readCode } from '../bytes';
import { DAY, type Env } from '../env';
import { nameKey } from '../format';
import { errorResponse, fail, HttpError, json, pageFile, pageHeaders, parseJson, readBody } from '../http';
import type { Ctx } from '../router';
import { adminAction } from '../routes/reports';
import { listErrors } from '../routes/errors';
import { listReviews, listTilesets, lookAtTiles, readSending, saveReview, sendReviews } from '../routes/tiles';
import { getLimits } from '../limits';
import { relayTraffic, trafficOf, WEEK } from '../newcomers';
import { getKey, isNewKey, KeyRow, standingOf, sysMail } from '../store';
import { dropPublic, plainName } from '../routes/public';
import { addStaff, cleanName, cookie, INVITE_MS, join, makeDoor, Me, needProof, needRecent, newChallenge, note, openDoor, signIn, whoIs } from './signin';
import { siteOf } from './passkey';

const MAX_BODY = 64 * 1024, PAGE = 50;
const FP = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const int = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const skipOf = (v: unknown) => (int(v) ? v : 0);

export const isModHost = (env: Env, url: URL) => !!env.MOD_ORIGIN && url.host === new URL(env.MOD_ORIGIN).host;

export async function modSite(env: Env, req: Request, url: URL, ctx: ExecutionContext, now: number): Promise<Response> {
  let res: Response;
  try { res = await answer(env, req, url, ctx, now); } catch (e) { res = errorResponse(e); }
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(pageHeaders(env.MOD_ORIGIN, { passkeys: true }))) out.headers.set(k, v);
  return out;
}

async function answer(env: Env, req: Request, url: URL, ctx: ExecutionContext, now: number): Promise<Response> {
  const step = /^\/v1\/mod\/([a-z]{2,12})$/.exec(url.pathname)?.[1];
  if (!step) {
    if (url.pathname.startsWith('/v1/')) fail(404, 'not_found', 'No such route.');
    return pageFile(env, req, url, 'mod');
  }
  // Another site can neither send this type nor hide where it comes from.
  if (req.method !== 'POST' || req.headers.get('origin') !== env.MOD_ORIGIN || req.headers.get('content-type') !== 'application/json') fail(403, 'origin', 'Only the moderation page itself can ask this.');
  const body = await readBody(req, MAX_BODY);
  let parsed: Record<string, unknown> | null = null;
  const c: Ctx = { env, req, url, now, body, ctx, json: () => (parsed ??= parseJson(body)) };
  if (step === 'challenge') return json({ challenge: await newChallenge(env, now), rp: siteOf(env.MOD_ORIGIN).rp });
  if (step === 'signin') return json({ ok: true }, 200, { 'set-cookie': await signIn(c) });
  if (step === 'door') return json(await openDoor(c));
  if (step === 'join') return json({ ok: true }, 200, { 'set-cookie': await join(c) });
  const me = await whoIs(c);
  const run = Object.hasOwn(STEPS, step) ? STEPS[step] : fail(404, 'not_found', 'No such step.');
  return run(c, me, step);
}

const admin = (me: Me) => { if (me.staff.role !== 'admin') fail(403, 'not_admin', 'Only an admin can do that.'); };
// The owner: the first admin, whom the relay's admin key let in (signin.ts, ownerDoor).
const isOwner = async (c: Ctx, me: Me) => me.staff.role === 'admin' && (await c.env.DB.prepare("SELECT MIN(id) AS id FROM mod_staff WHERE role = 'admin' AND ended IS NULL").first<{ id: number }>())!.id === me.staff.id;
const owner = async (c: Ctx, me: Me) => { if (!await isOwner(c, me)) fail(403, 'not_owner', 'Only the owner can do that.'); };
type Step = (c: Ctx, me: Me, step: string) => Promise<Response>;

// ---- reading ----
const show: Step = async (c, me) => json({ name: me.staff.name, role: me.staff.role, owner: await isOwner(c, me), ends: me.made + DAY / 2, now: c.now, contact: c.env.CONTACT, waiting: await waiting(c, me), near: me.staff.role === 'admin' ? await nearNow(c) : 0 });
const nearNow = async (c: Ctx) => (await c.env.DB.prepare('SELECT COUNT(DISTINCT fp) AS n FROM near_limit WHERE t > ? AND seen IS NULL').bind(c.now - 2 * DAY).first<{ n: number }>())!.n;
async function waiting(c: Ctx, me: Me) {
  const rows = (await c.env.DB.prepare("SELECT lane, COUNT(*) AS n, MIN(t) AS oldest FROM reports WHERE state = 'open' GROUP BY lane").all<{ lane: string, n: number, oldest: number }>()).results;
  return rows.filter(r => me.staff.role === 'admin' || r.lane !== 'child');
}

interface ReportRow { id: number, target: string, by_fp: string, record: string | null, sealed: number, card_name: string | null, k_state: string | null, k_standing: string | null, k_until: number | null }
const REPORT = "SELECT r.id, r.target, r.by_fp, r.reason, r.lane, r.note, r.record, r.t, r.state, r.closed, r.weight, r.post, EXISTS (SELECT 1 FROM public_posts p WHERE p.id = r.post) AS up, r.evidence IS NOT NULL AS sealed, k.made AS target_made, json_extract(k.card, '$.name') AS card_name, "
  + "k.state AS k_state, k.standing AS k_standing, k.standing_until AS k_until, b.made AS by_made, json_extract(b.card, '$.name') AS by_name, (SELECT COUNT(*) FROM actions a WHERE a.fp = r.target) AS target_actions "
  + "FROM reports r LEFT JOIN keys k ON k.fp = r.target LEFT JOIN keys b ON b.fp = r.by_fp ";
// A name a player chose, without signs that could make it read as something else.
const shown = (name: unknown) => (typeof name === 'string' ? plainName(name) : null);
// A report for the page. A moderator is not told who made it.
function shape(r: ReportRow & Record<string, unknown>, me: Me, now: number) {
  const { by_fp, by_name, by_made, k_state, k_standing, k_until, record, ...rest } = r;
  let rec: { from?: string, text?: string, name?: string } | null = null;
  try { rec = record ? JSON.parse(record) : null; } catch { /* none */ }
  return { ...rest, sealed: !!r.sealed, record: rec ? { feed: rec.from === 'feed', text: rec.text, name: rec.name } : null, card_name: shown(r.card_name), up: !!r.up, code: friendCode(fromHex(r.target)!),
    standing: k_state === null ? null : standingOf({ state: k_state, standing: k_standing!, standing_until: k_until }, now), until: k_until,
    ...(me.staff.role === 'admin' ? { by: by_fp, by_name: shown(by_name), by_made } : {}) };
}
interface Act { fp: string, by: string | null, who: string | null }
const ACTIONS = "SELECT a.id, a.fp, a.what, a.reason, a.since, a.until, a.notice, a.report, a.by, s.name AS who FROM actions a LEFT JOIN mod_staff s ON a.by = 'staff:' || s.id ";
const told = ({ fp: _, by, who, ...a }: Act) => ({ ...a, who: who || (by?.startsWith('staff:') ? 'A former moderator' : 'The admin key') });
const noChild = (me: Me) => (me.staff.role === 'admin' ? '' : " AND r.lane != 'child'");
const reports: Step = async (c, me) => {
  const o = c.json(), closed = o.closed === true, where = (closed ? "WHERE r.state != 'open'" : "WHERE r.state = 'open'") + noChild(me);
  const order = closed ? 'r.closed DESC, r.id DESC' : "CASE r.lane WHEN 'child' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END, r.t, r.id";
  const rows = (await c.env.DB.prepare(REPORT + where + ' ORDER BY ' + order + ' LIMIT ? OFFSET ?').bind(PAGE, skipOf(o.skip)).all<ReportRow & Record<string, unknown>>()).results;
  const total = (await c.env.DB.prepare('SELECT COUNT(*) AS n FROM reports r ' + where).first<{ n: number }>())!.n;
  // What was decided about these players before, so that the page can show it beside each report.
  const fps = [...new Set(rows.filter(r => r.target_actions).map(r => r.target))];
  const past = fps.length ? (await c.env.DB.prepare(ACTIONS + 'WHERE a.fp IN (' + fps.map(() => '?').join(',') + ') ORDER BY a.since DESC, a.id DESC LIMIT 500').bind(...fps).all<Act>()).results : [];
  return json({ reports: rows.map(r => ({ ...shape(r, me, c.now), past: past.filter(a => a.fp === r.target).map(told) })), total, waiting: await waiting(c, me), now: c.now });
};

// One player, by fingerprint, friend code or exact name (a banned player too, who is no longer in the name directory: this
// is how an appeal by e-mail is found). Every look is in the log.
const player: Step = async (c, me) => {
  const db = c.env.DB, q = typeof c.json().find === 'string' ? (c.json().find as string).trim().slice(0, 100) : '';
  if (!q) fail(400, 'bad_request', 'Give a name, a friend code or a fingerprint.');
  const code = FP(q.toLowerCase()) ? null : readCode(q);
  const cols = "SELECT fp, made, state, standing, standing_until, cool_until, listed, json_extract(card, '$.name') AS name FROM keys ";
  type Row = Pick<KeyRow, 'fp' | 'made' | 'state' | 'standing' | 'standing_until' | 'cool_until' | 'listed'> & { name: string | null };
  const rows = (await (FP(q.toLowerCase()) ? db.prepare(cols + 'WHERE fp = ?').bind(q.toLowerCase()) : code ? db.prepare(cols + 'WHERE code_prefix = ? LIMIT 10').bind(code)
    : db.prepare(cols + "WHERE fp IN (SELECT fp FROM names WHERE name_key = ?1) OR lower(json_extract(card, '$.name')) = lower(?2) LIMIT 10").bind(nameKey(q), q)).all<Row>()).results;
  // An identity that is gone (forgotten or erased) may still have actions and reports.
  const fps = rows.map(r => r.fp);
  if (!fps.length && FP(q.toLowerCase())) fps.push(q.toLowerCase());
  const found = await Promise.all(fps.map(async fp => {
    const r = rows.find(x => x.fp === fp);
    const acts = (await db.prepare(ACTIONS + 'WHERE a.fp = ? ORDER BY a.since DESC, a.id DESC LIMIT 100').bind(fp).all<Act>()).results;
    const about = (await db.prepare(REPORT + 'WHERE r.target = ?' + noChild(me) + ' ORDER BY r.t DESC LIMIT 100').bind(fp).all<ReportRow & Record<string, unknown>>()).results;
    const made = (await db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(state = 'abuse'), 0) AS abuse FROM reports WHERE by_fp = ?").bind(fp).first<{ n: number, abuse: number }>())!;
    return { fp, code: friendCode(fromHex(fp)!), gone: !r, name: shown(r?.name), made: r?.made ?? null, listed: !!r?.listed, standing: r ? standingOf(r, c.now) : null, until: r?.standing_until ?? null,
      actions: acts.map(told), reports: about.map(x => shape(x, me, c.now)), reportsMade: me.staff.role === 'admin' ? made : null };
  }));
  const seen = found.filter(f => !f.gone || f.actions.length || f.reports.length);
  for (const f of seen) await note(c, me.staff.id, 'look', { fp: f.fp });
  return json({ players: seen, now: c.now });
};

// New players who came near their daily limit for messages in the last 14 days, those not dealt with first; { fp }: one
// player, new or not, and the look is in the log. Counts and times only (admins).
const NEARS = "SELECT k.fp, k.made, json_extract(k.card, '$.name') AS name, k.state, k.standing, k.standing_until, MAX(n.t) AS last, COALESCE(SUM(n.t IS NOT NULL AND n.seen IS NULL), 0) AS open FROM ";
const traffic: Step = async (c, me) => {
  admin(me);
  const o = c.json(), one = FP(o.fp) ? o.fp : null;
  const rows = (await (one ? c.env.DB.prepare(NEARS + 'keys k LEFT JOIN near_limit n ON n.fp = k.fp WHERE k.fp = ? GROUP BY k.fp').bind(one)
    : c.env.DB.prepare(NEARS + 'near_limit n JOIN keys k ON k.fp = n.fp GROUP BY k.fp ORDER BY open > 0 DESC, last DESC LIMIT 20 OFFSET ?').bind(skipOf(o.skip))).all<Pick<KeyRow, 'fp' | 'made' | 'state' | 'standing' | 'standing_until'> & { name: string | null, open: number }>()).results;
  if (one && rows.length) await note(c, me.staff.id, 'traffic', { fp: one });
  const limits = await getLimits(c.env, c.now);
  const players = await Promise.all(rows.map(async r => ({ fp: r.fp, code: friendCode(fromHex(r.fp)!), name: shown(r.name), made: r.made, standing: standingOf(r, c.now), until: r.standing_until, open: r.open > 0, traffic: await trafficOf(c.env, r, limits, c.now) })));
  return json({ players, total: (await c.env.DB.prepare('SELECT COUNT(DISTINCT fp) AS n FROM near_limit').first<{ n: number }>())!.n, near: await nearNow(c), now: c.now });
};
// The whole relay in numbers and its 10 busiest players, { days: 1 } (today) or 7 (admins). Counts only. The look is in the
// log, once an hour for each person.
const stats: Step = async (c, me) => {
  admin(me);
  const days = c.json().days === WEEK ? WEEK : 1, SEEN = 'The busiest players';
  const r = await relayTraffic(c.env, days, c.now), limits = await getLimits(c.env, c.now);
  if (r.top.length && !await c.env.DB.prepare("SELECT 1 FROM mod_log WHERE staff = ? AND what = 'traffic' AND detail = ? AND t > ? LIMIT 1").bind(me.staff.id, SEEN, c.now - DAY / 24).first()) await note(c, me.staff.id, 'traffic', { detail: SEEN });
  return json({ ...r, days, now: c.now, top: r.top.map(p => ({ fp: p.fp, code: friendCode(fromHex(p.fp)!), name: shown(p.name), send: p.send, publish: p.publish, req: p.req, fresh: isNewKey(p as unknown as KeyRow, c.now, limits.new_key_days), standing: standingOf(p, c.now), until: p.standing_until })) });
};
// { fp, send }: that many messages a day until the player's first week ends; 0 goes back to the usual number; without
// "send" the limit stays and the player leaves the list of those waiting.
const grant: Step = async (c, me) => {
  admin(me);
  const o = c.json(), db = c.env.DB, limits = await getLimits(c.env, c.now), key = FP(o.fp) ? await getKey(c.env, o.fp) : null;
  if (!key) fail(404, 'not_found', 'This player is not on the relay.');
  if (!isNewKey(key!, c.now, limits.new_key_days)) fail(400, 'not_new', 'This player is past the first week and has the full limit already.');
  if (o.send !== undefined && o.send !== 0 && !(int(o.send) && o.send > limits.send_new && o.send <= limits.send)) fail(400, 'bad_request', 'Give a number above ' + limits.send_new + ', up to ' + limits.send + '.');
  await needRecent(c, me);
  const done = [db.prepare('UPDATE near_limit SET seen = ? WHERE fp = ? AND seen IS NULL').bind(c.now, key!.fp)];
  if (o.send === 0) done.push(db.prepare('DELETE FROM grants WHERE fp = ?').bind(key!.fp));
  else if (o.send !== undefined) done.push(db.prepare('INSERT INTO grants (fp, send, t) VALUES (?1, ?2, ?3) ON CONFLICT (fp) DO UPDATE SET send = ?2, t = ?3').bind(key!.fp, o.send, c.now));
  return logged(c, me, 'grant', { fp: key!.fp, detail: o.send === undefined ? 'Left as it is' : (o.send || limits.send_new) + ' messages a day' }, async () => { await db.batch(done); return json({ ok: true }); });
};

const log: Step = async (c, me) => {
  admin(me);
  const rows = (await c.env.DB.prepare("SELECT l.id, l.t, l.what, l.fp, l.report, l.detail, l.done, s.name AS who, json_extract(k.card, '$.name') AS name FROM mod_log l LEFT JOIN mod_staff s ON s.id = l.staff LEFT JOIN keys k ON k.fp = l.fp ORDER BY l.id DESC LIMIT ? OFFSET ?")
    .bind(PAGE, skipOf(c.json().skip)).all()).results;
  return json({ log: rows.map(r => ({ ...r, name: shown(r.name) })), total: (await c.env.DB.prepare('SELECT COUNT(*) AS n FROM mod_log').first<{ n: number }>())!.n, now: c.now });
};

// ---- steps on players and reports ----
// Runs one step with its line in the log.
async function logged(c: Ctx, me: Me, what: string, x: { fp?: string, report?: number | null, detail?: string }, run: () => Promise<Response>): Promise<Response> {
  const id = await note(c, me.staff.id, what, x, 0), drop = () => c.env.DB.prepare('DELETE FROM mod_log WHERE id = ?').bind(id).run();
  let r: Response;
  try { r = await run(); } catch (e) { if (e instanceof HttpError) await drop(); throw e; }
  // A step the relay had already taken (its answer was lost, then sent again) has its line from the first time.
  if ((await r.clone().json() as { again?: boolean }).again) await drop();
  else await c.env.DB.prepare('UPDATE mod_log SET done = 1 WHERE id = ?').bind(id).run();
  return r;
}
const act: Step = async (c, me, step) => {
  const o = c.json(), db = c.env.DB, mod = me.staff.role !== 'admin';
  if (!FP(o.fp)) fail(400, 'bad_request', 'Name the key in "fp".');
  if (step !== 'erase' && !(typeof o.req === 'string' && isB64u(o.req) && o.req.length >= 16)) fail(400, 'bad_request', 'Send a request id in "req".');
  if (step === 'limit' || step === 'ban') {
    if (!(o.days === 0 && step === 'ban') && !(int(o.days) && o.days <= 365)) fail(400, 'bad_request', 'Say how many days (0: for good, a ban only).');
    if (mod && (o.days === 0 || (o.days as number) > 30)) fail(403, 'not_admin', 'A moderator bans or limits for up to 30 days. Ask an admin for more.');
  }
  if (step === 'erase') admin(me);
  if (mod && step !== 'warn') {
    const k = await db.prepare('SELECT state, standing, standing_until FROM keys WHERE fp = ?').bind(o.fp).first<KeyRow>();
    if (k && k.state === 'banned' && k.standing_until === null) fail(403, 'not_admin', 'This player is banned for good. Only an admin can change that.');
  }
  const report = o.report === undefined || o.report === null ? null : o.report;
  if (report !== null) {
    const r = int(report) ? await db.prepare('SELECT target, lane FROM reports WHERE id = ?').bind(report).first<{ target: string, lane: string }>() : null;
    if (!r || r.target !== o.fp || (mod && r.lane === 'child')) fail(400, 'bad_request', 'That report is not about this player.');
  }
  await needProof(c, me);
  const days = step === 'limit' || step === 'ban' ? (o.days === 0 ? 'for good, ' : o.days + ' days, ') : '';
  // What erasing removes includes the player's key in this log.
  const x = { fp: step === 'erase' ? undefined : o.fp as string, report: report as number | null, detail: step === 'erase' ? 'The age rule' : days + String(o.reason || '').slice(0, 200) };
  return logged(c, me, step, x, () => adminAction(c, { role: me.staff.role, by: 'staff:' + me.staff.id }, step));
};
// Takes one public post away, and tells its writer which rule and how to ask about it. { report, reason, notice, req }
const remove: Step = async (c, me) => {
  const o = c.json(), db = c.env.DB, reason = String(o.reason || '').slice(0, 200), notice = String(o.notice || '').slice(0, 2000);
  if (!reason || !notice || !(typeof o.req === 'string' && isB64u(o.req) && o.req.length >= 16 && o.req.length <= 64)) fail(400, 'bad_request', 'Send the "reason", the "notice" and a request id in "req".');
  const r = int(o.report) ? await db.prepare('SELECT target, lane, post FROM reports WHERE id = ?').bind(o.report).first<{ target: string, lane: string, post: string | null }>() : null;
  if (!r || !r.post || (me.staff.role !== 'admin' && r.lane === 'child')) fail(404, 'not_found', 'That report is not about a public post.');
  await needProof(c, me);
  return logged(c, me, 'remove', { fp: r!.target, report: o.report as number, detail: reason }, async () => {
    if (!await dropPublic(c.env, 'id = ?', r!.post)) return json({ ok: true, again: true });
    await db.prepare('INSERT INTO actions (fp, what, reason, since, until, by, notice, report, req) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)').bind(r!.target, 'remove', reason, c.now, 'staff:' + me.staff.id, notice, o.report, o.req).run();
    if (await getKey(c.env, r!.target)) await sysMail(c.env, r!.target, 'mod.notice', { what: 'remove', reason, until: null, notice, appeal: c.env.CONTACT }, c.now);
    return json({ ok: true });
  });
};
const resolve: Step = async (c, me) => {
  const o = c.json(), r = int(o.report) ? await c.env.DB.prepare('SELECT target, lane, state FROM reports WHERE id = ?').bind(o.report).first<{ target: string, lane: string, state: string }>() : null;
  if (!r || (me.staff.role !== 'admin' && r.lane === 'child')) fail(404, 'not_found', 'No such report.');
  if (o.state === r!.state) return json({ ok: true, again: true });
  // Two people on one report: the second is told, not obeyed. Closed reports are opened first.
  if (o.state !== 'open' && r!.state !== 'open') fail(409, 'closed', 'Someone else has closed this report. Read the reports again.');
  await needRecent(c, me);
  return logged(c, me, o.state === 'open' ? 'reopen' : 'close', { fp: r!.target, report: o.report as number, detail: o.state === 'open' ? undefined : String(o.state) }, () => adminAction(c, { role: me.staff.role, by: '' }, 'resolve'));
};

// ---- error reports and map tiles (admins) ----
const errors: Step = async (c, me) => {
  admin(me);
  const o = c.json();
  if (o.set === undefined) return listErrors(c);
  await needRecent(c, me);
  return logged(c, me, 'errors', { detail: String(o.to).slice(0, 20) + ': ' + (Array.isArray(o.set) ? o.set.length : 0) }, () => listErrors(c));
};
const tilesets: Step = async (c, me) => {
  admin(me);
  const o = c.json(), names = (v: unknown) => (Array.isArray(v) ? v.join(', ').slice(0, 200) : '');
  if (o.open === undefined && o.close === undefined) return listTilesets(c);
  await needRecent(c, me);
  return logged(c, me, 'tilesets', { detail: [o.open && 'opened ' + names(o.open), o.close && 'closed ' + names(o.close)].filter(Boolean).join('; ') }, () => listTilesets(c));
};

const tiles: Step = async (c, me) => { await owner(c, me); return lookAtTiles(c); };
// {} or { set }: what was decided. { do: 'save', ... }: a draft. { do: 'send', set, list }: drafts go on to the weekly program,
// and so to every player: the passkey for exactly this list.
const reviews: Step = async (c, me) => {
  await owner(c, me);
  const o = c.json();
  if (o.do === undefined) return listReviews(c);
  if (o.do === 'save') { await needRecent(c, me); return saveReview(c); }
  if (o.do !== 'send') fail(400, 'bad_request', 'No such step.');
  const s = readSending(o);
  await needProof(c, me);
  return logged(c, me, 'reviews', { detail: s.set + ': ' + s.list.length }, () => sendReviews(c, s));
};

// ---- who has access ----
// {}: the people and their devices (a moderator sees only their own). { do: 'add', name, role }: a person, with their link
// (24 hours). { do: 'link', id? }: a new link for a device (one's own: 10 minutes). { do: 'rename' | 'end', id }, and
// { do: 'drop', passkey }: a device goes, with every sign-in made with it.
const staff: Step = async (c, me) => {
  const o = c.json(), db = c.env.DB, mine = me.staff.role !== 'admin', id = int(o.id) ? o.id : me.staff.id;
  if (o.do === undefined) {
    const people = (await db.prepare('SELECT id, name, role, made, ended FROM mod_staff WHERE ended IS NULL' + (mine ? ' AND id = ?1' : ' AND ?1 = ?1') + ' ORDER BY id').bind(me.staff.id).all<{ id: number }>()).results;
    const keys = (await db.prepare('SELECT id, staff, label, made, used FROM mod_passkeys ORDER BY made').all<{ id: string, staff: number }>()).results;
    const open = (await db.prepare("SELECT staff, exp FROM mod_codes WHERE kind = 'door' AND exp > ?").bind(c.now).all<{ staff: number, exp: number }>()).results;
    const signins = (await db.prepare('SELECT staff, COUNT(*) AS n FROM mod_sessions GROUP BY staff').all<{ staff: number, n: number }>()).results;
    return json({ me: me.staff.id, using: me.passkey, now: c.now, people: people.map(p => ({ ...p, link: open.find(x => x.staff === p.id)?.exp ?? null, signins: signins.find(x => x.staff === p.id)?.n ?? 0,
      devices: keys.filter(k => k.staff === p.id).map(({ staff: _, ...k }) => k) })) });
  }
  if (id !== me.staff.id || o.do === 'add') admin(me);
  const who = await db.prepare('SELECT id, name FROM mod_staff WHERE id = ? AND ended IS NULL').bind(id).first<{ id: number, name: string }>();
  if (!who) fail(404, 'not_found', 'That person is not on the list.');
  const name = cleanName(o.name);
  if (o.do === 'add') {
    if (!name || (o.role !== 'mod' && o.role !== 'admin')) fail(400, 'bad_request', 'Give a name and a role.');
    await needProof(c, me);
    return logged(c, me, 'staff', { detail: 'Added ' + name + ' (' + (o.role === 'admin' ? 'admin' : 'moderator') + ')' }, async () => json(await makeDoor(c.env, await addStaff(c.env, name, o.role as string, c.now), c.now, INVITE_MS)));
  }
  if (o.do === 'link') {
    await needProof(c, me);
    return logged(c, me, 'staff', { detail: 'Made a link for a device of ' + who!.name }, async () => json(await makeDoor(c.env, id, c.now, id === me.staff.id ? undefined : INVITE_MS)));
  }
  if (o.do === 'rename') {
    if (!name) fail(400, 'bad_request', 'Give a name.');
    await needRecent(c, me);
    return logged(c, me, 'staff', { detail: who!.name + ' is now called ' + name }, async () => { await db.prepare('UPDATE mod_staff SET name = ? WHERE id = ?').bind(name, id).run(); return json({ ok: true }); });
  }
  if (o.do === 'end') {
    if (id === me.staff.id) fail(400, 'bad_request', 'You cannot take away your own access. Another admin can.');
    await needProof(c, me);
    return logged(c, me, 'staff', { detail: 'Took away the access of ' + who!.name }, async () => {
      await db.batch([db.prepare('UPDATE mod_staff SET ended = ? WHERE id = ?').bind(c.now, id), ...['mod_passkeys', 'mod_sessions', 'mod_codes'].map(t => db.prepare('DELETE FROM ' + t + ' WHERE staff = ?').bind(id))]);
      return json({ ok: true });
    });
  }
  if (o.do === 'drop') {
    const k = typeof o.passkey === 'string' ? await db.prepare('SELECT id, staff, label FROM mod_passkeys WHERE id = ?').bind(o.passkey).first<{ id: string, staff: number, label: string }>() : null;
    if (!k || (mine && k.staff !== me.staff.id)) fail(404, 'not_found', 'That device is not on the list.');
    if (k!.id === me.passkey) fail(400, 'bad_request', 'You are signed in with this device. Remove it from another one.');
    await needProof(c, me);
    return logged(c, me, 'staff', { detail: 'Removed the device ' + k!.label }, async () => {
      await db.batch([db.prepare('DELETE FROM mod_passkeys WHERE id = ?').bind(k!.id), db.prepare('DELETE FROM mod_sessions WHERE passkey = ?').bind(k!.id)]);
      return json({ ok: true });
    });
  }
  return fail(400, 'bad_request', 'No such step.');
};
const signOut: Step = async (c, me) => {
  await c.env.DB.prepare('DELETE FROM mod_sessions WHERE ' + (c.json().all === true ? 'staff = ?' : 'hash = ?')).bind(c.json().all === true ? me.staff.id : me.sess).run();
  return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
};

const STEPS: Record<string, Step> = { me: show, reports, player, traffic, stats, grant, log, staff, errors, tilesets, tiles, reviews, warn: act, limit: act, ban: act, unban: act, erase: act, remove, resolve, signout: signOut };
