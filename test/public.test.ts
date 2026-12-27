// Public posts: off until they are switched on; who may write them and what; who sees them, only on the posts page and only
// signed in; reports that hide one, the moderators' step that removes one, and everything that takes a player's away.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { expire } from '../src/cron';
import { route } from '../src/router';
import { b64u, hex, randomBytes, utf8 } from '../src/bytes';
import { sha256 } from '../src/crypto';
import { admin, call, DAYMS, E, j, newId, ready, signIn, T0, type Player } from './helpers';
import { device, make, use, type Device } from './passkey';

type O = Record<string, any>;
const NOW = T0 + 10 * DAYMS;   // everyone here is past their first week
async function hit(origin: string, path: string, body: unknown, cookie = '', headers: Record<string, string> = {}, now = NOW) {
  const ctx = createExecutionContext(), live = body === null;
  const res = await route(E, new Request(origin + path, { method: live ? 'GET' : 'POST', headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: live ? undefined : JSON.stringify(body) }), ctx, now);
  await waitOnExecutionContext(ctx);
  return res;
}
const cookies = (r: Response) => r.headers.getSetCookie().map(x => x.split(';')[0]).filter(x => !x.endsWith('=')).join('; ');
interface Reader extends Player { cookie: string }
let nets = 0;
async function someone(name: string, made = T0): Promise<Reader> {
  const p = await ready(name, made); p.ip = '198.51.' + (++nets) + '.7'; await signIn(p, NOW);
  const id = newId(), code = b64u(randomBytes(32)), api = (body: unknown) => call('POST', '/v1/browsers', { as: p, now: NOW, body });
  await api({ id, code: hex(await sha256(utf8(code))) });
  const r = await hit('https://posts.test', '/v1/posts/join', { code, pub: b64u(randomBytes(32)), mac: b64u(randomBytes(32)) });
  await api({ id, box: b64u(randomBytes(99)), parts: {} });
  return { ...p, cookie: cookies(await hit('https://posts.test', '/v1/posts/enter', {}, cookies(r))) };
}
const ask = (p: { cookie: string }, step: string, body: unknown = {}, ip = '', now = NOW) => hit('https://posts.test', '/v1/posts/' + step, body, p.cookie, ip ? { 'cf-connecting-ip': ip } : {}, now);
const write = (p: Player, text: string, more: O = {}, now = NOW) => call('POST', '/v1/public', { as: p, now, body: { id: newId(), text, tag: '', ...more } });
const post = async (p: Player, text: string, more: O = {}) => { const r = await write(p, text, more); if (r.status !== 200) throw new Error(await r.text()); return (await j<O>(r)).id as string; };
const seen = async (p: Reader, body: O = {}, now = NOW) => (await j<O>(await ask(p, 'public', body, '', now))).posts as O[];
const texts = async (p: Reader, body: O = {}) => (await seen(p, body)).map(x => x.text);
const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 10)); return f(); };

beforeAll(() => { E.TERMS_DATE = '2026-12-31'; E.PUBLIC_POSTS = 'on'; });
afterAll(() => { E.TERMS_DATE = ''; E.PUBLIC_POSTS = ''; });
beforeEach(async () => { for (const t of ['public_posts', 'public_hides', 'reports', 'mod_staff', 'mod_passkeys', 'mod_codes', 'mod_sessions', 'mod_log']) await E.DB.prepare('DELETE FROM ' + t).run(); });

