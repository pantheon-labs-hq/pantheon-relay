// The moderation page's server side: its own address, passkeys, the one-time links, the two roles, the passkey again for
// each step, and the log.
import { beforeEach, describe, expect, it } from 'vitest';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { expire } from '../src/cron';
import { route } from '../src/router';
import { b64u, utf8 } from '../src/bytes';
import { fromDer } from '../src/mod/passkey';
import { admin, call, DAYMS, E, edKey, H, j, ready, sealTo, T0, type Player } from './helpers';
import { device, make, use, type Device } from './passkey';

const MOD = 'https://mod.test', MIN = 60_000;
type O = Record<string, any>;
interface Person { cookie: string, dev: Device }
async function hit(step: string, body: unknown = {}, o: { cookie?: string, now?: number, headers?: Record<string, string>, method?: string, path?: string } = {}) {
  const ctx = createExecutionContext(), method = o.method || 'POST';
  const res = await route(E, new Request(MOD + (o.path ?? '/v1/mod/' + step), { method, headers: { origin: MOD, 'content-type': 'application/json', ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.headers || {}) },
    body: method === 'POST' ? JSON.stringify(body) : undefined }), ctx, o.now ?? T0);
  await waitOnExecutionContext(ctx);
  return res;
}
const cookieOf = (r: Response) => r.headers.get('set-cookie')!.split(';')[0];
const enter = async (url: string, dev: Device, now = T0): Promise<Person> => {
  const code = url.split('#')[1], d = await j<O>(await hit('door', { code }, { now }));
  const r = await hit('join', { code, label: 'Desk', ...await make(dev, d.challenge) }, { now });
  if (r.status !== 200) throw new Error(await r.text());
  return { cookie: cookieOf(r), dev };
};
const door = async (now = T0) => (await j<{ url: string }>(await admin('door', {}, now))).url;
const owner = async (now = T0) => enter(await door(now), await device(), now);
// One step, with the passkey when it is asked for.
async function step(p: Person, name: string, body: O = {}, now = T0) {
  const first = await hit(name, body, { cookie: p.cookie, now });
  if (first.status !== 428) return first;
  const proof = await use(p.dev, (await j<O>(first)).challenge);
  return hit(name, body, { cookie: p.cookie, now, headers: { 'x-proof': b64u(utf8(JSON.stringify(proof))) } });
}
const moderator = async (o: Person, role = 'mod') => enter((await j<O>(await step(o, 'staff', { do: 'add', name: 'Mo', role }))).url, await device());
let n = 0;
const req = () => 'made-up-request-' + String(++n).padStart(4, '0');
const warn = (p: Player, more: O = {}) => ({ fp: p.fp, reason: 'Rule 1 (be decent)', notice: 'A made-up statement.', req: req(), ...more });
const report = async (by: Player, target: Player, reason = 'spam', more = {}) => (await j<{ id: number }>(await call('POST', '/v1/report', { as: by, body: { target: target.fp, reason, note: 'About a post. It said: "x".', ...more } }))).id;
const logOf = async (p: Person, now = T0) => (await j<O>(await hit('log', {}, { cookie: p.cookie, now }))).log as O[];

beforeEach(async () => { for (const t of ['mod_staff', 'mod_passkeys', 'mod_codes', 'mod_sessions', 'mod_log', 'reports', 'actions']) await E.DB.prepare('DELETE FROM ' + t).run(); });

describe('the page\'s address', () => {
  it('has the page with strict headers and none of the players\' routes; the players\' address has nothing of the page', async () => {
    const page = await hit('', null, { method: 'GET', path: '/' });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<title>Moderation - Pantheon</title>');
    expect(page.headers.get('content-security-policy')).toContain("img-src 'self' data:; ");
    expect(page.headers.get('content-security-policy')).toMatch(/default-src 'none'.*script-src 'self'.*frame-ancestors 'none'/);
    for (const p of ['/v1/info', '/v1/admin/reports', '/terms']) expect((await hit('', null, { method: 'GET', path: p })).status).toBe(404);
    for (const p of ['/', '/mod.js', '/v1/mod/me']) expect((await call('GET', p)).status).toBe(404);
    expect((await call('POST', '/v1/mod/me', { body: {} })).status).toBe(404);
  });
  it('answers only its own page, and nobody who has not signed in', async () => {
    const o = await owner();
    expect((await hit('me', {}, { cookie: o.cookie })).status).toBe(200);
    expect((await hit('me', {}, { cookie: o.cookie, headers: { origin: 'https://elsewhere.test' } })).status).toBe(403);
    expect((await hit('me', {}, { cookie: o.cookie, headers: { 'content-type': 'text/plain' } })).status).toBe(403);
    for (const s of ['me', 'reports', 'player', 'log', 'staff', 'errors', 'tilesets', 'warn', 'limit', 'ban', 'unban', 'erase', 'remove', 'resolve', 'signout']) expect((await hit(s)).status).toBe(401);
    for (const s of ['constructor', 'limits', 'actions']) expect((await hit(s, {}, { cookie: o.cookie })).status).toBe(404);
  });
});

