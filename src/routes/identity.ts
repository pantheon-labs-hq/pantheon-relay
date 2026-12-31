// Identity: sessions, device lists (with cooling-off), key cards, the name directory, "me", export and forget.
import type { Env } from '../env';
import { DAY } from '../env';
import { codePrefix, friendCode, fromB64u, fromHex, hex, readCode } from '../bytes';
import { sha256Hex } from '../crypto';
import { Card, checkCard, checkDeviceList, DeviceList, nameKey, verifyCardSig, verifyDeviceList } from '../format';
import { fail, json } from '../http';
import { appendLog } from '../klog';
import { countKeys, getLimits, ipHash, take, weekKey } from '../limits';
import { coolingOff, getKey, KeyRow, standingFromActions, standingOf, sysMail } from '../store';
import { deviceAuth, dropSessionCache, openSession, sessionAuth, DeviceCaller } from '../auth';
import { hubFor } from '../hub';
import { endBrowsers } from '../posts/browsers';
import { forgetPublic } from './public';
import { markGone } from '../backup';
import type { Ctx } from '../router';

export const COOL_MS = 72 * 3600 * 1000;

// ---- POST /v1/session ----
export async function postSession(c: Ctx) {
  const caller = await deviceAuth(c.env, c.req, c.url, c.body, c.now);
  if (!caller.known) fail(401, 'auth_unknown', 'The relay does not know this identity yet: publish its card first.');
  const o = c.json();
  const limits = await getLimits(c.env, c.now);
  await take(c.env, c.now, caller.fp, 'session', limits.session);
  if (o.all === true) {
    const r = await c.env.DB.prepare('DELETE FROM sessions WHERE fp = ?').bind(caller.fp).run();
    dropSessionCache(caller.fp);
    await hubFor(c.env, caller.fp).closeSockets(caller.fp);
    await endBrowsers(c.env, caller.fp, null);
    return json({ ended: r.meta.changes });
  }
  const s = await openSession(c.env, caller, c.now);
  await c.env.DB.prepare('UPDATE keys SET seen = ? WHERE fp = ?').bind(Math.floor(c.now / DAY) * DAY, caller.fp).run();
  return json({ token: s.token, exp: s.exp, fp: caller.fp });
}

// ---- device lists ----
// Applies a newer device list for a known key. Who may sign (20-relay.md, 10-step1-identity.md):
// the recovery key, any change; a device on the current list, a list that only adds devices, outside cooling-off.
// Every accepted list after the first starts 72 hours of cooling-off and tells the player's devices.
export async function applyDeviceList(env: Env, key: KeyRow, dl: DeviceList, caller: DeviceCaller, now: number): Promise<'same' | 'applied'> {
  if (dl.id !== key.rec_pub) fail(400, 'bad_list', 'The device list is for another identity.');
  if (dl.seq < key.dl_seq) fail(409, 'stale_list', 'The relay holds a newer device list.', { seq: key.dl_seq });
  if (dl.seq === key.dl_seq) {
    if (JSON.stringify(dl) === key.devlist) return 'same';
    fail(409, 'list_conflict', 'Another device list has the same number. Publish one with a higher seq.', { seq: key.dl_seq });
  }
  const old = JSON.parse(key.devlist) as DeviceList;
  const oldKeys = new Set(old.devs.map(d => d.k));
  if (dl.by) {
    const onList = await env.DB.prepare('SELECT removed FROM devices WHERE fp = ? AND dev = ?').bind(key.fp, dl.by).first<{ removed: number | null }>();
    if (!onList || onList.removed) fail(403, 'list_signer', 'The device that signed the list is not on the current list.');
    if (!old.devs.every(d => dl.devs.some(n => n.k === d.k)) || dl.devs.length <= old.devs.length)
      fail(403, 'list_signer', 'A list signed by a device may only add a device. Use the recovery kit to remove one.');
    if (coolingOff(key, now)) fail(403, 'cooling_off', 'The identity is in its 72-hour cooling-off: only the recovery kit can change devices now.', { until: key.cool_until });
  }
  if (!(await verifyDeviceList(dl))) fail(400, 'bad_sig', 'The device list\'s signature does not check.');
  const added = dl.devs.filter(d => !oldKeys.has(d.k)).map(d => d.k);
  const removed = old.devs.filter(d => !dl.devs.some(n => n.k === d.k)).map(d => d.k);
  const text = JSON.stringify(dl), cool = now + COOL_MS;
  const stmts = [
    env.DB.prepare('UPDATE keys SET devlist = ?, dl_seq = ?, cool_until = ? WHERE fp = ? AND dl_seq = ?').bind(text, dl.seq, cool, key.fp, key.dl_seq),
    ...added.map(k => env.DB.prepare('INSERT INTO devices (fp, dev, added, removed) VALUES (?, ?, ?, NULL) ON CONFLICT (fp, dev) DO UPDATE SET removed = NULL, added = excluded.added').bind(key.fp, k, now)),
    ...removed.map(k => env.DB.prepare('UPDATE devices SET removed = ? WHERE fp = ? AND dev = ?').bind(now, key.fp, k)),
    ...removed.map(k => env.DB.prepare('DELETE FROM sessions WHERE fp = ? AND dev = ?').bind(key.fp, k))
  ];
  const res = await env.DB.batch(stmts);
  if (!res[0].meta.changes) fail(409, 'list_conflict', 'The device list changed at the same moment. Try again.');
  if (removed.length) { dropSessionCache(key.fp); for (const k of removed) { await hubFor(env, key.fp).closeSockets(key.fp, k); await endBrowsers(env, key.fp, null, k); } }
  const n = await appendLog(env, 'dlist', key.fp, await sha256Hex(text), now);
  await env.DB.prepare('UPDATE keys SET log_n = ? WHERE fp = ?').bind(n, key.fp).run();
  await sysMail(env, key.fp, 'device.notice', { seq: dl.seq, added, removed, by: dl.by ? 'device' : 'recovery', from: caller.dev, coolUntil: cool }, now);
  return 'applied';
}

