// Reports and the moderators' actions (24-moderation-safety.md). Private evidence arrives sealed to the moderators'
// report key on the reporter's PC; the relay adds its own record from the send log, which is how the moderator,
// and only the moderator, knows who sent a reported private envelope.
import { DAY } from '../env';
import { fail, json } from '../http';
import { forgetLimitsCache, DEFAULT_LIMITS, getLimits, take } from '../limits';
import { eraseKey } from './identity';
import { getKey, isNewKey, standingOf, sysMail } from '../store';
import { adminAuth, sessionAuth } from '../auth';
import { ownerDoor } from '../mod/signin';
import { hmacHex, ipNet, ipSalt } from '../iphash';
import { dayKey } from '../limits';
import { dropPublic, hideIfReported, plainName, showAgain, type PublicPost } from './public';
import type { Ctx } from '../router';

export const REASONS = ['harassment', 'sexual', 'threats', 'spam', 'impersonation', 'rmt', 'cheating', 'personal_info', 'child_safety', 'other'];
const laneOf = (r: string) => (r === 'child_safety' ? 'child' : r === 'threats' || r === 'personal_info' ? 'urgent' : 'normal');
const LANE_ORDER = "CASE lane WHEN 'child' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END";
const FP = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

// The reporter's network, roughly (/24 for IPv4, /48 for IPv6), hashed with the day: same-network reports count once.
async function netHash(c: Ctx) {
  const net = ipNet(c.req.headers.get('cf-connecting-ip') || 'local', 24, 48);
  return (await hmacHex(ipSalt(c.env), 'net|' + dayKey(c.now) + '|' + net)).slice(0, 32);
}

