// The bot against a made-up Discord: every call it makes is caught here, and nothing goes online.
import { applyD1Migrations, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env as raw } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/env';
import { COMMANDS } from '../src/commands';
import { NEEDS } from '../src/roles';
import { HELP } from '../src/text';
import { releasePost } from '../src/look';

const env = raw as unknown as Env & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1], TEST_SIGN_KEY: string };
interface Call { method: string; path: string; body: any; reason: string }
let calls: Call[], bans: Map<string, string>, refuse: (c: Call) => number | undefined, messages: object[];
let release: { tag: string, body: string }, apiOk: boolean, relayOk: boolean;

const people: Record<string, { roles: string[], permissions: string, communication_disabled_until?: string }> = {
  owner: { roles: [], permissions: String((1n << 60n) - 1n) }, admin: { roles: ['13'], permissions: '0' }, mod: { roles: ['12'], permissions: '0' }, mod2: { roles: ['12'], permissions: '0' },
  helper: { roles: ['11'], permissions: '0' }, player: { roles: [], permissions: '0' }, muted: { roles: [], permissions: '0', communication_disabled_until: new Date(Date.now() + 864e5 * 5).toISOString() }
};
const ids: Record<string, string> = { owner: '101', admin: '102', mod: '103', mod2: '104', helper: '105', player: '106', muted: '107', gone: '108', bot: '900' };

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  for (const t of ['cases', 'bans', 'known', 'state', 'uses', 'posts']) await env.DB.exec(`DELETE FROM ${t}`);
  calls = []; bans = new Map(); refuse = () => undefined; messages = []; relayOk = true;
  release = { tag: 'v0.1.9', body: 'x' }; apiOk = true;
  let next = 5000;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url === 'https://github.com/pantheon-labs-hq/pantheon/releases/latest') return new Response(null, { status: 302, headers: { Location: `https://github.com/pantheon-labs-hq/pantheon/releases/tag/${release.tag}` } });
    if (url.startsWith('https://api.github.com')) { expect(url).toMatch(new RegExp(`/releases/tags/${release.tag}$`)); return Response.json({ body: release.body, published_at: '2026-02-01T00:00:00Z' }, { status: apiOk ? 200 : 403 }); }
    if (url === env.RELAY_INFO) return new Response('{}', { status: relayOk ? 200 : 503 });
    const h = new Headers(init.headers), path = url.replace('https://discord.com/api/v10', '');
    expect(h.get('Authorization')).toBe('Bot made-up-token');
    const c: Call = { method: init.method!, path, body: init.body ? JSON.parse(init.body as string) : undefined, reason: decodeURIComponent(h.get('X-Audit-Log-Reason') ?? '') };
    calls.push(c);
    const no = refuse(c);
    if (no) return Response.json({ code: 1 }, { status: no });
    const ban = /\/bans\/(\d+)$/.exec(path)?.[1];
    if (ban && c.method === 'GET') return bans.has(ban) ? Response.json({ reason: bans.get(ban) }) : Response.json({ code: 10026 }, { status: 404 });
    if (ban) { if (c.method === 'PUT') bans.set(ban, c.reason); else bans.delete(ban); return new Response(null, { status: 204 }); }
    if (path.endsWith('/messages?limit=100')) return Response.json(messages);
    if (c.method === 'GET' && path === '/channels/31') return Response.json({ id: '31', type: 11, parent_id: '30', owner_id: ids.player, applied_tags: ['1', '9'] });
    if (c.method === 'GET' && path === '/channels/30') return Response.json({ id: '30', type: 15, available_tags: [{ id: '1', name: 'Planned' }, { id: '2', name: 'Released' }, { id: '9', name: 'Mods' }] });
    if (c.method === 'DELETE') return new Response(null, { status: 204 });
    return Response.json({ id: String(next++) });
  });
});
afterEach(() => vi.unstubAllGlobals());

