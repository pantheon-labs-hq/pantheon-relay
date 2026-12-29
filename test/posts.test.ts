// The posts page's server side: its own address, the link that works once, what such a browser can and can't read, the
// word it gets when a friend posts, and everything that signs it out. And that its copies of the app's files are whole.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { expire } from '../src/cron';
import { route } from '../src/router';
import { b64u, hex, randomBytes, utf8 } from '../src/bytes';
import { sha256 } from '../src/crypto';
// @ts-expect-error plain JavaScript, for the check from outside
import { policy } from '../tools/page-policy.mjs';
import { call, DAYMS, E, edKey, H, j, newId, ready, scopeEnv, sealTo, signList, T0, type Player } from './helpers';

const PAGE = 'https://posts.test', MIN = 60_000;
type O = Record<string, any>;
async function hit(step: string, body: unknown = {}, o: { cookie?: string, now?: number, headers?: Record<string, string>, method?: string, path?: string } = {}) {
  const ctx = createExecutionContext(), method = o.method || 'POST';
  const res = await route(E, new Request(PAGE + (o.path ?? '/v1/posts/' + step), { method, headers: { origin: PAGE, 'content-type': 'application/json', ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.headers || {}) },
    body: method === 'POST' ? JSON.stringify(body) : undefined }), ctx, o.now ?? T0);
  await waitOnExecutionContext(ctx);
  return res;
}
const box = () => b64u(randomBytes(200));
async function link(p: Player, now = T0) {
  const id = newId(), code = b64u(randomBytes(32));
  const r = await call('POST', '/v1/browsers', { as: p, now, body: { id, code: hex(await sha256(utf8(code))) } });
  return { r, id, code };
}
const keys = () => ({ pub: b64u(randomBytes(32)), mac: b64u(randomBytes(32)) });
const cookies = (r: Response) => r.headers.getSetCookie().map(x => x.split(';')[0]).filter(x => !x.endsWith('=')).join('; ');
const letIn = (p: Player, id: string, sealed: string, parts: Record<string, string[]>, now = T0) => call('POST', '/v1/browsers', { as: p, now, body: { id, box: sealed, parts } });
// A browser that may be given these parts: { a player: their scopes }.
async function browser(p: Player, parts: [Player, string[]][] = [], now = T0) {
  const l = await link(p, now), r = await hit('join', { code: l.code, ...keys() }, { now });
  if (r.status !== 200) throw new Error(await r.text());
  const sealed = box(), yes = await letIn(p, l.id, sealed, Object.fromEntries(parts.map(([o, s]) => [o.fp, s])), now);
  if (yes.status !== 200) throw new Error(await yes.text());
  const into = await hit('enter', {}, { now, cookie: cookies(r) });
  expect(await j(into)).toEqual({ id: l.id });
  return { ...l, sealed, cookie: cookies(into) };
}
const alive = async (b: { cookie: string }, now = T0) => (await hit('me', {}, { cookie: b.cookie, now })).status === 200;
// from publishes a part in a scope that these players may read.
async function publish(from: Player, scope: string, readers: Player[], size = 512) {
  await call('POST', '/v1/acl', { as: from, body: { scopes: [{ scope, readers: readers.map(r => r.fp) }] } });
  const env = scopeEnv(from, scope, newId(), size);
  const r = await call('POST', '/v1/publish', { as: from, body: { envs: [{ env }] } });
  if (r.status !== 200) throw new Error(await r.text());
  return env;
}
async function listen(b: { cookie: string }, headers: Record<string, string> = {}) {
  const res = await hit('', null, { method: 'GET', path: '/v1/posts/live', cookie: b.cookie, headers: { upgrade: 'websocket', ...headers } }), got: O[] = [], closed: number[] = [];
  if (res.webSocket) { res.webSocket.accept(); res.webSocket.addEventListener('message', e => got.push(JSON.parse(String(e.data)))); res.webSocket.addEventListener('close', e => closed.push(e.code)); }
  return { res, got, closed };
}
const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 10)); return f(); };

beforeAll(() => { E.TERMS_DATE = '2026-12-31'; });
afterAll(() => { E.TERMS_DATE = ''; });