describe('getting in', () => {
  it('a link needs the admin key, works once and for 10 minutes, and a new one ends the last', async () => {
    const mod = await edKey(), keep = E.MOD_KEYS;
    try { (E as { MOD_KEYS: string }).MOD_KEYS = mod.pub; expect((await admin('door', {}, T0, mod)).status).toBe(403); } finally { (E as { MOD_KEYS: string }).MOD_KEYS = keep; }
    const old = await door(), url = await door();
    expect(url).toMatch(/^https:\/\/mod\.test\/#[A-Za-z0-9_-]{43}$/);
    expect((await hit('door', { code: old.split('#')[1] })).status).toBe(401);
    expect((await hit('door', { code: url.split('#')[1] }, { now: T0 + 10 * MIN })).status).toBe(401);
    await enter(url, await device());
    expect((await hit('door', { code: url.split('#')[1] })).status).toBe(401);
    const c = url.split('#')[1], d = await device();
    expect((await hit('join', { code: c, ...await make(d, 'x') })).status).toBe(401);
  });
  it('a passkey of each kind signs in; the cookie is closed to scripts and other sites, and only its hash is kept', async () => {
    for (const alg of [-7, -8, -257]) {
      const dev = await device(alg);
      await enter(await door(), dev);
      const r = await hit('signin', await use(dev, (await j<O>(await hit('challenge'))).challenge));
      expect(r.status).toBe(200);
      expect(r.headers.get('set-cookie')).toMatch(/^__Host-moderation=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=43200; Secure; HttpOnly; SameSite=Strict$/);
      expect((await j<O>(await hit('me', {}, { cookie: cookieOf(r) }))).role).toBe('admin');
      expect(JSON.stringify((await E.DB.prepare('SELECT * FROM mod_sessions').all()).results)).not.toContain(cookieOf(r).split('=')[1]);
    }
  });
  it('refuses a sign-in for another page, without the person\'s check, used twice, too old, or made up', async () => {
    const { dev } = await owner(), ch = async (now = T0) => (await j<O>(await hit('challenge', {}, { now }))).challenge as string;
    const tries: [O, number][] = [
      [await use({ ...dev, origin: 'https://mod.test.evil' }, await ch()), T0], [await use({ ...dev, rp: 'evil.test' }, await ch()), T0],
      [await use(dev, await ch(), 1), T0], [await use(dev, await ch(), 5, { crossOrigin: true }), T0], [await use(dev, await ch(), 5, { type: 'webauthn.create' }), T0],
      [await use(dev, await ch()), T0 + 5 * MIN], [await use(dev, await ch(T0 + MIN)), T0], [await use(dev, b64u(new Uint8Array(64))), T0], [await use(await device(), await ch()), T0]
    ];
    for (const [a, now] of tries) expect((await hit('signin', a, { now })).status).toBeGreaterThanOrEqual(400);
    const bad = await use(dev, await ch()); bad.sig = (await use(dev, await ch())).sig;
    expect((await hit('signin', bad)).status).toBe(400);
    dev.count = 50;
    const good = await use(dev, await ch());
    expect((await hit('signin', good)).status).toBe(200);
    expect((await hit('signin', good)).status).toBe(400);   // the count has not moved: the same answer, or a copy of the key
    const sync = await device(); sync.count = -1;             // a passkey that never counts (a phone's): the challenge is what is used up
    await enter(await door(), { ...sync, count: 0 });
    const once = await use(sync, await ch());
    expect((await hit('signin', once)).status).toBe(200);
    expect((await hit('signin', once)).status).toBe(401);
  });
  it('a new passkey must match the link, the page and its own id', async () => {
    const d = await device(), code = (await door()).split('#')[1], { challenge } = await j<O>(await hit('door', { code }));
    const good = await make(d, challenge);
    for (const more of [{ client: (await make(d, 'other')).client }, { auth: (await make(d, challenge, 0x41)).auth }, { auth: (await make({ ...d, rp: 'evil.test' }, challenge)).auth },
      { client: (await make({ ...d, origin: 'https://evil.test' }, challenge)).client }, { id: b64u(new Uint8Array(16)) }, { alg: -37 }, { pub: 'AAAA' }]) {
      expect((await hit('join', { code, ...good, ...more })).status).toBe(400);
    }
    expect((await hit('join', { code, ...good })).status).toBe(200);
  });
  it('a sign-in ends after an hour without use, after 12 hours, and by signing out (here, or everywhere)', async () => {
    const o = await owner(), me = (p: Person, now: number) => hit('me', {}, { cookie: p.cookie, now }).then(r => r.status);
    expect(await me(o, T0 + H - 1)).toBe(200);
    expect(await me(o, T0 + 2 * H - 2)).toBe(200);
    expect(await me(o, T0 + 3 * H)).toBe(401);
    const p = await owner();
    for (let t = 0; t < 12 * H; t += 30 * MIN) expect(await me(p, T0 + t)).toBe(200);
    expect(await me(p, T0 + 12 * H)).toBe(401);
    const a = await owner(), b = await owner();
    await hit('signout', {}, { cookie: a.cookie });
    expect([await me(a, T0), await me(b, T0)]).toEqual([401, 200]);
    await hit('signout', { all: true }, { cookie: b.cookie });
    expect(await me(b, T0)).toBe(401);
  });
  it('reads DER signatures strictly', () => {
    const ok = new Uint8Array([0x30, 6, 2, 1, 5, 2, 1, 7]);
    expect(fromDer(ok)![31]).toBe(5); expect(fromDer(ok)![63]).toBe(7);
    for (const bad of [[0x30, 7, 2, 1, 5, 2, 1, 7], [0x30, 6, 2, 9, 5, 2, 1, 7], [0x30, 3, 2, 1, 5], [0x30, 7, 2, 1, 5, 2, 1, 7, 0], []]) expect(fromDer(new Uint8Array(bad))).toBeNull();
  });
});

describe('steps need the passkey', () => {
  it('for exactly this step, once, from this sign-in; without it nothing happens', async () => {
    const o = await owner(), a = await ready('Kai'), b = await ready('Bo'), body = warn(a);
    const first = await hit('warn', body, { cookie: o.cookie });
    expect(first.status).toBe(428);
    const { challenge, allow } = await j<O>(first);
    expect(allow).toEqual([o.dev.id]);
    const proof = async (ch = challenge, d = o.dev) => ({ 'x-proof': b64u(utf8(JSON.stringify(await use(d, ch)))) });
    expect((await hit('warn', { ...body, fp: b.fp }, { cookie: o.cookie, headers: await proof() })).status).toBe(401);   // another player
    expect((await hit('ban', { ...body, days: 7 }, { cookie: o.cookie, headers: await proof() })).status).toBe(401);      // another step
    const other = await owner();
    expect((await hit('warn', body, { cookie: other.cookie, headers: await proof() })).status).toBe(401);                  // another sign-in
    expect((await hit('warn', body, { cookie: o.cookie, now: T0 + 5 * MIN, headers: await proof() })).status).toBe(401);   // too late
    expect((await hit('warn', body, { cookie: o.cookie, headers: { 'x-proof': 'nonsense' } })).status).toBe(400);
    expect((await hit('warn', body, { cookie: o.cookie, headers: await proof(challenge, await device()) })).status).toBe(401);
    expect((await E.DB.prepare('SELECT COUNT(*) AS n FROM actions').first<{ n: number }>())!.n).toBe(0);
    const ch2 = (await j<O>(await hit('warn', body, { cookie: o.cookie }))).challenge, h = await proof(ch2);
    expect((await hit('warn', body, { cookie: o.cookie, headers: h })).status).toBe(200);
    expect((await hit('warn', body, { cookie: o.cookie, headers: h })).status).toBe(401);
    // The same press again (its answer was lost), confirmed anew: one action, one line in the log.
    expect(await j<O>(await step(o, 'warn', body))).toMatchObject({ ok: true, again: true });
    expect((await logOf(o)).filter(l => l.what === 'warn')).toHaveLength(1);
    expect((await j<O>(await call('GET', '/v1/me', { as: a }))).standing).toBe('warned');
  });
  it('closing a report asks for it only when the last time was over 10 minutes ago', async () => {
    const o = await owner(), a = await ready('Kai'), b = await ready('Bo'), id = await report(b, a), id2 = await report(b, a);
    expect((await hit('resolve', { report: id, state: 'dismissed' }, { cookie: o.cookie, now: T0 + 5 * MIN })).status).toBe(200);
    expect((await hit('resolve', { report: id2, state: 'dismissed' }, { cookie: o.cookie, now: T0 + 11 * MIN })).status).toBe(428);
    expect((await step(o, 'resolve', { report: id2, state: 'dismissed' }, T0 + 11 * MIN)).status).toBe(200);
  });
});

describe('reports and players', () => {
  it('shows a report with the player, what was decided before, and the relay\'s record', async () => {
    const o = await owner(), a = await ready('Kai'), b = await ready('Bo');
    const sent = await j<O>(await call('POST', '/v1/send', { as: a, body: { envs: [{ env: sealTo(a, b.box), req: true }] } }));
    const id = await report(b, a, 'harassment', { hash: sent.results[0].hash });
    expect((await step(o, 'warn', warn(a, { report: id }))).status).toBe(200);
    const r = await j<O>(await hit('reports', {}, { cookie: o.cookie }));
    expect(r).toMatchObject({ total: 1, waiting: [{ lane: 'normal', n: 1 }] });
    expect(r.reports[0]).toMatchObject({ id, target: a.fp, card_name: 'Kai', by: b.fp, by_name: 'Bo', standing: 'warned', record: { feed: false }, sealed: false, past: [{ what: 'warn', who: 'Owner' }] });
    expect(r.reports[0]).not.toHaveProperty('evidence');
    expect(r.reports[0]).not.toHaveProperty('target_open');
    expect(r.reports[0]).not.toHaveProperty('ip_day');
    // Closed once: a second person is told; opened again it waits as before.
    expect((await step(o, 'resolve', { report: id, state: 'actioned' })).status).toBe(200);
    expect((await hit('resolve', { report: id, state: 'dismissed' }, { cookie: o.cookie })).status).toBe(409);
    expect((await j<O>(await hit('reports', { closed: true }, { cookie: o.cookie }))).reports[0].state).toBe('actioned');
    expect((await step(o, 'resolve', { report: id, state: 'open' })).status).toBe(200);
    expect(await E.DB.prepare('SELECT state, closed FROM reports WHERE id = ?').bind(id).first()).toEqual({ state: 'open', closed: null });
  });
  it('finds a player by name, friend code or fingerprint, also when banned, and logs each look', async () => {
    const o = await owner(), a = await ready('Kai Test');
    expect((await step(o, 'ban', warn(a, { days: 0 }))).status).toBe(200);
    const find = async (q: string) => (await j<O>(await hit('player', { find: q }, { cookie: o.cookie }))).players as O[];
    const [p] = await find('kai test');
    expect(p).toMatchObject({ fp: a.fp, name: 'Kai Test', standing: 'banned', until: null, actions: [{ what: 'ban', who: 'Owner' }] });
    expect((await find(p.code))[0].fp).toBe(a.fp);
    expect((await find(a.fp))[0].fp).toBe(a.fp);
    expect(await find('nobody')).toEqual([]);
    expect(await find('ab'.repeat(32))).toEqual([]);
    expect((await logOf(o)).filter(l => l.what === 'look' && l.fp === a.fp)).toHaveLength(3);
    // The player sees the statement, never who decided.
    expect(JSON.stringify(await j(await call('GET', '/v1/me', { as: a })))).not.toMatch(/staff|Owner/);
    expect((await step(o, 'unban', warn(a))).status).toBe(200);
    expect((await find(a.fp))[0].standing).toBe('good');
  });
  it('a step must name a report about that player, and a refused step leaves no line in the log', async () => {
    const o = await owner(), a = await ready('Kai'), b = await ready('Bo'), id = await report(b, a);
    expect((await hit('warn', warn(b, { report: id }), { cookie: o.cookie })).status).toBe(400);
    expect((await hit('ban', warn(a), { cookie: o.cookie })).status).toBe(400);           // how long is not said
    expect((await hit('limit', warn(a, { days: 0 }), { cookie: o.cookie })).status).toBe(400);
    expect((await step(o, 'warn', { ...warn(a), notice: '' })).status).toBe(400);
    expect((await logOf(o)).filter(l => l.what === 'warn')).toEqual([]);
  });
  it('erasing takes the player\'s key out of the log too', async () => {
    const o = await owner(), a = await ready('Kid');
    await hit('player', { find: a.fp }, { cookie: o.cookie });
    expect((await step(o, 'erase', { fp: a.fp, confirm: a.fp })).status).toBe(200);
    expect((await logOf(o)).map(l => [l.what, l.fp]).slice(0, 2)).toEqual([['erase', null], ['look', null]]);
    expect(await E.DB.prepare('SELECT 1 FROM keys WHERE fp = ?').bind(a.fp).first()).toBeNull();
  });
});

describe('a moderator', () => {
  it('does not see child-safety reports or reporters, and cannot do what is an admin\'s', async () => {
    const o = await owner(), m = await moderator(o), a = await ready('Kai'), b = await ready('Bo');
    const spam = await report(b, a), child = await report(b, a, 'child_safety');
    const r = await j<O>(await hit('reports', {}, { cookie: m.cookie }));
    expect(r.total).toBe(1);
    expect(r.waiting).toMatchObject([{ lane: 'normal' }]);
    expect(JSON.stringify(r)).not.toContain(b.fp);
    expect(JSON.stringify(r)).not.toContain('"by');
    const p = (await j<O>(await hit('player', { find: a.fp }, { cookie: m.cookie }))).players[0];
    expect(p.reports.map((x: O) => x.id)).toEqual([spam]);
    expect(p.reportsMade).toBeNull();
    expect((await hit('resolve', { report: child, state: 'dismissed' }, { cookie: m.cookie })).status).toBe(404);
    expect((await hit('warn', warn(a, { report: child }), { cookie: m.cookie })).status).toBe(400);
    for (const [s, body] of [['log', {}], ['errors', {}], ['tilesets', {}], ['erase', { fp: a.fp, confirm: a.fp }], ['ban', warn(a, { days: 0 })], ['ban', warn(a, { days: 31 })], ['staff', { do: 'add', name: 'X', role: 'admin' }], ['staff', { do: 'end', id: 1 }]] as [string, O][]) {
      expect((await hit(s, body, { cookie: m.cookie })).status, s).toBe(403);
    }
    expect((await step(m, 'ban', warn(a, { days: 30, report: spam }))).status).toBe(200);
    expect((await step(m, 'resolve', { report: spam, state: 'actioned' })).status).toBe(200);
    await step(o, 'ban', warn(a, { days: 0 }));
    for (const s of ['unban', 'limit', 'ban']) expect((await hit(s, warn(a, { days: 7 }), { cookie: m.cookie })).status).toBe(403);
    expect((await j<O>(await hit('staff', {}, { cookie: m.cookie }))).people).toHaveLength(1);
  });
  it('is out at once when access is taken away, and so is a device that is removed', async () => {
    const o = await owner(), m = await moderator(o), id = (await j<O>(await hit('staff', {}, { cookie: m.cookie }))).me;
    expect((await step(o, 'staff', { do: 'end', id })).status).toBe(200);
    expect((await hit('me', {}, { cookie: m.cookie })).status).toBe(401);
    expect((await hit('signin', await use(m.dev, (await j<O>(await hit('challenge'))).challenge))).status).toBe(401);
    expect((await hit('staff', { do: 'end', id: (await j<O>(await hit('staff', {}, { cookie: o.cookie }))).me }, { cookie: o.cookie })).status).toBe(400);   // not oneself
    const second = await enter((await j<O>(await step(o, 'staff', { do: 'link' }))).url, await device());
    expect((await hit('staff', { do: 'drop', passkey: o.dev.id }, { cookie: o.cookie })).status).toBe(400);   // the one in use
    expect((await step(o, 'staff', { do: 'drop', passkey: second.dev.id })).status).toBe(200);
    expect((await hit('me', {}, { cookie: second.cookie })).status).toBe(401);
    expect((await logOf(o)).some(l => l.what === 'staff' && l.detail === 'Took away the access of Mo')).toBe(true);
  });
});

describe('tidying', () => {
  it('old codes and sign-ins go hourly, log lines after a year, and then the people no line names', async () => {
    const o = await owner(), m = await moderator(o);
    await step(o, 'staff', { do: 'end', id: (await j<O>(await hit('staff', {}, { cookie: m.cookie }))).me });
    await door();
    const left = async () => Object.fromEntries(await Promise.all(['mod_codes', 'mod_sessions', 'mod_log', 'mod_staff'].map(async t => [t, (await E.DB.prepare('SELECT COUNT(*) AS n FROM ' + t).first<{ n: number }>())!.n])));
    await expire(E, T0 + DAYMS, false);
    expect(await left()).toMatchObject({ mod_codes: 0, mod_sessions: 0, mod_staff: 2 });
    await expire(E, T0 + 364 * DAYMS);
    expect((await left()).mod_log).toBeGreaterThan(0);
    await expire(E, T0 + 365 * DAYMS);
    expect(await left()).toMatchObject({ mod_log: 0, mod_staff: 1 });
  });
});
