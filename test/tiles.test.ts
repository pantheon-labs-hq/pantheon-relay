// Map tiles: taken only when the privacy page is out, checked field by field, kept without anything that names a player.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { b64u, randomBytes } from '../src/bytes';
import { cleanTile, expireTiles } from '../src/routes/tiles';
import { setGithubKeys } from '../src/github';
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
  it('takes a tile\'s tags field by field, and a person\'s word only in a review', async () => {
    const tags = [{ kind: 'vault', mission: 'MT_INTEL', label: 'A', n: 3, of: 4, at: [5, -9] }, { kind: 'extraction', n: 1, of: 1 }];
    expect(await j(await send({ tiles: [tile({ tags: [{ ...tags[0], day: '2026-12-27', who: 'Ana' }, { ...tags[1], mission: '', label: '' }] })] }))).toEqual({ ok: true, kept: 1 });
    expect(((await list()).samples[0].tiles as { tags: object[] }[])[0].tags).toEqual(tags);
    for (const t of [{ kind: 'Come here' }, { kind: 'a'.repeat(33) }, { mission: 'Hydron' }, { label: 'a b' }, { n: 5 }, { n: 0 }, { at: [1, 2, 3] }, { at: [1.5, 2] }, { at: null }, { at: [40000, 0] }, { by: 'yes' }]) {
      expect((await send({ tiles: [tile({ tags: [{ ...tags[0], ...t }] })] })).status, JSON.stringify(t)).toBe(400);
    }
    expect((await send({ tiles: [tile({ tags: Array(17).fill(tags[0]) })] })).status).toBe(400);
    expect(cleanTile(tile({ tags: [{ kind: 'vault', by: 'no' }, { kind: 'boss-arena', by: 'yes', at: [1, 2] }] }), true)!.tags).toEqual([{ kind: 'vault', by: 'no' }, { kind: 'boss-arena', at: [1, 2], by: 'yes' }]);
    expect(cleanTile(tile({ tags: [] }))).not.toHaveProperty('tags');
  });
  it('takes the exact places of a tag, and wrong ones or ones set by hand only in a review', async () => {
    const tag = { kind: 'spy-console', n: 3, of: 4, at: [5, -9], spots: [[5, -9, 3], [40, 2, 1]] };
    expect((await send({ tiles: [tile({ tags: [tag] })] })).status).toBe(200);
    expect(((await list()).samples[0].tiles as { tags: object[] }[])[0].tags).toEqual([tag]);
    for (const t of [{ spots: 1 }, { spots: [[1, 2]] }, { spots: [[1, 2, 3, 4]] }, { spots: [[1.5, 2, 1]] }, { spots: [[40000, 0, 1]] }, { spots: [[1, 2, 0]] }, { spots: [[1, 2, 4]] },
      { spots: [[1, 2, 'x']] }, { spots: Array(33).fill([1, 2, 1]) }, { gone: [[1, 2]] }]) {
      expect((await send({ tiles: [tile({ tags: [{ ...tag, ...t }] })] })).status, JSON.stringify(t)).toBe(400);
    }
    const said = [{ kind: 'spy-console', spots: [[1, 2, 0]], gone: [[9, 9]], by: 'yes' }, { kind: 'terminal', n: 1, of: 2, gone: [[3, 4]] }];
    expect(cleanTile(tile({ tags: said }), true)!.tags).toEqual(said);
    expect(cleanTile(tile({ tags: [{ kind: 'terminal', gone: [[3, 4, 5]] }] }), true)).toBeNull();
    expect(cleanTile(tile({ tags: [{ ...tag, spots: [] }] }))!.tags![0]).not.toHaveProperty('spots');
  });
  it('takes the game\'s own tilesets unopened and lists them then; one the owner closed stays closed, another name waits', async () => {
    await E.DB.prepare("DELETE FROM tile_sets WHERE name IN ('Lua_Orokin', 'Hollvania_Vania', 'AlbrechtsLabs_EntratiLab')").run();
    expect((await send({ set: 'Hollvania_Vania' })).status).toBe(200);
    expect((await send({ set: 'AlbrechtsLabs_EntratiLab' })).status).toBe(200);
    for (const set of ['MadeUp_Orokin', 'Lua_MadeUp', 'Lua', 'Lua_', '_Orokin', 'Lua_Orokin_Orokin']) expect([400, 404], set).toContain((await send({ set })).status);
    const { sets } = await j<{ sets: { name: string, open: number, pcs: number }[] }>(await admin('tilesets', { close: ['Lua_Orokin'] }));
    expect(sets).toContainEqual(expect.objectContaining({ name: 'Hollvania_Vania', open: 1, pcs: 1 }));
    expect((await send({ set: 'Lua_Orokin' })).status).toBe(404);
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

describe('the weekly workflow\'s way to the map tiles', () => {
  const RSA = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, text = (o: object) => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const wf = 'made-up/repo/.github/workflows/tiles.yml@refs/heads/master', good = { iss: 'https://token.actions.githubusercontent.com', aud: 'pantheon-relay-tiles', repository_id: '4242', workflow_ref: wf, ref: 'refs/heads/master', iat: T0 / 1000 - 5, nbf: T0 / 1000 - 5, exp: T0 / 1000 + 300 };
  let github: CryptoKeyPair, other: CryptoKeyPair;
  const token = async (claims: object = {}, head: object = {}, key = github) => {
    const t = text({ alg: 'RS256', typ: 'JWT', kid: 'k1', ...head }) + '.' + text({ ...good, ...claims });
    return t + '.' + b64u(new Uint8Array(await crypto.subtle.sign(RSA.name, key.privateKey, new TextEncoder().encode(t))));
  };
  const read = (t: string | null, query = '', now = T0) => call('GET', '/v1/tiles/samples' + query, { token: null, now, headers: t ? { authorization: 'Bearer ' + t } : {} });
  beforeEach(async () => {
    github ??= await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']) as CryptoKeyPair; other ??= await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']) as CryptoKeyPair;
    E.TERMS_DATE = '2026-12-31'; setGithubKeys([{ ...await crypto.subtle.exportKey('jwk', github.publicKey) as JsonWebKey, kid: 'k1' }], T0);
    await E.DB.prepare('DELETE FROM tile_samples').run(); await E.DB.prepare('DELETE FROM counts').run(); await E.DB.prepare('DELETE FROM settings').run(); forgetLimitsCache();
    await admin('tilesets', { open: ['CorpusShip'] });
  });
  afterEach(() => { E.TERMS_DATE = ''; setGithubKeys([], 0); });

  it('lets in that workflow alone, by GitHub\'s signature', async () => {
    expect((await read(await token())).status).toBe(200);
    expect((await read(null)).status).toBe(401);
    for (const c of [{ iss: 'https://example.test' }, { aud: 'another' }, { aud: ['pantheon-relay-tiles'] }, { repository_id: '4243' }, { repository_id: 4242 }, { workflow_ref: wf.replace('tiles.yml', 'test.yml') }, { workflow_ref: wf.replace('master', 'x') }, { ref: 'refs/heads/x' },
      { exp: T0 / 1000 - 90 }, { iat: T0 / 1000 + 90 }, { nbf: T0 / 1000 + 90 }, { exp: undefined }]) expect((await read(await token(c))).status, JSON.stringify(c)).toBe(401);
    expect((await read(await token({}, {}, other))).status).toBe(401);
    expect((await read(await token({}, { alg: 'none' }))).status).toBe(401);
    expect((await read(await token({}, { alg: 'HS256' }))).status).toBe(401);
    expect((await read(await token({}, { kid: 'k2' }))).status).toBe(401);   // (asked for less than a minute ago: GitHub isn't asked again)
    const [h, , s] = (await token()).split('.'); expect((await read([h, text({ ...good, exp: good.exp + 9 }), s].join('.'))).status).toBe(401);
    for (const odd of ['x', 'a.b.c', '..']) expect((await read(odd)).status).toBe(401);
  });
  it('lets nobody in while no workflow is named, or the privacy page is not published', async () => {
    const was = E.TILES_READER; E.TILES_READER = '';
    try { expect((await read(await token())).status).toBe(401); } finally { E.TILES_READER = was; }
    E.TERMS_DATE = ''; expect((await read(await token())).status).toBe(403);
  });
  it('gives the tilesets, then one\'s tiles by the page, with numbers in place of the marks', async () => {
    const t = await token(); expect(await j(await read(t))).toEqual({ sets: [] });
    for (let i = 0; i < 23; i++) await send({}, '203.0.' + (i % 11) + '.' + i);
    expect(await j(await read(t))).toEqual({ sets: ['CorpusShip'] });
    type Page = { samples: { pc: string, net: string, day: string, tiles: object[] }[], next: number | null };
    const a = await j<Page>(await read(t, '?set=CorpusShip')), b = await j<Page>(await read(t, '?set=CorpusShip&after=' + a.next)), all = [...a.samples, ...b.samples];
    expect([a.samples.length, a.next, b.samples.length, b.next]).toEqual([20, 20, 3, null]);
    expect([new Set(all.map(x => x.pc)).size, new Set(all.map(x => x.net)).size, all.every(x => /^p\d+$/.test(x.pc) && /^n\d+$/.test(x.net) && x.tiles.length === 1)]).toEqual([23, 11, true]);
    const marks = (await E.DB.prepare('SELECT who, net FROM tile_samples').all<{ who: string, net: string }>()).results, said = JSON.stringify(all);
    for (const m of marks) { expect(said).not.toContain(m.who.slice(0, 12)); expect(said).not.toContain(m.net.slice(0, 12)); }
    for (const q of ['?set=../x', '?set=CorpusShip&after=-1', '?set=CorpusShip&after=x']) expect((await read(t, q)).status).toBe(400);
  });
});
