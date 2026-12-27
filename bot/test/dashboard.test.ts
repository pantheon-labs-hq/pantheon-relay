// The dashboard: who gets in, what a change may do, and that the bot follows it. Discord is played here.
import { applyD1Migrations, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env as raw } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/env';
import { link } from '../src/signin';
import { LIMITS, withSettings, limit, on } from '../src/settings';
import { ANSWERS } from '../src/answers';
import { answersNow } from '../src/replies';
import { everyTenMinutes } from '../src/watch';
import { reopen } from '../src/limits';
import { middle } from '../src/tickets/overview';
import { TEMPLATES, LONGEST, blankIn } from '../src/templates';
// @ts-expect-error The page's own script, which has no types.
import { blanks, fill } from '../assets/dashboard/blanks.js';

const env = raw as unknown as Env & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1], TEST_SIGN_KEY: string };
const SITE = 'https://bot.test', OWNER = '101';
let calls: { method: string, path: string, body: any }[], owner: string, status: (path: string, method: string) => number;
const DENY = [{ id: '1', type: 0, deny: '1024' }];
const channels = [{ id: '20', name: 'news', type: 0 }, { id: '24', name: 'general', type: 0 }, { id: '23', name: 'help', type: 15, available_tags: [{ id: '7', name: 'Answered' }] }, { id: '25', name: 'voice', type: 2 },
  { id: '21', name: 'moderators', type: 0, permission_overwrites: DENY }, { id: '22', name: 'mod-log', type: 0, permission_overwrites: DENY }, { id: '26', name: 'staff-two', type: 0, permission_overwrites: DENY }];
const roles = [{ id: '1', name: '@everyone', position: 0, permissions: '1024' }, { id: '10', name: 'Release news', position: 1, permissions: '1024' }, { id: '14', name: 'Artists', position: 2, permissions: '0' }, { id: '15', name: 'Trusted', position: 3, permissions: '8192' },
  { id: '11', name: 'Helper', position: 4, permissions: '128' }, { id: '12', name: 'Moderator', position: 5, permissions: '8192' }, { id: '16', name: 'Pantheon', position: 6, permissions: '0', managed: true, tags: { bot_id: '900' } }, { id: '13', name: 'Admin', position: 7, permissions: '32' }];

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  for (const t of ['cases', 'bans', 'known', 'state', 'uses', 'posts', 'settings', 'answers', 'counts', 'sizes', 'signins', 'changes', 'news', 'news_kept', 'staff_docs', 'tickets', 'ticket_blocks', 'voice_alerts', 'voice_settings']) await env.DB.exec(`DELETE FROM ${t}`);
  calls = []; owner = OWNER; status = () => 200; env.AI = undefined; env.PERSON_BURST = env.STAFF_BURST = env.SERVER_BURST = undefined; reopen();
  let next = 5000;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (!url.startsWith('https://discord.com/api/v10')) return url === env.RELAY_INFO ? Response.json({ termsVersion: 7 }) : new Response(null, { status: 302, headers: { Location: 'https://github.com/pantheon-labs-hq/pantheon/releases/tag/v0.1.9' } });
    const path = url.slice('https://discord.com/api/v10'.length), method = init.method!;
    calls.push({ method, path, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body instanceof FormData && init.body.has('payload_json') ? { ...JSON.parse(init.body.get('payload_json') as string), file: init.body.get('files[0]') } : undefined });
    if (status(path, method) !== 200) return Response.json({ code: 1 }, { status: status(path, method) });
    if (path.startsWith('/guilds/1?') || path === '/guilds/1') return Response.json({ name: 'Pantheon', owner_id: owner, premium_tier: 0, features: [], roles: [], approximate_member_count: 40, approximate_presence_count: 9, premium_subscription_count: 1 });
    if (path === '/guilds/1/channels') return Response.json(channels);
    if (path === '/guilds/1/members/900') return Response.json({ roles: ['16'] });
    if (path === '/guilds/1/roles') return Response.json(roles);
    if (path === '/guilds/1/roles/member-counts') return Response.json({ 10: 12 });
    if (path === '/guilds/1/threads/active') return Response.json({ threads: [{ id: '1586388111116730378', name: 'A SECRET TITLE', parent_id: '23', message_count: 0, applied_tags: ['7'] }, { id: '1586388111116730379', parent_id: '23', message_count: 3 }] });
    return method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ id: String(next++) });
  });
});
afterEach(() => vi.unstubAllGlobals());

