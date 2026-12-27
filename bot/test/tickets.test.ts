// Tickets and their calls against a made-up Discord: nothing goes online.
import { applyD1Migrations, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env as raw } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/env';
import { reopen } from '../src/limits';
import { callsOver, keepSummary, keepTranscript, openCalls } from '../src/tickets/calls';
import { care, desk } from '../src/tickets/index';
import { history } from '../src/moderation';

const env = raw as unknown as Env & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1], TEST_SIGN_KEY: string };
interface Call { method: string; path: string; body: any }
let calls: Call[], refuse: (c: Call) => number | undefined, inVoice: Record<string, string>, next: number, gone: Set<string>;
const people: Record<string, { id: string, roles: string[] }> = { player: { id: '106', roles: [] }, helper: { id: '105', roles: ['11'] }, mod: { id: '103', roles: ['12'] }, mod2: { id: '104', roles: ['12'] }, admin: { id: '102', roles: ['13'] }, other: { id: '109', roles: [] } };
const VIEW = 1n << 10n, MIN = 60_000, DAY = 864e5;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  for (const t of ['cases', 'state', 'uses', 'posts', 'tickets', 'ticket_blocks', 'ticket_calls', 'call_fixes']) await env.DB.exec(`DELETE FROM ${t}`);
  await env.DB.exec("INSERT INTO state (k, v) VALUES ('notice', '11'), ('tickets_desk', '1')");
  env.PERSON_BURST = env.STAFF_BURST = env.SERVER_BURST = undefined; reopen(); env.spent = 0;
  calls = []; refuse = () => undefined; inVoice = {}; next = 7000; gone = new Set();
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const path = url.replace('https://discord.com/api/v10', '');
    const c: Call = { method: init.method!, path, body: init.body instanceof FormData ? Object.fromEntries(init.body) : init.body ? JSON.parse(init.body as string) : undefined };
    calls.push(c);
    const no = refuse(c);
    if (no) return Response.json({ code: 1 }, { status: no });
    const who = /\/voice-states\/(\d+)$/.exec(path)?.[1];
    if (who) return inVoice[who] ? Response.json({ channel_id: inVoice[who] }) : Response.json({ code: 10065 }, { status: 404 });
    const at = /^\/channels\/(\d+)$/.exec(path)?.[1];
    if (at && gone.has(at)) return Response.json({ code: 10003 }, { status: 404 });
    if (c.method === 'GET' && path === '/guilds/1/channels') return Response.json(Array.from({ length: next - 7000 }, (_, n) => ({ id: String(7000 + n), name: '' })).filter((x) => !gone.has(x.id)));
    if (c.method === 'DELETE' || c.method === 'PUT') { if (at) gone.add(at); return new Response(null, { status: 204 }); }
    return Response.json({ id: String(next++) });
  });
});
afterEach(() => vi.unstubAllGlobals());

async function press(who: string, custom_id: string, fields?: Record<string, string>, now = Date.now()): Promise<any> {
  const components = fields && Object.entries(fields).map(([id, v]) => ({ component: { custom_id: id, ...(['kind', 'again'].includes(id) ? { values: [v] } : { value: v }) } }));
  const text = JSON.stringify({ id: '1', application_id: env.APP_ID, guild_id: env.GUILD_ID, channel_id: '1', token: 'tok', type: fields ? 5 : 3, data: { custom_id, components }, member: { roles: people[who].roles, permissions: '0', user: { id: people[who].id, username: who } } });
  const time = String(Math.floor(now / 1000));
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(env.TEST_SIGN_KEY), (c) => c.charCodeAt(0)), { name: 'Ed25519' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, new TextEncoder().encode(time + text)));
  const ctx = createExecutionContext(), from = calls.length;
  const r = await worker.fetch(new Request('https://bot.test/discord', { method: 'POST', body: text, headers: { 'X-Signature-Timestamp': time, 'X-Signature-Ed25519': Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('') } }), env, ctx);
  await waitOnExecutionContext(ctx);
  const a = await r.json<any>();
  if (a.type !== 5) { if (a.type === 4) expect(a.data.flags).toBe(64); return a; }
  return calls.slice(from).find((c) => c.path.endsWith('/@original'))!.body.content;
}
const open = (who = 'player', kind = 'report') => press(who, 'ticket:opened', { kind, words: 'Someone is rude' });
const newest = async () => (await env.DB.prepare('SELECT * FROM tickets ORDER BY id DESC LIMIT 1').first<any>())!;
const made = () => calls.filter((c) => c.method === 'POST' && c.path.endsWith('/channels') && c.body.type !== 4);
const seenBy = (c: Call) => c.body.permission_overwrites.filter((o: any) => BigInt(o.allow) & VIEW).map((o: any) => o.id);
const words = () => JSON.stringify(calls.map((c) => c.body ?? null));
const pulse = (sums = false) => env.DB.exec(`INSERT OR REPLACE INTO state (k, v) VALUES ('voice_pulse', '${Date.now()}'), ('voice_bots', '801 802'), ('voice', '${JSON.stringify({ at: Date.now(), here: true, ready: true, sums, rooms: [] })}')`);

