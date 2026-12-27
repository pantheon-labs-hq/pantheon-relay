// The voice bot's side door, its alerts and their buttons, against a made-up Discord: nothing goes online.
import { applyD1Migrations, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env as raw } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import worker from '../src/index';
import { DAY, type Env } from '../src/env';
import { reopen } from '../src/limits';
import { copyOf } from '../src/backup';
import { library, readLibrary } from '../src/library';
import { checked, controls, KINDS, newKey, practiceAlert, save, status, voiceCare } from '../src/voice';

const env = raw as unknown as Env & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1], TEST_SIGN_KEY: string };
interface Call { method: string; path: string; body: any }
let calls: Call[], refuse: (c: Call) => number | undefined, next: number, key: string;
const people: Record<string, { id: string, roles: string[] }> = { player: { id: '106', roles: [] }, helper: { id: '105', roles: ['11'] }, helper2: { id: '107', roles: ['11'] }, mod: { id: '103', roles: ['12'] } };

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  for (const t of ['cases', 'state', 'uses', 'posts', 'counts', 'tickets', 'ticket_calls', 'voice_alerts', 'voice_settings']) await env.DB.exec(`DELETE FROM ${t}`);
  await env.DB.exec("INSERT INTO state (k, v) VALUES ('notice', '12')");
  env.NOTICE_WITH_VOICE = '12'; env.PERSON_BURST = env.STAFF_BURST = env.SERVER_BURST = undefined; reopen();
  calls = []; refuse = () => undefined; next = 7000; key = await newKey(env);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const c: Call = { method: init.method!, path: url.replace('https://discord.com/api/v10', ''), body: init.body instanceof FormData ? Object.fromEntries(init.body) : init.body ? JSON.parse(init.body as string) : undefined };
    calls.push(c);
    const no = refuse(c);
    if (no) return Response.json({ code: 1 }, { status: no });
    const user = /^\/users\/(\d+)$/.exec(c.path)?.[1];
    if (user) return Response.json({ id: user, username: 'x', bot: user.startsWith('80') });
    const who = /\/members\/(\d+)$/.exec(c.path)?.[1];
    if (who && c.method === 'GET') return Response.json({ user: { id: who, username: 'somebody' }, roles: Object.values(people).find((p) => p.id === who)?.roles ?? [] });
    return c.method === 'DELETE' || c.method === 'PUT' ? new Response(null, { status: 204 }) : Response.json({ id: String(next++) });
  });
});
afterEach(() => vi.unstubAllGlobals());