export async function postDevices(c: Ctx) {
  const o = c.json();
  const dl = o.dl as DeviceList;
  if (!checkDeviceList(dl)) fail(400, 'bad_list', 'The device list is not in the right shape.');
  const caller = await deviceAuth(c.env, c.req, c.url, c.body, c.now, dl);
  if (!caller.known) fail(401, 'auth_unknown', 'The relay does not know this identity yet: publish its card first.');
  const key = (await getKey(c.env, caller.fp))!;
  await take(c.env, c.now, caller.fp, 'devices', (await getLimits(c.env, c.now)).devices);
  const r = await applyDeviceList(c.env, key, dl, caller, c.now);
  const k = (await getKey(c.env, caller.fp))!;
  return json({ result: r, seq: k.dl_seq, coolUntil: k.cool_until });
}

// ---- key cards ----
// (Security review, 2026-12-25) A box key is public (it is in every card), and a card only claims it: nothing in the card
// proves its holder has the private half. So a box key belongs to the identity that published it first. A card naming
// another identity's box is refused, and the statement that keeps a box can never move one from one identity to another
// (before, INSERT OR REPLACE did, and the owner's mail then went to whoever claimed the box last).
async function boxFree(env: Env, box: string, fp: string) {
  const row = await env.DB.prepare('SELECT fp FROM boxes WHERE box_pub = ?').bind(box).first<{ fp: string }>();
  if (row && row.fp !== fp) fail(409, 'box_taken', 'That mailbox key belongs to another identity on this relay.');
}
const keepBox = (env: Env, box: string, fp: string) =>
  env.DB.prepare('INSERT INTO boxes (box_pub, fp, until) VALUES (?, ?, NULL) ON CONFLICT (box_pub) DO UPDATE SET until = NULL WHERE boxes.fp = excluded.fp').bind(box, fp);