// POST /v1/report { target, reason, note?, hash?, evidence? }
export async function postReport(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  return fileReport(c, caller, c.json());
}
// post: the public post it is about (the posts page): the relay knows who wrote it and what it says.
export async function fileReport(c: Ctx, caller: { fp: string }, o: Record<string, unknown>, post?: PublicPost) {
  if (!FP(o.target)) fail(400, 'bad_request', 'Name the reported key\'s fingerprint in "target".');
  if (typeof o.reason !== 'string' || !REASONS.includes(o.reason)) fail(400, 'bad_request', 'Give one of the reasons: ' + REASONS.join(', ') + '.');
  const note = typeof o.note === 'string' ? o.note.slice(0, 500) : '';
  const hash = typeof o.hash === 'string' && /^[0-9a-f]{64}$/.test(o.hash) ? o.hash : null;
  // Without a report key nobody could open it, so it is not kept.
  const evidence = c.env.REPORT_KEY && typeof o.evidence === 'string' && /^[A-Za-z0-9_-]{1,90000}$/.test(o.evidence) ? o.evidence : null;
  if (o.target === caller.fp) fail(400, 'bad_request', 'You cannot report yourself.');
  const limits = await getLimits(c.env, c.now);
  // One report of a post from one player is enough.
  if (post && await c.env.DB.prepare("SELECT 1 FROM reports WHERE post = ? AND by_fp = ? AND state = 'open'").bind(post.id, caller.fp).first()) return json({ again: true });
  await take(c.env, c.now, caller.fp, 'report', limits.report);
  const me = await getKey(c.env, caller.fp);
  const net = await netHash(c);
  const blocked = await c.env.DB.prepare('SELECT 1 FROM refuse WHERE owner = ? AND fp = ?').bind(o.target, caller.fp).first();
  const sameNet = await c.env.DB.prepare("SELECT 1 FROM reports WHERE target = ? AND ip_day = ? AND state = 'open'").bind(o.target, net).first();
  // (Moderation, 2026-12-25) Reports a moderator closed as abuse of reports, in the last year, lower this reporter's next
  // ones, as the Moderation tab says: half after one, a quarter after two, nothing after three. They are still kept.
  const abuse = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE by_fp = ? AND state = 'abuse'").bind(caller.fp).first<{ n: number }>())!.n;
  // One who is limited or banned: kept as well, and counted as nothing.
  const poor = me && ['limited', 'banned'].includes(standingOf(me, c.now));
  const weight = blocked || sameNet || poor || abuse >= 3 ? 0 : (me && isNewKey(me, c.now, limits.new_key_days) ? 0.25 : 1) / 2 ** abuse;
  // The relay's own record: that the target sent the reported envelope (and from which device, when), from the send
  // log; kept a year while the report is open. (Cost pass, 2026-12-20) The log is kept by sender, so only the target's
  // own entries are looked at: an envelope the target did not send is "not recorded".
  let record: string | null = post ? JSON.stringify({ sender: post.fp, dev: null, rt: post.t, matchesTarget: true, from: 'public', text: post.text, name: plainName(post.name) }) : null;
  if (hash) {
    const s = await c.env.DB.prepare('SELECT fp, dev, rt FROM sendlog WHERE fp = ? AND env_hash = ?').bind(o.target, hash).first<{ fp: string, dev: string, rt: number }>();
    if (s) {
      record = JSON.stringify({ sender: s.fp, dev: s.dev, rt: s.rt, matchesTarget: true });
      await c.env.DB.prepare('UPDATE sendlog SET keep_until = ? WHERE fp = ? AND env_hash = ?').bind(c.now + 365 * DAY, o.target, hash).run();
    } else {
      // A status (presence) has no send-log entry; while it is in the target's feed, its row says who published it.
      const f = await c.env.DB.prepare('SELECT rt FROM feed WHERE owner = ? AND hash = ? AND deleted = 0').bind(o.target, hash).first<{ rt: number }>();
      if (f) record = JSON.stringify({ sender: o.target, dev: null, rt: f.rt, matchesTarget: true, from: 'feed' });
    }
  }
  const r = await c.env.DB.prepare('INSERT INTO reports (target, by_fp, reason, lane, note, env_hash, evidence, record, t, weight, ip_day, post) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(o.target, caller.fp, o.reason, laneOf(o.reason as string), note, hash, evidence, record, c.now, weight, net, post?.id ?? null).first<{ id: number }>();
  if (post) await hideIfReported(c.env, post);
  return json({ id: r!.id, recorded: !!record }, 201);
}

// ---- POST /v1/admin/:action ----
const ACTIONS = ['reports', 'warn', 'limit', 'ban', 'unban', 'resolve', 'limits', 'actions', 'erase'];
const REQ = (x: unknown) => typeof x === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(x);
// A request id seen before: the same key and action answer as the first press did (the standing now, its until).
async function again(c: Ctx, first: { fp: string, what: string, until: number | null }, fp: string, action: string) {
  if (first.fp !== fp || first.what !== action) fail(409, 'req_used', 'This request id was used for another action. Open the action window again.');
  const k = (await getKey(c.env, fp))!;
  return json({ ok: true, again: true, standing: standingOf(k, c.now), until: first.until });
}

// Signed by an admin or moderator key. The moderation page (src/mod) does the same steps for people signed in there.
export async function postAdmin(c: Ctx, action: string) {
  const who = await adminAuth(c.env, c.req, c.url, c.body, c.now);
  // door: the owner's way into the moderation page: a link that works once, for 10 minutes, and adds a device there.
  if (action === 'door') {
    if (who.role !== 'admin') fail(403, 'not_admin', 'Only an admin key opens the moderation page.');
    if (!c.env.MOD_ORIGIN) fail(404, 'not_found', 'This relay has no moderation page.');
    return json(await ownerDoor(c.env, c.now));
  }
  return adminAction(c, { role: who.role, by: who.pub.slice(0, 12) }, action);
}

// by: who did it, as the actions table keeps it: the start of a key, or "staff:<id>" from the moderation page.
export async function adminAction(c: Ctx, who: { role: 'admin' | 'mod', by: string }, action: string) {
  if (!ACTIONS.includes(action)) fail(404, 'not_found', 'No such admin action.');
  const o = c.json(), db = c.env.DB;
  if (action === 'reports') {
    // 100 at a time; skip: how many to pass over (the next page), total: how many there are.
    const state = typeof o.state === 'string' ? o.state : 'open', skip = Number.isSafeInteger(o.skip) && (o.skip as number) > 0 ? o.skip as number : 0;
    const rows = (await db.prepare('SELECT r.*, (SELECT made FROM keys WHERE fp = r.target) AS target_made, (SELECT made FROM keys WHERE fp = r.by_fp) AS by_made, ' +
      '(SELECT COUNT(*) FROM actions a WHERE a.fp = r.target) AS target_actions FROM reports r WHERE state = ? ORDER BY ' + LANE_ORDER + ', t, id LIMIT 100 OFFSET ?').bind(state, skip).all()).results;
    const total = (await db.prepare('SELECT COUNT(*) AS n FROM reports WHERE state = ?').bind(state).first<{ n: number }>())!.n;
    return json({ reports: rows, total });
  }
  if (action === 'actions') {
    if (!FP(o.fp)) fail(400, 'bad_request', 'Name the key in "fp".');
    return json({ actions: (await db.prepare('SELECT * FROM actions WHERE fp = ? ORDER BY since DESC').bind(o.fp).all()).results });
  }
  if (action === 'limits') {
    if (who.role !== 'admin') fail(403, 'not_admin', 'Only an admin key changes the limits.');
    const over: Record<string, number> = {};
    for (const [k, v] of Object.entries((o.limits || {}) as Record<string, unknown>)) if (k in DEFAULT_LIMITS && typeof v === 'number' && v >= 0) over[k] = v;
    await db.prepare("INSERT INTO settings (k, v) VALUES ('limits', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(over)).run();
    forgetLimitsCache();
    return json({ limits: await getLimits(c.env, c.now) });
  }
  if (action === 'resolve') {
    if (!Number.isSafeInteger(o.report) || !['dismissed', 'actioned', 'abuse', 'open'].includes(o.state as string)) fail(400, 'bad_request', 'Send "report" (its id) and "state": dismissed, actioned or abuse, or open to open it again.');
    const open = o.state === 'open';
    const r = await db.prepare('UPDATE reports SET state = ?, closed = ? WHERE id = ? RETURNING env_hash, target, post').bind(o.state, open ? null : c.now, o.report).first<{ env_hash: string | null, target: string, post: string | null }>();
    if (!r) fail(404, 'not_found', 'No such report.');
    // A dismissed report no longer holds its send-log entry for a year; one opened again does.
    if (r!.env_hash && o.state !== 'actioned') await db.prepare('UPDATE sendlog SET keep_until = ? WHERE fp = ? AND env_hash = ?').bind(c.now + (open ? 365 : 30) * DAY, r!.target, r!.env_hash).run();
    if (r!.post && (o.state === 'dismissed' || o.state === 'abuse')) await showAgain(c.env, r!.post);
    return json({ ok: true });
  }
  // (Moderation, 2026-12-22) erase { fp, reason, confirm: fp, report? }: a player known to be under 18. Bans the key for
  // good (an action row, kept, so the same key is banned if it comes back), then deletes everything else the relay holds
  // for it, as Forget me does. Kept: the ban, open reports and the send-log entries they hold; closed reports naming the
  // key (as target or reporter) go now. No notice is sent: the mailbox goes with the rest. Admin keys only; the body must
  // name the key twice (fp and confirm), as it cannot be undone. The child-safety hold does not stop it (a moderator's act).
  if (action === 'erase') {
    if (who.role !== 'admin') fail(403, 'not_admin', 'Only an admin key erases an identity.');
    if (!FP(o.fp) || o.confirm !== o.fp) fail(400, 'bad_request', 'Name the key in "fp" and again in "confirm": erasing cannot be undone.');
    const reason = typeof o.reason === 'string' && o.reason ? o.reason.slice(0, 200) : 'The age rule (18 or older)';
    const had = await getKey(c.env, o.fp as string);
    await db.batch([
      db.prepare('INSERT INTO actions (fp, what, reason, since, until, by, notice, report) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)')
        .bind(o.fp, 'ban', reason, c.now, who.by, 'Erased: the relay keeps only this ban.', Number.isSafeInteger(o.report) ? o.report : null),
      db.prepare("DELETE FROM reports WHERE (target = ?1 OR by_fp = ?1) AND state != 'open'").bind(o.fp),
      db.prepare('UPDATE mod_log SET fp = NULL WHERE fp = ?').bind(o.fp)]);
    await eraseKey(c.env, o.fp as string, c.now);
    return json({ ok: true, erased: !!had });
  }
  // warn, limit, ban, unban: a key, a reason, and the statement of reasons sent to the player.
  if (!FP(o.fp)) fail(400, 'bad_request', 'Name the key in "fp".');
  const key = await getKey(c.env, o.fp as string);
  if (!key) fail(404, 'not_found', 'No such key on the relay.');
  const reason = typeof o.reason === 'string' ? o.reason.slice(0, 200) : '';
  const notice = typeof o.notice === 'string' ? o.notice.slice(0, 2000) : '';
  if (!reason || !notice) fail(400, 'bad_request', 'Every action needs a "reason" (the rule) and a "notice" (the statement of reasons the player gets: what, which rule, how long, how to appeal).');
  // (Request id, 2026-12-23) req: one id per action window of the page, sent with each press. Seen before for this key
  // and action: the first action's result again (again: true), nothing written and no second notice. Seen for another
  // key or action: refused. Without req (an older page) every press is an action, as before.
  if (o.req !== undefined && !REQ(o.req)) fail(400, 'bad_request', 'A "req" is 16 to 64 letters, digits, - or _.');
  const req = typeof o.req === 'string' ? o.req : null;
  if (req) {
    const first = await db.prepare('SELECT fp, what, until FROM actions WHERE req = ?').bind(req).first<{ fp: string, what: string, until: number | null }>();
    if (first) return again(c, first, o.fp as string, action);
  }
  const days = Number.isSafeInteger(o.days) ? o.days as number : action === 'limit' ? 7 : action === 'ban' ? 7 : 0;
  const until = action === 'warn' ? c.now + 90 * DAY : (action === 'limit' || action === 'ban') && days > 0 ? c.now + days * DAY : null;
  // INSERT OR IGNORE: two presses at once with one req both pass the look above; the unique index keeps one row, and
  // the press whose row was not written sends no notice.
  const stmts = [db.prepare('INSERT OR IGNORE INTO actions (fp, what, reason, since, until, by, notice, report, req) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(o.fp, action, reason, c.now, until, who.by, notice, Number.isSafeInteger(o.report) ? o.report : null, req)];
  // (Review, 2026-12-25) A ban or limit that still runs is not ended by a lighter step; one that has lapsed is. Before, a
  // key once banned for a time kept state 'banned' after it, so later warnings and limits did nothing, and a warning
  // ended a running limit.
  const lapsed = '(standing_until IS NOT NULL AND standing_until <= ?3)';
  if (action === 'warn') stmts.push(db.prepare("UPDATE keys SET state = 'ok', standing = 'warned', standing_until = ?1 WHERE fp = ?2 AND ((state != 'banned' AND standing != 'limited') OR " + lapsed + ')').bind(until, o.fp, c.now));
  if (action === 'limit') stmts.push(db.prepare("UPDATE keys SET state = 'ok', standing = 'limited', standing_until = ?1 WHERE fp = ?2 AND (state != 'banned' OR " + lapsed + ')').bind(until, o.fp, c.now));
  if (action === 'ban') stmts.push(db.prepare("UPDATE keys SET state = 'banned', standing = 'banned', standing_until = ? WHERE fp = ?").bind(until, o.fp),
    db.prepare('DELETE FROM names WHERE fp = ?').bind(o.fp));
  if (action === 'unban') stmts.push(db.prepare("UPDATE keys SET state = 'ok', standing = 'good', standing_until = NULL WHERE fp = ?").bind(o.fp));
  const done = await db.batch(stmts);
  if (action === 'ban') await dropPublic(c.env, 'fp = ?', o.fp);
  if (req && !done[0].meta.changes) {
    const first = (await db.prepare('SELECT fp, what, until FROM actions WHERE req = ?').bind(req).first<{ fp: string, what: string, until: number | null }>())!;
    return again(c, first, o.fp as string, action);
  }
  await sysMail(c.env, o.fp as string, 'mod.notice', { what: action, reason, until, notice, appeal: c.env.CONTACT }, c.now);
  const k = (await getKey(c.env, o.fp as string))!;
  return json({ ok: true, standing: standingOf(k, c.now), until });
}
