// The message to the owner about new players near the relay's limit, with a made-up relay and a made-up Discord.
import { applyD1Migrations } from 'cloudflare:test';
import { env as raw } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Env } from '../src/env';
import { nearLimit, type Near } from '../src/newcomers';

const plain = raw as unknown as Env & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const T0 = Date.UTC(2027, 0, 6, 12);
let list: Near[], sent: { path: string, content: string }[], closed: boolean, down: boolean;
const env = { ...plain, RELAY: { near: async (after: number) => list.filter((x) => x.t > after) } } as typeof plain;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  for (const t of ['state', 'posts', 'settings', 'counts']) await env.DB.exec(`DELETE FROM ${t}`);
  list = []; sent = []; closed = down = false;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const path = url.replace('https://discord.com/api/v10', '');
    if (init.method === 'GET') return Response.json({ owner_id: '101' });
    if (path === '/users/@me/channels') return Response.json({ id: '555' });
    if (down || (closed && path === '/channels/555/messages')) return Response.json({ code: 50007 }, { status: 403 });
    sent.push({ path, content: JSON.parse(init.body as string).content });
    return Response.json({ id: '77' });
  });
});
afterEach(() => vi.unstubAllGlobals());

test('tells the owner once, with the numbers and the page, and again only for a new one', async () => {
  await nearLimit(env, T0);
  expect(sent).toEqual([]);
  list = [{ t: T0, n: 41, max: 50 }];
  await nearLimit(env, T0); await nearLimit(env, T0 + 6e5);
  expect(sent).toHaveLength(1);
  expect(sent[0].path).toBe('/channels/555/messages');
  expect(sent[0].content).toContain('41 of the 50'); expect(sent[0].content).toContain('https://mod.pantheon-labs-hq.com/#traffic');
  list.push({ t: T0 + 1, n: 40, max: 50 }, { t: T0 + 2, n: 80, max: 100 });
  await nearLimit(env, T0 + 12e5);
  expect(sent[1].content).toContain('2 new Pantheon players');
});
test('goes to the Admins channel when direct messages are closed, and is tried again when nothing works', async () => {
  list = [{ t: T0, n: 50, max: 50 }]; down = true;
  await expect(nearLimit(env, T0)).rejects.toThrow();
  down = false; closed = true;
  await nearLimit(env, T0);
  expect(sent).toHaveLength(1); expect(sent[0].path).toBe(`/channels/${env.CH_ADMIN}/messages`); expect(sent[0].content).toContain('<@101>');
});
test('says nothing when it is switched off', async () => {
  list = [{ t: T0, n: 41, max: 50 }];
  await nearLimit({ ...env, set: { limits: {} as never, off: new Set(['NEAR'] as const) } }, T0);
  expect(sent).toEqual([]);
});