describe('writing', () => {
  it('is off unless switched on: no writing, no reading, and Pantheon is told', async () => {
    const a = await someone('Ana'), id = await post(a, 'Hello');
    expect((await j<O>(await call('GET', '/v1/info'))).publicPosts).toBe(true);
    E.PUBLIC_POSTS = '';
    try {
      expect((await j<O>(await call('GET', '/v1/info'))).publicPosts).toBe(false);
      expect((await write(a, 'More')).status).toBe(403);
      for (const s of ['public', 'hide', 'report']) expect((await ask(a, s, { post: id })).status, s).toBe(403);
      expect((await j<O>(await ask(a, 'me'))).public).toBe(false);
      expect(await j(await call('POST', '/v1/public', { as: a, now: NOW, body: { remove: id } }))).toEqual({ removed: 1 });   // taking away always works
    } finally { E.PUBLIC_POSTS = 'on'; }
  });
  it('text only: cleaned, at most 500 characters, no links', async () => {
    const a = await someone('Ana'), b = await someone('Bo');
    await post(a, '  one\u202e two\u200b\r\n\n\n\nthree <b>x</b>  ', { tag: 'riven' });
    expect((await seen(b))[0]).toEqual({ id: expect.any(String), key: a.rec.pub, name: 'Ana', text: 'one  two\n\nthree <b>x</b>', tag: 'riven', t: NOW, mine: false });
    for (const bad of ['', ' \n ', 'x'.repeat(501), 'see https://x.example', 'www.x.example', 'buy at plat-shop.com now', 'mail me a@b.example', 'discord.gg/abc', 'plat\uff0dshop\uff0ecom', 'platshop .com', 'my-plat.zzz/abc', 'join 203.0.113.9', '\u3164\u2800', '\u{e0041}\u200b', '\u0301\u0301']) expect((await write(a, bad)).status, bad).toBe(400);
    expect((await write(a, 'x', { tag: 'made-up' })).status).toBe(400);
    expect((await write(a, 'x', { id: 'x' })).status).toBe(400);
    for (const good of ['1.5x crit, e.g. Viral. Fine', 'Ends 9.30pm', '\u2764\ufe0f', 'r\u00e9sum\u00e9 1.2.3']) expect((await write(a, good)).status, good).toBe(200);
  });
  it('a letter carries three marks at most, in the words and the name; a name that speaks for Pantheon is left out', async () => {
    const a = await someone('Ana'), b = await someone('Bo'), named = async (name: string) => { await E.DB.prepare("UPDATE keys SET card = json_set(card, '$.name', ?) WHERE fp = ?").bind(name, a.fp).run(); return (await seen(b))[0].name; };
    await post(a, 'Z' + '\u0301'.repeat(400) + ' hi');
    expect((await seen(b))[0].text).toBe('Z\u0301\u0301\u0301 hi');
    expect(await named('\u202eAn\u200ba\u0301\u0301\u0301\u0301\u0301')).toBe('Ana\u0301\u0301\u0301');
    for (const n of ['You', 'Moderator', '\uff2doderator', 'Pantheon Support', 'M\u200boderator Bob', '\u3164', 'M\u043eder\u0430tor', 'M0d3rat0r', 'M o d e r a t o r', 'Lotus Staff', 'P\u0430nthe\u043en']) expect(await named(n), n).toBeNull();
    for (const n of ['Youssef', 'PantheonFan', 'Modest', 'LotusEater', 'Mastery30', '\u041e\u043b\u0435\u0433']) expect(await named(n), n).toBe(n);
  });
  it('not in the first week, not while limited or banned; 5 a day and 20 kept', async () => {
    const a = await someone('Ana'), fresh = await someone('New', NOW - DAYMS);
    expect((await j<O>(await write(fresh, 'x'))).error).toBe('new');
    for (let i = 0; i < 5; i++) await post(a, 'n' + i);
    expect((await write(a, 'one more')).status).toBe(429);
    expect(await j(await call('GET', '/v1/public', { as: a, now: NOW }))).toMatchObject({ left: 0, max: 500, posts: [{ text: 'n4', hidden: false }, {}, {}, {}, {}] });
    const b = await someone('Bo');
    await E.DB.batch(Array.from({ length: 20 }, () => E.DB.prepare("INSERT INTO public_posts (id, fp, text, tag, t, exp) VALUES (?, ?, 'x', '', ?, ?)").bind(newId(), b.fp, NOW, NOW + 1000)));
    expect((await write(b, 'x')).status).toBe(400);
    const c = await someone('Cat'), step = (what: string) => admin(what, { fp: c.fp, reason: 'Rule 1', notice: 'Made up.' }, NOW);
    await step('limit'); expect((await j<O>(await write(c, 'x'))).error).toBe('limited');
    await step('ban'); expect((await write(c, 'x')).status).toBe(403);
  });
});