export async function postCard(c: Ctx) {
  const o = c.json();
  const card = o.card as Card;
  if (!checkCard(card)) fail(400, 'bad_card', 'The card is not in the right shape.');
  const caller = await deviceAuth(c.env, c.req, c.url, c.body, c.now, card.dl);
  if (card.dev !== caller.dev) fail(400, 'bad_card', 'The card must be signed by the device making this request.');
  if (await sha256Hex(fromB64u(card.id)!) !== caller.fp) fail(400, 'bad_card', 'The card is for another identity.');
  const limits = await getLimits(c.env, c.now);
  let key = await getKey(c.env, caller.fp);
  if (!key) {
    if (!(await verifyDeviceList(card.dl))) fail(400, 'bad_sig', 'The device list\'s signature does not check.');
    if (!(await verifyCardSig(card))) fail(400, 'bad_sig', 'The card\'s signature does not check.');
    await boxFree(c.env, card.box, caller.fp);
    await take(c.env, c.now, 'ip:' + await ipHash(c.env, c.req, c.now), 'new_identity', limits.new_identities_per_ip);
    await take(c.env, c.now, caller.fp, 'card', limits.card);
    const dlText = JSON.stringify(card.dl), cardText = JSON.stringify(card);
    // (Moderation, 2026-12-22) A key forgotten and made again keeps the ban, limit or warning its actions give.
    const st = await standingFromActions(c.env, caller.fp, c.now);
    await c.env.DB.batch([
      c.env.DB.prepare('INSERT INTO keys (fp, code_prefix, rec_pub, box_pub, card, seq, devlist, dl_seq, made, state, standing, standing_until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(caller.fp, codePrefix(fromHex(caller.fp)!), card.id, card.box, cardText, card.seq, dlText, card.dl.seq, c.now, st.state, st.standing, st.until),
      ...card.dl.devs.map(d => c.env.DB.prepare('INSERT INTO devices (fp, dev, added, removed) VALUES (?, ?, ?, NULL)').bind(caller.fp, d.k, c.now)),
      keepBox(c.env, card.box, caller.fp)
    ]);
    await appendLog(c.env, 'dlist', caller.fp, await sha256Hex(dlText), c.now);
    const n = await appendLog(c.env, 'card', caller.fp, await sha256Hex(cardText), c.now);
    await c.env.DB.prepare('UPDATE keys SET log_n = ? WHERE fp = ?').bind(n, caller.fp).run();
    return json({ result: 'made', fp: caller.fp, code: friendCode(fromHex(caller.fp)!), seq: card.seq, log: n }, 201);
  }
  if (card.dl.seq > key.dl_seq) {
    await take(c.env, c.now, caller.fp, 'devices', limits.devices);   // counted as POST /v1/devices is
    await applyDeviceList(c.env, key, card.dl, caller, c.now);
    key = (await getKey(c.env, caller.fp))!;
  }
  if (JSON.stringify(card.dl) !== key.devlist) fail(409, 'stale_list', 'The card carries an older device list than the relay holds.', { seq: key.dl_seq });
  const cardText = JSON.stringify(card);
  if (card.seq === key.seq && cardText === key.card) {
    // Its mailbox is written again if it is gone (someone else's claim on it was erased): nothing is written otherwise.
    await c.env.DB.prepare('INSERT OR IGNORE INTO boxes (box_pub, fp, until) VALUES (?, ?, NULL)').bind(card.box, caller.fp).run();
    return json({ result: 'same', seq: card.seq });
  }
  if (card.seq <= key.seq) fail(409, 'stale_card', 'The relay holds a card with the same or a higher seq.', { seq: key.seq });
  if (!(await verifyCardSig(card))) fail(400, 'bad_sig', 'The card\'s signature does not check.');
  if (card.box !== key.box_pub) await boxFree(c.env, card.box, caller.fp);
  await take(c.env, c.now, caller.fp, 'card', limits.card);
  const stmts = [c.env.DB.prepare('UPDATE keys SET card = ?, seq = ?, box_pub = ? WHERE fp = ? AND seq = ?').bind(cardText, card.seq, card.box, caller.fp, key.seq)];
  if (card.box !== key.box_pub) {
    // The old box key still receives mail for 30 days.
    if (key.box_pub) stmts.push(c.env.DB.prepare('UPDATE boxes SET until = ? WHERE box_pub = ? AND fp = ?').bind(c.now + 30 * DAY, key.box_pub, caller.fp));
    stmts.push(keepBox(c.env, card.box, caller.fp));
  }
  const res = await c.env.DB.batch(stmts);
  if (!res[0].meta.changes) fail(409, 'stale_card', 'The card changed at the same moment. Try again.');
  const n = await appendLog(c.env, 'card', caller.fp, await sha256Hex(cardText), c.now);
  await c.env.DB.prepare('UPDATE keys SET log_n = ? WHERE fp = ?').bind(n, caller.fp).run();
  return json({ result: 'updated', seq: card.seq, log: n });
}

function cardAnswer(k: KeyRow, now: number) {
  return { fp: k.fp, code: friendCode(fromHex(k.fp)!), card: k.card ? JSON.parse(k.card) : null, devlist: JSON.parse(k.devlist),
    made: k.made, state: standingOf(k, now) === 'banned' ? 'banned' : 'ok', coolUntil: k.cool_until && k.cool_until > now ? k.cool_until : null, log: k.log_n };
}
// GET /v1/card/:q, q = the fingerprint (64 hex) or the friend code.
export async function getCard(c: Ctx, q: string) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  await take(c.env, c.now, caller.fp, 'card_get', (await getLimits(c.env, c.now)).card_get);
  let rows: KeyRow[];
  if (/^[0-9a-f]{64}$/.test(q)) {
    const k = await getKey(c.env, q);
    rows = k ? [k] : [];
  } else {
    let text = '';
    try { text = decodeURIComponent(q); } catch { /* a stray % is no code: refused below */ }
    const code = readCode(text);
    if (!code) fail(400, 'bad_code', 'That is not a friend code or a fingerprint.');
    rows = (await c.env.DB.prepare('SELECT * FROM keys WHERE code_prefix = ? LIMIT 3').bind(code).all<KeyRow>()).results;
  }
  if (!rows.length) fail(404, 'not_found', 'No card for that code on this relay.');
  return json({ cards: rows.map(k => cardAnswer(k, c.now)) });
}