async function fetchIt(path: string, init: RequestInit): Promise<Response> {
  const ctx = createExecutionContext(), r = await worker.fetch(new Request(SITE + path, init), env, ctx);
  await waitOnExecutionContext(ctx); return r;
}
const post = (path: string, body: object, headers: Record<string, string> = {}) =>
  fetchIt(`/dashboard/api/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', Origin: SITE, ...headers } });
const get = (path: string, Cookie = '') => fetchIt(`/dashboard/api/${path}`, { headers: { Cookie } });
const codeOf = async (now = Date.now()) => /#([\w-]{43})>/.exec(await link(env, OWNER, SITE, now))![1];
async function enter(): Promise<string> {
  const r = await post('signin', { code: await codeOf() });
  expect(r.status).toBe(200);
  return r.headers.get('Set-Cookie')!.split(';')[0];
}
const rows = async (sql: string) => (await env.DB.prepare(sql).all<any>()).results;
const settings = async () => withSettings(env);

test('nothing is given or changed without a sign-in', async () => {
  for (const c of ['', '__Host-dashboard=', `__Host-dashboard=${'A'.repeat(43)}`, "__Host-dashboard=' OR 1=1 --"]) {
    for (const p of ['numbers', 'downloads', 'server', 'answers', 'handbook', 'templates', 'tickets', 'voice', 'nothing']) expect((await get(p, c)).status, p).toBe(401);
    for (const p of ['setting', 'known', 'answer', 'news', 'template', 'draft', 'handbook', 'tickets', 'voice', 'signout']) expect((await post(p, {}, { Cookie: c })).status, p).toBe(401);
  }
  expect(calls).toEqual([]);
});

test('only the server\'s owner gets a link, by Discord\'s own word', async () => {
  expect(await link(env, '102', SITE, Date.now())).toContain("owner only");
  owner = '555';   // the server has a new owner
  expect(await link(env, OWNER, SITE, Date.now())).toContain("owner only");
  expect(await rows('SELECT * FROM signins')).toEqual([]);
});

test('a link works once, for five minutes, and only the newest one', async () => {
  const code = await codeOf();
  const both = await Promise.all([post('signin', { code }), post('signin', { code })]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 401]);
  expect((await post('signin', { code })).status).toBe(401);
  expect((await post('signin', { code: await codeOf(Date.now() - 6 * 60_000) })).status).toBe(401);
  const old = await codeOf(); await codeOf();
  expect((await post('signin', { code: old })).status).toBe(401);
  for (const bad of [undefined, null, 5, '', { a: 1 }, 'x'.repeat(43)]) expect((await post('signin', { code: bad })).status).toBe(401);
  const late = await codeOf(); owner = '555';   // sold or handed over between the two steps
  expect((await post('signin', { code: late })).status).toBe(401);
});

test('the cookie is locked down, and neither it nor the link stands in the database', async () => {
  const code = await codeOf(), r = await post('signin', { code }), set = r.headers.get('Set-Cookie')!;
  for (const part of ['__Host-', 'Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=43200']) expect(set).toContain(part);
  const token = /=([\w-]{43});/.exec(set)![1];
  const all = JSON.stringify([await rows('SELECT * FROM signins'), await rows('SELECT * FROM changes'), await rows('SELECT * FROM state')]);
  expect(all).not.toContain(token); expect(all).not.toContain(code);
  expect(token).not.toBe(code);
  // A link's code is no sign-in, and a sign-in is no link.
  expect((await get('numbers', `__Host-dashboard=${await codeOf()}`)).status).toBe(401);
  expect((await post('signin', { code: token })).status).toBe(401);
});

test('a sign-in ends after 12 hours, on signing out, and everywhere at once', async () => {
  const a = await enter(), b = await enter();
  expect((await get('numbers', a)).status).toBe(200);
  await post('signout', {}, { Cookie: a });
  expect((await get('numbers', a)).status).toBe(401); expect((await get('numbers', b)).status).toBe(200);
  await post('signout', { all: true }, { Cookie: b });
  expect((await get('numbers', b)).status).toBe(401);
  const c = await enter(); await env.DB.prepare('UPDATE signins SET until = ?').bind(Date.now() - 1).run();
  expect((await get('numbers', c)).status).toBe(401);
});

test('a change has to come from the dashboard\'s own page', async () => {
  const Cookie = await enter(), body = { k: 'ASK', v: false };
  expect((await post('setting', body, { Cookie, Origin: 'https://evil.test' })).status).toBe(403);
  expect((await post('setting', body, { Cookie, Origin: 'https://bot.test.evil.test' })).status).toBe(403);
  expect((await post('setting', body, { Cookie, 'Content-Type': 'text/plain' })).status).toBe(403);
  expect((await fetchIt('/dashboard/api/setting', { method: 'POST', body: '{}', headers: { Cookie, 'Content-Type': 'application/json' } })).status).toBe(403);
  expect((await fetchIt('/dashboard/api/setting?k=ASK&v=false', { headers: { Cookie } })).status).toBe(404);
  expect((await post('setting', { ...body, pad: 'x'.repeat(20_001) }, { Cookie })).status).toBe(403);
  for (const text of ['[]', 'null', '{', '5']) expect((await fetchIt('/dashboard/api/setting', { method: 'POST', body: text, headers: { Cookie, Origin: SITE, 'Content-Type': 'application/json' } })).status).toBe(403);
  for (const p of ['constructor', '__proto__', 'toString']) expect((await post(p, {}, { Cookie })).status).toBe(404);
  expect(await rows('SELECT * FROM settings')).toEqual([]);
});

test('limits stay inside their bounds, when saved and when read', async () => {
  const Cookie = await enter();
  for (const v of [0, 99, 10_001, 5.5, '500', NaN, true, {}]) expect((await post('setting', { k: 'PLAYERS_A_DAY', v }, { Cookie })).status, String(v)).toBe(v !== v ? 200 : 400);   // NaN is sent as null: the default
  expect((await post('setting', { k: 'PLAYERS_A_DAY', v: 5000 }, { Cookie })).status).toBe(200);
  expect(limit(await settings(), 'PLAYERS_A_DAY')).toBe(5000);
  await env.DB.exec("UPDATE settings SET v = '9999999'");
  expect(limit(await settings(), 'PLAYERS_A_DAY')).toBe(LIMITS.PLAYERS_A_DAY.max);
  await env.DB.exec("UPDATE settings SET v = 'junk'");
  expect(limit(await settings(), 'PLAYERS_A_DAY')).toBe(LIMITS.PLAYERS_A_DAY.def);
  await post('setting', { k: 'PLAYERS_A_DAY', v: null }, { Cookie });
  expect(await rows('SELECT * FROM settings')).toEqual([]);
  for (const k of ['GUILD_ID', 'APP_ID', 'PUBLIC_KEY', 'DISCORD_TOKEN', 'RELAY_INFO', 'set', '__proto__', 'constructor']) expect((await post('setting', { k, v: '5' }, { Cookie })).status, k).toBe(400);
});

test('reports and mod-log can only go where players can\'t see them', async () => {
  const Cookie = await enter();
  for (const k of ['CH_MODERATORS', 'CH_LOG', 'CH_CASES', 'CH_TRAINING', 'CH_ADMIN']) for (const v of ['20', '24', '23', '25', '999']) expect((await post('setting', { k, v }, { Cookie })).status, `${k} ${v}`).toBe(400);
  expect((await post('setting', { k: 'CH_NEWS', v: '21' }, { Cookie })).status).toBe(400);
  expect((await post('setting', { k: 'CH_TRAINING', v: '21' }, { Cookie })).status).toBe(400);   // staff commands would stop working in moderators
  expect((await post('setting', { k: 'CH_MODERATORS', v: '26' }, { Cookie })).status).toBe(200);
  expect((await settings()).CH_MODERATORS).toBe('26');
});

test('no role can be set that would hand out rights', async () => {
  const Cookie = await enter(), set = async (k: string, v: string) => (await post('setting', { k, v }, { Cookie })).json<{ problem?: string }>();
  expect((await set('ROLE_NEWS', '15')).problem).toContain("rights that players don't have");
  for (const k of ['ROLE_ADMIN', 'ROLE_MODERATOR', 'ROLE_HELPER', 'ROLE_NEWS']) expect((await set(k, '1')).problem, k).toBeTruthy();   // @everyone
  expect((await set('ROLE_NEWS', '11')).problem).toContain('already uses');
  expect((await set('ROLE_HELPER', '16')).problem).toContain('belongs to a bot');
  expect((await set('ROLE_ADMIN', '14')).problem).toContain('Admin must stand above');
  expect((await set('ROLE_NEWS', '14')).problem).toBeUndefined();
  expect((await settings()).ROLE_NEWS).toBe('14');
});

test('every change is written down and told in mod-log', async () => {
  const Cookie = await enter(); calls = [];
  await post('setting', { k: 'CH_HELP', v: '24' }, { Cookie });
  expect(calls.find((c) => c.path === '/channels/22/messages')!.body.embeds[0].description).toContain('Help channel: <#23> to <#24>');
  expect((await rows('SELECT what, old, new FROM changes ORDER BY id')).slice(1)).toEqual([{ what: 'Help channel: <#23> to <#24>', old: '23', new: '24' }]);
  await post('setting', { k: 'CH_HELP', v: '24' }, { Cookie });   // the same again is no change
  expect(await rows('SELECT * FROM changes')).toHaveLength(2);
});

test('the bot does what the switches say', async () => {
  const Cookie = await enter();
  await env.DB.exec("INSERT INTO state (k, v) VALUES ('release_tag', 'v0.1.8')");
  await post('setting', { k: 'RELEASES', v: false }, { Cookie }); await post('setting', { k: 'BOOST', v: false }, { Cookie });
  expect(on(await settings(), 'RELEASES')).toBe(false);
  calls = []; await everyTenMinutes(env, Date.now());
  expect(calls.filter((c) => c.path === '/channels/20/messages')).toEqual([]);
  expect(calls.filter((c) => c.path === '/guilds/1')).toEqual([]);   // the boost check
  expect(await rows("SELECT v FROM state WHERE k = 'release_tag'")).toEqual([{ v: 'v0.1.9' }]);   // seen all the same
});

test('answers: changed, hidden, added, put back, and /ask follows at once', async () => {
  const Cookie = await enter(), form = { title: 'Is it free?', covers: 'Is it free', also: 'cost', text: 'Yes, **free**.', sourceName: 'Guide', sourceUrl: 'https://example.com/a' };
  const send = async (b: object) => { const r = await post('answer', b, { Cookie }); return { status: r.status, ...(await r.json<{ problem?: string, id?: string }>()) }; };
  const now = async (id: string) => (await answersNow(env)).find((a) => a.id === id);
  expect((await send({ id: 'cost', do: 'save', ...form })).status).toBe(200);
  expect((await now('cost'))!.text).toBe('Yes, **free**.');
  await send({ id: 'cost', do: 'hide' }); expect(await now('cost')).toBeUndefined();
  await send({ id: 'cost', do: 'show' }); expect((await now('cost'))!.title).toBe('Is it free?');
  await env.DB.exec(`UPDATE answers SET v = json_set(v, '$.was', 'older')`);
  const list = await (await get('answers', Cookie)).json<{ list: { id: string, stale: boolean }[] }>();
  expect(list.list.filter((a) => a.stale).map((a) => a.id)).toEqual(['cost']);
  await send({ id: 'cost', do: 'reset' }); expect(await now('cost')).toEqual(ANSWERS.find((a) => a.id === 'cost'));
  const mine = (await send({ id: null, do: 'save', ...form, title: 'Mine' })).id!;
  expect(mine).toMatch(/^own-/); expect((await now(mine))!.title).toBe('Mine');
  await send({ id: mine, do: 'reset' }); expect(await now(mine)).toBeUndefined();
  for (const bad of [{ title: '' }, { title: 'x'.repeat(81) }, { covers: 'x'.repeat(161) }, { text: 'x'.repeat(1801) }, { sourceUrl: 'javascript:alert(1)' }, { sourceUrl: 'http://example.com/' }, { sourceUrl: 'https://a.b/) [x](https://c.d' }]) {
    expect((await send({ id: 'cost', do: 'save', ...form, ...bad })).status, JSON.stringify(bad).slice(0, 40)).toBe(400);
  }
  expect((await send({ id: 'no-such', do: 'save', ...form })).status).toBe(400);
  expect(await rows('SELECT * FROM answers')).toEqual([]);
});

test('news: posted once whatever is pressed, mentions only when asked, can be changed and deleted', async () => {
  const Cookie = await enter(), once = crypto.randomUUID(), body = { once, do: 'send', title: 'Hello', text: 'Hi @everyone' };
  const sent = () => calls.filter((c) => c.method === 'POST' && c.path === '/channels/20/messages');
  await Promise.all([post('news', body, { Cookie }), post('news', body, { Cookie })]);
  expect(sent()).toHaveLength(1);
  expect(sent()[0].body.allowed_mentions).toEqual({ users: [], roles: [] });
  await post('news', { ...body, once: crypto.randomUUID(), mention: true, label: 'More', link: 'https://example.com/' }, { Cookie });
  expect(sent()[1].body).toMatchObject({ content: '<@&10>', allowed_mentions: { roles: ['10'] }, components: [{ components: [{ url: 'https://example.com/' }] }] });
  expect((await post('news', { ...body, once: crypto.randomUUID(), label: 'More', link: 'javascript:1' }, { Cookie })).status).toBe(400);
  await post('news', { ...body, do: 'edit', text: 'Better words' }, { Cookie });
  expect(calls.find((c) => c.method === 'PATCH')!.body.embeds[0].description).toBe('Better words');
  await post('news', { once, do: 'delete' }, { Cookie });
  expect(calls.some((c) => c.method === 'DELETE' && c.path.startsWith('/channels/20/messages/'))).toBe(true);
  status = (p) => (p === '/channels/20/messages' ? 403 : 200);
  const again = crypto.randomUUID();
  expect((await post('news', { ...body, once: again }, { Cookie })).status).toBe(502);
  status = () => 200;
  expect((await post('news', { ...body, once: again }, { Cookie })).status).toBe(200);   // a refused post can be sent again
});

test('news templates: every one can be filled in and sent, and nothing goes out with an open blank', async () => {
  const Cookie = await enter(), channel = () => '23';
  for (const [id, x] of Object.entries(TEMPLATES)) {
    const open = blanks(x.title, x.text, x.label, x.link), all = Object.fromEntries(open.map((b: { key: string, kind: string }) => [b.key, b.kind === 'time' ? '2027-01-02T20:00' : 'Some words']));
    const needed = Object.fromEntries(open.filter((b: { optional?: boolean }) => !b.optional).map((b: { key: string }) => [b.key, all[b.key]]));
    expect(blankIn(x.title, x.text), id).toBeTruthy();
    for (const values of [all, needed]) {
      const title = fill(x.title, values, channel, true), text = fill(x.text, values, channel);
      expect(blankIn(title, text, x.label, x.link), id).toBeUndefined();
      expect((await post('news', { once: crypto.randomUUID(), do: 'send', title, text, label: x.label, link: x.link, figure: x.figure }, { Cookie })).status, id).toBe(200);
    }
    expect(x.name.length <= LONGEST.name && /^(updates|notices|warnings|thanks|community)$/.test(x.group), id).toBe(true);
  }
  const before = calls.length;
  for (const more of [{ title: 'Hello {name}' }, { text: 'Until {time: it ends}' }, { label: 'Go', link: 'https://x.test/{page}' }]) {
    const r = await post('news', { once: crypto.randomUUID(), do: 'send', title: 'Hello', text: 'Words', ...more }, { Cookie });
    expect([r.status, (await r.json<{ problem: string }>()).problem.startsWith('Fill in {')]).toEqual([400, true]);
  }
  expect(calls.length).toBe(before);
});

test('blanks: an empty optional one takes its line along, times and channels become Discord\'s own', () => {
  const at = Math.floor(new Date('2027-01-02T20:00').getTime() / 1000);
  expect(fill('- **A:** {a}\n- **B:** {b?}\n\n{c?}\n\nAt {time: t} in {#help}', { a: ' one\ntwo ', 'time: t': '2027-01-02T20:00' }, () => '23')).toBe(`- **A:** one two\n\nAt <t:${at}:F> in <#23>`);
  expect(fill('{a} and {#gone}', { a: '{b}' }, () => undefined)).toBe('{b} and {#gone}');   // a value is not read for blanks, and stays refused
  expect(fill('{time: t}', { 'time: t': 'soon' }, () => '')).toBe('{time: t}');
});