test('each kind of ticket is seen by the right rungs only', async () => {
  const { ROLE_HELPER: h, ROLE_MODERATOR: m, ROLE_ADMIN: a } = env;
  for (const [kind, roles] of [['report', [h, m, a]], ['appeal', [m, a]], ['private', [m, a]], ['staff', [a]]] as [string, string[]][]) {
    await env.DB.exec('DELETE FROM tickets'); await env.DB.exec('DELETE FROM uses'); calls = [];
    expect(await open('player', kind)).toContain('Your room is open');
    const c = made().at(-1)!;
    expect(seenBy(c)).toEqual([env.APP_ID, '106', ...roles]);
    expect(c.body.permission_overwrites[0]).toEqual({ id: env.GUILD_ID, type: 0, allow: '0', deny: String(VIEW) });
    const t = await newest();
    expect(t.alert_channel).toBe(kind === 'staff' ? env.CH_ADMIN : env.CH_MODERATORS);
    // What was written goes to the room alone.
    expect(calls.filter((x) => JSON.stringify(x.body ?? '').includes('rude')).every((x) => x.path === `/channels/${t.room}/messages`)).toBe(true);
    expect(JSON.stringify(t)).not.toContain('rude');
  }
});

test('nothing opens before the notice names it, or while tickets are off', async () => {
  await env.DB.exec("UPDATE state SET v = '10' WHERE k = 'notice'");
  expect((await press('player', 'ticket:new')).data.content).toContain('closed for now');
  expect(await open()).toContain('closed for now');
  await env.DB.exec("DELETE FROM state WHERE k = 'tickets_desk'");
  await desk(env);
  expect(made()).toEqual([]);
  await env.DB.exec("UPDATE state SET v = '11' WHERE k = 'notice'");
  refuse = (c) => c.path.endsWith('/channels') ? 403 : undefined;
  await desk(env);   // the right is missing: quietly tried again later
  refuse = () => undefined;
  await desk(env); await desk(env);
  expect(made()).toHaveLength(2);   // the refused one and the real one
  expect((await press('player', 'ticket:new')).type).toBe(9);
});

test('one open ticket, a pause, and so many a day; a room deleted by hand shuts nobody out', async () => {
  await open();
  expect(await open()).toContain('You have an open ticket');
  gone.add((await newest()).room);
  expect(await open()).toContain('Your room is open');
  await press('player', `ticket:done:${(await newest()).id}`);
  expect(await open()).toContain('just closed');
  await env.DB.exec('UPDATE tickets SET closed = 1, room_gone = 1');
  expect(await open()).toContain('Your room is open');
  await env.DB.exec('UPDATE tickets SET closed = 1, room_gone = 1');
  expect(await open()).toContain('3 tickets today');
});

test('two forms at once make one room, and a room that fails leaves nothing behind', async () => {
  await Promise.all([open(), open()]);
  expect(made()).toHaveLength(1);
  refuse = (c) => c.method === 'POST' && /^\/channels\/\d+\/messages$/.test(c.path) ? 500 : undefined;
  expect(await open('other')).toContain("didn't work");
  expect(gone.size).toBe(1);
  expect((await env.DB.prepare("SELECT * FROM tickets WHERE user_id = '109'").all()).results).toEqual([]);
});

test('claiming: only the right rung, not your own, not an appeal against yourself; a Moderator can take over', async () => {
  await open(); let t = await newest();
  expect(await press('other', `ticket:claim:${t.id}`)).toContain('This takes a Helper');
  expect(await press('player', `ticket:claim:${t.id}`)).toContain('This takes');
  expect(await press('helper', `ticket:claim:${t.id}`)).toContain('It is yours');
  expect(await press('mod', `ticket:claim:${t.id}`)).toContain('It is yours');
  expect(await press('helper', `ticket:claim:${t.id}`)).toContain('A Moderator can take it over');
  expect(await press('mod', `ticket:claim:${t.id}`)).toBe('Given back.');
  await env.DB.exec('DELETE FROM tickets');
  await env.DB.exec(`INSERT INTO cases (user_id, staff_id, kind, reason, at) VALUES ('106', '103', 'warning', 'x', ${Date.now()})`);
  await open('player', 'appeal'); t = await newest();
  expect(await press('helper', `ticket:claim:${t.id}`)).toContain('This takes a Moderator');
  expect(await press('mod', `ticket:claim:${t.id}`)).toContain('somebody else');
  expect(await press('mod2', `ticket:claim:${t.id}`)).toContain('It is yours');
  await env.DB.exec('DELETE FROM tickets');
  await open('mod', 'staff'); t = await newest();
  expect(await press('mod2', `ticket:claim:${t.id}`)).toContain('This takes an Admin');
  expect(await press('mod2', `ticket:closed:${t.id}`, { outcome: 'nothing' })).toContain('This takes an Admin');
});

