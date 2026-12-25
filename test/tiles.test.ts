// Map tiles: taken only when the privacy page is out, checked field by field, kept without anything that names a player.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { b64u, randomBytes } from '../src/bytes';
import { expireTiles } from '../src/routes/tiles';
import { forgetLimitsCache, resetLoadCache, dayKey } from '../src/limits';
import { admin, adminKey, call, DAYMS, E, edKey, j, T0 } from './helpers';

const tag = () => b64u(randomBytes(32)), ref = () => b64u(randomBytes(9));
const tile = (extra: object = {}) => ({ ref: ref(), name: '', scale: 250, outline: [0, 0, 400, 0, 0, 300, -400, 0], walls: [[10, 10, 40, 0]], doors: [[400, 150, 0, 40, 2]], q: 80, full: 0, looks: 12, missions: 2, ...extra });
const send = (body: object, ip = '203.0.113.7', now = T0) => call('POST', '/v1/tiles', { body: { v: 1, set: 'CorpusShip', tag: tag(), tiles: [tile()], ...body }, now, headers: { 'cf-connecting-ip': ip } });
const list = async (set = 'CorpusShip') => (await j<{ samples: { pc: string, net: string, day: string, tiles: unknown[] }[], next: string | null }>(await admin('tiles', { set })));