// ---- the name directory ----
const NAME_WAIT = 7 * DAY;
export async function postName(c: Ctx) {
  const caller = await deviceAuth(c.env, c.req, c.url, c.body, c.now);
  const o = c.json();
  const key = (await getKey(c.env, caller.fp))!;
  if (o.list === false) {
    // Already not listed: nothing to write (each change adds a line to the log, which is kept for good).
    if (!key.listed && !(await c.env.DB.prepare('SELECT 1 FROM names WHERE fp = ?').bind(caller.fp).first())) return json({ listed: false });
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM names WHERE fp = ?').bind(caller.fp),
      c.env.DB.prepare('UPDATE keys SET listed = 0 WHERE fp = ?').bind(caller.fp)
    ]);
    const n = await appendLog(c.env, 'unname', caller.fp, await sha256Hex(''), c.now);
    await c.env.DB.prepare('UPDATE keys SET log_n = ? WHERE fp = ?').bind(n, caller.fp).run();
    return json({ listed: false });
  }
  if (o.list !== true) fail(400, 'bad_request', 'Send { "list": true } to list the name in your card, or { "list": false }.');
  if (standingOf(key, c.now) === 'banned') fail(403, 'banned', 'A banned key cannot be listed.');
  const card = key.card ? JSON.parse(key.card) as Card : null;
  const name = card?.name || '', nk = nameKey(name);
  if (!nk) fail(400, 'no_name', 'Your card has no in-game name to list.');
  const cur = await c.env.DB.prepare('SELECT name_key, since FROM names WHERE fp = ?').bind(caller.fp).first<{ name_key: string, since: number }>();
  if (cur && cur.name_key === nk) {
    await c.env.DB.batch([c.env.DB.prepare('UPDATE names SET name = ? WHERE fp = ?').bind(name, caller.fp), c.env.DB.prepare('UPDATE keys SET listed = 1 WHERE fp = ?').bind(caller.fp)]);
    return json({ listed: true, name, since: cur.since });
  }
  if (cur && c.now - cur.since < NAME_WAIT) fail(429, 'name_wait', 'A key that changes its name waits 7 days.', { until: cur.since + NAME_WAIT });
  await take(c.env, c.now, caller.fp, 'name', (await getLimits(c.env, c.now)).name_week, 1, 0, Infinity, weekKey(c.now));
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM names WHERE fp = ?').bind(caller.fp),
    c.env.DB.prepare('INSERT INTO names (name_key, name, fp, since) VALUES (?, ?, ?, ?)').bind(nk, name, caller.fp, c.now),
    c.env.DB.prepare('UPDATE keys SET listed = 1 WHERE fp = ?').bind(caller.fp)
  ]);
  const n = await appendLog(c.env, 'name', caller.fp, await sha256Hex(nk), c.now);
  await c.env.DB.prepare('UPDATE keys SET log_n = ? WHERE fp = ?').bind(n, caller.fp).run();
  return json({ listed: true, name, since: c.now });
}