test('closing keeps the outcome, tells the right channel, and the room goes a day later', async () => {
  await open('player', 'staff'); let t = await newest();
  expect(await press('admin', `ticket:closed:${t.id}`, { outcome: 'Talked to them', again: 'yes' })).toBe('Closed.');
  expect(calls.some((c) => c.path === `/channels/${env.CH_LOG}/messages`)).toBe(false);
  expect(calls.find((c) => c.path === `/channels/${env.CH_ADMIN}/messages` && JSON.stringify(c.body).includes('Talked to them'))).toBeTruthy();
  await care(env, Date.now() + DAY - MIN); expect(gone.has(t.room)).toBe(false);
  await care(env, Date.now() + DAY + MIN); expect(gone.has(t.room)).toBe(true);
  await env.DB.exec('UPDATE tickets SET closed = 1');
  await open('player', 'private'); t = await newest();
  expect(await press('mod', `ticket:closed:${t.id}`, { outcome: 'A family matter', again: 'week' })).toBe('Closed.');
  expect(words()).not.toContain('A family matter');
  expect(await open()).toContain('open a ticket again');
  const look = (rank: number) => history(env, { me: { id: '1', username: 'x' }, rank, now: Date.now(), channel: '', get: () => undefined, target: { id: '106', name: 'player' } });
  expect(await look(1)).not.toContain('Ticket');
  expect(await look(2)).toContain('A family matter');
  expect(await look(3)).not.toContain('Talked to them');   // a complaint about staff is never in /history
  expect(await press('helper', `ticket:allow:${t.id}`)).toContain('This takes');
  expect(await press('mod', `ticket:allow:${t.id}`)).toContain('can open tickets again');
  await care(env, Date.now() + 366 * DAY); await care(env, Date.now() + 366 * DAY);
  expect((await env.DB.prepare('SELECT * FROM tickets').all()).results).toEqual([]);
});

test('the one who opened it closes it only after a second press', async () => {
  await open(); const t = await newest();
  expect((await press('player', `ticket:close:${t.id}`)).data.components[0].components[0].custom_id).toBe(`ticket:done:${t.id}`);
  expect(await press('other', `ticket:done:${t.id}`)).toContain('Only the one who opened it');
  expect(await press('player', `ticket:done:${t.id}`)).toBe('Closed.');
});

test('a ticket nobody takes is told again after 30 minutes, then to the Admins, then daily, and the one who waits hears of it', async () => {
  await open(); const now = Date.now(), told = (ch: string) => calls.filter((c) => c.path === `/channels/${ch}/messages` && c.body.content?.includes('waiting')).length;
  await care(env, now + 20 * MIN); expect(told(env.CH_MODERATORS)).toBe(0);
  for (const m of [31, 41, 100]) await care(env, now + m * MIN);
  expect([told(env.CH_MODERATORS), told(env.CH_ADMIN)]).toEqual([1, 0]);
  const { room } = await newest(), heard = () => calls.filter((c) => c.path === `/channels/${room}/messages` && c.body.content?.includes('not forgotten')).length;
  expect(heard()).toBe(1);
  for (const m of [181, 191, 500, 1600]) await care(env, now + m * MIN);
  expect([told(env.CH_MODERATORS), told(env.CH_ADMIN), heard()]).toEqual([1, 1, 1]);
  for (const m of [1621, 1700, 3061]) await care(env, now + m * MIN);
  expect([told(env.CH_ADMIN), heard()]).toEqual([3, 3]);
});

