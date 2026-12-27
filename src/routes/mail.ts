// Mail: sealed envelopes to a recipient's box key, the inbox with cursors and 304s, acks, and refusing keys.
import type { Env } from '../env';
import { isB64u } from '../bytes';
import { sha256Hex } from '../crypto';
import { checkEnvelope } from '../format';
import { fail, HttpError, json } from '../http';
import { countOf, getLimits, refund, take } from '../limits';
import { getKey, isNewKey, KeyRow, MAIL_MS, PAGE, putBody, readCursor, standingOf } from '../store';
import { noteNear, sendLimit } from '../newcomers';
import { sessionAuth } from '../auth';
import { hubFor, notifyAll } from '../hub';
import type { Ctx } from '../router';

export const MAX_SEND_BODY = 1536 * 1024;
const MAX_PER_CALL = 50;

async function senderKey(env: Env, fp: string, now: number): Promise<KeyRow> {
  const key = await getKey(env, fp);
  if (!key) fail(404, 'not_found', 'This identity is not on the relay.');
  if (standingOf(key!, now) === 'banned') fail(403, 'banned', 'This key is banned from sending. Your notices say why and how to appeal.');
  return key!;
}

// POST /v1/send { envs: [ { env, req? } ] }
export async function postSend(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  const o = c.json();
  if (!Array.isArray(o.envs) || !o.envs.length || o.envs.length > MAX_PER_CALL) fail(400, 'bad_request', 'Send 1 to 50 envelopes in "envs".');
  const key = await senderKey(c.env, caller.fp, c.now);
  const limits = await getLimits(c.env, c.now);
  const fresh = isNewKey(key, c.now, limits.new_key_days), { max, near } = await sendLimit(c.env, key, limits, c.now);
  const standing = standingOf(key, c.now);

  // Check every envelope first; refuse the whole call on a bad one (nothing half-sent).
  const items: { env: ReturnType<typeof checkEnvelope> & { ok: true }, req: boolean }[] = [];
  for (const it of o.envs as { env: unknown, req?: unknown }[]) {
    const r = checkEnvelope(it && it.env, c.now);
    if (!r.ok) fail(400, 'bad_envelope', 'An envelope is not in the right shape: ' + r.error + '.');
    if (r.env.cls !== 'seal') fail(400, 'bad_envelope', 'Mail must be sealed envelopes (cls "seal").');
    if (r.env.from !== key.rec_pub) fail(400, 'bad_envelope', 'An envelope names another sender than this session\'s identity.');
    items.push({ env: r, req: it.req === true });
  }
  const bytes = items.reduce((n, it) => n + it.env.text.length, 0);
  const reqs = items.filter(i => i.req).length;
  if (reqs) await take(c.env, c.now, caller.fp, 'req', fresh ? limits.req_new : limits.req, reqs);
  try {
    // The bytes grow with a raised count.
    const n = await take(c.env, c.now, caller.fp, 'send', max, items.length, bytes, Math.floor(limits.send_bytes * (fresh ? Math.max(limits.new_key_share, max / limits.send) : 1)));
    if (near !== null && n >= near && n - items.length < near) await noteNear(c.env, caller.fp, n, max, c.now);
  } catch (e) {
    // Many at once can jump over the mark: being refused counts as coming near, with the number really sent.
    if (near !== null && e instanceof HttpError && e.status === 429) await noteNear(c.env, caller.fp, await countOf(c.env, c.now, caller.fp, 'send'), max, c.now);
    if (reqs) await refund(c.env, c.now, caller.fp, 'req', reqs);
    throw e;
  }

  // Recipients by box key (the current one, or an old one still within its 30 days).
  const boxes = [...new Set(items.map(i => i.env.env.to))];
  const found = new Map<string, { fp: string, req_policy: string }>();
  for (const box of boxes) {
    const row = await c.env.DB.prepare(
      'SELECT b.fp, k.req_policy, EXISTS (SELECT 1 FROM refuse r WHERE r.owner = b.fp AND r.fp = ?2) AS refused ' +
      'FROM boxes b JOIN keys k ON k.fp = b.fp WHERE b.box_pub = ?1 AND (b.until IS NULL OR b.until > ?3)'
    ).bind(box, caller.fp, c.now).first<{ fp: string, req_policy: string, refused: number }>();
    if (row) found.set(box, { fp: row.fp, req_policy: row.refused ? 'refused' : row.req_policy });
  }

  const results: Record<string, unknown>[] = [];
  const stmts: D1PreparedStatement[] = [];
  const made: { at: number, to: string, r2: string }[] = [];
  const notes = new Set<string>();
  for (const it of items) {
    const e = it.env.env, to = found.get(e.to);
    if (!to) { results.push({ id: e.id, ok: false, error: 'unknown_recipient' }); continue; }
    // A refused sender is not told (blocking gives no notice): the envelope is dropped as if delivered.
    if (to.req_policy === 'refused' || (it.req && to.req_policy === 'none')) { results.push({ id: e.id, ok: true, rt: c.now }); continue; }
    const hash = await sha256Hex(it.env.text);
    const { body, r2 } = await putBody(c.env, it.env.text, hash);
    const exp = Math.min(e.exp > 0 ? e.exp : Infinity, c.now + MAIL_MS);
    if (r2) made.push({ at: stmts.length, to: to.fp, r2 });
    stmts.push(c.env.DB.prepare(
      'INSERT OR IGNORE INTO mail (to_fp, id, from_fp, rt, exp, size, body, r2, hash, is_req, filtered, sys) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)'
    ).bind(to.fp, e.id, caller.fp, c.now, exp, it.env.text.length, body, r2, hash, it.req ? 1 : 0, it.req && standing === 'limited' ? 1 : 0));
    stmts.push(c.env.DB.prepare('INSERT OR IGNORE INTO sendlog (env_hash, fp, dev, sess, rt, keep_until) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(hash, caller.fp, caller.dev, caller.tok.slice(0, 32), c.now, c.now + MAIL_MS));
    notes.add(to.fp);
    results.push({ id: e.id, ok: true, rt: c.now, hash });
  }
  const done = stmts.length ? await c.env.DB.batch(stmts) : [];
  // (Security review, 2026-12-25) A body whose row was not written (an id sent before) would stay in storage for good.
  for (const m of made) {
    if (done[m.at].meta.changes) continue;
    if (!(await c.env.DB.prepare('SELECT 1 FROM mail WHERE to_fp = ? AND r2 = ?').bind(m.to, m.r2).first())) await c.env.BLOBS.delete(m.r2);
  }
  if (notes.size) await notifyAll(c.env, [...notes].map(fp => ({ fp, note: { t: 'mail' as const } })));
  return json({ results });
}

// GET /v1/inbox?after=<rt>.<id>   (If-None-Match: the inbox's version tag, for a cheap 304)
export async function getInbox(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  const ver = await hubFor(c.env, caller.fp).version('m:' + caller.fp);
  const etag = '"m' + ver + '"';
  const after = c.url.searchParams.get('after');
  if (!after && c.req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag } });
  const cur = readCursor(after);
  const rows = (await c.env.DB.prepare(
    // (Cost pass, 2026-12-20) The cursor as one range on mail_to ((rt, id) after it), as the feed reads.
    'SELECT id, from_fp, rt, size, body, r2, hash, is_req, filtered, sys FROM mail m WHERE to_fp = ?1 AND (rt, id) > (?2, ?3) AND exp > ?5 ' +
    'AND NOT EXISTS (SELECT 1 FROM mail_ack a WHERE a.to_fp = m.to_fp AND a.id = m.id AND a.dev = ?4) ORDER BY rt, id LIMIT ?6'
  ).bind(caller.fp, cur.rt, cur.id, caller.dev, c.now, PAGE + 1).all<{ id: string, from_fp: string | null, rt: number, size: number, body: string | null,
    r2: string | null, hash: string | null, is_req: number, filtered: number, sys: number }>()).results;
  const page = rows.slice(0, PAGE);
  const items = page.map(r => {
    const it: Record<string, unknown> = { id: r.id, rt: r.rt, from: r.from_fp, size: r.size };
    if (r.is_req) it.req = true;
    if (r.filtered) it.filtered = true;
    if (r.sys) it.notice = JSON.parse(r.body!);
    else if (r.body) it.env = JSON.parse(r.body);
    else it.blob = r.hash;
    // (Moderation, 2026-12-22) The hash the send log keeps it by, so a report can name the envelope (and the relay keep
    // its record of the sender).
    if (!r.sys && r.hash) it.hash = r.hash;
    return it;
  });
  const last = page[page.length - 1];
  return json({ items, next: rows.length > PAGE && last ? last.rt + '.' + last.id : null }, 200, { etag });
}