describe('reading', () => {
  it('nobody without a signed-in browser, and not with the app\'s session', async () => {
    const a = await someone('Ana'); await post(a, 'Hello');
    for (const s of ['public', 'hide', 'report']) expect((await hit('https://posts.test', '/v1/posts/' + s, {})).status, s).toBe(401);
    expect((await call('GET', '/v1/public')).status).toBe(401);
    expect(JSON.stringify(await j(await call('GET', '/v1/public', { as: await someone('Bo'), now: NOW })))).not.toContain('Hello');
  });
  it('newest first, a page at a time, by tag', async () => {
    const a = await someone('Ana'), b = await someone('Bo');
    await E.DB.batch(Array.from({ length: 30 }, (_, i) => E.DB.prepare('INSERT INTO public_posts (id, fp, text, tag, t, exp) VALUES (?, ?, ?, ?, ?, ?)').bind(newId(), a.fp, 'n' + i, i % 10 ? '' : 'build', NOW, NOW + 1000)));
    const one = await j<O>(await ask(b, 'public')), two = await j<O>(await ask(b, 'public', { before: one.next }));
    expect([one.posts.length, one.posts[0].text, two.posts.length, two.posts.at(-1).text, two.next]).toEqual([25, 'n29', 5, 'n0', null]);
    expect(await texts(b, { tag: 'build' })).toEqual(['n20', 'n10', 'n0']);
    expect((await seen(a))[0].mine).toBe(true);
    expect((await seen(b, {}, NOW + 1000)).length).toBe(0);   // expired
  });
  it('not between players of whom one blocked the other, and not of one who was hidden here', async () => {
    const a = await someone('Ana'), b = await someone('Bo'), c = await someone('Cat');
    const ofA = await post(a, 'from a'); await post(b, 'from b'); await post(c, 'from c');
    await call('POST', '/v1/refuse', { as: a, now: NOW, body: { add: [b.fp] } });
    expect((await E.DB.prepare('SELECT fp FROM refuse WHERE owner = ?').bind(a.fp).first<{ fp: string }>())?.fp).toBe(b.fp);
    expect(await texts(a)).toEqual(['from c', 'from a']); expect(await texts(b)).toEqual(['from c', 'from b']);
    expect(await j(await ask(c, 'hide', { post: ofA }))).toEqual({ hides: 1 });
    expect(await texts(c)).toEqual(['from c', 'from b']);
    expect((await ask(a, 'hide', { post: ofA })).status).toBe(404);   // oneself
    await E.DB.prepare("UPDATE counts SET n = 100 WHERE who = ? AND what = 'public_hide'").bind(c.fp).run();
    expect((await ask(c, 'hide', { post: ofA })).status).toBe(429);
    expect(await j(await ask(c, 'hide', { all: true }))).toEqual({ hides: 0 });
    expect(await texts(c)).toEqual(['from c', 'from b', 'from a']);
  });
  it('open pages hear that there is something new or gone, and never what', async () => {
    const a = await someone('Ana'), b = await someone('Bo'), r = await hit('https://posts.test', '/v1/posts/live', null, b.cookie, { upgrade: 'websocket' }), got: O[] = [];
    r.webSocket!.accept(); r.webSocket!.addEventListener('message', e => got.push(JSON.parse(String(e.data))));
    const id = await post(a, 'Hello');
    await call('POST', '/v1/public', { as: a, now: NOW, body: { remove: id } });
    expect(await until(() => got.length > 1)).toBe(true);
    expect(got).toEqual([{ t: 'public' }, { t: 'public', gone: [id] }]);
    r.webSocket!.close();
  });
});

