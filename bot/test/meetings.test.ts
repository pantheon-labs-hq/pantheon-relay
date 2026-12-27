// Staff meetings that are written down, against a made-up Discord: nothing goes online.
import { applyD1Migrations } from 'cloudflare:test';
import { env as raw } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Env, Interaction } from '../src/env';
import type { Ask } from '../src/moderation';
import { minutes, readMinutes, readSummary, shown } from '../src/notes';
import { keepNotes, keepSummary, meetingCare, openMeetings, pressed, start } from '../src/staff/meetings';

const env = raw as unknown as Env & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
let calls: { method: string, path: string, body: any }[], next: number, refuse: boolean;
const T0 = Date.UTC(2027, 0, 4, 18), HOUR = 3600_000, DAY = 24 * HOUR, ROOM = '44';
beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  for (const t of ['state', 'posts', 'meetings', 'meeting_people']) await env.DB.exec(`DELETE FROM ${t}`);
  calls = []; next = 900; refuse = false;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    calls.push({ method: init.method!, path: url.replace('https://discord.com/api/v10', ''), body: init.body instanceof FormData ? Object.fromEntries(init.body) : init.body ? JSON.parse(init.body as string) : undefined });
    if (refuse) return Response.json({ code: 50013 }, { status: 403 });
    return init.method === 'PUT' ? new Response(null, { status: 204 }) : Response.json({ id: String(next++) });
  });
});
afterEach(() => vi.unstubAllGlobals());

const by = (id: string, role = env.ROLE_HELPER, custom_id = '', values?: string[]) => ({ channel_id: ROOM, channel: { parent_id: env.CAT_STAFF }, data: { custom_id, values }, member: { roles: [role], permissions: '0', user: { id, username: id } } }) as unknown as Interaction;
const begin = (id = '1', now = T0, i = by(id), leader?: string) => start(env, i, { me: { id, username: id }, rank: 1, now, channel: ROOM, get: () => leader } as unknown as Ask);
const ready = (now = T0, sums = true, notice = 14) => env.DB.exec(`INSERT OR REPLACE INTO state (k, v) VALUES ('notice', '${notice}'), ('voice_pulse', '${now}'), ('voice_bots', '801 802'), ('voice', '${JSON.stringify({ at: now, here: true, ready: true, sums, rooms: [] })}')`);
/** All cards of the message that was last written. */
const whole = () => calls.at(-1)!.body.embeds.map((e: any) => e.description).join('\n') as string;
const id = async () => (await env.DB.prepare('SELECT id FROM meetings').first<{ id: number }>())!.id;

test('it starts only in a staff channel, under the notice that names it, with a voice bot that can sum up', async () => {
  await ready(T0, true, 13); expect(await begin()).toContain('privacy notice');
  await ready(T0, false); expect(await begin()).toContain('away');
  await ready(T0 - HOUR); expect(await begin()).toContain('away');
  await ready();
  expect(await begin('1', T0, { ...by('1'), channel_id: '5', channel: {} } as Interaction)).toContain('one of the staff channels');
  expect(calls).toEqual([]);
  refuse = true; await begin(); refuse = false;
  expect(await env.DB.prepare('SELECT 1 FROM meetings').first()).toBeNull();
  expect(await begin()).toContain('Started');
  expect(await begin('2')).toContain('running already');
});

test('only those who agree are heard, each can stop it, and not everybody can end it', async () => {
  await ready(); await begin(); const m = await id();
  expect(calls.filter((c) => c.method === 'PUT').map((c) => c.path)).toEqual(['801', '802'].map((b) => `/channels/${env.CH_STAFF_VOICE}/permissions/${b}`));
  expect(await openMeetings(env)).toEqual([{ call: `m${m}`, channel: env.CH_STAFF_VOICE, people: ['1'], summary: true, meeting: true }]);
  const press = (who: string, what: string, role?: string) => pressed(env, by(who, role, `meeting:${what}:${m}`)) as Promise<any>;
  expect((await press('9', 'yes', 'none')).data.content).toContain('Only the staff');
  expect((await press('2', 'yes')).data.embeds[0].description).toContain('**Agreed:** <@1>, <@2>');
  await press('2', 'yes'); await press('1', 'no');
  expect((await openMeetings(env))[0].people).toEqual(['2']);
  expect((await press('2', 'end')).data.content).toContain('can end it');
  expect((await press('3', 'end', env.ROLE_MODERATOR)).data.components).toEqual([]);
  expect(await openMeetings(env)).toEqual([]);
  expect((await press('2', 'yes')).data.content).toContain('is over');
});

