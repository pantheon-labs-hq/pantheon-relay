// Thanks, credit by name, the spotlight and votes, against a made-up Discord: nothing goes online, and nobody here is real.
import { applyD1Migrations, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env as raw } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { YEAR, type Env, type Interaction } from '../src/env';
import { reopen } from '../src/limits';
import { releasePost } from '../src/look';
import type { Ask } from '../src/moderation';
import * as spotlight from '../src/spotlight';
import { getState, setState } from '../src/state';
import * as thanks from '../src/thanks';
import { vote } from '../src/votes';

const env = raw as unknown as Env & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
interface Call { method: string; path: string; body: any; file?: File }
let calls: Call[], next: number, refuse: (c: Call) => number | undefined;
const NOW = Date.parse('2027-03-05T12:00:00Z'), PUBLIC = '31', TICKET = '32', PIC = 'https://cdn.discordapp.com/attachments/1/2/build.png?ex=1';
beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  for (const t of ['state', 'posts', 'uses', 'helpers', 'helper_names']) await env.DB.exec(`DELETE FROM ${t}`);
  calls = []; env.spent = 0; next = 900; refuse = () => undefined; reopen();
  await setState(env, 'notice', String(thanks.NOTICE_WITH_HELPERS));
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url === PIC) return new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/png' } });
    const form = init.body instanceof FormData ? init.body : undefined;
    const c: Call = { method: init.method!, path: url.replace('https://discord.com/api/v10', ''), body: form ? JSON.parse(form.get('payload_json') as string) : init.body ? JSON.parse(init.body as string) : undefined, file: form?.get('files[0]') as File | undefined };
    calls.push(c);
    const no = refuse(c);
    if (no) return Response.json({ code: 1 }, { status: no });
    if (c.method === 'GET' && c.path === `/channels/${PUBLIC}`) return Response.json({ id: PUBLIC, type: 11, parent_id: '30' });   // a post in the ideas forum
    if (c.method === 'GET' && c.path === '/channels/30') return Response.json({ id: '30', type: 15 });
    if (c.method === 'GET' && c.path === `/channels/${TICKET}`) return Response.json({ id: TICKET, type: 0, permission_overwrites: [{ id: '1', type: 0, deny: '1024' }] });
    if (c.method === 'PUT') return new Response(null, { status: 204 });
    return Response.json({ id: String(next++) });
  });
});
afterEach(() => vi.unstubAllGlobals());

const ask = (o: Record<string, unknown>, channel = PUBLIC): Ask => ({
  me: { id: '103', username: 'mod' }, rank: 2, now: NOW, channel, get: ((k: string) => o[k]) as Ask['get'], target: { id: '106', name: 'ada', member: { roles: [] } }
});
const thank = (o: Record<string, unknown> = {}, channel = PUBLIC) => thanks.thank(env, ask({ kind: 'idea', what: 'Sort mods by drain', ...o }, channel));
const by = (id: string, data: object, more: object = {}) => ({ token: 'tok', channel_id: PUBLIC, data, member: { roles: [], permissions: '0', user: { id, username: id } }, ...more }) as unknown as Interaction;
const name = (who: string, value: string) => thanks.pressed(env, by(who, { custom_id: 'credit:named', components: [{ component: { custom_id: 'name', value } }] }), NOW) as Promise<any>;
const sent = (channel: string) => calls.filter((c) => c.method === 'POST' && c.path === `/channels/${channel}/messages`);

test('a thank-you gives a role without rights, made once, and asks in the open for a name', async () => {
  expect(await thank()).toContain('thanked as Idea maker');
  await thank({ what: 'Another one' });
  const roles = calls.filter((c) => c.path === '/guilds/1/roles');
  expect(roles).toHaveLength(1); expect(roles[0].body).toMatchObject({ name: 'Idea maker', permissions: '0' });
  expect(calls.filter((c) => c.method === 'PUT').map((c) => c.path)).toEqual(['/guilds/1/members/106/roles/900', '/guilds/1/members/106/roles/900']);
  const m = sent(PUBLIC)[0].body;
  expect(m.content).toContain('Sort mods by drain'); expect(m.allowed_mentions.users).toEqual(['106']); expect(m.components[0].components[0].custom_id).toBe('credit:name:106');
  // Somebody deleted the role: it comes back.
  refuse = (c) => c.path.endsWith('/roles/900') ? 404 : undefined;
  expect(await thank()).toContain('Done');
  expect(calls.filter((c) => c.path === '/guilds/1/roles')).toHaveLength(2);
});