test('news: everyone is notified only by an outage or a security message, and only when asked', async () => {
  const Cookie = await enter(), send = (more: object) => post('news', { once: crypto.randomUUID(), do: 'send', title: 'Hello', text: 'Words', ...more }, { Cookie });
  const sent = () => calls.filter((c) => c.method === 'POST' && c.path === '/channels/20/messages').map((c) => c.body);
  for (const template of [undefined, 'version', 'own-12345678', 'toString', '__proto__']) expect((await send({ everyone: true, template })).status).toBe(400);
  expect(sent()).toEqual([]);
  await send({ template: 'security', mention: false }); await send({ template: 'security', everyone: 'true' }); await send({ template: 'security', everyone: true, mention: true });
  expect(sent().map((b) => [b.content, b.allowed_mentions])).toEqual([[undefined, { users: [], roles: [] }], [undefined, { users: [], roles: [] }], ['@everyone', { parse: ['everyone'], users: [], roles: [] }]]);
  expect(Object.keys(TEMPLATES).filter((k) => TEMPLATES[k].everyone)).toEqual(['broken', 'security']);
});

test('templates and drafts: changed, put back, added, limited, and a draft goes with its post', async () => {
  const Cookie = await enter(), words = { figure: 'owl', title: 'Hi {name}', text: 'Words {x?}', label: '', link: '', mention: true };
  const list = async () => (await get('templates', Cookie)).json<{ list: any[], drafts: any[] }>(), save = (path: string, b: object) => post(path, { do: 'save', ...words, ...b }, { Cookie });
  await save('template', { id: 'rule', name: 'Other', group: 'thanks' });
  expect((await list()).list.find((x) => x.id === 'rule')).toMatchObject({ title: 'Hi {name}', name: 'Rule reminder', group: 'warnings', changed: true, stale: false, mention: true });
  await post('template', { id: 'rule', do: 'reset' }, { Cookie });
  expect((await list()).list.find((x) => x.id === 'rule')).toMatchObject({ title: TEMPLATES.rule.title, changed: false });
  expect((await save('template', { id: 'constructor' })).status).toBe(400);
  expect((await save('template', { id: null, name: 'Mine', group: 'nowhere' })).status).toBe(400);
  const { id } = await (await save('template', { id: null, name: 'Mine', group: 'notices' })).json<{ id: string }>();
  expect((await list()).list.at(-1)).toMatchObject({ id, name: 'Mine', own: true, group: 'notices' });
  await post('template', { id, do: 'reset' }, { Cookie });
  expect((await list()).list.some((x) => x.own)).toBe(false);

  const made = await (await save('draft', { id: null, template: 'rule', fill: { name: 'you' } })).json<{ id: string }>();
  await save('draft', { id: made.id, title: 'Better' });
  expect((await list()).drafts).toMatchObject([{ id: made.id, title: 'Better' }]);
  expect((await rows("SELECT * FROM changes WHERE what LIKE '%draft%'"))).toEqual([]);
  await post('news', { once: crypto.randomUUID(), do: 'send', title: 'Hello', text: 'Words', draft: made.id }, { Cookie });
  expect((await list()).drafts).toEqual([]);
  const all = await Promise.all(Array.from({ length: 22 }, () => save('draft', { id: null })));
  expect(all.filter((r) => r.status === 200)).toHaveLength(20);
  await env.DB.exec("UPDATE news_kept SET at = 0 WHERE kind = 'draft'"); await save('template', { id: 'rule' }); await env.DB.exec("UPDATE news_kept SET at = 0");
  await everyTenMinutes(env, Date.now());
  expect(await rows('SELECT id FROM news_kept')).toEqual([{ id: 'rule' }]);   // old drafts go, templates stay
});