// POST /v1/ack { ids }: this device has taken them; mail goes when every current device has.
export async function postAck(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  const o = c.json();
  const ids = Array.isArray(o.ids) ? (o.ids as unknown[]).filter(x => isB64u(x, 16)) as string[] : [];
  if (!ids.length || ids.length > 500) fail(400, 'bad_request', 'Send 1 to 500 mail ids in "ids".');
  const db = c.env.DB;
  const gone: string[] = [], r2: string[] = [];
  // (Cost pass, 2026-12-20) Most keys have one device: its ack is the last one, so the mail goes at once, with no ack
  // row written and then deleted (4 rows written for each message before, 1 now).
  const devs = (await db.prepare('SELECT dev FROM devices WHERE fp = ? AND removed IS NULL').bind(caller.fp).all<{ dev: string }>()).results;
  if (devs.length === 1 && devs[0].dev === caller.dev) {
    for (let i = 0; i < ids.length; i += 90) {
      const chunk = ids.slice(i, i + 90), marks = chunk.map((_, j) => '?' + (j + 2)).join(',');
      const rows = (await db.prepare('DELETE FROM mail WHERE to_fp = ?1 AND id IN (' + marks + ') RETURNING id, r2').bind(caller.fp, ...chunk).all<{ id: string, r2: string | null }>()).results;
      for (const r of rows) { gone.push(r.id); if (r.r2) r2.push(r.r2); }
      await db.prepare('DELETE FROM mail_ack WHERE to_fp = ?1 AND id IN (' + marks + ')').bind(caller.fp, ...chunk).run();   // a removed device's, if any
    }
    if (r2.length) await c.env.BLOBS.delete(r2);
    return json({ acked: ids.length, deleted: gone.length });
  }
  // Only for mail that is there: an ack of an id the mailbox does not hold writes nothing.
  await db.batch(ids.map(id => db.prepare('INSERT OR IGNORE INTO mail_ack (to_fp, id, dev) SELECT to_fp, id, ?3 FROM mail WHERE to_fp = ?1 AND id = ?2').bind(caller.fp, id, caller.dev)));
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50), marks = chunk.map((_, j) => '?' + (j + 2)).join(',');
    const rows = (await db.prepare(
      'DELETE FROM mail WHERE to_fp = ?1 AND id IN (' + marks + ') AND ' +
      '(SELECT COUNT(*) FROM mail_ack a JOIN devices d ON d.fp = a.to_fp AND d.dev = a.dev AND d.removed IS NULL WHERE a.to_fp = mail.to_fp AND a.id = mail.id) >= ' +
      '(SELECT COUNT(*) FROM devices d WHERE d.fp = ?1 AND d.removed IS NULL) RETURNING id, r2'
    ).bind(caller.fp, ...chunk).all<{ id: string, r2: string | null }>()).results;
    for (const r of rows) { gone.push(r.id); if (r.r2) r2.push(r.r2); }
  }
  if (gone.length) await db.batch(gone.map(id => db.prepare('DELETE FROM mail_ack WHERE to_fp = ? AND id = ?').bind(caller.fp, id)));
  if (r2.length) await c.env.BLOBS.delete(r2);
  return json({ acked: ids.length, deleted: gone.length });
}

