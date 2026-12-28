// The owner's review of players' map tiles: who may look and decide, drafts and sending, what the weekly program reads; and
// the page's own work on a tile's lines (web/mod/shape.js): cutting, and finding the same room from two PCs.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { route } from '../src/router';
import { b64u, randomBytes, utf8 } from '../src/bytes';
import { setGithubKeys } from '../src/github';
// @ts-expect-error (plain JavaScript, as the browser gets it)
import { across, close, crossed, cut, lay, looksLike, mark, moved, open, rooms, SAME, shapeOf } from '../web/mod/shape.js';
// @ts-expect-error
import { closeTag, dropSpot, isSaid, meet, moveSpot, openTag, openTags, say, seen, setSpot, tagMission, tagName, takeBack } from '../web/mod/tags.js';
// @ts-expect-error
import { roomName } from '../web/mod/words.js';
import { admin, call, E, j, T0 } from './helpers';
import { device, make, use, type Device } from './passkey';

type O = Record<string, any>;
interface Person { cookie: string, dev: Device }
const MOD = 'https://mod.test', SET = 'Lua_Orokin', MIN = 60_000;
async function hit(step: string, body: unknown = {}, p?: Person, now = T0, headers: Record<string, string> = {}) {
  const ctx = createExecutionContext();
  const res = await route(E, new Request(MOD + '/v1/mod/' + step, { method: 'POST', headers: { origin: MOD, 'content-type': 'application/json', ...(p ? { cookie: p.cookie } : {}), ...headers }, body: JSON.stringify(body) }), ctx, now);
  await waitOnExecutionContext(ctx);
  return res;
}
async function enter(url: string): Promise<Person> {
  const dev = await device(), code = url.split('#')[1], d = await j<O>(await hit('door', { code }));
  return { cookie: (await hit('join', { code, label: 'Desk', ...await make(dev, d.challenge) })).headers.get('set-cookie')!.split(';')[0], dev };
}
async function step(p: Person, name: string, body: O, now = T0) {
  const first = await hit(name, body, p, now);
  if (first.status !== 428) return first;
  return hit(name, body, p, now, { 'x-proof': b64u(utf8(JSON.stringify(await use(p.dev, (await j<O>(first)).challenge)))) });
}
const owner = async () => enter((await j<{ url: string }>(await admin('door', {}, T0))).url);
const ref = () => b64u(randomBytes(9));
// An L-shaped room with an inner wall and two doors, as Pantheon sends one.
const tile = (extra: O = {}): O => ({ ref: ref(), name: '', scale: 250, outline: [0, 0, 100, 0, 0, 45, -45, 0, 0, 35, -55, 0], walls: [[15, 20, 70, 0]], doors: [[50, 0, 0, 12, 2], [0, 40, 90, 12, 2]], q: 90, full: 1, looks: 9, missions: 3, ...extra });
const send = (tiles: O[], ip: string, set = SET) => call('POST', '/v1/tiles', { body: { v: 1, set, tag: b64u(randomBytes(32)), tiles }, headers: { 'cf-connecting-ip': ip } });
const decide = (p: Person, src: string, more: O, now = T0) => step(p, 'reviews', { do: 'save', set: SET, src, ...more }, now);
const list = async (p: Person) => (await j<O>(await hit('reviews', { set: SET }, p))).reviews as O[];

beforeEach(async () => {
  E.TERMS_DATE = '2026-12-31';
  for (const t of ['mod_staff', 'mod_passkeys', 'mod_codes', 'mod_sessions', 'mod_log', 'tile_samples', 'tile_reviews', 'counts', 'settings']) await E.DB.prepare('DELETE FROM ' + t).run();
  await admin('tilesets', { open: [SET] });
});
afterEach(() => { E.TERMS_DATE = ''; });