test('news with a picture: only a real picture, and it stays when the words change', async () => {
  const Cookie = await enter(), once = crypto.randomUUID();
  const send = (bytes: number[], origin = SITE, more = {}) => {
    const form = new FormData(); form.set('post', JSON.stringify({ once, do: 'send', title: 'Hello', text: 'Words', pictureAbout: 'A map', ...more })); form.set('picture', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'x.html');
    const r = new Request(SITE, { method: 'POST', body: form });
    return r.arrayBuffer().then((b) => fetchIt('/dashboard/api/news', { method: 'POST', body: b, headers: { 'Content-Type': r.headers.get('Content-Type')!, 'Content-Length': String(b.byteLength), Origin: origin, Cookie } }));
  };
  const png = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0];
  expect((await send([...'<svg onload=1>'].map((c) => c.charCodeAt(0)))).status).toBe(400);
  expect((await send(png, 'https://evil.test')).status).toBe(403);
  expect((await send(png)).status).toBe(200);
  const sent = calls.find((c) => c.path === '/channels/20/messages')!.body;
  expect(sent).toMatchObject({ embeds: [{ image: { url: 'attachment://picture.png' } }], attachments: [{ id: 0, filename: 'picture.png', description: 'A map' }] });
  expect(sent.file).toMatchObject({ name: 'picture.png', type: 'image/png', size: 12 });
  await post('news', { once, do: 'edit', title: 'Hello', text: 'Better words' }, { Cookie });
  expect(calls.find((c) => c.method === 'PATCH')!.body.embeds[0]).toMatchObject({ description: 'Better words', image: { url: 'attachment://picture.png' } });
});