async function send(body: object, o: { time?: number, spoil?: boolean } = {}): Promise<Response> {
  const text = JSON.stringify(body), time = String(Math.floor((o.time ?? Date.now()) / 1000));
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(env.TEST_SIGN_KEY), (c) => c.charCodeAt(0)), { name: 'Ed25519' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, new TextEncoder().encode(time + text)));
  const ctx = createExecutionContext();
  const r = await worker.fetch(new Request('https://bot.test/discord', {
    method: 'POST', body: o.spoil ? `${text} ` : text,
    headers: { 'X-Signature-Timestamp': time, 'X-Signature-Ed25519': Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('') }
  }), env, ctx);
  await waitOnExecutionContext(ctx);
  return r;
}
const userOf = (who: string) => ({ id: ids[who], username: who });
const memberOf = (who: string) => ({ ...people[who], user: userOf(who) });
const base = (who: string) => ({ id: '1', application_id: '900', guild_id: '1', channel_id: '31', token: 'tok', member: memberOf(who) });

/** Runs a command as someone and gives back the words they see. */
async function run(who: string, name: string, options: Record<string, string | number> = {}, sub?: string): Promise<string> {
  const target = options.user as string | undefined;
  const list = Object.entries(options).map(([n, v]) => ({ name: n, type: 3, value: n === 'user' ? ids[v] : v }));
  const from = calls.length;
  const r = await send({ ...base(who), type: 2, data: {
    name, type: 1, options: sub ? [{ name: sub, type: 1, options: list }] : list,
    resolved: target ? { users: { [ids[target]]: userOf(target) }, members: people[target] ? { [ids[target]]: people[target] } : {} } : undefined
  } });
  const a = await r.json<{ type: number, data: { content?: string, embeds?: { title: string, description: string }[], flags?: number } }>();
  expect(a.data.flags).toBe(64);   // nobody else sees it
  return a.type === 5 ? calls.slice(from).find((c) => c.path.endsWith('/messages/@original'))!.body.content : a.data.content ?? `${a.data.embeds![0].title}\n${a.data.embeds![0].description}`;
}
const did = (method: string, part: string) => calls.filter((c) => c.method === method && c.path.includes(part));
const cases = async () => (await env.DB.prepare('SELECT * FROM cases ORDER BY id').all<any>()).results;
const tick = async (at = Date.now()) => { const ctx = createExecutionContext(); await worker.scheduled({ scheduledTime: at, cron: '', noRetry() {} } as ScheduledController, env, ctx); await waitOnExecutionContext(ctx); };
const why = 'Kept posting spam';

test('only Discord itself is answered', async () => {
  expect(await (await send({ type: 1 })).json()).toEqual({ type: 1 });
  expect((await send({ type: 1 }, { spoil: true })).status).toBe(401);
  expect((await send({ type: 1 }, { time: Date.now() - 6 * 60_000 })).status).toBe(401);
  const ctx = createExecutionContext();
  expect((await worker.fetch(new Request('https://bot.test/discord', { method: 'POST', body: '{"type":1}' }), env, ctx)).status).toBe(401);
  expect((await worker.fetch(new Request('https://bot.test/'), env, ctx)).status).toBe(404);
});

test('it does nothing on another server', async () => {
  const r = await send({ ...base('owner'), guild_id: '2', type: 2, data: { name: 'kick', type: 1 } });
  expect(JSON.stringify(await r.json())).toContain('only work on the Pantheon server');
  expect(calls).toEqual([]);
});

test('each staff command refuses everyone below its rung', async () => {
  const ladder = ['player', 'helper', 'mod', 'admin'];
  for (const [name, needs] of Object.entries(NEEDS)) for (const who of ladder.slice(0, needs)) {
    expect(await run(who, name, { user: 'player', reason: why }), `${who} /${name}`).toContain('This is for the staff');
  }
  expect(calls).toEqual([]);
});