describe('reports and moderators', () => {
  const report = (p: Reader, id: string, reason = 'spam', note = 'It is spam.') => ask(p, 'report', { post: id, reason, note }, p.ip);
  it('two players\' reports hide a post until someone has looked; dismissed, it shows again and takes more', async () => {
    const a = await someone('Ana'), r = []; for (const n of ['Bo', 'Cat', 'Dan', 'Eve']) r.push(await someone(n));
    const id = await post(a, 'Buy my things');
    expect((await report(a, id)).status).toBe(400);   // one's own
    expect((await report(r[0], id)).status).toBe(201);
    expect(await j(await report(r[0], id))).toEqual({ again: true });
    expect(await texts(r[3])).toEqual(['Buy my things']);
    expect((await report(r[1], id)).status).toBe(201);
    expect(await texts(r[3])).toEqual([]);
    expect((await j<O>(await call('GET', '/v1/public', { as: a, now: NOW }))).posts[0].hidden).toBe(true);
    const list = (await j<O>(await admin('reports', {}, NOW))).reports as O[];
    expect(list.map(x => [x.target, x.note, JSON.parse(x.record)])).toEqual(Array(2).fill([a.fp, 'About a public post. It is spam.', { sender: a.fp, dev: null, rt: NOW, matchesTarget: true, from: 'public', text: 'Buy my things', name: 'Ana' }]));
    for (const x of list) await admin('resolve', { report: x.id, state: 'dismissed' }, NOW);
    expect(await texts(r[3])).toEqual(['Buy my things']);
    await report(r[2], id); await report(r[3], id);
    expect(await texts(r[0])).toEqual(['Buy my things']);
  });
  it('danger to a child: one established player is enough, others need a second; cleared, two new ones', async () => {
    const a = await someone('Ana'), [n1, n2] = [await someone('N1', NOW - DAYMS), await someone('N2', NOW - DAYMS)], old: Reader[] = []; for (const n of ['O1', 'O2', 'O3']) old.push(await someone(n));
    const id = await post(a, 'x'), up = async () => (await texts(old[0])).length === 1, clear = async () => { for (const x of (await j<O>(await admin('reports', {}, NOW))).reports) await admin('resolve', { report: x.id, state: 'dismissed' }, NOW); };
    await report(n1, id, 'child_safety'); expect(await up()).toBe(true);
    expect((await j<O>(await admin('reports', {}, NOW))).reports[0].lane).toBe('child');   // kept, and first in line
    await report(n2, id, 'child_safety'); expect(await up()).toBe(false);
    await clear(); expect(await up()).toBe(true);
    await report(n1, id, 'child_safety'); await report(n2, id, 'child_safety'); await report(old[0], id, 'child_safety'); expect(await up()).toBe(true);
    await report(old[1], id, 'child_safety'); expect(await up()).toBe(false);
    await clear(); expect(await up()).toBe(true);
    await report(old[0], id, 'child_safety'); await report(old[1], id, 'child_safety'); await report(old[2], id, 'child_safety'); expect(await up()).toBe(true);   // two of them had their say
  });
  it('a limited player\'s report is kept and counts for nothing; a banned one is out', async () => {
    const a = await someone('Ana'), [b, c, d] = [await someone('Bo'), await someone('Cat'), await someone('Dan')], id = await post(a, 'x');
    await admin('limit', { fp: b.fp, reason: 'Rule 1', notice: 'Made up.' }, NOW); await admin('ban', { fp: c.fp, reason: 'Rule 1', notice: 'Made up.' }, NOW);
    expect((await report(b, id, 'child_safety')).status).toBe(201);
    expect((await E.DB.prepare('SELECT weight FROM reports').first<O>())!.weight).toBe(0);
    for (const s of ['public', 'hide', 'report']) expect((await ask(c, s, { post: id, reason: 'spam' })).status, s).toBe(403);
    expect((await texts(d)).length).toBe(1);
  });
  it('a post that was acted on doesn\'t come back with another report\'s dismissal', async () => {
    const a = await someone('Ana'), [b, c, d] = [await someone('Bo'), await someone('Cat'), await someone('Dan')], id = await post(a, 'x');
    await report(b, id); await report(c, id);
    const [x, y] = (await j<O>(await admin('reports', {}, NOW))).reports;
    await admin('resolve', { report: x.id, state: 'actioned' }, NOW); await admin('resolve', { report: y.id, state: 'dismissed' }, NOW);
    expect(await texts(d)).toEqual([]);
  });
  it('danger to a child hides it at once; a report that counts for nothing doesn\'t', async () => {
    const a = await someone('Ana'), b = await someone('Bo'), c = await someone('Cat'), id = await post(a, 'x');
    await E.DB.batch([1, 2, 3].map(() => E.DB.prepare("INSERT INTO reports (target, by_fp, reason, lane, t, state) VALUES ('x', ?, 'spam', 'normal', ?, 'abuse')").bind(b.fp, NOW)));
    await report(b, id, 'child_safety'); expect((await texts(c)).length).toBe(1);
    await report(c, id, 'child_safety'); expect((await texts(b)).length).toBe(0);
  });
  it('a moderator removes a post with a passkey: its writer is told, the report keeps the words, the log has it', async () => {
    const MOD = 'https://mod.test', { url } = await j<{ url: string }>(await admin('door', {}, NOW)), code = url.split('#')[1], dev: Device = await device();
    const d = await j<O>(await hit(MOD, '/v1/mod/door', { code })), cookie = cookies(await hit(MOD, '/v1/mod/join', { code, label: 'Desk', ...await make(dev, d.challenge) }));
    const step = async (name: string, body: O) => {
      const first = await hit(MOD, '/v1/mod/' + name, body, cookie);
      if (first.status !== 428) return first;
      return hit(MOD, '/v1/mod/' + name, body, cookie, { 'x-proof': b64u(utf8(JSON.stringify(await use(dev, (await j<O>(first)).challenge)))) });
    };
    const a = await someone('Ana'), b = await someone('Bo'), id = await post(a, 'Bad words'), other = await post(a, 'Good words');
    await report(b, id);
    const plain = await j<{ id: number }>(await call('POST', '/v1/report', { as: b, now: NOW, body: { target: a.fp, reason: 'spam' } }));
    const one = async () => ((await j<O>(await hit(MOD, '/v1/mod/reports', {}, cookie))).reports as O[]).find(x => x.post === id)!;
    const x = await one(); expect(x).toMatchObject({ up: true, record: { feed: false, text: 'Bad words', name: 'Ana' } });
    const body = { report: x.id, reason: 'Rule 1 (be decent)', notice: 'Made up.', req: 'made-up-request-0001' };
    expect((await hit(MOD, '/v1/mod/remove', body, cookie)).status).toBe(428);
    expect((await step('remove', { ...body, report: plain.id })).status).toBe(404);
    expect(await j(await step('remove', body))).toEqual({ ok: true });
    expect(await j(await step('remove', body))).toEqual({ ok: true, again: true });
    expect((await seen(b)).map(p => p.id)).toEqual([other]);
    expect(await one()).toMatchObject({ up: false, record: { text: 'Bad words' } });
    const mail = (await E.DB.prepare('SELECT body FROM mail WHERE to_fp = ? AND sys = 1').bind(a.fp).all<{ body: string }>()).results.map(m => JSON.parse(m.body));
    expect(mail).toEqual([{ k: 'mod.notice', d: { what: 'remove', reason: 'Rule 1 (be decent)', until: null, notice: 'Made up.', appeal: E.CONTACT }, rt: NOW }]);
    expect(((await j<O>(await hit(MOD, '/v1/mod/log', {}, cookie))).log as O[]).filter(l => l.what === 'remove').length).toBe(1);
    expect((await j<O>(await call('GET', '/v1/me', { as: a, now: NOW }))).standing).toBe('good');
  });
});