async function fetchIt(req: Request): Promise<Response> {
  const ctx = createExecutionContext(), r = await worker.fetch(req, env, ctx);
  await waitOnExecutionContext(ctx); return r;
}
async function send(what: string, body: object, k = key): Promise<Response> {
  const text = JSON.stringify({ guild: env.GUILD_ID, ...body });
  return fetchIt(new Request(`https://bot.test/voice/${what}`, { method: 'POST', body: text, headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json', 'Content-Length': String(new TextEncoder().encode(text).length) } }));
}
const ID = '0123456789abcdef';
const alertOf = (more: object = {}) => ({ alert: { type: 'alert', id: ID, kind: 'insult', urgent: false, title: 'Have a look: a possible insult', note: '', checked: true, user_id: '106', name: 'Somebody', room: '30', lines: [{ name: 'Other', text: 'hello there', flagged: false }, { name: 'Somebody', text: 'SPOKEN @everyone [x](https://bad.example)', flagged: true }], ...more } });
async function press(who: string, custom_id: string, fields?: Record<string, string>, now = Date.now()): Promise<any> {
  const components = fields && Object.entries(fields).map(([id, v]) => ({ component: { custom_id: id, ...(id === 'length' ? { values: [v] } : { value: v }) } }));
  const text = JSON.stringify({ id: '1', application_id: env.APP_ID, guild_id: env.GUILD_ID, channel_id: env.CH_MODERATORS, token: 'tok', type: fields ? 5 : 3, message: { embeds: [{ title: 'Alert', description: 'SPOKEN' }] }, data: { custom_id, components }, member: { roles: people[who].roles, permissions: '0', user: { id: people[who].id, username: who } } });
  const time = String(Math.floor(now / 1000));
  const k = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(env.TEST_SIGN_KEY), (c) => c.charCodeAt(0)), { name: 'Ed25519' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, k, new TextEncoder().encode(time + text))), from = calls.length;
  const r = await fetchIt(new Request('https://bot.test/discord', { method: 'POST', body: text, headers: { 'X-Signature-Timestamp': time, 'X-Signature-Ed25519': Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('') } }));
  const a = await r.json<any>();
  return a.type === 5 ? calls.slice(from).find((c) => c.path.endsWith('/@original'))!.body.content : a;
}
const rows = async (sql: string) => (await env.DB.prepare(sql).all<any>()).results;
const alertRow = async () => (await rows('SELECT * FROM voice_alerts'))[0];
const posted = (channel: string) => calls.filter((c) => c.method === 'POST' && c.path === `/channels/${channel}/messages`);

test('without the right key nothing happens, and a new key ends the old one', async () => {
  for (const what of ['pulse', 'alert', 'more', 'transcript', 'summary']) for (const k of ['', 'x', 'A'.repeat(43)]) expect((await send(what, alertOf(), k)).status).toBe(401);
  expect((await send('nothing', {})).status).toBe(404);
  expect((await fetchIt(new Request('https://bot.test/voice/pulse', { headers: { Authorization: `Bearer ${key}` } }))).status).toBe(404);
  const old = key; key = await newKey(env);
  expect((await send('pulse', {}, old)).status).toBe(401);
  expect((await send('pulse', {})).status).toBe(200);
  expect(JSON.stringify(await rows('SELECT * FROM voice_settings'))).not.toContain(key);
  // The key opens nothing of the dashboard.
  expect((await fetchIt(new Request('https://bot.test/dashboard/api/numbers', { headers: { Authorization: `Bearer ${key}`, Cookie: `__Host-dashboard=${key}` } }))).status).toBe(401);
  expect(calls).toEqual([]);
});

test('a sign of life gives back the settings, and calls only for this server', async () => {
  await save(env, 'strictness', '"strict"');
  await env.DB.exec("INSERT INTO tickets (id, user_id, kind, staff_id, at) VALUES (7, '106', 'report', '103', 1)");
  await env.DB.exec("INSERT INTO ticket_calls (id, ticket_id, asked_by, staff_id, written, state, room, at) VALUES (3, 7, '106', '103', 1, 'open', '900', 1)");
  const body = { bots: ['801', 'x', '802'], ready: true, rooms: [{ channel: '30', call: false, people: 3 }] };
  expect(await (await send('pulse', body)).json()).toMatchObject({ controls: { strictness: 'strict', speak: true, quiet_hours: null, own_words: [] }, calls: [{ call: 3, channel: '900', people: ['106', '103'] }], public: true, channels: [] });
  await save(env, 'channels', '["30"]');
  expect(await (await send('pulse', body)).json()).toMatchObject({ channels: ['30'] });
  expect(await rows("SELECT v FROM state WHERE k = 'voice_bots'")).toEqual([{ v: '801 802' }]);
  expect(Number((await rows("SELECT v FROM state WHERE k = 'voice_pulse'"))[0].v)).toBeGreaterThan(Date.now() - 10_000);
  await send('pulse', { ...body, rooms: [], off: true });
  expect(await rows("SELECT v FROM state WHERE k = 'voice_pulse'")).toEqual([{ v: '0' }]);
  // A trial on another server: settings, but none of this server's calls, and tickets don't count on it.
  const away = await (await send('pulse', { ...body, guild: '2' })).json<object>();
  expect(away).toMatchObject({ controls: { strictness: 'strict' }, calls: [], public: true }); expect(away).not.toHaveProperty('channels');
  expect(await rows("SELECT v FROM state WHERE k = 'voice_pulse'")).toEqual([{ v: '0' }]);
  expect((await send('alert', { ...alertOf(), guild: '2' })).status).toBe(409);
  expect((await send('transcript', { call: '3', text: 'x', guild: '2' })).status).toBe(409);
});

test('only bot accounts count as the voice bot, and each is looked up once', async () => {
  const kept = async () => (await rows("SELECT v FROM state WHERE k = 'voice_bots'"))[0]?.v, asked = () => calls.filter((c) => c.path.startsWith('/users/')).length;
  await send('pulse', { bots: ['801', '106'], ready: true });
  expect(await kept()).toBe('801');
  await send('pulse', { bots: ['801', '802'], ready: true });
  expect(await kept()).toBe('801 802');
  const n = asked();
  await send('pulse', { bots: ['801', '802'], ready: true });
  expect(asked()).toBe(n);
  refuse = () => 500;
  expect((await send('pulse', { bots: ['803'], ready: true })).status).toBe(200);
  expect(await kept()).toBe('');
});

test('nothing public is listened to, and no alert taken, before the privacy notice covers it', async () => {
  await save(env, 'channels', '["30"]');
  for (const [from, live] of [['0', '12'], ['13', '12'], ['', '12']]) {
    env.NOTICE_WITH_VOICE = from; await env.DB.prepare("UPDATE state SET v = ? WHERE k = 'notice'").bind(live).run();
    expect(await (await send('pulse', { ready: true })).json()).toMatchObject({ public: false, channels: [] });
    expect((await send('alert', alertOf())).status).toBe(409);
  }
  expect(calls).toEqual([]);
});

test('an alert is a card for the staff; its words stand nowhere else and can\'t become a link or a mention', async () => {
  expect((await send('alert', alertOf())).status).toBe(200);
  expect((await send('alert', alertOf())).status).toBe(200);   // sent twice after a lost answer
  const [m, ...others] = posted(env.CH_MODERATORS);
  expect(others).toEqual([]);
  expect(m.body.content).toBeUndefined();
  expect(m.body.embeds[0].description).toContain('SPOKEN');
  expect(m.body.embeds[0].description).not.toContain('@everyone'); expect(m.body.embeds[0].description).not.toContain('](http');
  expect(m.body.components[0].components.map((b: any) => b.label)).toEqual(["I'll take it", 'Warn', 'Time out', 'Dismiss']);
  for (const t of ['voice_alerts', 'posts', 'counts', 'state', 'cases']) expect(JSON.stringify(await rows(`SELECT * FROM ${t}`))).not.toContain('SPOKEN');
  await send('more', alertOf({ lines: [{ name: 'Somebody', text: 'what came next', flagged: false }] }));
  expect(calls.at(-1)).toMatchObject({ method: 'PATCH', path: `/channels/${env.CH_MODERATORS}/messages/7000` });
  expect(calls.at(-1)!.body.embeds[0].description).toContain('what came next');
  for (const bad of [{ id: 'x' }, { kind: 'constructor' }, { user_id: '1; DROP' }]) expect((await send('alert', alertOf(bad))).status).toBe(400);
});

test('only an urgent one calls the Moderators, and a flood stops', async () => {
  await send('alert', alertOf({ urgent: true, kind: 'threat' }));
  expect(posted(env.CH_MODERATORS)[0].body).toMatchObject({ content: '<@&12>', allowed_mentions: { roles: ['12'] } });
  await env.DB.exec("UPDATE uses SET n = 200 WHERE k = 'voice'");
  expect((await send('alert', alertOf({ id: 'f'.repeat(16) }))).status).toBe(409);
});

test('players can\'t use the buttons, and nobody handles an alert about themselves', async () => {
  await send('alert', alertOf({ user_id: '105' }));
  for (const what of ['claim', 'dismiss', 'warn', 'timeout']) {
    expect((await press('player', `voice:${what}:${ID}`)).data.content).toContain('Only the staff');
    expect((await press('helper', `voice:${what}:${ID}`)).data.content).toContain('about you');
  }
  expect(await press('player', `voice:warned:${ID}`, { reason: 'because' })).toContain('Only the staff');
  expect(await rows('SELECT * FROM cases')).toEqual([]);
  expect(await alertRow()).toMatchObject({ state: 'open', claimed_by: null });
});

test('who takes one keeps it for half an hour, but a Moderator can step in', async () => {
  await send('alert', alertOf());
  const a = await press('helper', `voice:claim:${ID}`);
  expect(a.type).toBe(7); expect(JSON.stringify(a)).toContain('<@105>');
  expect((await press('helper2', `voice:warn:${ID}`)).data.content).toContain('has taken this one');
  expect((await press('mod', `voice:warn:${ID}`)).type).toBe(9);
  expect((await press('helper', `voice:warn:${ID}`)).type).toBe(9);
  await env.DB.prepare('UPDATE voice_alerts SET claimed_at = ?').bind(Date.now() - 31 * 60_000).run();
  expect((await press('helper2', `voice:warn:${ID}`)).type).toBe(9);
});

test('a shocked reaction names nobody, calls nobody, and can only be taken or dismissed', async () => {
  expect((await send('alert', alertOf({ user_id: '' }))).status).toBe(400);
  expect((await send('alert', alertOf({ kind: 'reaction', user_id: '', urgent: true }))).status).toBe(200);
  const [m] = posted(env.CH_MODERATORS);
  expect(m.body.content).toBeUndefined();
  expect(m.body.embeds[0].fields.map((f: any) => f.name)).toEqual(['Where']);
  expect(m.body.components[0].components.map((b: any) => b.label)).toEqual(["I'll take it", 'Dismiss']);
  for (const what of ['warn', 'timeout']) expect((await press('mod', `voice:${what}:${ID}`)).data.content).toContain('nobody in particular');
  expect(await press('mod', `voice:warned:${ID}`, { reason: 'because' })).toContain('nobody in particular');
  expect((await press('helper', `voice:claim:${ID}`)).data.components[0].components.map((b: any) => b.label)).toEqual(['Dismiss']);
  expect((await press('helper', `voice:dismiss:${ID}`)).data.components).toEqual([]);
  expect(await alertRow()).toMatchObject({ kind: 'reaction', state: 'done', user_id: '' });
});

test('a hate alert says how many others there were about the same person, without the dismissed and the old ones', async () => {
  const id = (n: number) => String(n).repeat(16), field = (body: any) => body.embeds[0].fields.find((f: any) => f.name === 'Not the first time')?.value;
  const hate = (n: number, more: object = {}) => send('alert', alertOf({ id: id(n), kind: 'hate', ...more }));
  await hate(1); await hate(2, { user_id: '107' }); await hate(3); await send('alert', alertOf({ id: id(4) }));
  expect(posted(env.CH_MODERATORS).map((m) => field(m.body))).toEqual([undefined, undefined, '1 other hate speech alert about them in the last 14 days', undefined]);
  await hate(5); await send('more', alertOf({ id: id(5), kind: 'hate' }));
  expect(field(calls.at(-1)!.body)).toContain('2 other hate speech alerts');
  await press('helper', `voice:dismiss:${id(1)}`);
  await env.DB.prepare('UPDATE voice_alerts SET at = ? WHERE id = ?').bind(Date.now() - 15 * 86_400_000, id(3)).run();
  await hate(6);
  expect(field(posted(env.CH_MODERATORS).at(-1)!.body)).toContain('1 other hate speech alert ');
});

test('a dismissed one keeps neither the words nor the name', async () => {
  await send('alert', alertOf());
  const a = await press('helper', `voice:dismiss:${ID}`);
  expect(JSON.stringify(a)).not.toContain('SPOKEN'); expect(JSON.stringify(a)).not.toMatch(/\b106\b/); expect(a.data.components).toEqual([]);
  expect(JSON.stringify(posted(env.CH_LOG).at(-1)!.body)).not.toMatch(/\b106\b/);
  expect(await alertRow()).toMatchObject({ state: 'done', user_id: '' });
  expect((await press('helper', `voice:warn:${ID}`)).data.content).toContain('dealt with');
  const n = calls.length; await send('more', alertOf());   // what came next comes too late, and brings nothing back
  expect(calls.length).toBe(n);
  expect((await rows("SELECT k FROM counts WHERE k LIKE 'voice:%' ORDER BY k")).map((r) => r.k)).toEqual(['voice:alert:insult', 'voice:dismissed:insult']);
});

test('Warn and Time out are the usual commands: a case, a message to the person, mod-log, and the ladder', async () => {
  await send('alert', alertOf());
  expect(await press('helper', `voice:timed:${ID}`, { reason: 'Voice chat: insult', length: '1440' })).toContain('A Helper can time someone out');
  expect(await alertRow()).toMatchObject({ state: 'open' });   // refused, so it still waits
  expect(await press('helper', `voice:timed:${ID}`, { reason: 'Voice chat: insult', length: '7' })).toContain('Something is missing');
  expect(await press('helper', `voice:timed:${ID}`, { reason: 'Voice chat: insult', length: '10' })).toContain('Timed out <@106>');
  expect(await rows('SELECT user_id, staff_id, kind, reason FROM cases')).toEqual([{ user_id: '106', staff_id: '105', kind: 'timeout', reason: 'Voice chat: insult' }]);
  expect(posted(env.CH_LOG).length).toBe(1);
  expect(calls.find((c) => c.method === 'PATCH' && c.path === `/channels/${env.CH_MODERATORS}/messages/7000`)!.body.components).toEqual([]);
  expect(await press('mod', `voice:warned:${ID}`, { reason: 'again' })).toContain('dealt with');
  await send('alert', alertOf({ id: 'a'.repeat(16) }));
  expect(await press('mod', `voice:warned:${'a'.repeat(16)}`, { reason: 'Voice chat: insult' })).toContain('Warned <@106>');
});

test('when Discord says no, the alert is free again', async () => {
  await send('alert', alertOf());
  refuse = (c) => (c.method === 'PATCH' && c.path.includes('/members/') ? 403 : undefined);
  await press('mod', `voice:timed:${ID}`, { reason: 'Voice chat', length: '10' });
  expect(await alertRow()).toMatchObject({ state: 'open' }); expect(await rows('SELECT * FROM cases')).toEqual([]);
});

test('a practice alert touches nobody', async () => {
  env.NOTICE_WITH_VOICE = '0';
  await practiceAlert(env, '101', Date.now());
  const { id } = await alertRow(), n = calls.length;
  expect(posted(env.CH_MODERATORS)[0].body.content).toContain('practice');
  expect(await press('mod', `voice:timed:${id}`, { reason: 'trying', length: '10' })).toContain('practice');
  expect((await press('mod', `voice:dismiss:${id}`)).type).toBe(7);
  expect(calls.slice(n).filter((c) => !c.path.endsWith('/@original'))).toEqual([]);
  expect(await rows('SELECT * FROM cases')).toEqual([]); expect(await rows("SELECT * FROM counts WHERE k LIKE 'voice:%'")).toEqual([]);
});

test('when the PC goes silent the sign is taken back, once; old alerts go', async () => {
  const now = Date.now();
  await send('pulse', { ready: true, rooms: [{ channel: '30', call: false, people: 2 }, { channel: '31', call: true, people: 2 }] });
  await voiceCare(env, now + 60_000);
  expect(calls).toEqual([]);
  await voiceCare(env, now + 5 * 60_000); await voiceCare(env, now + 15 * 60_000);
  expect(calls).toEqual([{ method: 'PUT', path: '/channels/30/voice-status', body: { status: 'No bot is listening' } }]);
  expect(await status(env)).toMatchObject({ ready: false, rooms: [] });
  await send('alert', alertOf());
  await voiceCare(env, now + 13 * DAY); expect((await rows('SELECT id FROM voice_alerts')).length).toBe(1);
  await voiceCare(env, now + 15 * DAY); expect(await rows('SELECT id FROM voice_alerts')).toEqual([]);
  expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: `/channels/${env.CH_MODERATORS}/messages/7000` });
});

