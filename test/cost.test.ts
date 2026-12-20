// What the relay's statements cost (cost pass, 2026-12-20): the ones that run per player, per request or per hour
// use an index, never a whole-table scan, and the per-key reads and deletes of export and forget find their rows.
import { describe, expect, it } from 'vitest';
import { countKeys } from '../src/limits';
import { call, E, j, ready, sealTo, T0, DAYMS } from './helpers';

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
