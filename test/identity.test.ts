// Cards, device-key auth, sessions, the name directory.
import { describe, expect, it } from 'vitest';
import { b64u, randomBytes } from '../src/bytes';
import { authHeader, call, DAYMS, H, j, player, ready, register, signCard, signIn, T0 } from './helpers';

describe('cards', () => {
  it('a first card makes the identity; found by fingerprint and by friend code', async () => {
    const a = await player('Ana');
    const r = await register(a);
    expect(r.status).toBe(201);
    const made = await j<{ code: string, fp: string }>(r);
    expect(made.fp).toBe(a.fp);
    await signIn(a);
    const byFp = await j<{ cards: { card: { name: string } }[] }>(await call('GET', '/v1/card/' + a.fp, { as: a }));
    expect(byFp.cards[0].card.name).toBe('Ana');
    const byCode = await j<{ cards: { fp: string }[] }>(await call('GET', '/v1/card/' + made.code, { as: a }));
    expect(byCode.cards[0].fp).toBe(a.fp);
    expect((await call('GET', '/v1/card/PNTH-0000-0000-0000-0000', { as: a })).status).toBe(404);
  });
  it('the same card again is fine; a higher seq updates; a lower one is refused', async () => {
    const a = await ready('Ana');
    expect((await j(await call('POST', '/v1/card', { as: a, body: { card: a.card } }))).result).toBe('same');
    const c2 = await signCard({ ...a, name: 'Ana2' }, a.dl, a.devs[0], 2);
    expect((await j(await call('POST', '/v1/card', { as: a, body: { card: c2 } }))).result).toBe('updated');
    expect((await call('POST', '/v1/card', { as: a, body: { card: a.card } })).status).toBe(409);
  });
  it('a changed box key still receives mail for 30 days', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const oldBox = b.box;
    b.box = b64u(randomBytes(32));
    const c2 = await signCard(b, b.dl, b.devs[0], 2);
    expect((await call('POST', '/v1/card', { as: b, body: { card: c2 } })).status).toBe(200);
    const { sealTo } = await import('./helpers');
    const send = async (box: string, now: number) => (await j<{ results: { ok: boolean, error?: string }[] }>(await call('POST', '/v1/send', { as: a, now, body: { envs: [{ env: sealTo(a, box, 512, now) }] } }))).results[0];
    expect((await send(oldBox, T0)).ok).toBe(true);
    await signIn(a, T0 + 31 * DAYMS);
    expect((await send(oldBox, T0 + 31 * DAYMS)).error).toBe('unknown_recipient');
    expect((await send(b.box, T0 + 31 * DAYMS)).ok).toBe(true);
  });
  it('refuses a card signed by a device not in its list, or for another identity', async () => {
    const a = await player('Ana'), b = await player('Bo');
    const bad = await signCard(a, a.dl, b.devs[0], 1);
    expect((await call('POST', '/v1/card', { as: a, dev: b.devs[0], body: { card: bad } })).status).toBe(401);
    expect((await call('POST', '/v1/card', { as: a, body: { card: b.card } })).status).toBe(401);
  });
  it('limits new identities per network', async () => {
    const same = async (n: string) => { const p = await player(n); p.ip = '203.0.113.50'; return p; };
    for (let i = 0; i < 5; i++) await register(await same('P' + i));
    const p6 = await same('P6');
    expect((await call('POST', '/v1/card', { as: p6, body: { card: p6.card } })).status).toBe(429);
    const elsewhere = await player('P7');
    expect((await call('POST', '/v1/card', { as: elsewhere, body: { card: elsewhere.card } })).status).toBe(201);
  });
});

