// The raid alert, the voice bot's absence and the week in numbers, against a made-up Discord.
import { applyD1Migrations, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env as raw } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Env, Interaction } from '../src/env';
import { duty, pressed, raid } from '../src/minute';
import { reminders } from '../src/staff/reminders';
import worker from '../src/index';

const env = raw as unknown as Env & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, T0 = Date.UTC(2027, 0, 6, 12);   // a Wednesday
interface Call { method: string; path: string; body: any }
let next = 77, calls: Call[], members: number, incidents: Record<string, string | null> | null, refuse: number | undefined;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  for (const t of ['state', 'posts', 'sizes', 'tickets', 'cases', 'counts', 'open_cases']) await env.DB.exec(`DELETE FROM ${t}`);
  calls = []; next = 77; members = 100; incidents = null; refuse = undefined;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const c = { method: init.method!, path: url.replace('https://discord.com/api/v10', ''), body: init.body ? JSON.parse(init.body as string) : undefined };
    calls.push(c);
    if (refuse && c.method === 'PUT') return Response.json({ code: 1 }, { status: refuse });
    if (c.method === 'GET') return Response.json({ owner_id: '101', approximate_member_count: members, incidents_data: incidents });
    return Response.json({ id: String(next++) });
  });
});
afterEach(() => vi.unstubAllGlobals());
const sent = () => calls.filter((c) => c.method === 'POST' && c.path.endsWith('/messages'));

test('many joins raise one alert an hour, slow growth none', async () => {
  for (let m = 0; m < 60; m++) { members += 1; await raid(env, T0 + m * MIN); }   // 10 in ten minutes
  expect(sent()).toEqual([]);
  for (let m = 60; m < 65; m++) { members += 5; await raid(env, T0 + m * MIN); }
  expect(sent()).toHaveLength(1);
  expect(sent()[0]).toMatchObject({ path: `/channels/${env.CH_MODERATORS}/messages`, body: { content: '<@101>', allowed_mentions: { users: ['101'] } } });
  expect(JSON.stringify(sent()[0].body)).toContain('raid:pause');
  for (let m = 65; m < 120; m++) { members += 5; await raid(env, T0 + m * MIN); }
  expect(sent()).toHaveLength(1);
  await raid(env, T0 + 125 * MIN);
  expect(sent()).toHaveLength(2);
});

test("Discord's own raid sign is told once, and a pause that runs is named", async () => {
  incidents = { raid_detected_at: new Date(T0 - MIN).toISOString(), invites_disabled_until: new Date(T0 + HOUR).toISOString() };
  for (const m of [0, 1, 61, 62]) await raid(env, T0 + m * MIN);
  expect(sent()).toHaveLength(1);
  expect(JSON.stringify(sent()[0].body)).toContain('paused already');
});

async function press(role: string, custom_id: string): Promise<any> {
  const ctx = createExecutionContext();
  const a = pressed(env, ctx, { token: 'tok', data: { custom_id }, member: { roles: [role], permissions: '0', user: { id: '103', username: 'mod' } }, message: { embeds: [] } } as unknown as Interaction, T0);
  await waitOnExecutionContext(ctx);
  return a;
}
test('the button pauses joining for an hour, keeps the pause of direct messages, and only for Moderators', async () => {
  expect((await press(env.ROLE_HELPER, 'raid:pause')).data.content).toContain('This takes a Moderator');
  expect(calls).toEqual([]);
  const dms = new Date(T0 + 3 * HOUR).toISOString();
  incidents = { dms_disabled_until: dms };
  await press(env.ROLE_MODERATOR, 'raid:pause');
  expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ path: `/guilds/${env.GUILD_ID}/incident-actions`, body: { invites_disabled_until: new Date(T0 + HOUR).toISOString(), dms_disabled_until: dms } });
  expect(calls.at(-1)!.body.content).toContain('Joining is paused');
  calls = [];
  await press(env.ROLE_ADMIN, 'raid:open');
  expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ invites_disabled_until: null, dms_disabled_until: dms });
  calls = []; refuse = 403;
  await press(env.ROLE_MODERATOR, 'raid:pause');
  expect(calls.at(-1)!.body.content).toContain("doesn't let me");
  expect(calls.at(-1)!.body.components).toBeUndefined();   // the button stays
});