describe('looking at players\' tiles', () => {
  it('is the owner\'s alone: not a moderator\'s, not another admin\'s', async () => {
    const o = await owner();
    for (const s of ['tiles', 'reviews']) expect((await hit(s, { set: SET })).status).toBe(401);
    for (const role of ['mod', 'admin']) {
      const p = await enter((await j<O>(await step(o, 'staff', { do: 'add', name: 'Mo', role }))).url);
      for (const [s, b] of [['tiles', { set: SET }], ['reviews', {}], ['reviews', { do: 'save', set: SET, src: 'a'.repeat(64), tiles: [tile()] }], ['reviews', { do: 'send', set: SET, list: [['a'.repeat(64), 'a'.repeat(64)]] }]] as [string, O][]) expect((await step(p, s, b)).status).toBe(403);
      expect((await j<O>(await hit('me', {}, p))).owner).toBe(false);
    }
    expect((await j<O>(await hit('me', {}, o))).owner).toBe(true);
    expect((await hit('tiles', { set: SET }, o)).status).toBe(200);
  });
  it('gives the tiles by the page, with numbers in place of the marks', async () => {
    const o = await owner(), one = tile();
    for (let i = 0; i < 11; i++) expect((await send([one, tile()], '203.0.' + (i % 3) + '.' + i)).status).toBe(200);
    const a = await j<O>(await hit('tiles', { set: SET }, o)), b = await j<O>(await hit('tiles', { set: SET, after: a.next }, o)), all = [...a.samples, ...b.samples];
    expect([a.samples.length, b.samples.length, b.next, new Set(all.map(x => x.pc)).size, new Set(all.map(x => x.net)).size]).toEqual([8, 3, null, 11, 3]);
    expect(all.every(x => x.tiles.length === 2) && all[0].tiles[0]).toEqual(one);
    for (const m of (await E.DB.prepare('SELECT who, net FROM tile_samples').all<{ who: string, net: string }>()).results) { expect(JSON.stringify(all)).not.toContain(m.who.slice(0, 12)); expect(JSON.stringify(all)).not.toContain(m.net.slice(0, 12)); }
    for (const x of [{}, { set: '../x' }, { set: SET, after: -1 }]) expect((await hit('tiles', x, o)).status).toBe(400);
  });
});