describe('device-key auth', () => {
  it('refuses a wrong time, host, body, unknown key, bad signature', async () => {
    const a = await player('Ana');
    await register(a);
    const body = JSON.stringify({});
    const ok = await call('POST', '/v1/session', { as: a, body });
    expect(ok.status).toBe(200);
    expect((await call('POST', '/v1/session', { as: a, body, authNow: T0 - 6 * 60 * 1000 })).status).toBe(401);
    expect((await call('POST', '/v1/session', { as: a, body, host: 'other.relay' })).status).toBe(401);
    const h = await authHeader(a.fp, a.devs[0], 'POST', '/v1/session', '{"all":false}', T0);
    const wrongBody = await call('POST', '/v1/session', { body, dev: 'none', token: null, headers: { 'x-pnth-auth': h } });
    expect((await j(wrongBody)).error).toBe('auth_sig');
    const stranger = await player('Nobody');
    expect((await j(await call('POST', '/v1/session', { as: stranger, body }))).error).toBe('auth_unknown');
    expect((await call('POST', '/v1/session', { body, token: null, headers: { 'x-pnth-auth': 'nonsense' } })).status).toBe(401);
  });
  it('a session cannot do what needs the device key', async () => {
    const a = await ready('Ana');
    for (const path of ['/v1/card', '/v1/devices', '/v1/name', '/v1/forget', '/v1/session']) {
      const r = await call('POST', path, { body: {}, token: a.token, dev: 'none' });
      expect(r.status, path).toBe(path === '/v1/card' || path === '/v1/devices' ? 400 : 401);
    }
  });
});

describe('sessions', () => {
  it('last 24 hours; "sign out everywhere" ends them all', async () => {
    const a = await ready('Ana');
    expect((await call('GET', '/v1/me', { as: a })).status).toBe(200);
    expect((await call('GET', '/v1/me', { as: a, now: T0 + 25 * H })).status).toBe(401);
    const second = a.token;
    await signIn(a);
    const r = await j<{ ended: number }>(await call('POST', '/v1/session', { as: a, token: null, body: { all: true } }));
    expect(r.ended).toBe(2);
    expect((await call('GET', '/v1/me', { as: a, token: second })).status).toBe(401);
    expect((await call('GET', '/v1/me', { as: a })).status).toBe(401);
  });
  it('a bad token is refused', async () => {
    expect((await call('GET', '/v1/me', { token: b64u(randomBytes(32)) })).status).toBe(401);
  });
});

describe('the name directory', () => {
  it('exact name only, case and spaces ignored; unlisting; 7-day wait to change', async () => {
    const a = await ready('Kai 123'), b = await ready('Bo');
    expect((await call('POST', '/v1/name', { as: a, token: null, body: { list: true } })).status).toBe(200);
    const found = await j<{ keys: { fp: string, name: string }[] }>(await call('GET', '/v1/name?q=' + encodeURIComponent('kai123'), { as: b }));
    expect(found.keys.map(k => k.fp)).toEqual([a.fp]);
    expect((await j<{ keys: unknown[] }>(await call('GET', '/v1/name?q=kai12', { as: b }))).keys).toEqual([]);
    const c2 = await signCard({ ...a, name: 'Kai 999' }, a.dl, a.devs[0], 2);
    await call('POST', '/v1/card', { as: a, token: null, body: { card: c2 } });
    const wait = await call('POST', '/v1/name', { as: a, token: null, body: { list: true } });
    expect(wait.status).toBe(429);
    expect((await j(wait)).error).toBe('name_wait');
    expect((await call('POST', '/v1/name', { as: a, token: null, body: { list: true }, now: T0 + 8 * DAYMS })).status).toBe(200);
    expect((await call('POST', '/v1/name', { as: a, token: null, body: { list: false }, now: T0 + 8 * DAYMS })).status).toBe(200);
    await signIn(b, T0 + 8 * DAYMS);
    expect((await j<{ keys: unknown[] }>(await call('GET', '/v1/name?q=kai999', { as: b, now: T0 + 8 * DAYMS }))).keys).toEqual([]);
  });
  it('many keys may claim a name; lookups are limited', async () => {
    const a = await ready('Kai'), b = await ready('Kai'), c = await ready('Cy');
    await call('POST', '/v1/name', { as: a, token: null, body: { list: true } });
    await call('POST', '/v1/name', { as: b, token: null, body: { list: true } });
    expect((await j<{ keys: unknown[] }>(await call('GET', '/v1/name?q=KAI', { as: c }))).keys.length).toBe(2);
    for (let i = 1; i < 60; i++) await call('GET', '/v1/name?q=x', { as: c });
    expect((await call('GET', '/v1/name?q=kai', { as: c })).status).toBe(429);
  });
});