test('the text and then the summary come to that channel; the text goes after 30 days, the message stays', async () => {
  await ready(); await begin(); const m = await id();
  expect(await keepSummary(env, m, null)).toBe(false);
  expect(await keepNotes(env, m, '[18:01] Ann: hello', T0 + HOUR)).toBe(true);
  expect(await keepNotes(env, m, 'again', T0 + HOUR)).toBe(false);
  expect(await openMeetings(env)).toEqual([]);
  const file = calls.find((c) => c.body?.['files[0]'])!;
  expect(file.path).toBe(`/channels/${ROOM}/messages`);
  expect((file.body['files[0]'] as File).name).toBe('meeting-2027-01-04.txt');
  const s = readMinutes({ people: [{ id: '1', name: 'Ann', minutes: 3.5, points: ['New rules', 5] }, { id: '2', points: ['A new channel'] }, { id: 'x' }], timeline: [{ from: T0, to: T0 + 600_000, topic: 'Rules', speakers: ['1', '2', 7] }], decisions: ['We ask @everyone'], tasks: ['Ann: writes the rules'] })!;
  expect(await keepSummary(env, m, s)).toBe(true);
  const text = whole();
  expect(text).toContain('**Led by:** <@1>'); expect(text).toContain('**Rules**: <@1>, <@2>');
  expect(text.indexOf('New rules')).toBeLessThan(text.indexOf('What the others')); expect(text).toContain('- <@2>: A new channel');
  expect(text.indexOf('### Decided')).toBeLessThan(text.indexOf('### To do'));
  expect(text).toContain('Ann'); expect(text).not.toContain('@everyone');
  await meetingCare(env, T0 + 29 * DAY); expect(calls.at(-1)!.body.attachments).toBeUndefined();
  await meetingCare(env, T0 + 31 * DAY); expect(calls.at(-1)!.body).toEqual({ attachments: [], components: [] });
  expect(await env.DB.prepare('SELECT 1 FROM meeting_people').first()).toBeNull();
  expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM posts').first<{ n: number }>())!.n).toBe(2);
});

test('a voice bot that stopped is told once, a forgotten meeting ends, and a missing summary is said', async () => {
  await ready(); await begin(); const m = await id();
  for (const n of [10, 20]) await meetingCare(env, T0 + n * 60_000);
  expect(calls.filter((c) => c.body?.content?.includes('has stopped'))).toHaveLength(1);
  await meetingCare(env, T0 + 7 * HOUR); expect(await openMeetings(env)).toEqual([]);
  await keepNotes(env, m, 'x', T0 + 7 * HOUR);
  await meetingCare(env, T0 + 11 * HOUR);
  expect(calls.at(-1)!.body.embeds[0].description).toContain('no summary this time');
});

test('the highest role leads, and somebody else can be chosen before, during and after', async () => {
  await ready();
  const press = async (who: string, what: string, role?: string, values?: string[]) => await pressed(env, by(who, role, `meeting:${what}:${await id()}`, values)) as any;
  await begin(); const led = (who: string) => `**Led by:** <@${who}>`;
  expect((await press('2', 'yes')).data.embeds[0].description).toContain(led('1'));
  expect((await press('3', 'yes', env.ROLE_ADMIN)).data.embeds[0].description).toContain(led('3'));
  expect((await press('2', 'leads', undefined, ['2'])).data.content).toContain('can change that');
  expect((await press('1', 'lead')).data.components[0].components[0].options).toHaveLength(3);
  expect((await press('1', 'leads', undefined, ['9'])).data.content).toContain('did not agree');
  await press('1', 'leads', undefined, ['2']);
  expect(whole()).toContain(led('2'));
  await keepNotes(env, await id(), 'x', T0 + HOUR);
  await keepSummary(env, await id(), readMinutes({ people: [{ id: '2', points: ['mine'] }, { id: '3', points: ['theirs'] }] }));
  expect(whole()).toContain(led('2')); expect(whole()).toContain('- <@3>: theirs');
  await press('3', 'leads', env.ROLE_ADMIN, ['3']);
  expect(whole()).toContain(led('3')); expect(whole()).toContain('- <@2>: mine');
  await env.DB.exec('DELETE FROM meetings');
  const six = (role: string) => { const i = by('1'); i.data!.resolved = { members: { 6: { roles: [role] } } } as any; return i; };
  expect(await begin('1', T0, six('none'), '6')).toContain('Only one of the staff');
  expect(await begin('1', T0, six(env.ROLE_HELPER), '6')).toContain('Started');
  expect(whole()).toContain(led('6'));
});

test('when the words say that somebody else led, the notes suggest it, and one press takes it over', async () => {
  await ready(); await begin(); const m = await id();
  await pressed(env, by('2', undefined, `meeting:yes:${m}`));
  await keepNotes(env, m, 'x', T0 + HOUR);
  await keepSummary(env, m, readMinutes({ people: [{ id: '2', points: ['mine'] }], led: '2' }));
  expect(whole()).toContain('**Led by:** <@1>, by role. From what was said, <@2> seems to have led');
  const switchTo = calls.at(-1)!.body.components[0].components[0].custom_id;
  expect(((await pressed(env, by('2', undefined, switchTo))) as any).data.content).toContain('can change that');
  expect(((await pressed(env, by('1', undefined, switchTo))) as any)).toMatchObject({ type: 4, data: { flags: 64 } });
  expect(whole()).toContain('**Led by:** <@2>\n'); expect(calls.at(-1)!.body.components[0].components).toHaveLength(1);
});

test('a summary at its longest fits a card', () => {
  const long = Array(20).fill('*'.repeat(400)), s = readSummary({ points: long, decisions: long, tasks: long })!;
  expect(shown(s).length).toBeLessThan(3600);
  const big = String(10n ** 18n), m = readMinutes({ people: Array(30).fill(0).map((_, n) => ({ id: String(10n ** 18n + BigInt(n)), points: long })), timeline: Array(20).fill({ from: T0, to: T0, topic: long[0], speakers: Array(9).fill(big) }), decisions: long, tasks: long })!;
  const [first, second] = minutes(m, big);
  expect(first.length).toBeLessThan(3400); expect(first.length + second.length).toBeLessThan(5250); expect(second).toContain('Not everything fits');
  expect(readMinutes({})).toBeNull();
  expect(readSummary({ points: 'x' })).toBeNull(); expect(readSummary(null)).toBeNull();
});