const pulse = (at: number, more = {}) => env.DB.prepare("INSERT OR REPLACE INTO state (k, v) VALUES ('voice', ?)").bind(JSON.stringify({ at, here: true, ready: true, rooms: [], ...more })).run();
test('the voice bot: a restart says nothing, an absence one message that changes when it is back', async () => {
  await duty(env, T0);
  for (let m = 0; m < 3; m++) { await pulse(T0 + m * MIN); await duty(env, T0 + m * MIN); }
  for (let m = 3; m < 6; m++) await duty(env, T0 + m * MIN);
  await pulse(T0 + 6 * MIN); await duty(env, T0 + 6 * MIN);
  expect(calls).toEqual([]);
  for (let m = 7; m < 60; m++) await duty(env, T0 + m * MIN);
  expect(sent()).toHaveLength(1);
  expect(JSON.stringify(sent()[0].body)).toContain('went silent');
  await pulse(T0 + 60 * MIN); await duty(env, T0 + 60 * MIN);
  expect(calls.at(-1)).toMatchObject({ method: 'PATCH', path: `/channels/${env.CH_MODERATORS}/messages/77` });
  for (let m = 61; m < 70; m++) { await pulse(T0 + m * MIN, { ready: false, off: true }); await duty(env, T0 + m * MIN); }
  expect(sent()).toHaveLength(2);
  expect(JSON.stringify(sent()[1].body)).toContain('switched off');
});

test('the week in numbers: once, on Monday or else Tuesday, with nobody named', async () => {
  const monday = T0 + 5 * DAY + 5 * HOUR;
  await env.DB.exec(`INSERT INTO sizes VALUES (${(monday - 7 * DAY) / HOUR}, 90, 1, 0), (${monday / HOUR - 1}, 97, 1, 0)`);
  await env.DB.exec(`INSERT INTO tickets (user_id, kind, at, claimed, closed) VALUES ('501', 'report', ${monday - DAY}, ${monday - DAY + 10 * MIN}, ${monday - HOUR}), ('502', 'staff', ${monday - 2 * DAY}, ${monday - 2 * DAY + 5 * HOUR}, NULL), ('503', 'report', ${monday - 20 * DAY}, NULL, ${monday - 19 * DAY})`);
  await env.DB.exec(`INSERT INTO cases (user_id, staff_id, kind, reason, at) VALUES ('501', '103', 'warning', 'x', ${monday - DAY}), ('501', '103', 'warning', 'x', ${monday - 9 * DAY})`);
  await reminders(env, T0 + DAY); expect(sent()).toEqual([]);
  await reminders(env, monday); await reminders(env, monday + HOUR); await reminders(env, monday + DAY);
  expect(sent()).toHaveLength(1);
  const text = sent()[0].body.embeds[0].description;
  expect(text).toContain('**Members:** 97, 7 more this week');
  expect(text).toContain('2 opened, 1 of them closed. Open now: 1');
  expect(text).toContain('usually 10 minutes, at most 5 hours');
  expect(text).toContain('1 warning, 0 timeouts');
  expect(text).not.toMatch(/50[123]|<@/);
  expect(sent()[0].path).toBe(`/channels/${env.CH_ADMIN}/messages`);
});

test('the clock leads each run to its own jobs', async () => {
  const ctx = createExecutionContext();
  await worker.scheduled({ scheduledTime: T0, cron: '* * * * *', noRetry() {} } as ScheduledController, { ...env, DISCORD_TOKEN: 'made-up-token' }, ctx);
  await waitOnExecutionContext(ctx);
  expect(calls.map((c) => c.path)).toEqual([`/guilds/${env.GUILD_ID}?with_counts=true`]);
});