async function agreed(kind = 'report'): Promise<{ t: any, c: any }> {
  await open('player', kind); const t = await newest();
  await press('admin', `ticket:claim:${t.id}`);
  const offer = await press('player', `ticket:call:${t.id}`);
  expect(offer.data.content).toContain('Clips');   // told before the first yes too
  const ask = offer.data.components[0].components[0].custom_id;
  await press('player', ask);
  const c = (await env.DB.prepare('SELECT * FROM ticket_calls').first<any>())!;
  expect(await press('player', `call:yes:${c.id}`)).toContain('One of the staff');   // nobody agrees for the other side
  expect(await press('other', `call:yes:${c.id}`)).toContain("can't do that");
  expect(calls.some((x) => x.body?.type === 2)).toBe(false);
  expect(await press('admin', `call:yes:${c.id}`)).toContain('Join here');
  return { t, c: (await env.DB.prepare('SELECT * FROM ticket_calls').first<any>())! };
}

test('a call needs a claimed ticket and both yeses, and its room is for the two alone', async () => {
  await open(); expect((await press('player', `ticket:call:${(await newest()).id}`)).data.content).toContain('has to take care');
  await env.DB.exec('DELETE FROM tickets');
  const { c } = await agreed();
  expect(seenBy(calls.find((x) => x.body?.type === 2)!)).toEqual([env.APP_ID, '106', '102']);
  expect(words()).toContain('our bots record nothing');
  expect(words()).toContain("Use my voice in others' Clips");
  expect(await openCalls(env)).toEqual([]);   // the voice bot is not there, so it is not asked in
  expect(await keepTranscript(env, c.id, 'x', Date.now())).toBe(false);
  inVoice['106'] = c.room;
  await callsOver(env, Date.now() + 11 * MIN); expect(gone.has(c.room)).toBe(false);
  inVoice['106'] = 'elsewhere';
  await callsOver(env, Date.now() + 21 * MIN); expect(gone.has(c.room)).toBe(true);
});

test('a written call: both are told, the voice bot is let in, and the text goes to the right channel for 30 days', async () => {
  await pulse();
  const { t, c } = await agreed('staff');
  expect(seenBy(calls.find((x) => x.body?.type === 2)!)).toEqual([env.APP_ID, '106', '102', '801', '802']);
  expect(await openCalls(env)).toEqual([{ call: c.id, channel: c.room, people: ['106', '102'] }]);
  expect(await keepTranscript(env, c.id, '[12:03] player: hello', Date.now())).toBe(true);
  expect(gone.has(c.room)).toBe(true);
  const file = calls.find((x) => x.path === `/channels/${env.CH_ADMIN}/messages` && x.body['files[0]'])!;
  expect(await (file.body['files[0]'] as File).text()).toBe('1. [12:03] player: hello');
  expect(await keepTranscript(env, c.id, 'again', Date.now())).toBe(false);
  expect(JSON.stringify((await env.DB.prepare('SELECT * FROM ticket_calls').all()).results)).not.toContain('hello');
  const { note_id } = (await env.DB.prepare('SELECT note_id FROM ticket_calls').first<any>())!;
  const deleted = () => calls.some((x) => x.method === 'DELETE' && x.path === `/channels/${env.CH_ADMIN}/messages/${note_id}`);
  await callsOver(env, Date.now() + 29 * DAY); expect(deleted()).toBe(false);
  await callsOver(env, Date.now() + 31 * DAY); expect(deleted()).toBe(true);
  expect(t.kind).toBe('staff');
});