test('known problems: at most 8, and /status words can be corrected', async () => {
  const Cookie = await enter();
  const all = await Promise.all(Array.from({ length: 9 }, (_, n) => post('known', { do: 'add', text: `Problem number ${n}` }, { Cookie })));
  expect(all.filter((r) => r.status === 200)).toHaveLength(8);
  const [{ id }] = await rows('SELECT id FROM known LIMIT 1');
  await post('known', { do: 'edit', id, text: 'Clearer words' }, { Cookie });
  expect(await rows(`SELECT text FROM known WHERE id = ${id}`)).toEqual([{ text: 'Clearer words' }]);
  await post('known', { do: 'remove', id }, { Cookie });
  expect(await rows('SELECT id FROM known')).toHaveLength(7);
});

test('tickets: the open ones, the usual times without outliers, and a block can be lifted without naming anyone', async () => {
  const Cookie = await enter(), now = Date.now(), MIN = 60_000;
  const add = (user: string, kind: string, ago: number, claimed: number | null, closed: number | null, by: string | null = '11') => env.DB.prepare('INSERT INTO tickets (user_id, kind, room, staff_id, at, claimed, closed, closed_by, outcome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(user, kind, '900', claimed === null ? null : '555', now - ago * MIN, claimed === null ? null : now - (ago - claimed) * MIN, closed === null ? null : now - (ago - closed) * MIN, closed === null ? null : by, 'SECRET OUTCOME').run();
  await add('601', 'staff', 50, null, null); await add('602', 'report', 20, 5, null);
  await add('603', 'report', 9000, 10, 60); await add('604', 'appeal', 9000, 900, 4000); await add('605', 'report', 9000, null, 1, null); await add('606', 'private', 60 * 24 * 40, 1, 2);
  await env.DB.prepare('INSERT INTO ticket_blocks VALUES (?, ?, ?), (?, ?, ?)').bind('607', '555', now + 1e8, '608', '555', now - 1).run();
  const r = await get('tickets', Cookie), text = await r.text(), t = JSON.parse(text);
  expect(text).not.toContain('SECRET');
  expect(t.open.map((x: any) => [x.user_id, x.kind, x.staff_id])).toEqual([['601', 'staff', null], ['602', 'report', '555']]);
  expect(t.month).toEqual({ kinds: [['report', 3], ['appeal', 1], ['private', 0], ['staff', 1]], claimed: 10 * MIN, closed: 2030 * MIN });
  expect(t.blocks.map((b: any) => b.user_id)).toEqual(['607']);
  expect(calls.filter((c) => c.path.startsWith('/users/')).map((c) => c.path)).toEqual(['/users/601', '/users/555', '/users/602', '/users/607']);
  expect((await post('tickets', { do: 'delete', id: '607' }, { Cookie })).status).toBe(400);
  calls = []; await post('tickets', { do: 'allow', id: '607' }, { Cookie }); await post('tickets', { do: 'allow', id: '607' }, { Cookie });
  expect(await rows('SELECT user_id FROM ticket_blocks')).toEqual([{ user_id: '608' }]);
  expect(await rows("SELECT what, old, new FROM changes WHERE what LIKE '%tickets%'")).toEqual([{ what: 'Somebody may open tickets again', old: null, new: null }]);
  expect(JSON.stringify(calls)).not.toMatch(/\b607\b/);   // whole number: a time's thousandths can be .607Z
  expect([middle([]), middle([5]), middle([1, 1000, 3])]).toEqual([null, 5, 3]);
});

test('the numbers hold no person, and the server part no words anyone wrote', async () => {
  const Cookie = await enter(), now = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO cases (user_id, staff_id, kind, reason, at) VALUES ('777000777', '888000888', 'warning', 'A PRIVATE REASON', ?)").bind(now),
    env.DB.prepare("INSERT INTO uses (k, day, n) VALUES ('report:777000777', ?, 3), ('players', ?, 5)").bind(Math.floor(now / 864e5), Math.floor(now / 864e5))
  ]);
  await everyTenMinutes(env, now);
  const text = await (await get('numbers?days=7', Cookie)).text(), n = JSON.parse(text);
  for (const secret of ['777000777', '888000888', 'PRIVATE REASON', 'made-up-token', OWNER + '"']) expect(text).not.toContain(secret);
  expect(n.cases).toEqual([{ day: Math.floor(now / 864e5), kind: 'warning', n: 1 }]);
  expect(n.sizes).toMatchObject([{ members: 40, online: 9, boosts: 1 }]);
  expect(n.used).toEqual({ players: 5 });
  expect(n.counts).toContainEqual({ day: Math.floor(now / 864e5), k: 'relay:up', n: 1 });
  for (const d of [30, 90, 12345, 'x']) expect((await get(`numbers?days=${d}`, Cookie)).status).toBe(200);
  const s = await (await get('server', Cookie)).text();
  expect(s).not.toContain('SECRET TITLE'); expect(s).not.toContain('made-up-token');
  expect(JSON.parse(s).forums).toMatchObject([{ name: 'help', open: 2, marks: { Answered: 1 }, waiting: [{ id: '1586388111116730378' }] }]);
});