test('from a private place it goes to the person alone, and nothing works before the notice names it', async () => {
  await thank({}, TICKET);
  expect(sent(TICKET)).toEqual([]); expect(calls.some((c) => c.path === '/users/@me/channels')).toBe(true);
  expect(await thanks.thank(env, { ...ask({ kind: 'idea', what: 'x y z' }), me: { id: '106', username: 'ada' } })).toContain("can't thank yourself");
  await setState(env, 'notice', '24'); calls = [];
  expect(await thank()).toContain('privacy notice'); expect((await name('106', 'Ada')).data.content).toContain('privacy notice'); expect(calls).toEqual([]);
});

test('nobody is named without choosing a name, and can take it back', async () => {
  await thank(); await thank({ kind: 'bug', what: 'The map froze' });
  const list = (used?: string) => thanks.credits(env, ask({ used }));
  expect(await list()).toContain('chose no name');
  expect((await name('107', 'Ben')).data.content).toContain('nothing to credit');
  for (const bad of ['x', '[a](b)', '@everyone', 'https://a.b', '<@1>']) expect((await name('106', bad)).data.content, bad).toContain('letters');
  expect((await thanks.pressed(env, by('107', { custom_id: 'credit:name:106' }), NOW) as any).data.content).toContain('the person who was thanked');
  expect((await thanks.pressed(env, by('106', { custom_id: 'credit:name:106' }), NOW) as any).type).toBe(9);
  expect(JSON.stringify(await name('106', 'Ada Émile'))).toContain('Ada Émile');
  expect(await list()).toMatch(/Idea by Ada Émile\.[\s\S]*Found by Ada Émile\./);
  const id = (await env.DB.prepare("SELECT id FROM helpers WHERE kind = 'idea'").first<{ id: number }>())!.id;
  expect(await list(`${id}`)).not.toContain('Idea by');
  await thanks.pressed(env, by('106', { custom_id: 'credit:none' }), NOW);
  expect(await list()).toContain('chose no name');
  expect(await thanks.credit(env, by('107', {}))).toContain('/idea');
  expect(JSON.stringify(await thanks.credit(env, by('106', {})))).toContain('The map froze');
});

test('after a year the thanks and the name are gone', async () => {
  await thank(); await name('106', 'Ada');
  await thanks.forgetHelpers(env, NOW + YEAR - 1); expect(await env.DB.prepare('SELECT name FROM helper_names').first()).toEqual({ name: 'Ada' });
  await thanks.forgetHelpers(env, NOW + YEAR + 1); expect(await env.DB.prepare('SELECT name FROM helper_names').first()).toBeNull();
});

test('a credit at the end of a note stays in the short release post', () => {
  const post = releasePost('- **Mods:** sorted by drain. More text here. Idea by **Ada**.\n- **Map:** no longer freezes. Found by Ben\n- **Other:** made by hand. More.').text.split('\n');
  expect(post).toEqual(['- **Mods:** sorted by drain. Idea by Ada.', '- **Map:** no longer freezes. Found by Ben', '- **Other:** made by hand.']);
});

const message = (more: object = {}) => ({ id: '555', channel_id: PUBLIC, content: 'My build [look](https://x.y)', author: { id: '106', username: 'ada' }, attachments: [{ url: PIC, content_type: 'image/png', size: 3 }], ...more });
const suggest = (m = message(), who = '107') => spotlight.suggest(env, by(who, { target_id: m.id, resolved: { messages: { [m.id]: m } } }), NOW);
async function press(who: string, custom_id: string, at = NOW, permissions = '0'): Promise<string> {
  const ctx = createExecutionContext(), from = calls.length, card = calls.filter((c) => c.body?.embeds).at(-1)!.body.embeds[0];
  const i = by(who, { custom_id }, { message: { embeds: [{ ...card, image: { url: PIC } }] } }); i.member!.permissions = permissions;
  const a = spotlight.pressed(env, ctx, i, at) as any;
  await waitOnExecutionContext(ctx);
  return a.type === 4 ? a.data.content : calls.slice(from).find((c) => c.path.endsWith('/@original'))!.body.content;
}
const buttons = (channel: string): string[] => sent(channel).at(-1)!.body.components[0].components.map((b: any) => b.custom_id);
const ADMIN = String(1n << 3n);

