// Nominating words for the library, against a made-up Discord: nothing goes online. The words are made up too.
import { applyD1Migrations, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env as raw } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Env, Interaction } from '../src/env';
import type { Ask } from '../src/moderation';
import { roleProblem, type Role } from '../src/settings';
import { added, decide, libraryCare, nominate, nominations, pressed } from '../src/staff/nominate';

const env = raw as unknown as Env & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
interface Call { method: string; path: string; body: any }
let calls: Call[], next: number, refuse: (c: Call) => number | undefined, made: { id: string, name: string }[];
const OWNER = String((1n << 60n) - 1n), RULES = '/guilds/1/auto-moderation/rules';
beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  for (const t of ['state', 'posts', 'uses', 'nominations', 'voice_settings']) await env.DB.exec(`DELETE FROM ${t}`);
  calls = []; made = []; env.spent = 0; next = 900; refuse = () => undefined; env.ROLE_LIBRARY = '';
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const c: Call = { method: init.method!, path: url.replace('https://discord.com/api/v10', ''), body: init.body ? JSON.parse(init.body as string) : undefined };
    calls.push(c);
    const no = refuse(c);
    if (no) return Response.json({ code: 1 }, { status: no });
    if (c.method === 'GET' && c.path === RULES) return Response.json(made);
    if (c.path === '/guilds/1') return Response.json({ owner_id: '101' });
    if (c.method === 'POST' && c.path === RULES) made.push({ id: String(next), name: c.body.name });
    if (c.method === 'DELETE' && c.path.startsWith(RULES)) made = made.filter((r) => !c.path.endsWith(`/${r.id}`));
    return c.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ id: String(next++) });
  });
});
afterEach(() => vi.unstubAllGlobals());

const by = (id: string, role = env.ROLE_MODERATOR, permissions = '0', custom_id = '') => ({ channel_id: '44', channel: { parent_id: env.CAT_STAFF }, token: 'tok', message: { embeds: [{ title: 'x' }] }, data: { custom_id }, member: { roles: role.split(' '), permissions, user: { id, username: id } } }) as unknown as Interaction;
const say = (words: string, more: Record<string, string> = {}, who = '103') => {
  const o: Record<string, string> = { words, kind: 'insult', where: 'both', reason: 'Heard twice', ...more };
  return nominate(env, by(who), { me: { id: who, username: who }, rank: 2, now: Date.now(), channel: '44', get: (k: string) => o[k] } as unknown as Ask);
};
const buttons = (): string[] => calls.filter((c) => c.path === `/channels/${env.CH_MODERATORS}/messages` && c.body.components).at(-1)!.body.components[0].components.map((b: any) => b.custom_id);
async function press(custom_id: string, who = '101', role = '', permissions = who === '101' ? OWNER : '0'): Promise<string> {
  const ctx = createExecutionContext(), from = calls.length, a = pressed(env, ctx, by(who, role, permissions, custom_id), Date.now()) as any;
  await waitOnExecutionContext(ctx);
  return a.type === 4 ? a.data.content : calls.slice(from).find((c) => c.path.endsWith('/@original'))!.body.content;
}
const rule = () => calls.filter((c) => c.path.startsWith(RULES)).at(-1);

test('a nomination goes to the owner, once for each word, and says who made it only in its message', async () => {
  expect(await say('Blurp  face')).toContain('The owner decides');
  const m = calls.find((c) => c.body?.embeds)!.body;
  expect(m.content).toBe('<@101>'); expect(m.allowed_mentions.users).toEqual(['101']);
  expect(m.embeds[0].description).toContain('Blurp face'); expect(m.embeds[0].description).toContain('<@103>');
  expect(await say('blurp face')).toContain('nominated that already');
  expect(JSON.stringify((await env.DB.prepare('SELECT * FROM nominations').all()).results)).not.toMatch(/\b103\b/);
  expect(await say('*blurp*')).toContain('without a *'); expect(await say('x')).toContain('too short');
  expect(await say('blorp', { kind: 'self_harm' })).toContain('only take words for voice');
  expect(await say('blorp', { kind: 'noise' })).toContain('Something is missing');
  await env.DB.exec(`INSERT INTO voice_settings (k, v) VALUES ('own_words', '["Blorp"]')`);
  expect(await say('blorp', { where: 'voice' })).toContain('listens for that already');
});