test('settings are checked', async () => {
  for (const [k, v] of [['strictness', 'wild'], ['speak', 'yes'], ['quiet_hours', '25:00-07:00'], ['quiet_hours', '07:00-07:00'], ['own_words', 'x'], ['own_words', ['a']], ['own_words', ['x'.repeat(61)]], ['own_words', Array.from({ length: 201 }, (_, i) => `word${i}`)], ['key', 'x'], ['constructor', 1]] as [string, unknown][]) expect(checked(k, v), `${k}`).toHaveProperty('problem');
  expect(checked('own_words', [' two  words ', '', 'two words', 'слово'])).toEqual({ v: ['two words', 'слово'] });
  expect(checked('quiet_hours', '23:00-07:00')).toEqual({ v: '23:00-07:00' }); expect(checked('quiet_hours', null)).toEqual({ v: null });
  expect(Object.keys(await controls(env)).sort()).toEqual(['own_words', 'quiet_hours', 'reminders', 'speak', 'strictness']);
  expect(Object.keys(KINDS).length).toBe(13);
});

test('the PC sends what it listens for once, and the page gets it as it is', async () => {
  const kind = { kind: 'hate', catches: 'Attacks  on a group.', how: 'words+ai', after: 'The moderators are told.', missed: ['Mockery.'], lists: [{ name: 'Slurs', cover: true, words: ['made-up one', '', 'made-up two'] }] };
  const lib = { id: 'ab'.repeat(8), missed: ['Other languages.'], kinds: [kind, { ...kind, kind: 'unheard of' }, null] };
  expect((await (await send('pulse', {})).json<any>()).library).toBe(null);
  expect((await send('library', { library: lib }, 'A'.repeat(43))).status).toBe(401);
  for (const bad of [undefined, {}, { ...lib, id: 'x' }, { ...lib, kinds: 'hate' }]) expect((await send('library', { library: bad })).status).toBe(400);
  expect((await send('library', { library: { ...lib, missed: ['x'.repeat(400_000)] } })).status).toBe(413);
  expect((await send('library', { library: lib })).status).toBe(200);
  expect((await (await send('pulse', {})).json<any>()).library).toBe(lib.id);
  expect((await (await send('pulse', { guild: '999' })).json<any>()).library).toBe(lib.id);
  expect(await library(env)).toEqual({ id: lib.id, at: expect.any(Number), missed: lib.missed, kinds: [{ ...kind, catches: 'Attacks on a group.', lists: [{ name: 'Slurs', words: ['made-up one', 'made-up two'] }] }] });
  // Its words go nowhere else: not to Discord, not into the settings the PC gets, not into the weekly copy.
  expect(calls).toEqual([]);
  expect(JSON.stringify(await controls(env)) + (await copyOf(env, Date.now())).join()).not.toContain('made-up');
});

test('a library that is too long is cut, not refused', () => {
  const words = Array.from({ length: 4000 }, (_, i) => `w${i}`), l = readLibrary({ id: 'a'.repeat(16), kinds: [{ kind: 'hate', lists: [{ name: 'a', words }, { name: 'b', words }] }] }, ['hate'], 1)!;
  expect(l.kinds[0].lists.map((x) => x.words.length)).toEqual([4000, 1000]);
  expect(l.kinds[0].missed).toEqual([]);
});