test('failures are counted by kind, without their words, and old rows go', async () => {
  status = (p) => (p.includes('with_counts') ? 500 : 200);
  await everyTenMinutes(env, Date.now());
  expect(await rows("SELECT k FROM counts WHERE k LIKE 'error:%'")).toEqual([{ k: 'error:server size:Discord 500' }]);
  await env.DB.exec("INSERT INTO counts VALUES (5, 'use:ask', 1)"); await env.DB.exec('INSERT INTO sizes VALUES (5, 1, 1, 0)'); await env.DB.exec("INSERT INTO signins VALUES ('x', 'open', '1', 5)"); await env.DB.exec("INSERT INTO changes (at, what) VALUES (5, 'x')");
  await everyTenMinutes(env, Date.now());
  for (const t of ['counts WHERE day = 5', 'sizes WHERE hour = 5', 'signins', 'changes']) expect(await rows(`SELECT * FROM ${t}`), t).toEqual([]);
});

test('the handbook and training cases can be written, ordered and deleted, and the staff read them at once', async () => {
  const Cookie = await enter(), send = async (b: object) => { const r = await post('handbook', b, { Cookie }); return { status: r.status, ...(await r.json<{ problem?: string, id?: string }>()) }; };
  const titles = async (kind: string) => (await rows(`SELECT title FROM staff_docs WHERE kind = '${kind}' ORDER BY position, id`)).map((r: { title: string }) => r.title);
  const page = { id: null, do: 'save', kind: 'sop', title: 'First', covers: 'x', text: 'Some words', level: 1 }, choices = [{ label: 'Warn', right: true, why: 'Because.' }, { label: 'Ban', right: false, why: 'Too hard.' }];
  await send(page); const { id } = await send({ ...page, title: 'Second' });
  await send({ id, do: 'up' }); expect(await titles('sop')).toEqual(['Second', 'First']);
  await send({ ...page, id, title: 'Second, better', kind: 'training' });   // its kind stays
  expect(await titles('sop')).toEqual(['Second, better', 'First']);
  const c = await send({ ...page, kind: 'training', title: 'Case', choices }); expect(c.id).toMatch(/^d-[0-9a-f]{8}$/);
  for (const bad of [[], [choices[0]], [choices[1], choices[1]], [...choices, ...choices, ...choices], [{ ...choices[0], label: '' }, choices[1]], 'x', [null, null]]) expect((await send({ ...page, kind: 'training', choices: bad })).status, JSON.stringify(bad)).toBe(400);
  for (const bad of [{ kind: 'secret' }, { title: '' }, { text: 'x'.repeat(3501) }, { covers: 'x'.repeat(161) }, { level: undefined }, { level: 0 }, { level: 4 }, { level: '1' }, { id: 'gone' }, { do: 'drop' }]) expect((await send({ ...page, ...bad })).status, JSON.stringify(bad).slice(0, 30)).toBe(400);
  await send({ id, do: 'delete' }); expect(await titles('sop')).toEqual(['First']);
  for (let n = 0; n < 24; n++) await send({ ...page, title: `Page ${n}` });
  expect((await send(page)).problem).toContain('room for 25');
  await send({ ...page, id: c.id, title: 'For admins', level: 3, choices });
  expect(await rows("SELECT level FROM staff_docs WHERE title = 'For admins'")).toEqual([{ level: 3 }]);
  // mod-log says only what kind of page changed: a title may be for a higher level.
  expect(JSON.stringify(calls)).not.toContain('For admins');
  // Its words stay between the handbook and the owner's change log.
  expect(JSON.stringify(calls.filter((x) => x.path === '/channels/22/messages'))).not.toContain('Some words');
});

