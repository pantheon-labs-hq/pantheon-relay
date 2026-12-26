// The weekly copy: that it can be put back, that it keeps the privacy notice's year, and that old copies go.
import { applyD1Migrations } from 'cloudflare:test';
import { env as raw } from 'cloudflare:workers';
import { beforeEach, expect, test, vi } from 'vitest';
import { COPIED, COPY_KEPT, copyOf, LEFT_OUT, weeklyCopy } from '../src/backup';
import { DAY, YEAR, type Env } from '../src/env';

const env = raw as unknown as Env & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const now = Date.parse('2027-03-01T00:00:00Z');
const keys = async () => (await env.BACKUPS!.list()).objects.map((o) => o.key);
const all = async (t: string) => (await env.DB.prepare(`SELECT * FROM ${t}`).all()).results;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  for (const t of [...Object.keys(COPIED), ...LEFT_OUT]) await env.DB.exec(`DELETE FROM ${t}`);
  await env.BACKUPS!.delete(await keys());
});
const warn = (at: number, reason: string) => env.DB.prepare("INSERT INTO cases (user_id, staff_id, kind, reason, at) VALUES ('1', '2', 'warning', ?, ?)").bind(reason, at).run();

test('every table is either copied or left out on purpose', async () => {
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'").all<{ name: string }>();
  expect(results.map((r) => r.name).sort()).toEqual([...Object.keys(COPIED), ...LEFT_OUT].sort());
});

test('a copy put into an empty database gives the same rows', async () => {
  await warn(now - DAY, "It's \"spam\";\nsecond line, ünïcode 🏛️");
  await env.DB.prepare("INSERT INTO staff_docs (id, kind, title, text, level) VALUES ('a', 'sop', 'T', 'x', 3)").run();
  await env.DB.prepare("INSERT INTO settings VALUES ('ASK', 'off')").run();
  await env.DB.prepare("INSERT INTO signins VALUES ('h', 'open', '1', 5)").run();
  const before = await Promise.all(Object.keys(COPIED).map(all)), lines = await copyOf(env, now);
  expect(lines.length).toBe(3);
  expect(lines.join()).not.toContain('signins');
  for (const t of Object.keys(COPIED)) await env.DB.exec(`DELETE FROM ${t}`);
  await env.DB.batch(lines.map((l) => env.DB.prepare(l)));
  expect(await Promise.all(Object.keys(COPIED).map(all))).toEqual(before);
});

test('what would turn a year old inside a copy is left out', async () => {
  await warn(now - YEAR + COPY_KEPT - DAY, 'too old');
  await warn(now - YEAR + COPY_KEPT + DAY, 'young enough');
  await env.DB.batch(['template', 'draft'].map((k) => env.DB.prepare('INSERT INTO news_kept VALUES (?, ?, ?, 1)').bind(k, k, '{}')));
  const text = (await copyOf(env, now)).join('\n');
  expect(text).toContain('young enough');
  expect(text).not.toContain('too old');
  expect(text).toContain("'template'");
  expect(text).not.toContain("'draft'");
});

test('one copy a week, and none older than eight weeks', async () => {
  for (let day = 0; day <= 70; day++) await weeklyCopy(env, now + day * DAY);
  const kept = await keys();
  expect(kept.at(-1)).toBe('2027-05-10.sql');
  expect(kept[0]).toBe('2027-03-15.sql');
  expect(kept.length).toBe(9);
});

test('a copy that fails is tried again, and the Admin room hears of it once when it is late', async () => {
  const posts = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ id: '1' }));
  vi.stubGlobal('fetch', posts);
  await weeklyCopy(env, now);
  const broken = { ...env, BACKUPS: { put: async () => { throw new Error('no'); } } as unknown as R2Bucket };
  await expect(weeklyCopy(broken, now + 8 * DAY)).rejects.toThrow('no');
  expect(posts).not.toHaveBeenCalled();
  for (const day of [10, 11]) await expect(weeklyCopy(broken, now + day * DAY)).rejects.toThrow('no');
  expect(posts).toHaveBeenCalledTimes(1);
  expect(posts.mock.calls[0][0]).toContain('/channels/43/messages');
  await weeklyCopy(env, now + 12 * DAY);
  expect((await keys()).length).toBe(2);
  vi.unstubAllGlobals();
});
