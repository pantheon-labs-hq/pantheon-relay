// What the relay's statements cost (cost pass, 2026-12-20): the ones that run per player, per request or per hour
// use an index, never a whole-table scan, and the per-key reads and deletes of export and forget find their rows.
import { describe, expect, it } from 'vitest';
import { countKeys } from '../src/limits';
import { call, E, j, newId, ready, scopeEnv, sealTo, T0, DAYMS } from './helpers';

const plan = async (sql: string, ...args: unknown[]) =>
  (await E.DB.prepare('EXPLAIN QUERY PLAN ' + sql).bind(...args).all<{ detail: string }>()).results.map(r => r.detail).join(' | ');
const FP = 'a'.repeat(64);

describe('statements use an index', () => {
  it('export and forget: the send log and boxes by fingerprint, counts by their day keys', async () => {
    const keys = countKeys(T0), marks = keys.map((_, i) => '?' + (i + 2)).join(',');
    expect(await plan('SELECT env_hash FROM sendlog WHERE fp = ?', FP)).toMatch(/SEARCH sendlog USING PRIMARY KEY \(fp=\?\)/);
    expect(await plan('DELETE FROM sendlog WHERE fp = ?1 AND keep_until <= ?2', FP, T0)).not.toMatch(/SCAN sendlog/);
    expect(await plan('SELECT dev FROM sendlog WHERE fp = ? AND env_hash = ?', FP, FP)).toMatch(/PRIMARY KEY \(fp=\? AND env_hash=\?\)/);
    expect(await plan('SELECT box_pub FROM boxes WHERE fp = ?', FP)).toMatch(/INDEX boxes_fp/);
    const counts = await plan('SELECT day, what FROM counts WHERE who = ?1 AND day IN (' + marks + ')', FP, ...keys);
    expect(counts).not.toMatch(/SCAN counts(?! USING)/);
    expect(counts).toMatch(/INDEX|PRIMARY KEY/);
  });
  it('the cron: counts by day range, acks of expiring mail through mail_exp', async () => {
    expect(await plan('DELETE FROM counts WHERE day < ?', '2026-12-01')).toMatch(/INDEX|PRIMARY KEY/);
    expect(await plan("DELETE FROM counts WHERE day >= 'w' AND day < ?", 'w2026-12-01')).toMatch(/INDEX|PRIMARY KEY/);
    const acks = await plan('DELETE FROM mail_ack WHERE (to_fp, id) IN (SELECT to_fp, id FROM mail WHERE exp <= ?1)', T0);
    expect(acks).not.toMatch(/SCAN mail_ack|SCAN mail(?!_)/);
    expect(acks).toMatch(/mail_exp/);
  });
  it('a report: the open reports on its target through reports_target', async () => {
    expect(await plan("SELECT 1 FROM reports WHERE target = ? AND ip_day = ? AND state = 'open'", FP, 'x')).toMatch(/INDEX reports_target/);
  });
});

describe('reading a feed or the inbox', () => {
  it('a reader\'s scopes of one owner come from acl_reader alone', async () => {
    expect(await plan('SELECT scope FROM acl WHERE reader = ? AND owner = ?', FP, FP)).toMatch(/USING COVERING INDEX acl_reader \(reader=\? AND owner=\?\)/);
  });
  it('the cursor is one range on the owner\'s or recipient\'s index', async () => {
    const feed = await plan('SELECT id FROM feed f WHERE owner = ?1 AND (rt, id) > (?2, ?3) AND exp > ?4 AND scope IN (?6, ?7) ORDER BY rt, id LIMIT ?5', FP, 5, 'x', T0, 51, 's1', 's2');
    expect(feed).toMatch(/SEARCH f USING INDEX feed_owner \(owner=\? AND \(rt,id\)>\(\?,\?\)\)/);
    const inbox = await plan('SELECT id FROM mail m WHERE to_fp = ?1 AND (rt, id) > (?2, ?3) AND exp > ?5 AND NOT EXISTS (SELECT 1 FROM mail_ack a WHERE a.to_fp = m.to_fp AND a.id = m.id AND a.dev = ?4) ORDER BY rt, id LIMIT ?6', FP, 5, 'x', 'd', T0, 51);
    expect(inbox).toMatch(/SEARCH m USING INDEX mail_to \(to_fp=\? AND \(rt,id\)>\(\?,\?\)\)/);
  });
});

describe('export and forget find every row of the key', () => {
  it('counts from today and this week are in the export and go with forget', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    await call('POST', '/v1/send', { as: a, body: { envs: [{ env: sealTo(a, b.box) }] } });
    await E.DB.prepare('INSERT INTO counts (day, who, what, n, bytes) VALUES (?, ?, ?, 1, 0)').bind(countKeys(T0).find(k => k.startsWith('w'))!, a.fp, 'name_week').run();
    const ex = await j<{ counts: { day: string, what: string }[] }>(await call('GET', '/v1/export', { as: a }));
    expect(ex.counts.map(c => c.what)).toEqual(expect.arrayContaining(['send', 'session', 'name_week', 'export']));
    await call('POST', '/v1/forget', { as: a, token: null, body: {}, now: T0 + 1 });
    expect(await E.DB.prepare('SELECT 1 FROM counts WHERE who = ?').bind(a.fp).first()).toBeNull();
    void DAYMS;
  });
});