describe('what takes them away', () => {
  it('90 days; a ban; being forgotten. The writer has them in the export', async () => {
    const a = await someone('Ana'), b = await someone('Bo'), c = await someone('Cat');
    const id = await post(a, 'from a'); await post(b, 'from b'); await ask(c, 'hide', { post: id });
    expect((await j<O>(await call('GET', '/v1/export', { as: a, now: NOW }))).publicPosts).toMatchObject([{ id, text: 'from a' }]);
    expect((await j<O>(await call('GET', '/v1/export', { as: c, now: NOW }))).publicHides).toEqual([{ fp: a.fp }]);
    await admin('ban', { fp: b.fp, reason: 'Rule 1', notice: 'Made up.' }, NOW);
    const left = async () => (await E.DB.prepare('SELECT fp FROM public_posts').all<{ fp: string }>()).results.map(r => r.fp);
    expect(await left()).toEqual([a.fp]);
    expect((await call('POST', '/v1/forget', { as: a, token: null, now: NOW, body: {} })).status).toBe(200);
    expect(await left()).toEqual([]);
    expect(await E.DB.prepare('SELECT * FROM public_hides').first()).toBeNull();
    await post(c, 'from c');
    await expire(E, NOW + 90 * DAYMS - 1, false); expect(await left()).toEqual([c.fp]);
    await expire(E, NOW + 90 * DAYMS, false); expect(await left()).toEqual([]);
  });
});