test('every staff command has a rung and is hidden from players; every other one is neither', () => {
  for (const c of COMMANDS as { name: string, default_member_permissions?: string }[]) expect(c.default_member_permissions !== undefined, c.name).toBe(c.name in NEEDS);
  expect(COMMANDS.filter((c) => c.name in NEEDS)).toHaveLength(Object.keys(NEEDS).length);
});

test('the commands and texts keep to Discord\'s limits', () => {
  for (const c of COMMANDS as any[]) {
    if (!c.type) expect(c.name).toMatch(/^[a-z]{1,32}$/);
    const walk = (o: any) => { if (o.type !== 3 || o.description) expect((o.description ?? 'x').length).toBeLessThanOrEqual(100); (o.options ?? []).forEach(walk); };
    walk(c);
    const need = (c.options ?? []).map((o: any) => !!o.required);
    expect(need).toEqual([...need].sort((a, b) => Number(b) - Number(a)));   // required ones first
  }
  for (const h of Object.values(HELP)) expect(h.text.length).toBeLessThan(2000);
});

test('nobody acts on their own rung or above, on themselves, or on the bot', async () => {
  for (const [who, target] of [['helper', 'helper'], ['mod', 'mod2'], ['mod', 'admin'], ['admin', 'owner'], ['mod', 'owner'], ['owner', 'bot']]) {
    for (const name of ['warn', 'ban']) if (NEEDS[name] <= NEEDS.kick && !(who === 'helper' && name === 'ban')) {
      expect(await run(who, name, { user: target, reason: why, length: 0 }), `${who} on ${target}`).toMatch(/can't do that|can only act on/);
    }
  }
  expect(await cases()).toEqual([]);
  expect(did('PUT', '/bans/')).toEqual([]);
});

test('a warning is written down, told to the person and logged', async () => {
  expect(await run('helper', 'warn', { user: 'player', reason: why })).toMatch(/Warned <@106> \(case \d+\)\. Warnings in the last year: 1/);
  expect(await cases()).toMatchObject([{ user_id: '106', staff_id: '105', kind: 'warning', reason: why }]);
  expect(calls.find((c) => c.body?.content?.includes('You were warned'))!.body.content).toContain(why);
  const line = did('POST', '/channels/22/messages')[0].body;
  expect(line.embeds[0].description).toContain('<@105>');
  expect(line.allowed_mentions).toEqual({ users: [], roles: [] });
});

test('a person who takes no direct messages is still warned, and the staff are told', async () => {
  refuse = (c) => c.path === '/users/@me/channels' ? 403 : undefined;
  expect(await run('mod', 'warn', { user: 'player', reason: why })).toContain('were not told why');
  expect(await cases()).toHaveLength(1);
});

test('timeouts: a Helper up to an hour, and never shortening a longer one', async () => {
  expect(await run('helper', 'timeout', { user: 'player', length: 1440, reason: why })).toContain('up to 1 hour');
  expect(await run('mod', 'timeout', { user: 'muted', length: 60, reason: why })).toContain('already timed out');
  expect(did('PATCH', '/members/')).toEqual([]);
  expect(await run('helper', 'timeout', { user: 'player', length: 60, reason: why })).toContain('Timed out');
  const p = did('PATCH', '/members/106')[0];
  expect(Date.parse(p.body.communication_disabled_until) - Date.now()).toBeGreaterThan(59 * 60_000);
  expect(p.reason).toMatch(/^case \d+, by helper: Kept/);
  await run('mod', 'untimeout', { user: 'muted', reason: 'Settled now' });
  expect(did('PATCH', '/members/107')[0].body).toEqual({ communication_disabled_until: null });
});

test('when Discord refuses, no case stays and the message to the person is taken back', async () => {
  refuse = (c) => c.method === 'DELETE' && c.path.includes('/members/') ? 403 : undefined;
  expect(await run('mod', 'kick', { user: 'player', reason: why })).toContain("doesn't let me");
  expect(await cases()).toEqual([]);
  expect(did('DELETE', '/messages/')).toHaveLength(1);
});

test('when Discord does not answer, the case stays and is logged as not confirmed', async () => {
  refuse = (c) => { if (c.method === 'DELETE' && c.path.includes('/members/')) throw new Error('timed out'); return undefined; };
  expect(await run('mod', 'kick', { user: 'player', reason: why })).toContain('Check whether it happened');
  expect(await cases()).toHaveLength(1);
  expect(did('POST', '/channels/22/')[0].body.embeds[0].title).toContain('not confirmed');
});

test('a timed ban ends by itself; one set again by hand does not', async () => {
  await run('mod', 'ban', { user: 'player', length: 7, reason: why, delete: 86400 });
  expect(did('PUT', '/bans/106')[0].body).toEqual({ delete_message_seconds: 86400 });
  expect(await run('mod', 'ban', { user: 'player', length: 0, reason: why })).toContain('already banned');
  await tick(); expect(bans.has('106')).toBe(true);
  await tick(Date.now() + 8 * 864e5); expect(bans.has('106')).toBe(false);

  await run('mod', 'ban', { user: 'player', length: 7, reason: why });
  bans.set('106', 'By hand, for good');
  await tick(Date.now() + 8 * 864e5); expect(bans.has('106')).toBe(true);
  expect((await env.DB.prepare('SELECT * FROM bans').all()).results).toEqual([]);
});

test('a timed ban that Discord refuses to lift is tried again', async () => {
  await run('mod', 'ban', { user: 'player', length: 1, reason: why });
  refuse = (c) => c.method === 'DELETE' && c.path.includes('/bans/') ? 500 : undefined;
  await tick(Date.now() + 2 * 864e5); expect(bans.has('106')).toBe(true);
  refuse = () => undefined;
  await tick(Date.now() + 2 * 864e5); expect(bans.has('106')).toBe(false);
});

test('someone who left can be banned by id, without a message; unban lifts it', async () => {
  // By name: Discord shows a mention of someone outside the server as a bare number.
  expect(await run('mod', 'ban', { user: 'gone', length: 0, reason: why })).toContain('Banned gone (');
  expect(await run('mod', 'history', { user: 'gone' })).toContain('about gone (');
  expect(did('POST', '/users/@me/channels')).toEqual([]);
  expect(await run('mod', 'kick', { user: 'gone', reason: why })).toContain('not in the server');
  expect(await run('mod', 'unban', { user: 'gone', reason: 'Appeal heard' })).toContain('can join again');
  expect(await run('mod', 'unban', { user: 'gone', reason: 'Appeal heard' })).toContain('not banned');
});

test('clear leaves old and pinned messages, and can keep to one person', async () => {
  const m = (id: string, who: string, days: number, pinned = false) => ({ id, author: userOf(who), pinned, timestamp: new Date(Date.now() - days * 864e5).toISOString() });
  messages = [m('1', 'player', 0), m('2', 'mod', 0), m('3', 'player', 1), m('4', 'player', 2, true), m('5', 'player', 15)];
  expect(await run('mod', 'clear', { count: 50, user: 'player' })).toContain('Deleted 2 messages');
  expect(did('POST', 'bulk-delete')[0].body).toEqual({ messages: ['1', '3'] });
  await run('mod', 'clear', { count: 1 });
  expect(did('DELETE', '/channels/31/messages/1')).toHaveLength(1);
});

test('history shows cases, and a pardoned warning no longer counts', async () => {
  await run('mod', 'warn', { user: 'player', reason: why });
  const id = (await cases())[0].id;
  expect(await run('helper', 'history', { user: 'player' })).toContain(why);
  expect(await run('mod', 'pardon', { case: id, reason: 'Wrong person' })).toContain('Struck out');
  expect(await run('mod', 'pardon', { case: id, reason: 'Wrong person' })).toContain('not a warning');
  expect(await run('mod', 'warn', { user: 'player', reason: why })).toContain('last year: 1');
});

test('roles: an Admin gives Helper and Moderator, never Admin', async () => {
  expect(await run('admin', 'role', { user: 'player', role: 'moderator' }, 'give')).toContain('now a Moderator');
  expect(did('PUT', '/members/106/roles/12')).toHaveLength(1);
  expect(await run('admin', 'role', { user: 'helper', role: 'helper' }, 'take')).toContain('no longer a Helper');
  expect(did('DELETE', '/members/105/roles/11')).toHaveLength(1);
  expect(JSON.stringify(COMMANDS.find((c) => c.name === 'role'))).not.toContain('admin');
});

test('mark sets the tag, keeps the others and tells the author', async () => {
  await tick(); calls = [];
  expect(await run('helper', 'mark', { as: 'Released' })).toContain('told the author');
  expect(did('PATCH', '/channels/31')[0].body).toEqual({ applied_tags: ['2', '9'] });
  expect(did('POST', '/channels/31/messages')[0].body).toMatchObject({ allowed_mentions: { users: ['106'] } });
  expect(did('POST', '/channels/31/messages')[0].body.content).toContain('Pantheon 0.1.9');
  expect(await run('helper', 'mark', { as: 'Closed' })).toContain('no "Closed" tag');
  expect(did('PATCH', '/channels/31').at(-1)!.body).toEqual({ archived: true, locked: true });
});

test('players: forms, help, status with known problems, and release news on and off', async () => {
  expect(await run('player', 'report')).toContain('private');
  expect(await run('player', 'help', { about: 'install' })).toContain('Unblock');
  await run('mod', 'known', { text: 'The map is late' }, 'add');
  await tick();
  const s = await run('player', 'status');
  expect(s).toContain('Pantheon 0.1.9'); expect(s).toContain('The map is late'); expect(s).toMatch(/server:\*\* up/);
  expect(await run('player', 'notify')).toContain('will be mentioned');
  expect(did('PUT', '/members/106/roles/10')).toHaveLength(1);
});

test('a reported message reaches the moderators, is not stored, and has a daily limit', async () => {
  const report = () => send({ ...base('player'), type: 2, data: { name: 'Report to moderators', type: 3, target_id: '77', resolved: { messages: { 77: { id: '77', channel_id: '31', content: 'nasty words', author: userOf('muted') } } } } });
  for (let n = 0; n < 11; n++) await report();
  const sent = did('POST', '/channels/21/messages');
  expect(sent).toHaveLength(10);
  expect(sent[0].body.embeds[0].description).toContain('nasty words');
  for (const t of ['cases', 'uses', 'posts', 'state']) expect(JSON.stringify((await env.DB.prepare(`SELECT * FROM ${t}`).all()).results)).not.toContain('nasty');
});

test('reporting a person asks what happened first; only staff mark it as handled', async () => {
  const form = await (await send({ ...base('player'), type: 2, data: { name: 'Report to moderators', type: 2, target_id: '107' } })).json<any>();
  expect(form.type).toBe(9);
  await send({ ...base('player'), type: 5, data: { custom_id: form.data.custom_id, components: [{ component: { custom_id: 'what', value: 'Rude in chat' } }] } });
  expect(did('POST', '/channels/21/messages')[0].body.embeds[0].description).toContain('Rude in chat');
  const press = async (who: string) => (await send({ ...base(who), type: 3, message: { embeds: [{ title: 'x' }] }, data: { custom_id: 'handled' } })).json<any>();
  expect((await press('player')).type).toBe(4);
  expect(await press('helper')).toMatchObject({ type: 7, data: { components: [], embeds: [{ title: 'x' }] } });
});

test('commands and the picture are sent to Discord once, until they change', async () => {
  await tick(); await tick();
  expect(did('PATCH', '/users/@me')).toHaveLength(1);
  expect(did('PATCH', '/applications/@me')[0].body.icon).toMatch(/^data:image\/png;base64,iVBOR/);
  expect(did('PUT', '/applications/900/guilds/1/commands')).toHaveLength(1);
});

test('a new release is posted once; the one that was there first is not', async () => {
  await tick(); expect(did('POST', '/channels/20/')).toEqual([]);
  release = { tag: 'v0.1.10', body: '- Faster\n\nSHA-256 of x: y' };
  refuse = (c) => c.path.startsWith('/channels/20/') ? 500 : undefined;
  await tick(); refuse = () => undefined; calls = [];
  await tick(); await tick();
  const news = did('POST', '/channels/20/');
  expect(news).toHaveLength(1);
  expect(news[0].body).toMatchObject({ content: '<@&10>', allowed_mentions: { roles: ['10'] }, embeds: [{ title: 'Pantheon 0.1.10 is out', color: 0xC9A24A, description: expect.stringContaining('- Faster\n') }] });
  expect(JSON.stringify(news[0].body)).not.toContain('SHA-256');
});

test('the server being down is told at the third failed check, and once when it is back', async () => {
  relayOk = false; await tick(); await tick(); expect(did('POST', '/channels/20/')).toEqual([]);
  await tick(); await tick(); expect(did('POST', '/channels/20/')).toHaveLength(1);
  relayOk = true; await tick(); await tick(); expect(did('POST', '/channels/20/')).toHaveLength(2);
});

test('after a year, cases and the bot\'s staff messages go', async () => {
  await run('mod', 'warn', { user: 'player', reason: why });
  await tick(Date.now() + 366 * 864e5);
  expect(await cases()).toEqual([]);
  expect(did('DELETE', '/channels/22/messages/')).toHaveLength(1);
  expect((await env.DB.prepare('SELECT * FROM posts').all()).results).toEqual([]);
});

test('release notes become a short post: bold lead-ins, first sentences, one picture', () => {
  const many = Array.from({ length: 9 }, (_, n) => `- Page ${n}: first **thing** in 0.1.${n} works. Second thing.`).join('\n');
  const p = releasePost(`${many}\n![a](https://evil.test/x.png)\n![b](https://github.com/user-attachments/assets/1)\nSHA-256 of x: y`);
  expect(p.text.split('\n')).toHaveLength(7);
  expect(p.text).toContain('- **Page 1:** first thing in 0.1.1 works.\n');
  expect(p.text).toContain('-# And 3 more in the full notes.');
  expect(p.image).toBe('https://github.com/user-attachments/assets/1');
  expect(releasePost('- Faster:\n  - The ledger opens at once. More.\n  - Other').text).toBe('- **Faster:** The ledger opens at once.');
  expect(releasePost('- x\n<!-- discord\n- **Mine:** as written.\n-->').text).toBe('- **Mine:** as written.');
});
test('bans and kicks are red in mod-log, everything else gold', async () => {
  await run('mod', 'ban', { user: 'gone', length: 0, reason: why });
  await run('mod', 'unban', { user: 'gone', reason: why });
  expect(did('POST', '/channels/22/').map((c) => c.body.embeds[0].color)).toEqual([0xC0392B, 0xC9A24A]);
});

test('a release whose notes GitHub does not give waits, then is posted with its link; an older one never is', async () => {
  await tick(); apiOk = false; release = { tag: 'v0.2.0', body: 'x' };
  for (let n = 0; n < 3; n++) await tick();
  expect(did('POST', '/channels/20/')).toEqual([]);
  await tick(); await tick();
  expect(did('POST', '/channels/20/')).toHaveLength(1);
  expect(JSON.stringify(did('POST', '/channels/20/')[0].body)).toContain('/releases/tag/v0.2.0');
  release = { tag: 'v0.1.9', body: 'x' }; await tick();
  expect(did('POST', '/channels/20/')).toHaveLength(1);
});