test('a spotlight is suggested by anyone, picked by an Admin, and shown only after the writer agrees, once a month', async () => {
  expect(await suggest()).toContain('ask the writer first');
  expect(sent(env.CH_MODERATORS)[0].file!.size).toBe(3);
  expect(sent(env.CH_MODERATORS)[0].body.embeds[0].description).not.toContain('](https');   // no link hidden in words
  expect(await suggest()).toContain('already');
  const [pick] = buttons(env.CH_MODERATORS); expect(pick.length).toBeLessThanOrEqual(100);
  expect(await press('103', pick)).toContain('An Admin picks'); expect(sent(PUBLIC)).toEqual([]);
  expect(await press('101', pick, NOW, ADMIN)).toContain('I asked <@106>');
  const [yes, no] = buttons(PUBLIC); expect(yes.length).toBeLessThanOrEqual(100);
  expect(await press('101', yes, NOW, ADMIN)).toContain('Only the writer'); expect(sent(env.CH_NEWS)).toEqual([]);
  expect(await press('106', no)).toContain('not shown'); expect(sent(env.CH_NEWS)).toEqual([]);
  refuse = (c) => c.path === `/channels/${env.CH_NEWS}/messages` ? 403 : undefined;
  expect(await press('106', yes)).toContain("doesn't let me"); refuse = () => undefined; calls = calls.filter((c) => !c.path.includes(`/${env.CH_NEWS}/`));
  expect(await press('106', yes)).toContain('Thank you');
  const post = sent(env.CH_NEWS)[0]; expect(post.body.embeds[0].title).toContain('Spotlight of March'); expect(post.body.embeds[0].description).toContain('By <@106>'); expect(post.file!.size).toBe(3);
  expect(await press('106', yes)).toContain('Another one was faster'); expect(await press('101', pick, NOW, ADMIN)).toContain('already has its spotlight');
  expect(sent(env.CH_NEWS)).toHaveLength(1);
  expect(await press('106', yes, NOW + 31 * 864e5)).toContain('Thank you');
});

test('nothing private, empty or from a bot reaches the spotlight', async () => {
  expect(await suggest(message({ channel_id: TICKET }) as any)).toContain('everyone can read');
  expect(await suggest(message({ author: { id: '9', username: 'b', bot: true } }) as any)).toContain('for players');
  expect(await suggest(message({ content: '', attachments: [] }) as any)).toContain('neither text');
  expect(sent(env.CH_MODERATORS)).toEqual([]);
});

test('a vote is one poll of Discord\'s own at a time', async () => {
  const go = (o: object = {}, now = NOW) => vote(env, { ...ask({ question: 'What next?', first: 'Bigger icons', second: 'Sounds', ...o }), now });
  expect(await go({ second: 'bigger  icons' })).toContain('the same'); expect(await go({ second: undefined })).toContain('two choices');
  expect(await go()).toContain('The vote is in');
  expect(sent(env.CH_NEWS)[0].body.poll).toEqual({ question: { text: 'What next?' }, answers: [{ poll_media: { text: 'Bigger icons' } }, { poll_media: { text: 'Sounds' } }], duration: 168, allow_multiselect: false });
  expect(await go()).toContain('A vote is running');
  refuse = (c) => c.method === 'GET' ? 404 : undefined; expect(await go()).toContain('The vote is in');   // its message was deleted
  refuse = () => undefined; expect(await go({}, NOW + 8 * 864e5)).toContain('The vote is in');
  refuse = (c) => c.path === `/channels/${env.CH_NEWS}/messages` ? 403 : undefined;
  expect(await go({}, NOW + 20 * 864e5)).toContain('Create Polls'); expect(await getState(env, 'vote')).toContain('until');
});