describe('reader lists are written as a difference', () => {
  it('an unchanged list writes nothing; a change adds and takes away only those readers', async () => {
    const a = await ready('Ana');
    const scope = newId(), r = (n: number) => n.toString(16).padStart(64, '0');
    const post = async (readers: string[]) => expect((await call('POST', '/v1/acl', { as: a, body: { scopes: [{ scope, readers }] } })).status).toBe(200);
    const rows = async () => (await E.DB.prepare('SELECT rowid, reader FROM acl WHERE owner = ? AND scope = ? ORDER BY reader').bind(a.fp, scope).all<{ rowid: number, reader: string }>()).results;
    await post([r(1), r(2), r(3)]);
    const first = await rows();
    await post([r(3), r(2), r(1), r(1)]);
    expect(await rows()).toEqual(first);                    // the same rows, not written again
    await post([r(1), r(3), r(4)]);
    const after = await rows();
    expect(after.map(x => x.reader)).toEqual([r(1), r(3), r(4)]);
    expect(after.filter(x => x.reader !== r(4))).toEqual(first.filter(x => x.reader !== r(2)));
    await post([]);
    expect(await rows()).toEqual([]);
  });
});

describe('acks on a key with one device', () => {
  it('the mail and its body go at once, with no ack row kept', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const sent = await j<{ results: { id: string }[] }>(await call('POST', '/v1/send', { as: a, body: { envs: [{ env: sealTo(a, b.box) }, { env: sealTo(a, b.box, 32768) }] } }));
    const ids = sent.results.map(r => r.id);
    const big = await E.DB.prepare('SELECT r2 FROM mail WHERE to_fp = ? AND r2 IS NOT NULL').bind(b.fp).first<{ r2: string }>();
    expect(await E.BLOBS.head(big!.r2)).not.toBeNull();
    const r = await j<{ acked: number, deleted: number }>(await call('POST', '/v1/ack', { as: b, body: { ids } }));
    expect(r).toEqual({ acked: 2, deleted: 2 });
    expect(await E.DB.prepare('SELECT 1 FROM mail WHERE to_fp = ?').bind(b.fp).first()).toBeNull();
    expect(await E.DB.prepare('SELECT 1 FROM mail_ack WHERE to_fp = ?').bind(b.fp).first()).toBeNull();
    expect(await E.BLOBS.head(big!.r2)).toBeNull();
    expect(await j(await call('POST', '/v1/ack', { as: b, body: { ids } }))).toEqual({ acked: 2, deleted: 0 });
  });
});

describe('a slot is rewritten in place', () => {
  it('one row stays, with the new envelope, a later time and its old body gone; a cursor reader sees the new one', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const scope = newId(), slot = newId();
    await call('POST', '/v1/acl', { as: a, body: { scopes: [{ scope, readers: [b.fp] }] } });
    const e1 = scopeEnv(a, scope, slot, 32768);
    await call('POST', '/v1/publish', { as: a, body: { envs: [{ env: e1 }] } });
    const old = await E.DB.prepare('SELECT r2, rt FROM feed WHERE owner = ? AND slot = ?').bind(a.fp, slot).first<{ r2: string, rt: number }>();
    expect(await E.BLOBS.head(old!.r2)).not.toBeNull();
    const e2 = scopeEnv(a, scope, slot);
    await call('POST', '/v1/publish', { as: a, now: T0 + 5, body: { envs: [{ env: e2 }] } });
    const rows = (await E.DB.prepare('SELECT id, rt, r2, body FROM feed WHERE owner = ?').bind(a.fp).all<{ id: string, rt: number, r2: string | null, body: string | null }>()).results;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: e2.id, rt: T0 + 5, r2: null });
    expect(rows[0].body).toBeTruthy();
    expect(await E.BLOBS.head(old!.r2)).toBeNull();
    const f = await j<{ items: { id: string }[] }>(await call('GET', '/v1/feed/' + a.fp + '?after=' + old!.rt + '.' + e1.id, { as: b, now: T0 + 5 }));
    expect(f.items.map(i => i.id)).toEqual([e2.id]);
  });
});