// GET /v1/name?q= : exact name only, at most 10 keys, never a listing.
export async function getName(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  const q = c.url.searchParams.get('q') || '';
  const nk = nameKey(q);
  if (!nk || nk.length > 60) fail(400, 'bad_name', 'Give the exact in-game name to look up.');
  await take(c.env, c.now, caller.fp, 'name_get', (await getLimits(c.env, c.now)).name_get);
  const rows = (await c.env.DB.prepare(
    'SELECT k.*, n.since AS name_since, n.name AS listed_name FROM names n JOIN keys k ON k.fp = n.fp WHERE n.name_key = ? AND k.listed = 1 ORDER BY n.since LIMIT 20'
  ).bind(nk).all<KeyRow & { name_since: number, listed_name: string }>()).results;
  const shown = rows.filter(k => standingOf(k, c.now) !== 'banned').slice(0, 10);
  return json({ q: nk, keys: shown.map(k => ({ ...cardAnswer(k, c.now), name: k.listed_name, nameSince: k.name_since })), more: rows.length > 10 });
}

// ---- me, export, forget ----
export async function getMe(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  const key = await getKey(c.env, caller.fp);
  if (!key) fail(404, 'not_found', 'This identity is not on the relay.');
  const actions = (await c.env.DB.prepare('SELECT what, reason, since, until, notice FROM actions WHERE fp = ? ORDER BY since DESC LIMIT 20').bind(caller.fp).all()).results;
  return json({ fp: key!.fp, code: friendCode(fromHex(key!.fp)!), standing: standingOf(key!, c.now), standingUntil: key!.standing_until,
    coolUntil: key!.cool_until && key!.cool_until > c.now ? key!.cool_until : null, listed: !!key!.listed, requests: key!.req_policy,
    sessionEnds: caller.exp, actions });
}

export async function getExport(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  await take(c.env, c.now, caller.fp, 'export', (await getLimits(c.env, c.now)).export);
  const db = c.env.DB, fp = caller.fp;
  const all = async (sql: string) => (await db.prepare(sql).bind(fp).all()).results;
  return json({
    note: 'Everything this relay holds for your key. Envelopes are sealed: the relay cannot read them, and neither can this file. Public posts are not sealed.',
    key: await db.prepare('SELECT * FROM keys WHERE fp = ?').bind(fp).first(),
    devices: await all('SELECT dev, added, removed FROM devices WHERE fp = ?'),
    boxes: await all('SELECT box_pub, until FROM boxes WHERE fp = ?'),
    sessions: await all('SELECT dev, made, exp FROM sessions WHERE fp = ?'),
    browsers: await all('SELECT id, about, dev, made, seen, exp FROM browsers WHERE fp = ?'),
    publicPosts: await all('SELECT id, text, tag, t, exp, hidden FROM public_posts WHERE fp = ?'),
    publicHides: await all('SELECT fp FROM public_hides WHERE owner = ?'),
    names: await all('SELECT name, since FROM names WHERE fp = ?'),
    mailToMe: await all('SELECT id, from_fp, rt, exp, size, is_req, filtered, sys FROM mail WHERE to_fp = ?'),
    mailFromMe: await all('SELECT to_fp, id, rt, size FROM mail WHERE from_fp = ?'),
    feed: await all('SELECT id, scope, epoch, slot, rt, exp, size, deleted FROM feed WHERE owner = ?'),
    acl: await all('SELECT scope, reader FROM acl WHERE owner = ?'),
    readsFrom: await all('SELECT owner, scope FROM acl WHERE reader = ?'),
    refuses: await all('SELECT fp FROM refuse WHERE owner = ?'),
    sendlog: await all('SELECT env_hash, dev, rt, keep_until FROM sendlog WHERE fp = ?'),
    reportsMade: await all('SELECT id, target, reason, t, state FROM reports WHERE by_fp = ?'),
    actions: await all('SELECT what, reason, since, until, notice FROM actions WHERE fp = ?'),
    nearLimit: await all('SELECT day, t, n, max, seen FROM near_limit WHERE fp = ?'),
    raisedLimit: await all('SELECT send, t FROM grants WHERE fp = ?'),
    counts: (await db.prepare('SELECT day, what, n, bytes FROM counts WHERE who = ?1 AND day IN (' + countKeys(c.now).map((_, i) => '?' + (i + 2)).join(',') + ')')
      .bind(fp, ...countKeys(c.now)).all()).results
  });
}