describe('map tiles', () => {
  beforeEach(async () => {
    E.TERMS_DATE = '2026-12-31';
    await E.DB.prepare('DELETE FROM tile_samples').run(); await E.DB.prepare("DELETE FROM counts").run(); await E.DB.prepare("DELETE FROM settings").run();
    expect((await admin('tilesets', { open: ['CorpusShip', 'Grineer_Galleon'] })).status).toBe(200);
  });
  afterEach(() => { E.TERMS_DATE = ''; });

  it('takes none while the privacy page is not published, and info says so', async () => {
    expect((await j<{ tiles: boolean }>(await call('GET', '/v1/info'))).tiles).toBe(true);
    E.TERMS_DATE = '';
    expect((await send({})).status).toBe(403);
    expect((await j<{ tiles: boolean }>(await call('GET', '/v1/info'))).tiles).toBe(false);
  });
  it('keeps a sample, and a newer one from the same PC replaces it', async () => {
    const t = tag();
    expect(await j(await send({ tag: t }))).toEqual({ ok: true, kept: 1 });
    expect(await j(await send({ tag: t, tiles: [tile({ q: 95 }), tile()] }))).toEqual({ ok: true, kept: 2 });
    // A change of doors alone is taken too.
    expect(await j(await send({ tag: t, tiles: [tile({ q: 95, full: 1, doors: [[400, 150, 0, 40, 2], [0, 150, 180, 40, 1]] })] }))).toEqual({ ok: true, kept: 1 });
    const l = await list();
    expect(l.samples.length).toBe(1);
    expect((l.samples[0].tiles as object[])[0]).toMatchObject({ q: 95, full: 1, doors: [[400, 150, 0, 40, 2], [0, 150, 180, 40, 1]] });
  });
  it('keeps no address, no tag and no field it does not know', async () => {
    const t = tag();
    await send({ tag: t, player: 'Ana', tiles: [tile({ squad: 'Bo', mission: 'Hydron' })] }, '198.51.100.9');
    const row = JSON.stringify(await E.DB.prepare('SELECT * FROM tile_samples').all()), body = JSON.stringify(await list());
    for (const w of [t, '198.51', 'Ana', 'Bo', 'Hydron', 'squad', 'mission"']) { expect(row).not.toContain(w); expect(body).not.toContain(w); }
  });
  it('the same PC and network look different in another tileset, and one network the same within one', async () => {
    const t = tag();
    await send({ tag: t }, '198.51.100.9'); await send({ tag: t, set: 'Grineer_Galleon' }, '198.51.100.9');
    await send({}, '198.51.100.200'); await send({}, '198.51.101.9');
    const a = (await list()).samples, b = (await list('Grineer_Galleon')).samples[0];
    expect(a.length).toBe(3);
    expect(new Set(a.map(x => x.net)).size).toBe(2);
    expect(a.some(x => x.net === b.net || x.pc === b.pc)).toBe(false);
  });
  it('refuses tiles out of shape, free text in a name, and a tileset nobody opened', async () => {
    const bad = [{ name: 'come to my site' }, { name: 'http://x' }, { outline: [0, 0, 1, 1] }, { outline: [0, 0, 1, 1, 1.5, 2] }, { outline: [0, 0, 1, 1, 9] },
      { outline: [30000, 0, 2000, 1, 2000, 1] }, { outline: [0, 0, null, 1, 2, 2] }, { walls: Array(103).fill(Array(20).fill(1)) }, { scale: -1 }, { scale: undefined }, { full: 2 }, { full: undefined }, { full: true },
      { doors: Array(17).fill([0, 0, 0, 9, 1]) }, { doors: [[0, 0, 360, 9, 1]] }, { doors: [[0, 0, 0, 9]] }, { q: 101 }, { ref: 'x' }, { looks: 0 }];
    for (const b of bad) expect((await send({ tiles: [tile(b)] })).status, JSON.stringify(b).slice(0, 60)).toBe(400);
    const one = tile();
    expect((await send({ tiles: [one, one] })).status).toBe(400);
    expect((await send({ tiles: Array.from({ length: 65 }, () => tile()) })).status).toBe(400);
    expect((await send({ set: 'MadeUp' })).status).toBe(404);
    expect((await send({ set: '../x' })).status).toBe(400);
    expect((await send({ tiles: [tile({ name: 'TauFornax/ConJunctionStomach' })] })).status).toBe(200);
  });
  it('holds back one network, everyone together, and a full tileset', async () => {
    await admin('limits', { limits: { tiles_net: 2, tiles_day: 4, tiles_set: 3 } }); forgetLimitsCache();
    const got: number[] = [], t = tag();
    for (const [ip, tg] of [['192.0.2.1', t], ['192.0.2.1', tag()], ['192.0.2.1', tag()], ['192.0.3.1', tag()]] as const) got.push((await send({ tag: tg }, ip)).status);
    expect(got).toEqual([200, 200, 429, 200]);
    expect(await j(await send({}, '192.0.4.1'))).toEqual({ ok: true, kept: 0, full: true });
    expect((await send({ tag: t }, '192.0.5.1')).status).toBe(429);   // the day's four are used
    expect((await list()).samples.length).toBe(3);
  });
  it('a full tileset still takes a newer sample from a PC it holds', async () => {
    await admin('limits', { limits: { tiles_set: 1 } }); forgetLimitsCache();
    const t = tag();
    await send({ tag: t });
    expect(await j(await send({ tag: t }))).toEqual({ ok: true, kept: 1 });
  });
  it('one setting turns tiles off, and a busy relay sends them away', async () => {
    await E.DB.prepare('INSERT INTO usage (day, requests) VALUES (?, 60000) ON CONFLICT (day) DO UPDATE SET requests = 60000').bind(dayKey(T0)).run(); resetLoadCache();
    expect((await send({})).status).toBe(503);
    await E.DB.prepare('DELETE FROM usage').run(); resetLoadCache();
    await admin('limits', { limits: { tiles_day: 0 } }); forgetLimitsCache();
    expect((await send({})).status).toBe(403);
  });
  it('a PC takes its own samples back, and only its own', async () => {
    const t = tag();
    await send({ tag: t }); await send({});
    expect((await call('POST', '/v1/tiles/forget', { body: { list: [{ set: 'CorpusShip', tag: t }, { set: 'CorpusShip', tag: tag() }] } })).status).toBe(200);
    expect((await list()).samples.length).toBe(1);
    expect((await E.BLOBS.list({ prefix: 'tiles/' })).objects.length).toBeGreaterThan(0);
  });
  it('samples go after 180 days, with their files; a newer one stays', async () => {
    await send({ tag: tag() }); await send({ tag: tag() }, '203.0.113.7', T0 + 100 * DAYMS);
    expect(await expireTiles(E, T0 + 181 * DAYMS)).toBe(1);
    expect((await list()).samples.length).toBe(1);
  });
  it('reads by the page, for an admin only', async () => {
    for (let i = 0; i < 23; i++) await send({}, '203.0.' + i + '.7');
    const a = await list(), b = await j<{ samples: unknown[], next: null }>(await admin('tiles', { set: 'CorpusShip', after: a.next }));
    expect([a.samples.length, b.samples.length, b.next]).toEqual([20, 3, null]);
    expect((await admin('tiles', { set: 'CorpusShip' }, T0, await edKey())).status).toBe(403);
    expect((await call('POST', '/v1/admin/tiles', { body: { set: 'CorpusShip' } })).status).toBe(401);
    expect((await adminKey()).pub).toBeTruthy();
  });
});
