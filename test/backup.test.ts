// The weekly copy: that it can be put back, that it outlives no deadline of the privacy notice, and that old copies go.
import { beforeEach, describe, expect, it } from 'vitest';
import { COPIED, copyOf, COPY_KEPT, LEFT_OUT, weeklyCopy } from '../src/backup';
import { scheduled } from '../src/cron';
import { sha256Hex } from '../src/crypto';
import { fromHex } from '../src/bytes';
import { eraseKey } from '../src/routes/identity';
import { DAYMS, E, H, ready, T0 } from './helpers';
// @ts-expect-error a plain script
import { clean } from '../tools/clean-copy.mjs';

const keys = async (prefix = 'copy/') => (await E.BACKUPS.list({ prefix })).objects.map(o => o.key);
const all = async (t: string) => (await E.DB.prepare('SELECT * FROM ' + t).all()).results;
const run = (sql: string, ...v: unknown[]) => E.DB.prepare(sql).bind(...v).run();
beforeEach(async () => {
  for (const t of [...Object.keys(COPIED), ...LEFT_OUT]) await E.DB.exec('DELETE FROM ' + t);
  for (const p of ['copy/', 'gone/']) { const k = await keys(p); if (k.length) await E.BACKUPS.delete(k); }
});
describe('the weekly copy', () => {
  it('has every table either copied or left out on purpose', async () => {
    const { results } = await E.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations'").all<{ name: string }>();
    expect(results.map(r => r.name).sort()).toEqual([...Object.keys(COPIED), ...LEFT_OUT].sort());
  });

  it('put into an empty database gives the same rows, and no sign-in', async () => {
    const p = await ready('Tenno');
    await run("INSERT INTO sessions VALUES ('secret-token', ?, 'd', 1, 2)", p.fp);
    await run("INSERT INTO mod_passkeys (id, staff, label, alg, pub, made) VALUES ('passkey-1', 1, 'PC', -7, 'x', 1)");
    await run("INSERT INTO actions (fp, what, reason, since) VALUES (?, 'warn', ?, 5)", p.fp, 'it\'s "Ünï";\nb');
    const before = await Promise.all(Object.keys(COPIED).map(all)), lines = await copyOf(E, T0);
    expect(before[0].length).toBe(1);
    expect(lines.join()).not.toMatch(/secret-token|passkey-1/);
    for (const t of Object.keys(COPIED)) await E.DB.exec('DELETE FROM ' + t);
    await E.DB.batch(lines.map(l => E.DB.prepare(l)));
    expect(await Promise.all(Object.keys(COPIED).map(all))).toEqual(before);
  });

  it('leaves out what would pass its deadline inside a copy', async () => {
    const day = (t: number) => new Date(t).toISOString().slice(0, 10), year = T0 - 365 * DAYMS;
    for (const [mark, by] of [['too-old', 29], ['young-enough', 32]] as const) {
      await run('INSERT INTO reports (target, reason, state, closed) VALUES (?, ?, ?, ?)', 'x', 'report-' + mark, 'actioned', year + by * DAYMS);
      await run('INSERT INTO mod_log (t, what) VALUES (?, ?)', year + by * DAYMS, 'log-' + mark);
      await run('INSERT INTO sendlog (fp, env_hash, keep_until) VALUES (?, ?, ?)', 'x', 'sent-' + mark, T0 + by * DAYMS);
      await run("INSERT INTO errors (id, src, step, type, msg, stack, first_day, last_day) VALUES (?, '', '', '', '', '', '', ?)", 'error-' + mark, day(T0 + (by - 180) * DAYMS));
      await run("INSERT INTO error_counts VALUES (?, '', '', 1, 1, ?)", 'count-' + mark, day(T0 + (by - 180) * DAYMS));
    }
    await run("INSERT INTO reports (target, reason, state) VALUES ('x', 'report-open', 'open')");
    await run("INSERT INTO boxes VALUES ('box-ending', 'x', ?)", T0 + 90 * DAYMS);
    const text = (await copyOf(E, T0)).join('\n');
    expect(text).not.toMatch(/too-old|box-ending/);
    expect(text.match(/\w+-young-enough/g)!.sort()).toEqual(['count', 'error', 'log', 'report', 'sent'].map(x => x + '-young-enough'));
    expect(text).toContain('report-open');
  });

  it('is made once a week, on a run of its own, and stays four weeks', async () => {
    const at = Date.UTC(2027, 0, 4, 3, 10);
    await scheduled(E, at - 10 * 60_000, '*/10 * * * *');
    await scheduled(E, at + 10 * 60_000, '*/10 * * * *');
    await scheduled(E, at + H, '*/10 * * * *');
    expect(await keys()).toEqual([]);
    for (let d = 0; d <= 56; d++) {
      await scheduled(E, at + d * DAYMS, '*/10 * * * *');
      for (const k of await keys()) expect(at + d * DAYMS - Date.parse(k.slice(5, 15))).toBeLessThan(COPY_KEPT + DAYMS);
    }
    expect(await keys()).toEqual(['copy/2027-02-08.sql', 'copy/2027-02-15.sql', 'copy/2027-02-22.sql', 'copy/2027-03-01.sql']);
  });

  it('is tried again the next day when it failed', async () => {
    const broken = { ...E, BACKUPS: { list: async () => ({ objects: [] }), put: async () => { throw new Error('no'); } } as unknown as R2Bucket };
    await expect(weeklyCopy(broken, T0)).rejects.toThrow('no');
    await weeklyCopy(E, T0 + DAYMS);
    expect((await keys()).length).toBe(1);
  });

  it('can be cleaned of an identity deleted since, whose ban stays', async () => {
    const a = await ready('Stays'), b = await ready('Leaves');
    await run("INSERT INTO actions (fp, what, since) VALUES (?, 'ban', 5)", b.fp);
    const copy = (await copyOf(E, T0)).join('\n') + '\n';
    await eraseKey(E, b.fp, T0 + DAYMS);
    const marks = await keys('gone/');
    expect(marks).toEqual(['gone/2026-12-21-' + await sha256Hex(fromHex(b.fp)!)]);
    const left: string = clean(copy, marks.join('\n'));
    expect(left).toContain('Stays'); expect(left).toContain(a.fp);
    expect(left).not.toContain('Leaves');
    expect(left.split('\n').filter(l => l.includes(b.fp)).every(l => l.startsWith('INSERT OR REPLACE INTO actions '))).toBe(true);
    expect(clean(copy, '')).toBe(copy);
    await weeklyCopy(E, T0 + 40 * DAYMS);
    expect(await keys('gone/')).toEqual([]);
  });
});