describe('the page\'s address', () => {
  it('has the page with strict headers and nothing of the other two; they have nothing of it', async () => {
    const page = await hit('', null, { method: 'GET', path: '/' });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<title>Posts - Pantheon</title>');
    expect(page.headers.get('content-security-policy')).toMatch(/default-src 'none'.*script-src 'self'.*connect-src 'self' wss:\/\/posts\.test;.*frame-ancestors 'none'.*trusted-types 'none'/);
    expect(page.headers.get('content-security-policy')).toBe(policy(PAGE));
    expect(page.headers.get('content-security-policy')).toContain("img-src 'self' data: https://content.warframe.com/PublicExport/Lotus/;");
    for (const p of ['/v1/info', '/v1/me', '/v1/mod/me', '/terms', '/mod.js', '/posts/posts.js', '/mod/mod.js']) expect((await hit('', null, { method: 'GET', path: p })).status, p).toBe(404);
    for (const p of ['/', '/posts.js', '/posts/posts.js', '/v1/posts/me']) expect((await call('GET', p)).status, p).toBe(404);
    expect((await call('POST', '/v1/posts/me', { body: {} })).status).toBe(404);
  });
  it('answers only its own page, and nobody who has not signed in', async () => {
    const b = await browser(await ready('Ana'));
    expect(await alive(b)).toBe(true);
    for (const origin of ['https://elsewhere.test', 'https://mod.test', 'null']) {
      expect((await hit('me', {}, { cookie: b.cookie, headers: { origin } })).status).toBe(403);
      expect((await listen(b, { origin })).res.status).toBe(403);
    }
    expect((await hit('me', {}, { cookie: b.cookie, headers: { 'content-type': 'text/plain' } })).status).toBe(403);
    for (const s of ['me', 'feeds', 'more', 'blob', 'signout']) expect((await hit(s)).status, s).toBe(401);
    expect((await listen({ cookie: '__Host-posts=' + b64u(randomBytes(32)) })).res.status).toBe(401);
  });
  it('is closed, and Pantheon is told so, while the privacy notice is not published', async () => {
    const a = await ready('Ana');
    expect((await j<O>(await call('GET', '/v1/info'))).postsPage).toBe(PAGE);
    E.TERMS_DATE = '';
    try {
      expect((await j<O>(await call('GET', '/v1/info'))).postsPage).toBeNull();
      expect((await link(a)).r.status).toBe(403);
      expect((await hit('', null, { method: 'GET', path: '/' })).status).toBe(404);
    } finally { E.TERMS_DATE = '2026-12-31'; }
  });
  it('names only pictures of the game, at addresses in the one folder that the page may load from', async () => {
    for (const name of ['pictures', 'pictures-more', 'glyphs']) {
      const o = await j<{ files: string[]; ids: Record<string, number> }>(await hit('', null, { method: 'GET', path: `/${name}.json` })), ids = Object.entries(o.ids);
      expect(ids.length).toBeGreaterThan(1000);
      expect(o.files.filter(f => !/^[A-Za-z0-9_\-./' ]{1,300}\.(png|jpg)!00_[A-Za-z0-9_+-]{1,80}$/.test(f) || f.includes('..'))).toEqual([]);
      expect(ids.filter(([id, at]) => !/^[A-Za-z0-9_/]{1,200}$/.test(id) || !o.files[at])).toEqual([]);
    }
  });
  it('knows the rarity of mods by id, for the border of their cards, each mod once', async () => {
    const o = await j<Record<string, string[]>>(await hit('', null, { method: 'GET', path: '/rarities.json' })), ids = Object.values(o).flat();
    expect(Object.keys(o).sort()).toEqual(['common', 'legendary', 'rare', 'uncommon']);
    expect(ids.length).toBeGreaterThan(1000);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => !/^[A-Za-z0-9_/]{1,200}$/.test(id))).toEqual([]);
  });
  it('has the app\'s files as they were copied', async () => {
    const file = async (p: string) => (await hit('', null, { method: 'GET', path: '/engine/' + p })), from = await j<{ files: Record<string, string> }>(await file('from.json'));
    expect(Object.keys(from.files).length).toBeGreaterThan(5);
    for (const [name, hash] of Object.entries(from.files)) expect(hex(await sha256(new Uint8Array(await (await file(name)).arrayBuffer()))), name).toBe(hash);
  });
});

describe('signing in', () => {
  it('a link works once and for 10 minutes; the relay keeps neither the code nor the sign-in', async () => {
    const a = await ready('Ana'), l = await link(a);
    expect(await j(l.r)).toEqual({ url: PAGE + '/', exp: T0 + 10 * MIN });
    expect((await hit('join', { code: b64u(randomBytes(32)), ...keys() })).status).toBe(401);
    const both = await Promise.all([hit('join', { code: l.code, ...keys() }), hit('join', { code: l.code, ...keys() })]);
    expect(both.map(r => r.status).sort()).toEqual([200, 401]);
    const cookie = both.find(r => r.status === 200)!.headers.get('set-cookie')!;
    expect((await hit('join', { code: l.code })).status).toBe(400);
    expect(cookie).toMatch(/^__Host-posts-new=[\w-]{43}; Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Strict$/);
    const row = JSON.stringify(await E.DB.prepare('SELECT * FROM browsers WHERE id = ?').bind(l.id).first());
    expect(row).not.toContain(l.code); expect(row).not.toContain(cookie.slice(17, 60));
    const late = await link(a);
    expect((await hit('join', { code: late.code, ...keys() }, { now: T0 + 10 * MIN })).status).toBe(401);
  });
  it('whoever opened the link gets nothing until the player lets that browser in', async () => {
    const a = await ready('Ana'), z = await ready('Zed'), f = await ready('Fen'), scope = newId(), l = await link(a), sealed = box(), k = keys(), parts = { [f.fp]: [scope] };
    await publish(f, scope, [a]);
    expect((await letIn(a, l.id, sealed, parts)).status).toBe(404);   // nobody has opened it yet
    expect((await j<{ browsers: O[] }>(await call('GET', '/v1/browsers', { as: a }))).browsers).toEqual([]);
    const r = await hit('join', { code: l.code, ...k }, { headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36' } }), b = { cookie: cookies(r) };
    expect(await j(r)).toEqual({ id: l.id });
    expect((await j<{ browsers: O[] }>(await call('GET', '/v1/browsers', { as: a }))).browsers).toEqual([{ id: l.id, about: 'Chrome on Android', made: T0, seen: T0, used: false, ...k, exp: T0 + 10 * MIN }]);
    // Neither with the cookie it has, nor with the same value under the other name.
    for (const cookie of [b.cookie, b.cookie.replace('-new=', '=')]) {
      for (const [s, body] of [['me', {}], ['feeds', { have: { [f.fp]: '' } }], ['more', { of: f.fp, after: '0.x' }], ['blob', { of: f.fp, hash: '0'.repeat(64) }]] as const) expect((await hit(s, body, { cookie })).status, s).toBe(401);
      expect((await listen({ cookie })).res.status).toBe(401);
    }
    expect(await j(await hit('enter', {}, b))).toEqual({ waiting: true });
    expect((await letIn(z, l.id, sealed, parts)).status).toBe(404);
    expect((await letIn(a, l.id, sealed, { [f.fp]: ['x'] })).status).toBe(400);
    expect((await letIn(a, l.id, sealed, parts)).status).toBe(200);
    const into = await hit('enter', {}, b);
    expect(into.headers.getSetCookie()).toEqual([expect.stringMatching(/^__Host-posts=[\w-]{43}; Path=\/; Max-Age=2592000; Secure; HttpOnly; SameSite=Strict$/), expect.stringMatching(/^__Host-posts-new=; .*Max-Age=0/)]);
    expect(await j(await hit('me', {}, { cookie: cookies(into) }))).toMatchObject({ id: l.id, fp: a.fp, box: sealed });
    expect((await j<{ browsers: O[] }>(await call('GET', '/v1/browsers', { as: a }))).browsers[0]).toEqual({ id: l.id, about: 'Chrome on Android', made: T0, seen: T0, used: true, exp: T0 + 30 * DAYMS });
    const late = await link(a), c = { cookie: cookies(await hit('join', { code: late.code, ...keys() })) };
    expect((await hit('enter', {}, { ...c, now: T0 + 10 * MIN })).status).toBe(401);
    expect(await j(await hit('enter', { cancel: true }, c))).toEqual({ ok: true });
    expect((await letIn(a, late.id, sealed, parts)).status).toBe(404);
  });
  it('a browser that is signed in stays so until the new one is let in', async () => {
    const a = await ready('Ana'), z = await ready('Zed'), old = await browser(a), l = await link(z), r = await hit('join', { code: l.code, ...keys() }, { cookie: old.cookie });
    expect(r.headers.getSetCookie().some(x => x.startsWith('__Host-posts='))).toBe(false);
    const both = old.cookie + '; ' + cookies(r);
    expect(await j(await hit('enter', {}, { cookie: both }))).toEqual({ waiting: true });
    expect(await alive(old)).toBe(true);
    await letIn(z, l.id, box(), {});
    expect(await alive(old)).toBe(true);
    const into = await hit('enter', {}, { cookie: both });
    expect(await alive(old)).toBe(false);
    expect((await j<O>(await hit('me', {}, { cookie: cookies(into) }))).fp).toBe(z.fp);
  });
  it('is not a relay session, and a relay session is not one', async () => {
    const a = await ready('Ana'), b = await browser(a);
    expect((await call('GET', '/v1/me', { token: b.cookie.slice(13) })).status).toBe(401);
    expect((await call('GET', '/v1/me', { headers: { cookie: b.cookie } })).status).toBe(401);
    expect((await hit('me', {}, { cookie: '__Host-posts=' + a.token, headers: { authorization: 'Bearer ' + a.token } })).status).toBe(401);
  });
  it('a player has at most 5, sees them, and unopened links make room', async () => {
    const a = await ready('Ana'), z = await ready('Zed');
    for (let i = 0; i < 3; i++) await link(a);
    const five = []; for (let i = 0; i < 5; i++) five.push(await browser(a));
    expect((await link(a)).r.status).toBe(409);
    const list = (await j<{ browsers: O[] }>(await call('GET', '/v1/browsers', { as: a }))).browsers;
    expect(list.map(x => x.id).sort()).toEqual(five.map(x => x.id).sort());
    expect(list[0]).toEqual({ id: expect.any(String), about: 'A browser', made: T0, seen: T0, used: true, exp: T0 + 30 * DAYMS });
    expect(await j(await call('POST', '/v1/browsers', { as: z, body: { end: [five[0].id] } }))).toEqual({ ended: 0 });
    expect(await j(await call('POST', '/v1/browsers', { as: a, body: { end: [five[0].id] } }))).toEqual({ ended: 1 });
    expect(await alive(five[0])).toBe(false); expect(await alive(five[1])).toBe(true);
    expect((await link(a)).r.status).toBe(200);
  });
  it('only its own player can send a newer box, and the browser is told', async () => {
    const a = await ready('Ana'), z = await ready('Zed'), b = await browser(a), next = box(), { got } = await listen(b);
    expect((await call('POST', '/v1/browsers', { as: z, body: { id: b.id, box: next, parts: {} } })).status).toBe(404);
    expect((await call('POST', '/v1/browsers', { as: a, body: { id: b.id, box: next, parts: {} } })).status).toBe(200);
    expect(await until(() => got.length > 0)).toBe(true);
    expect(got).toEqual([{ t: 'box' }]);
    expect((await j<O>(await hit('me', {}, { cookie: b.cookie }))).box).toBe(next);
    expect((await call('POST', '/v1/browsers', { as: a, body: { id: b.id, box: 'x'.repeat(400_001), parts: {} } })).status).toBe(400);
  });
});

describe('what it reads', () => {
  it('a friend\'s feed as far as the player may, the player\'s own, and nobody else\'s', async () => {
    const a = await ready('Ana'), f = await ready('Fen'), x = await ready('Xan'), open = newId(), shut = newId(), other = newId(), mine = newId(), game = newId();
    const env = await publish(f, open, [a]); await publish(f, game, [a]); await publish(f, shut, [x]); await publish(x, other, [f]); await publish(a, mine, [f]);
    // Named as a part it may be given, but not (any more) open to the player: that doesn't open it. Open, but not named: neither.
    const b = await browser(a, [[f, [open, shut]], [x, [other]], [a, [mine]]]), { feeds } = await j<O>(await hit('feeds', { have: { [f.fp]: '', [x.fp]: '', [a.fp]: '' } }, { cookie: b.cookie }));
    expect(feeds[f.fp].items.map((i: O) => i.scope)).toEqual([open]);
    expect(feeds[f.fp].items[0].env).toEqual(env);
    expect(feeds[x.fp].items).toEqual([]);
    expect(feeds[a.fp].items.map((i: O) => i.scope)).toEqual([mine]);
    expect((await j<O>(await hit('feeds', { have: { [f.fp]: feeds[f.fp].etag } }, { cookie: b.cookie }))).feeds[f.fp]).toEqual({ etag: feeds[f.fp].etag, unchanged: true });
    const { env: _, ...bare } = feeds[f.fp].items[0];
    expect((await j<O>(await hit('more', { of: f.fp, after: (bare.rt - 1) + '.' + bare.id }, { cookie: b.cookie }))).items.length).toBe(1);
    expect((await j<O>(await hit('more', { of: x.fp, after: '0.' + bare.id }, { cookie: b.cookie }))).items).toEqual([]);
  });
  it('a part over 4 KB only while the player may read it, and never mail', async () => {
    const a = await ready('Ana'), f = await ready('Fen'), z = await ready('Zed'), scope = newId(), env = await publish(f, scope, [a], 8192), b = await browser(a, [[f, [scope]]]), other = await browser(z, [[f, [scope]]]), unnamed = await browser(a);
    const item = (await j<O>(await hit('feeds', { have: { [f.fp]: '' } }, { cookie: b.cookie }))).feeds[f.fp].items[0];
    expect(await j(await hit('blob', { of: f.fp, hash: item.blob }, { cookie: b.cookie }))).toEqual(env);
    expect((await hit('blob', { of: f.fp, hash: item.blob }, { cookie: other.cookie })).status).toBe(404);
    expect((await hit('blob', { of: f.fp, hash: item.blob }, { cookie: unnamed.cookie })).status).toBe(404);
    expect((await hit('blob', { of: f.fp, hash: item.blob }, { cookie: b.cookie, now: T0 + 400 * DAYMS })).status).not.toBe(200);
    await call('POST', '/v1/acl', { as: f, body: { scopes: [{ scope, readers: [] }] } });
    expect((await hit('blob', { of: f.fp, hash: item.blob }, { cookie: b.cookie })).status).toBe(404);
    await call('POST', '/v1/send', { as: f, body: { envs: [{ env: sealTo(f, a.box, 8192) }] } });
    const mail = await E.DB.prepare('SELECT hash FROM mail WHERE to_fp = ?').bind(a.fp).first<{ hash: string }>();
    expect(mail).toBeTruthy();
    expect((await hit('blob', { of: a.fp, hash: mail!.hash }, { cookie: b.cookie })).status).toBe(404);
  });
  it('hears at once whose posts changed, and nothing of other parts; the app\'s own word is as before', async () => {
    const a = await ready('Ana'), f = await ready('Fen'), scope = newId(), hidden = newId(), game = newId();
    await publish(f, scope, [a]);
    const mine = newId(); await publish(a, mine, [f]);
    const b = await browser(a, [[f, [scope]], [a, [mine]]]), l = await listen(b), tag = async () => (await j<O>(await hit('feeds', { have: { [f.fp]: '' } }, b))).feeds[f.fp].etag, before = await tag();
    expect(l.res.status).toBe(101);
    await publish(f, hidden, [f]); await publish(f, game, [a]);
    expect(await tag()).toBe(before);
    await publish(f, scope, [a]);
    expect(await until(() => l.got.length > 0)).toBe(true);
    expect(l.got[0]).toEqual({ t: 'feed', from: f.fp });
    await publish(a, mine, [f]);
    expect(await until(() => l.got.length > 1)).toBe(true);
    expect(l.got[1]).toEqual({ t: 'feed', from: a.fp });
    await call('POST', '/v1/send', { as: f, body: { envs: [{ env: sealTo(f, a.box) }] } });
    await new Promise(r => setTimeout(r, 50));
    expect(l.got.length).toBe(2);
    const second = await listen(b);
    expect(await until(() => l.closed.length > 0)).toBe(true);
    expect(l.closed).toEqual([4000]);
    second.res.webSocket!.close();
  });
});

describe('what signs it out', () => {
  it('the browser itself, and its line is closed when Pantheon does it', async () => {
    const a = await ready('Ana'), b = await browser(a), c = await browser(a), l = await listen(c);
    const out = await hit('signout', {}, { cookie: b.cookie });
    expect(out.headers.get('set-cookie')).toMatch(/^__Host-posts=; .*Max-Age=0/);
    expect(await alive(b)).toBe(false); expect(await alive(c)).toBe(true);
    await call('POST', '/v1/browsers', { as: a, body: { end: 'all' } });
    expect(await alive(c)).toBe(false);
    expect(await until(() => l.closed.length > 0)).toBe(true);
    expect(l.closed).toEqual([4001]);
  });
  it('30 days without a visit, 90 in all, and an open page is told', async () => {
    const a = await ready('Ana'), b = await browser(a), c = await browser(a);
    expect(await alive(b, T0 + 29 * DAYMS)).toBe(true);
    expect(await alive(c, T0 + 30 * DAYMS)).toBe(false);
    await expire(E, T0 + 31 * DAYMS);
    expect((await E.DB.prepare('SELECT id FROM browsers WHERE fp = ?').bind(a.fp).all<{ id: string }>()).results.map(r => r.id)).toEqual([b.id]);
    expect(await alive(b, T0 + 58 * DAYMS)).toBe(true); expect(await alive(b, T0 + 87 * DAYMS)).toBe(true);
    expect(await alive(b, T0 + 90 * DAYMS)).toBe(false);   // 90 days in all, however often it is used
    const d = await browser(a), l = await listen(d);
    await expire(E, T0 + 31 * DAYMS, false);
    expect(await until(() => l.closed.length > 0)).toBe(true);
    expect(l.closed).toEqual([4001]);
  });
  it('signing out everywhere, and being forgotten', async () => {
    const a = await ready('Ana'), b = await browser(a);
    expect((await j<O>(await call('GET', '/v1/export', { as: a }))).browsers).toEqual([{ id: b.id, about: 'A browser', dev: a.devs[0].pub, made: T0, seen: T0, exp: T0 + 30 * DAYMS }]);
    await call('POST', '/v1/session', { as: a, token: null, body: { all: true } });
    expect(await alive(b)).toBe(false);
    const z = await ready('Zed'), c = await browser(z);
    expect((await call('POST', '/v1/forget', { as: z, token: null, body: {} })).status).toBe(200);
    expect(await alive(c)).toBe(false);
  });
  it('removing the PC that let it in, and not the other PC\'s', async () => {
    const a = await ready('Ana'), laptop = await edKey(), list = (seq: number, devs: { k: string, label: string, since: number }[], at: number) => signList(a.rec, { p: 'PNDL1', id: a.rec.pub, seq, made: at, devs });
    const desk = { k: a.devs[0].pub, label: 'Desk', since: T0 }, later = T0 + 80 * H;
    const two = await list(2, [desk, { k: laptop.pub, label: 'Laptop', since: T0 }], T0);
    expect((await call('POST', '/v1/devices', { as: a, token: null, body: { dl: two } })).status).toBe(200);
    const s = await j<{ token: string }>(await call('POST', '/v1/session', { as: a, dev: laptop, token: null, body: {} })), fromLaptop = await browser({ ...a, token: s.token } as Player), fromDesk = await browser(a);
    const one = await list(3, [desk], later);
    const r = await call('POST', '/v1/devices', { as: a, token: null, now: later, body: { dl: one } });
    expect(r.status, await r.clone().text()).toBe(200);
    expect(await alive(fromLaptop, later)).toBe(false); expect(await alive(fromDesk, later)).toBe(true);
  });
});