describe('the owner\'s decisions', () => {
  const RSA = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, text = (o: object) => b64u(utf8(JSON.stringify(o)));
  const wf = 'made-up/repo/.github/workflows/tiles.yml@refs/heads/master';
  let github: CryptoKeyPair;
  const weekly = async (query = '', aud = 'pantheon-relay-tiles') => {
    github ??= await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']) as CryptoKeyPair;
    setGithubKeys([{ ...await crypto.subtle.exportKey('jwk', github.publicKey) as JsonWebKey, kid: 'k1' }], T0);
    const t = text({ alg: 'RS256', kid: 'k1' }) + '.' + text({ iss: 'https://token.actions.githubusercontent.com', aud, repository_id: '4242', workflow_ref: wf, ref: 'refs/heads/master', iat: T0 / 1000 - 5, exp: T0 / 1000 + 300 });
    return call('GET', '/v1/tiles/reviewed' + query, { token: null, headers: { authorization: 'Bearer ' + t + '.' + b64u(new Uint8Array(await crypto.subtle.sign(RSA.name, github.privateKey, utf8(t)))) } });
  };
  afterEach(() => setGithubKeys([], 0));

  it('stay drafts until they are sent, which needs the passkey for exactly them', async () => {
    const o = await owner(), t = tile({ player: 'Ana' }), src = await mark(t), { player: _, ...clean } = t;
    expect((await decide(o, src, { tiles: [t], was: null })).status).toBe(200);
    expect(await j(await weekly())).toEqual({ sets: [] });
    const [d] = await list(o); expect(d).toMatchObject({ src, waiting: true, out: false, tiles: [clean], was: null });
    expect(JSON.stringify(d)).not.toContain('Ana');
    const body = { do: 'send', set: SET, list: [[src, d.sum]] };
    expect((await hit('reviews', body, o)).status).toBe(428);
    expect(await j(await step(o, 'reviews', body))).toEqual({ ok: true, sent: 1 });
    expect(await j(await weekly())).toEqual({ sets: [SET] });
    expect(await j(await weekly('?set=' + SET))).toEqual({ rooms: [{ tiles: [clean], was: null }], next: null });
    expect((await list(o))[0]).toMatchObject({ waiting: false, out: true });
    expect(((await j<O>(await hit('log', {}, o))).log as O[])[0]).toMatchObject({ what: 'reviews', detail: SET + ': 1', done: 1 });
  });
  it('one changed after the page showed it is not sent, and the older one stands until the new one is', async () => {
    const o = await owner(), t = tile(), src = await mark(t);
    const { sum } = await j<O>(await decide(o, src, { tiles: [t] })); await step(o, 'reviews', { do: 'send', set: SET, list: [[src, sum]] });
    const next = await j<O>(await decide(o, src, { tiles: [], was: t }));
    expect(await j(await step(o, 'reviews', { do: 'send', set: SET, list: [[src, sum]] }))).toEqual({ ok: true, sent: 0 });
    expect((await j<O>(await weekly('?set=' + SET))).rooms[0].tiles.length).toBe(1);
    await step(o, 'reviews', { do: 'send', set: SET, list: [[src, next.sum]] });
    expect((await j<O>(await weekly('?set=' + SET))).rooms).toEqual([{ tiles: [], was: t }]);
  });
  it('taken back: a draft goes at once, a sent one when that is sent too', async () => {
    const o = await owner(), a = tile(), b = tile({ scale: 251 }), [sa, sb] = [await mark(a), await mark(b)];
    await decide(o, sa, { tiles: [a] }); await decide(o, sa, { back: true });
    expect(await list(o)).toEqual([]);
    const { sum } = await j<O>(await decide(o, sb, { tiles: [b] })); await step(o, 'reviews', { do: 'send', set: SET, list: [[sb, sum]] });
    const gone = await j<O>(await decide(o, sb, { back: true }));
    expect((await list(o))[0]).toMatchObject({ back: true, waiting: true, out: true });
    expect((await j<O>(await weekly())).sets).toEqual([SET]);
    expect(await j(await step(o, 'reviews', { do: 'send', set: SET, list: [[sb, gone.sum]] }))).toEqual({ ok: true, sent: 1 });
    expect([await list(o), (await j<O>(await weekly())).sets]).toEqual([[], []]);
  });
  it('refuses what is out of shape, too small or without a tile, and asks for the passkey after ten minutes', async () => {
    const o = await owner(), t = tile(), src = await mark(t);
    for (const b of [{ tiles: [] }, { tiles: [tile({ name: 'my site' })] }, { tiles: [t, t] }, { tiles: 'x' }, { tiles: Array.from({ length: 9 }, () => tile()) }, { tiles: [tile({ outline: [0, 0, 20, 0, 0, 20] })] }]) expect((await decide(o, src, b)).status, JSON.stringify(b).slice(0, 50)).toBe(400);
    expect((await decide(o, 'x', { tiles: [t] })).status).toBe(400);
    expect((await hit('reviews', { do: 'other' }, o)).status).toBe(400);
    for (const l of [[], [['x', 'y']], [[src]]]) expect((await hit('reviews', { do: 'send', set: SET, list: l }, o)).status).toBe(400);
    expect((await hit('reviews', { do: 'save', set: SET, src, tiles: [t] }, o, T0 + 11 * MIN)).status).toBe(428);
  });
  it('only the weekly workflow reads them, by the page', async () => {
    expect((await call('GET', '/v1/tiles/reviewed')).status).toBe(401);
    expect((await weekly('', 'another')).status).toBe(401);
    for (let i = 0; i < 53; i++) await E.DB.prepare("INSERT INTO tile_reviews (name, src, draft, sum, live, saved, sent) VALUES (?, ?, 'x', 'x', '{\"tiles\":[],\"was\":null}', 1, ?)").bind(SET, String(i).padStart(64, '0'), i).run();
    const a = await j<O>(await weekly('?set=' + SET)), b = await j<O>(await weekly('?set=' + SET + '&after=' + a.next));
    expect([a.rooms.length, a.next, b.rooms.length, b.next]).toEqual([50, 50, 3, null]);
  });
});