test('only the owner decides, until a role is picked for it; nobody but the owner approves their own', async () => {
  await say('blurp'); const [yes] = buttons();
  expect(await press(yes, '104', env.ROLE_ADMIN)).toBe('The owner decides this.');
  env.ROLE_LIBRARY = '77';
  expect(await press(yes, '104', '77')).toContain('decides this');   // holds the role, but is not staff
  expect(await press(yes, '103', `77 ${env.ROLE_MODERATOR}`)).toContain('somebody else');
  expect(await press(yes, '104', `77 ${env.ROLE_HELPER}`)).toContain('**Approved**');
  await say('blorp'); expect(calls.filter((c) => c.body?.embeds).at(-1)!.body.content).toBe('<@&77>');
});

test('approved words reach Discord\'s filter and the voice bot, and can be taken out again', async () => {
  await say('blurp'); const [yes, no] = buttons();
  expect(await press(yes)).toContain('voice and written chat');
  expect(rule()).toMatchObject({ method: 'POST', path: RULES, body: { trigger_metadata: { keyword_filter: ['blurp'] }, exempt_roles: [env.ROLE_ADMIN, env.ROLE_MODERATOR, env.ROLE_HELPER] } });
  expect(calls.some((c) => c.path.startsWith('/users/@me'))).toBe(true);   // the nominator hears it
  expect(await press(no)).toContain('decided already');
  const got = (await added(env, '')).added!;
  expect(got.words).toEqual([{ text: 'blurp', kind: 'insult' }]);
  expect(await added(env, got.id)).toEqual({}); expect(await added(env, undefined)).toEqual({});

  await say('spoken', { where: 'voice' }); await press(buttons()[0]);
  await say('written', { where: 'chat' }); await press(buttons()[0]);
  expect(rule()).toMatchObject({ method: 'PATCH', body: { trigger_metadata: { keyword_filter: ['blurp', 'written'] } } });
  expect(((await added(env, got.id)).added!.words as any[]).map((w) => w.text)).toEqual(['blurp', 'spoken']);
  const n = calls.length; await libraryCare(env); expect(calls).toHaveLength(n);   // all as it should be

  for (const r of await nominations(env) as { id: number }[]) await decide(env, r.id, 'out');
  expect(rule()!.method).toBe('DELETE'); expect((await added(env, got.id)).added!.words).toEqual([]);
});

test('declined is gone, and when Discord refuses nothing has changed', async () => {
  await say('blurp'); expect(await press(buttons()[1])).toContain('**Declined**');
  expect(rule()).toBeUndefined(); expect(await nominations(env)).toEqual([]);
  await say('blurp'); refuse = (c) => c.path.startsWith(RULES) ? 403 : undefined;
  expect(await press(buttons()[0])).toContain('Nothing has changed');
  expect(await nominations(env)).toMatchObject([{ word: 'blurp', state: 'open' }]);
  refuse = () => undefined; expect(await press(buttons()[0])).toContain('**Approved**');
  // A rule that somebody deleted by hand comes back with the next change.
  refuse = (c) => c.method === 'PATCH' && c.path.startsWith(RULES) ? 404 : undefined;
  await say('blorp'); await press(buttons()[0]);
  expect(rule()).toMatchObject({ method: 'POST', body: { trigger_metadata: { keyword_filter: ['blurp', 'blorp'] } } });
});

test('the deciding role can be one of the staff\'s, but none that players take themselves', () => {
  const roles = ['10', '11', '12'].map((id, position) => ({ id, name: id, position, permissions: '0' })) as Role[];
  expect(roleProblem(env, 'ROLE_LIBRARY', '12', roles)).toBeNull();
  expect(roleProblem(env, 'ROLE_LIBRARY', env.ROLE_NEWS, roles)).toContain('themselves');
  expect(roleProblem({ ...env, ROLE_LIBRARY: '11' }, 'ROLE_NEWS', '11', roles)).toContain('nominations');
  expect(roleProblem(env, 'ROLE_LIBRARY', '1', roles)).toBeTruthy();
});