describe('POST /v1/feeds: which feeds changed, in one request', () => {
  type Feeds = { feeds: Record<string, { etag?: string, unchanged?: boolean, more?: boolean, items?: { id: string }[] }>, inbox?: { etag: string, unchanged: boolean } };
  it('fills changed feeds (only what the reader may see), says unchanged for held tags, and tells the inbox tag', async () => {
    const a = await ready('Ana'), b = await ready('Bo'), c = await ready('Cy');
    const sa = newId(), sc = newId(), hidden = newId();
    await call('POST', '/v1/acl', { as: a, body: { scopes: [{ scope: sa, readers: [b.fp] }] } });
    await call('POST', '/v1/acl', { as: c, body: { scopes: [{ scope: sc, readers: [b.fp] }] } });
    const ea = scopeEnv(a, sa, newId()), ec = scopeEnv(c, sc), eh = scopeEnv(a, hidden);
    await call('POST', '/v1/publish', { as: a, body: { envs: [{ env: ea }, { env: eh }] } });
    await call('POST', '/v1/publish', { as: c, body: { envs: [{ env: ec }] } });
    const ask = async (have: Record<string, string>, inbox: string, now = T0) => j<Feeds>(await call('POST', '/v1/feeds', { as: b, now, body: { have, inbox } }));
    const first = await ask({ [a.fp]: '', [c.fp]: '' }, '');
    expect(first.feeds[a.fp].items!.map(i => i.id)).toEqual([ea.id]);
    expect(first.feeds[c.fp].items!.map(i => i.id)).toEqual([ec.id]);
    expect(first.inbox!.unchanged).toBe(false);
    const tags = { [a.fp]: first.feeds[a.fp].etag!, [c.fp]: first.feeds[c.fp].etag! };
    const again = await ask(tags, first.inbox!.etag);
    expect(again.feeds[a.fp]).toEqual({ etag: tags[a.fp], unchanged: true });
    expect(again.feeds[c.fp].unchanged).toBe(true);
    expect(again.inbox!.unchanged).toBe(true);
    const ea2 = scopeEnv(a, sa, newId());
    await call('POST', '/v1/publish', { as: a, now: T0 + 1, body: { envs: [{ env: ea2 }] } });
    await call('POST', '/v1/send', { as: c, now: T0 + 1, body: { envs: [{ env: sealTo(c, b.box) }] } });
    const later = await ask(tags, first.inbox!.etag, T0 + 1);
    expect(later.feeds[a.fp].items!.map(i => i.id)).toEqual([ea.id, ea2.id]);
    expect(later.feeds[a.fp].etag).not.toBe(tags[a.fp]);
    expect(later.feeds[c.fp].unchanged).toBe(true);
    expect(later.inbox!.unchanged).toBe(false);
  });
  it('fills at most 20 feeds a call; the rest say "more"; a bad list is refused', async () => {
    const b = await ready('Bo');
    const have: Record<string, string> = {};
    for (let i = 0; i < 21; i++) have[(i + 1).toString(16).padStart(64, '0')] = '';
    // Each shares a scope with Bo (a feed that shares nothing with the reader is answered at once, and does not count).
    await E.DB.batch(Object.keys(have).map(fp => E.DB.prepare('INSERT INTO acl (owner, scope, reader) VALUES (?, ?, ?)').bind(fp, newId(), b.fp)));
    const r = await j<Feeds>(await call('POST', '/v1/feeds', { as: b, body: { have } }));
    expect(Object.values(r.feeds).filter(f => f.more)).toHaveLength(1);
    expect(Object.values(r.feeds).filter(f => f.items)).toHaveLength(20);
    expect(r.inbox).toBeUndefined();
    expect((await call('POST', '/v1/feeds', { as: b, body: { have: { 'not-a-key': '' } } })).status).toBe(400);
    expect((await call('POST', '/v1/feeds', { as: b, body: { have: [] } })).status).toBe(400);
  });
});

describe('a status (a slot lapsing within 20 minutes) gets no send-log entry', () => {
  it('presence-like envelopes are not logged, longer or unslotted ones are; a report on a live status is still recorded', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const scope = newId();
    await call('POST', '/v1/acl', { as: a, body: { scopes: [{ scope, readers: [b.fp] }] } });
    const status = { ...scopeEnv(a, scope, newId()), exp: T0 + 15 * 60000 };
    const squad = { ...scopeEnv(a, scope, newId()), exp: T0 + 2 * 3600000 };
    const loose = { ...scopeEnv(a, scope), exp: T0 + 15 * 60000 };
    const res = await j<{ results: { id: string, hash: string }[] }>(await call('POST', '/v1/publish', { as: a, body: { envs: [{ env: status }, { env: squad }, { env: loose }] } }));
    const logged = async (h: string) => !!(await E.DB.prepare('SELECT 1 FROM sendlog WHERE fp = ? AND env_hash = ?').bind(a.fp, h).first());
    expect(await logged(res.results[0].hash)).toBe(false);
    expect(await logged(res.results[1].hash)).toBe(true);
    expect(await logged(res.results[2].hash)).toBe(true);
    const rep = await j<{ recorded: boolean }>(await call('POST', '/v1/report', { as: b, body: { target: a.fp, reason: 'spam', hash: res.results[0].hash } }));
    expect(rep.recorded).toBe(true);
  });
});