test('the voice bot\'s settings: own words and the key stay out of every log', async () => {
  const c = { Cookie: await enter() };
  expect((await post('voice', { k: 'strictness', v: 'strict' }, c)).status).toBe(200);
  expect((await post('voice', { k: 'own_words', v: ['SECRETWORD'] }, c)).status).toBe(200);
  for (const [k, v] of [['strictness', 'wild'], ['own_words', ['x']], ['key', 'mine'], ['toString', 1]]) expect((await post('voice', { k, v }, c)).status).toBe(400);
  const { key } = await (await post('voice', { do: 'key' }, c)).json<{ key: string }>();
  expect(key).toMatch(/^[\w-]{43}$/);
  const seen = JSON.stringify([await rows('SELECT * FROM changes'), calls]);
  expect(seen).toContain('Voice, strictness: normal to strict'); expect(seen).toContain('own words changed');
  expect(seen).not.toContain('SECRETWORD'); expect(seen).not.toContain(key);
  const page = await (await get('voice', c.Cookie)).text();
  expect(JSON.parse(page)).toMatchObject({ key: true, covered: false, status: null, controls: { strictness: 'strict', own_words: ['SECRETWORD'] } });
  expect(page).not.toContain(key);
  await post('voice', { do: 'nokey' }, c);
  expect(await (await get('voice', c.Cookie)).json()).toMatchObject({ key: false });
});

test('only voice channels that players see can be picked for listening', async () => {
  const c = { Cookie: await enter() }, picked = async () => (await (await get('voice', c.Cookie)).json<any>()).channels;
  expect(await picked()).toEqual([]);
  for (const id of ['24', '21', '999', '', undefined]) expect((await post('voice', { do: 'channel', id, on: true }, c)).status).toBe(400);
  expect((await post('voice', { do: 'channel', id: '25', on: true }, c)).status).toBe(200);
  expect(await picked()).toEqual(['25']);
  await post('voice', { do: 'channel', id: '25', on: false }, c);
  expect(await picked()).toEqual([]);
  expect((await rows('SELECT what FROM changes ORDER BY id')).map((r) => r.what).slice(-2)).toEqual(['Voice: may listen in <#25>', 'Voice: no longer listens in <#25>']);
});