// POST /v1/refuse { add: [fp], remove: [fp], requests: "any" | "none" }
export async function postRefuse(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  const o = c.json();
  const fps = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).filter(x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)) as string[] : []);
  const add = fps(o.add), remove = fps(o.remove);
  if (add.length + remove.length > 1000) fail(400, 'bad_request', 'At most 1,000 keys in one call.');
  const db = c.env.DB, stmts: D1PreparedStatement[] = [], limits = await getLimits(c.env, c.now);
  await take(c.env, c.now, caller.fp, 'refuse', limits.refuse, Math.max(1, add.length + remove.length));
  for (const fp of remove) stmts.push(db.prepare('DELETE FROM refuse WHERE owner = ? AND fp = ?').bind(caller.fp, fp));
  if (add.length) {
    const have = (await db.prepare('SELECT COUNT(*) AS n FROM refuse WHERE owner = ?').bind(caller.fp).first<{ n: number }>())!.n;
    const max = limits.refuse_max;
    if (have + add.length - remove.length > max) fail(400, 'limit', 'A mailbox refuses at most ' + max + ' keys.', { max });
    for (const fp of add) stmts.push(db.prepare('INSERT OR IGNORE INTO refuse (owner, fp) VALUES (?, ?)').bind(caller.fp, fp));
  }
  if (o.requests === 'any' || o.requests === 'none') stmts.push(db.prepare('UPDATE keys SET req_policy = ? WHERE fp = ?').bind(o.requests, caller.fp));
  if (stmts.length) await db.batch(stmts);
  const n = (await db.prepare('SELECT COUNT(*) AS n FROM refuse WHERE owner = ?').bind(caller.fp).first<{ n: number }>())!.n;
  const k = await getKey(c.env, caller.fp);
  return json({ refused: n, requests: k?.req_policy || 'any' });
}