test('both see the text in the room and can correct it for a day; the first words stay', async () => {
  await pulse(true); await env.DB.exec("UPDATE state SET v = '14' WHERE k = 'notice'");
  const { t, c } = await agreed();
  expect(words()).toContain('can correct it for 24 hours'); expect(words()).toContain('adds a short summary');
  expect((await openCalls(env))[0].summary).toBe(true);
  // Discord gives back the file that was last put on a message.
  const plain = globalThis.fetch;
  let file = '';
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url === 'https://cdn.test/file') return new Response(file);
    const r = await plain(url, init), last = calls.at(-1)!;
    if (last.body?.['files[0]']) file = await (last.body['files[0]'] as File).text();
    return last.method === 'GET' && /messages\/\d+$/.test(last.path) ? Response.json({ attachments: [{ url: 'https://cdn.test/file' }] }) : r;
  });
  const now = Date.now();
  expect(await keepTranscript(env, c.id, '[12:03] player: hello\n\n[12:04] mod: a bad word', now)).toBe(true);
  expect(await keepSummary(env, c.id, { points: ['They said **hello**.'], decisions: [], tasks: ['mod: writes [back](x)'] })).toBe(true);
  expect(await keepSummary(env, c.id, null)).toBe(false);
  const short = calls.at(-1)!;
  expect(short.path).toContain(`/channels/${env.CH_MODERATORS}/messages/`);
  expect(short.body.embeds[0].description).toContain('- They said \\*\\*hello');
  const [staff, room] = calls.filter((x) => x.body?.['files[0]']);
  expect(staff.path).toBe(`/channels/${env.CH_MODERATORS}/messages`);
  expect(room.path).toBe(`/channels/${t.room}/messages`);
  expect(await (room.body['files[0]'] as File).text()).toBe('1. [12:03] player: hello\n2. [12:04] mod: a bad word');

  expect((await press('player', `call:fix:${c.id}`)).type).toBe(9);
  expect((await press('mod2', `call:fix:${c.id}`)).data.content).toContain('Only the two');
  expect(await press('mod2', `call:fixed:${c.id}`, { line: '2', words: 'x' })).toContain('Only the two');
  expect(await press('player', `call:fixed:${c.id}`, { line: '3', words: 'x' })).toContain('no line with that number');
  expect(await press('player', `call:fixed:${c.id}`, { line: '2', words: 'a glad\n1. bird' })).toBe('Added under line 2.');
  const handler = (await env.DB.prepare('SELECT staff_id FROM ticket_calls').first<any>())!.staff_id;
  expect(await press(Object.keys(people).find((p) => people[p].id === handler)!, `call:fixed:${c.id}`, { line: '2', words: 'a sad bird' })).toBe('Added under line 2.');
  expect(file.split('\n')).toEqual(['1. [12:03] player: hello', '2. [12:04] mod: a bad word', expect.stringMatching(/player says it was: a glad 1\. bird$/), expect.stringMatching(/ says it was: a sad bird$/)]);
  expect(calls.filter((x) => x.method === 'PATCH' && x.body?.['files[0]'])).toHaveLength(4);

  // Closed or not, the room stays for that day, and the corrections end with it.
  await env.DB.prepare('UPDATE tickets SET closed = ?').bind(now - 2 * 3600_000).run();
  expect((await press('player', `call:fix:${c.id}`)).type).toBe(9);
  await care(env, now + DAY - 3600_000); expect(gone.has(t.room)).toBe(false);
  expect((await press('player', `call:fix:${c.id}`, undefined, now)).type).toBe(9);
  await env.DB.prepare('UPDATE ticket_calls SET note_at = ?').bind(now - DAY).run();
  expect((await press('player', `call:fix:${c.id}`)).data.content).toContain('is over');
  await care(env, now + DAY); expect(gone.has(t.room)).toBe(true);
  await callsOver(env, now + 31 * DAY);
  expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM call_fixes').first<any>())!.n).toBe(0);
});

test('the text reaches the room later when it failed at first, and stays with the staff before the notice names it', async () => {
  await pulse(); const { t, c } = await agreed();
  expect(words()).not.toContain('24 hours');
  await keepTranscript(env, c.id, 'x', Date.now());
  expect(await keepSummary(env, c.id, { points: ['x'], decisions: [], tasks: [] })).toBe(false);   // nobody agreed to one
  expect(calls.filter((x) => x.body?.['files[0]'])).toHaveLength(1);
  await env.DB.exec("UPDATE state SET v = '14' WHERE k = 'notice'");
  const plain = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => url === 'https://cdn.test/file' ? new Response('1. x')
    : init?.method === 'GET' && url.includes('/messages/') ? Response.json({ attachments: [{ url: 'https://cdn.test/file' }] }) : plain(url, init));
  for (const _ of [1, 2]) await callsOver(env, Date.now());
  expect(calls.filter((x) => x.path === `/channels/${t.room}/messages` && x.body?.['files[0]'])).toHaveLength(1);
});

test('when the voice bot stops, they are told once; closing the ticket ends the call', async () => {
  await pulse();
  const { t, c } = await agreed();
  inVoice['106'] = c.room;
  for (const m of [11, 21]) await callsOver(env, Date.now() + m * MIN);
  expect(calls.filter((x) => x.body?.content?.includes('The voice bot has stopped'))).toHaveLength(1);
  await press('admin', `ticket:closed:${t.id}`, { outcome: 'Settled', again: 'yes' });
  expect(gone.has(c.room)).toBe(true);
  expect(await openCalls(env)).toEqual([]);
});

test('a call turned down opens nothing', async () => {
  await open(); const t = await newest();
  await press('helper', `ticket:claim:${t.id}`);
  await press('helper', `call:ask:${t.id}:0`);
  const { id } = (await env.DB.prepare('SELECT id FROM ticket_calls').first<any>())!;
  expect(await press('helper', `call:yes:${id}`)).toContain('Only the person this ticket belongs to');
  expect(await press('player', `call:no:${id}`)).toBe('Said no.');
  expect(await press('player', `call:yes:${id}`)).toContain('over');
  expect(calls.some((x) => x.body?.type === 2)).toBe(false);
});