describe('a tile\'s lines on the page', () => {
  // Two rooms taken for one: 100 by 60 and 80 by 60 with a way of 14 between them; a wall runs through both.
  const joined = () => open(tile({ outline: [0, 0, 100, 0, 0, 23, 10, 0, 0, -23, 80, 0, 0, 60, -80, 0, 0, -23, -10, 0, 0, 23, -100, 0], walls: [[20, 30, 140, 0]], doors: [[0, 30, 90, 12, 2], [190, 30, 90, 12, 3]] }) as never);
  const area = (r: number[][]) => Math.abs(r.reduce((n, a, i) => { const b = r[(i + 1) % r.length]; return n + a[0] * b[1] - b[0] * a[1]; }, 0) / 2);
  it('opens and closes without change, and its mark is of its lines alone', async () => {
    const t = tile(); expect(close(open(t as never))).toEqual(t);
    expect(await mark({ ...t, ref: ref(), q: 3 } as never)).toBe(await mark(t as never));
    expect(await mark(tile({ doors: [] }) as never)).not.toBe(await mark(t as never));
  });
  it('is cut where the line runs, with its walls and doors shared out and a door at the cut', () => {
    const t = joined(), { halves } = cut(t, [105, 20], [105, 40], true) as { halves: O[] };
    const [a, b] = halves.sort((x, y) => Math.min(...x.outline.map((p: number[]) => p[0])) - Math.min(...y.outline.map((p: number[]) => p[0])));
    expect(area(a.outline) + area(b.outline)).toBeCloseTo(area(t.outline), 5);
    expect([Math.max(...a.outline.map((p: number[]) => p[0])), Math.min(...b.outline.map((p: number[]) => p[0]))]).toEqual([105, 105]);
    expect([a.walls, b.walls]).toEqual([[[[20, 30], [105, 30]]], [[[105, 30], [160, 30]]]]);
    expect(a.doors.map((d: number[]) => [d[0], d[1], d[3]])).toEqual([[0, 30, 12], [105, 30, 14]]);
    expect(b.doors.map((d: number[]) => [d[0], d[1], d[3]])).toEqual([[190, 30, 12], [105, 30, 14]]);
    expect((cut(joined(), [105, 20], [105, 40], false) as { halves: O[] }).halves.map(h => h.doors.length)).toEqual([1, 1]);
  });
  it('cut in two, a tag goes with its place, and one without a place stays on both', () => {
    const g = openTag({ kind: 'mission-start-console', by: 'yes' }), t = { ...joined(), tags: [g, openTag({ kind: 'extraction', by: 'yes', at: [150, 30] })] }, { halves } = cut(t, [105, 20], [105, 40], true) as { halves: O[] };
    expect(halves.map(x => x.tags.map((y: O) => y.kind).join()).sort()).toEqual(['mission-start-console', 'mission-start-console,extraction']);
    expect((open(close(t as never)) as O).tags).toEqual(t.tags);
  });
  it('a decision carries only the tags the owner said something of, and nothing empty', () => {
    const learned = { kind: 'dig-site', mission: 'MT_EXCAVATE', n: 2, of: 5, at: [20, 30] }, t = open(tile({ tags: [learned, { ...learned, mission: undefined }, { kind: 'extraction', by: 'yes' }] }) as never) as O;
    t.tags[0].by = 'no';
    expect((close(t as never) as O).tags).toEqual([{ ...learned, spots: [[20, 30, 2]], by: 'no' }, { kind: 'extraction', by: 'yes' }]);
    expect(close(open(tile({ tags: [learned] }) as never))).not.toHaveProperty('tags');
  });
  it('a tag has several spots: the owner\'s have n 0 and come first, wrong ones are remembered, and all can be taken back', () => {
    const raw = { kind: 'spy-vault', n: 5, of: 6, at: [10, 10], spots: [[10, 10, 5], [60, 10, 2], [110, 10, 1]] }, t = openTag(raw) as O;
    expect(dropSpot(t, t.spots[2])).toBe(true);
    expect(closeTag(t)).toEqual({ ...raw, spots: raw.spots.slice(0, 2), gone: [[110, 10]] });   // (a wrong spot is no yes to the tag)
    expect(close(open(tile({ tags: [closeTag(t)] }) as never))).toHaveProperty('tags');
    setSpot(t, [62, 11]); setSpot(t, [30.4, 60]); moveSpot(t, t.spots[0], [10, 40]);
    const sent = closeTag(t) as O;
    expect(sent).toEqual({ ...raw, at: [10, 40], spots: [[10, 40, 0], [62, 11, 0], [30, 60, 0]], gone: [[110, 10], [10, 10]], by: 'yes' });
    // Read back beside what players' maps have learned: nothing the owner settled returns, and a new place is added.
    const tags = openTags([sent]) as O[]; meet(tags, openTag({ ...raw, spots: [...raw.spots, [200, 10, 1]] }));
    expect(tags.length).toBe(1);
    expect((closeTag(tags[0]) as O).spots).toEqual([...sent.spots, [200, 10, 1]]);
    takeBack(tags, tags[0]);
    expect([tags[0].by, tags[0].gone, (closeTag(tags[0]) as O).spots]).toEqual(['', [], [[10, 10, 5], [62, 11, 2], [200, 10, 1], [110, 10, 1]]]);
    setSpot(tags[0], [110, 10]); setSpot(t, [110, 12]);
    expect([tags[0].by, tags[0].spots.length, t.gone.length]).toEqual(['yes', 4, 1]);
    const full = openTag({ kind: 'extraction', by: 'yes', spots: Array.from({ length: 32 }, (_, i) => [i * 20, 0, 0]) });
    expect([setSpot(full, [0, 90]), setSpot(full, [1, 1]), full.spots.length]).toEqual([false, true, 32]);
  });
  it('cut in two, each spot goes with its half, and a half with only a wrong place gets no yes', () => {
    const tags = openTags([{ kind: 'spy-vault', n: 3, of: 3, by: 'yes', spots: [[30, 30, 0], [60, 30, 2]], gone: [[150, 30]] }]), { halves } = cut({ ...joined(), tags }, [105, 20], [105, 40], true) as { halves: O[] };
    expect(halves.map(x => closeTag(x.tags[0])).sort((a: O, b: O) => (b.spots?.length || 0) - (a.spots?.length || 0))).toEqual([{ kind: 'spy-vault', n: 3, of: 3, at: [30, 30], spots: [[30, 30, 0], [60, 30, 2]], by: 'yes' }, { kind: 'spy-vault', n: 3, of: 3, gone: [[150, 30]] }]);
  });
  it('a tile is one shape at most, may be a spawn or extraction besides, and its halves have no shape', () => {
    const tags = [openTag({ kind: 'extraction', n: 1, of: 2 })];
    for (const k of ['big-room', 'extraction', 'hallway', 'start']) say(tags, k);
    expect(tags.map((t: O) => t.kind + ':' + t.by).sort()).toEqual(['extraction:yes', 'hallway:yes', 'start:yes']);
    expect((cut({ ...joined(), tags }, [105, 20], [105, 40], true) as { halves: O[] }).halves.map(x => x.tags.length)).toEqual([2, 2]);
    for (const k of ['extraction', 'hallway', 'start']) say(tags, k);
    expect([tags.map((t: O) => t.kind + ':' + t.by), isSaid(tags, 'extraction')]).toEqual([['extraction:'], false]);
  });
  it('tells a tile\'s shape by its lines, as Pantheon does', () => {
    const at = (o: number[], doors: number) => looksLike(open(tile({ outline: o, doors: Array(doors).fill([0, 0, 0, 12, 1]) }) as never));
    expect([at([0, 0, 120, 0, 0, 20, -120, 0], 2), at([0, 0, 60, 0, 0, 60, -60, 0], 2), at([0, 0, 36, 0, 0, 34, -36, 0], 2), at([0, 0, 36, 0, 0, 34, -36, 0], 1)]).toEqual(['hallway', 'big-room', 'small-connector', 'little-room']);
  });
  it('says how sure a tag is, and shows a word it doesn\'t know without its hyphens', () => {
    expect([[0, 0], [1, 1], [3, 3], [2, 2]].map(([n, of]) => seen({ n, of }))).toEqual(['', 'seen once', 'always here (3 of 3)', 'possible spot (2 of 2)']);
    expect([tagName({ kind: 'spy-vault', label: 'A' }), tagName({ kind: 'made-up-word' }), tagMission({ mission: 'MT_INTEL' }), tagMission({ mission: 'MT_NEW' }), tagMission({ mission: '' })]).toEqual(['Spy vault A', 'Made up word', 'Spy', 'MT_NEW', 'Any mission']);
  });
  it('is not cut by a line that stops short, or runs outside', () => {
    expect(cut(joined(), [50, -5], [50, 15], true)).toHaveProperty('why');
    expect(cut(joined(), [0, 200], [100, 200], true)).toHaveProperty('why');
    expect(cut(joined(), [5, 5], [6, 5], true)).toHaveProperty('why');
  });
  it('knows an edge that crosses itself', () => { expect(crossed([[0, 0], [10, 10], [10, 0], [0, 10]])).toBe(true); expect(crossed(joined().outline)).toBe(false); });
  it('finds the same room turned, moved and drawn a little otherwise, and keeps others apart', async () => {
    const turn = (t: O, a: number, m = 0) => moved(t as never, { move: (p: number[]) => [p[0] * Math.cos(a) - p[1] * Math.sin(a) + 300 + (p[0] > 90 ? m : 0), p[0] * Math.sin(a) + p[1] * Math.cos(a) - 80] } as never);
    const t = open(tile() as never), f = lay(shapeOf(t), shapeOf(turn(t, 2.3, 2)))!;
    expect(f.off).toBeLessThan(SAME);
    const back = moved(turn(t, 2.3), lay(shapeOf(t), shapeOf(turn(t, 2.3)))!);
    back.outline.forEach((p: number[], i: number) => expect(Math.hypot(p[0] - t.outline[i][0], p[1] - t.outline[i][1])).toBeLessThan(2.5));
    const hall = open(tile({ outline: [0, 0, 150, 0, 0, 30, -60, 0, 0, 15, -90, 0], walls: [] }) as never);
    const as = (x: O) => close(x as never), sample = (pc: number, ...tiles: O[]) => ({ pc, net: pc, day: '2026-12-27', tiles: tiles.map(as) });
    const found = await rooms([sample(1, t, hall), sample(2, turn(t, 1, 1)), sample(3, turn(hall, 4), turn(t, 5)), sample(4, t)] as never, async () => true);
    expect(found!.map((r: O) => r.versions.length).sort()).toEqual([2, 4]);
    expect(await rooms([sample(1, t)] as never, async () => false)).toBe(null);
    expect(across(t.outline)).toBeGreaterThan(100);
  });
  it('names a room in words, never by a code it doesn\'t know', () => {
    expect(roomName('TauFornax/ConCornerGoose')).toBe('Corner passage, Goose');
    expect([roomName('Orokin/XyzHall'), roomName(''), roomName('Orokin/Interior')]).toEqual(['', '', '']);
  });
});