// (Moderation, 2026-12-22) A hold: a key named in an open child-safety report cannot erase its own data until the report
// is closed (preservation: the planning notes' 47-child-safety-procedure.md). The player is not told why: the refusal
// names no report and no hold. [LAWYER] the wording, and whether a general sentence about holds is needed.
export async function held(env: Env, fp: string): Promise<boolean> {
  return !!(await env.DB.prepare("SELECT 1 FROM reports WHERE target = ? AND lane = 'child' AND state = 'open' LIMIT 1").bind(fp).first());
}

// POST /v1/forget: deletes everything for the key. Kept: moderation actions (so forgetting does not lift a ban),
// send-log entries a report holds, and the transparency log (hashes only, kept for good).
export async function postForget(c: Ctx) {
  const caller = await deviceAuth(c.env, c.req, c.url, c.body, c.now);
  const key = (await getKey(c.env, caller.fp))!;
  if (coolingOff(key, c.now)) fail(403, 'cooling_off', 'Not during the 72-hour cooling-off after a device change.', { until: key.cool_until });
  if (await held(c.env, caller.fp)) fail(403, 'not_now', 'Forget me cannot be done for this identity right now. To ask about it, write to ' + (c.env.CONTACT || 'the relay\'s contact') + '.');
  await eraseKey(c.env, caller.fp, c.now);
  return json({ forgotten: true });
}

// Deletes everything the relay holds for a key (Forget me, and the admin "erase" for a player under 18). Kept: moderation
// actions (so a ban stays), send-log entries a report holds, reports themselves (open ones until closed, closed ones a
// year), and the transparency log (hashes only). The key's sessions and live sockets end.
export async function eraseKey(env: Env, fp: string, now: number) {
  const c = { env, now };
  const db = env.DB;
  const r2 = [
    ...(await db.prepare('SELECT r2 FROM mail WHERE to_fp = ? AND r2 IS NOT NULL').bind(fp).all<{ r2: string }>()).results,
    ...(await db.prepare('SELECT r2 FROM feed WHERE owner = ? AND r2 IS NOT NULL').bind(fp).all<{ r2: string }>()).results
  ].map(x => x.r2);
  await db.batch([
    'DELETE FROM keys WHERE fp = ?1', 'DELETE FROM devices WHERE fp = ?1', 'DELETE FROM boxes WHERE fp = ?1', 'DELETE FROM sessions WHERE fp = ?1',
    'DELETE FROM names WHERE fp = ?1', 'DELETE FROM mail WHERE to_fp = ?1', 'DELETE FROM mail_ack WHERE to_fp = ?1', 'DELETE FROM feed WHERE owner = ?1',
    'DELETE FROM acl WHERE owner = ?1 OR reader = ?1', 'DELETE FROM refuse WHERE owner = ?1', 'DELETE FROM link WHERE owner = ?1',
    'DELETE FROM near_limit WHERE fp = ?1', 'DELETE FROM grants WHERE fp = ?1',
    'DELETE FROM sendlog WHERE fp = ?1 AND keep_until <= ?2'
  ].map(sql => (sql.includes('?2') ? db.prepare(sql).bind(fp, c.now + 31 * DAY) : db.prepare(sql).bind(fp)))
    .concat(db.prepare('DELETE FROM counts WHERE who = ?1 AND day IN (' + countKeys(c.now).map((_, i) => '?' + (i + 2)).join(',') + ')').bind(fp, ...countKeys(c.now))));
  for (let i = 0; i < r2.length; i += 1000) await c.env.BLOBS.delete(r2.slice(i, i + 1000));
  dropSessionCache(fp);
  await endBrowsers(env, fp, null);
  await forgetPublic(env, fp);
  await hubFor(c.env, fp).closeSockets(fp);
  await hubFor(c.env, fp).dropVersions(['m:' + fp, 'f:' + fp]);
  await appendLog(c.env, 'forget', fp, await sha256Hex(''), c.now);
  await markGone(env, fp, now);
}
