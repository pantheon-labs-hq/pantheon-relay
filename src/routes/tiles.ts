// Map tiles: a room's outline, inner walls and doors, as a player's Pantheon learned them (docs: the design "Shared map
// tiles"). The relay checks and keeps them; matching and merging happen once a week on GitHub (tools/Publish-Tiles.ps1 of
// Pantheon), not here.
// No session and no device signature on purpose: tiles are never tied to a Mitra identity. A PC proves that a sample is
// its own with a random tag it makes for each tileset, so nothing here says which tilesets came from the same PC.
// The owner looks at them on the moderation page and says which are right (reviews, below); the weekly program reads that too.
// What it refuses: any tile while the privacy page is not published; a tileset no admin has opened; free text.
import { DAY } from '../env';
import { isB64u, lp, concat, utf8, fromB64u } from '../bytes';
import { adminAuth } from '../auth';
import { tilesReader } from '../github';
import { sha256Hex } from '../crypto';
import { fail, json } from '../http';
import { hmacHex, ipNet, ipSalt } from '../iphash';
import { dayKey, getLimits, ipHash, load, take } from '../limits';
import { pagesPublished } from '../pages/render';
import type { Env } from '../env';
import type { Ctx } from '../router';

export const MAX_TILES_BODY = 256 * 1024;
export const TILES_KEEP_MS = 180 * DAY;
const TILES_MAX = 64, OUTLINE_MAX = 128, WALL_POINTS = 1024, DOORS_MAX = 16, TAGS_MAX = 16, SPOTS_MAX = 32, SPAN = 32767, PAGE = 20;
const SET = /^[A-Za-z][A-Za-z0-9_]{0,59}$/, NAME = /^[A-Za-z][A-Za-z0-9_]{0,79}(\/[A-Za-z][A-Za-z0-9_]{0,79})?$/;
// Taken without the owner opening them first (2026-12-27, "automatically"): the game's own places and level folders, as Pantheon
// names them (Lua_Orokin). Any other name waits until the owner opens it, and one the owner closed stays closed.
const PLACES = new Set(('Mercury Venus Earth Lua Mars Deimos Phobos Ceres Jupiter Europa Saturn Uranus Neptune Pluto Sedna Eris Void KuvaFortress '
  + 'Zariman ZarimanTenZero Hollvania Fornax Perita AlbrechtsLabs').split(' '));
const FOLDERS = new Set('Orokin Corpus Grineer Infestation Narmer EntratiLab TauPrequel Vania TauFornax TauHighMoon Zariman'.split(' '));
export function knownSet(name: string): boolean { const at = name.indexOf('_'); return at > 0 && PLACES.has(name.slice(0, at)) && FOLDERS.has(name.slice(at + 1)); }

const int = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
// A line: [x, y, dx, dy, dx, dy, ...], the first point and then each step from the one before (shorter than whole points).
// Every point it reaches must be inside the range, not only every step.
const line = (v: unknown, lo: number, hi: number): v is number[] => {
  if (!Array.isArray(v) || v.length % 2 || v.length < lo * 2 || v.length > hi * 2) return false;
  let x = 0, y = 0;
  for (let i = 0; i < v.length; i += 2) {
    if (!Number.isInteger(v[i]) || !Number.isInteger(v[i + 1])) return false;
    x += v[i]; y += v[i + 1];
    if (!int(x, -SPAN, SPAN) || !int(y, -SPAN, SPAN)) return false;
  }
  return true;
};

// What happens in a room (2026-12-28): kind (a word of Pantheon's list, app/data/tile-tags.json; the relay takes any word of that
// shape), mission (the game's code for the type, '' for any), label (vault A), n of the "of" missions of that type that showed
// it, at (where, as a door is given), spots (each place of it, [x, y, n]: a vault's consoles; n of the missions showed it there),
// by: a person's "yes" or "no". Only a review may carry by, gone (places [x, y] a person called wrong) and spots with n 0
// (set by hand).
export interface Tag { kind: string, mission?: string, label?: string, n?: number, of?: number, at?: [number, number], spots?: number[][], gone?: number[][], by?: string }
// A list of places, each made again: x, y and, when more is given, that last number up to `most`; null when one is out of shape.
function places(v: unknown, size: 2 | 3, least = 0, most = 0): number[][] | null {
  if (!Array.isArray(v) || v.length > SPOTS_MAX) return null;
  const ok = v.every(p => Array.isArray(p) && p.length === size && int(p[0], -SPAN, SPAN) && int(p[1], -SPAN, SPAN) && (size === 2 || int(p[2], least, most)));
  return ok ? v.map(p => [...p]) : null;
}
function cleanTag(v: unknown, review: boolean): Tag | null {
  const t = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>, o = { kind: t.kind } as Tag;
  if (typeof t.kind !== 'string' || !/^[a-z][a-z-]{0,31}$/.test(t.kind)) return null;
  if (t.mission !== undefined && t.mission !== '') { if (typeof t.mission !== 'string' || !/^MT_[A-Z_]{1,40}$/.test(t.mission)) return null; o.mission = t.mission; }
  if (t.label !== undefined && t.label !== '') { if (typeof t.label !== 'string' || !/^[A-Za-z0-9]{1,8}$/.test(t.label)) return null; o.label = t.label; }
  const n = t.n === undefined ? 0 : t.n, of = t.of === undefined ? 0 : t.of;
  if (!int(n, 0, 1e5) || !int(of, 0, 1e5) || n > of) return null;
  if (of) { o.n = n; o.of = of; }
  if (t.at !== undefined) { if (!Array.isArray(t.at) || t.at.length !== 2 || !t.at.every(x => int(x, -SPAN, SPAN))) return null; o.at = [t.at[0], t.at[1]]; }
  if (t.spots !== undefined) { const l = places(t.spots, 3, review ? 0 : 1, review ? 1e5 : n); if (!l) return null; if (l.length) o.spots = l; }
  if (t.gone !== undefined) { const l = review ? places(t.gone, 2) : null; if (!l) return null; if (l.length) o.gone = l; }
  if (t.by !== undefined && t.by !== '') { if (!review || (t.by !== 'yes' && t.by !== 'no')) return null; o.by = t.by; }
  return o.by || o.n || o.gone ? o : null;   // (one nobody saw and nobody said is no tag)
}
export interface Tile { ref: string, name: string, scale: number, outline: number[], walls: number[][], doors: number[][], q: number, full: number, looks: number, missions: number, tags?: Tag[] }
// A tile made again from its checked fields alone, or null: a field the relay does not know is never kept.
export function cleanTile(v: unknown, review = false): Tile | null {
  const t = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const walls = t.walls === undefined ? [] : t.walls, doors = t.doors === undefined ? [] : t.doors;
  if (!isB64u(t.ref, 9) || !(t.name === '' || (typeof t.name === 'string' && NAME.test(t.name))) || !line(t.outline, 3, OUTLINE_MAX)) return null;
  // Hundredths of a pixel (at 1080 rows) for each metre of the game; 0 when the PC doesn't know.
  if (!int(t.scale, 0, 100000)) return null;
  if (!Array.isArray(walls) || walls.length > WALL_POINTS / 2 || !walls.every(w => line(w, 2, WALL_POINTS)) || walls.reduce((n, w) => n + w.length / 2, 0) > WALL_POINTS) return null;
  // A door: where it is, the way it faces (whole degrees), how wide it is, and how many missions showed it.
  if (!Array.isArray(doors) || doors.length > DOORS_MAX || !doors.every(d => Array.isArray(d) && d.length === 5
    && int(d[0], -SPAN, SPAN) && int(d[1], -SPAN, SPAN) && int(d[2], 0, 359) && int(d[3], 1, SPAN) && int(d[4], 1, 1e5))) return null;
  // full: 1 when the PC has the whole room (its outline closed); doors may still be added to it later.
  if (!int(t.full, 0, 1)) return null;
  if (!int(t.q, 0, 100) || !int(t.looks, 1, 1e6) || !int(t.missions, 1, 1e5)) return null;
  const o: Tile = { ref: t.ref, name: t.name as string, scale: t.scale, outline: t.outline, walls: walls as number[][], doors: doors as number[][], q: t.q, full: t.full, looks: t.looks, missions: t.missions };
  if (t.tags !== undefined) {
    if (!Array.isArray(t.tags) || t.tags.length > TAGS_MAX) return null;
    const tags = t.tags.map(x => cleanTag(x, review));
    if (tags.includes(null)) return null;
    if (tags.length) o.tags = tags as Tag[];
  }
  return o;
}

const whoOf = (set: string, tag: string) => sha256Hex(concat(utf8('PNTILE1'), lp(utf8(set)), lp(fromB64u(tag)!)));
const keyOf = (set: string, who: string) => 'tiles/' + set + '/' + who;

// Whether tiles are taken at all now: the privacy page is out, and the admin has not set the day's number to 0.
export async function tilesOpen(env: Env, now: number): Promise<boolean> {
  return pagesPublished(env) && (await getLimits(env, now)).tiles_day > 0;
}

// POST /v1/tiles { tag, set, tiles }: this PC's best version of each tile of one tileset; it replaces the one before.
export async function postTiles(c: Ctx) {
  const limits = await getLimits(c.env, c.now);
  if (!(await tilesOpen(c.env, c.now))) fail(403, 'tiles_closed', 'This relay does not take map tiles now.');
  // Tiles give way to players' mail: past half the day's requests they wait for another day.
  if (await load(c.env, c.now) >= 0.5) fail(503, 'busy', 'The relay is busy. Send the tiles another day.');
  const o = c.json(), set = o.set;
  if (o.v !== 1 || !isB64u(o.tag, 32) || typeof set !== 'string' || !SET.test(set) || !Array.isArray(o.tiles) || !o.tiles.length || o.tiles.length > TILES_MAX) {
    fail(400, 'bad_request', 'Send v 1, a 32-byte "tag", a "set" and 1 to ' + TILES_MAX + ' "tiles".');
  }
  const tiles = (o.tiles as unknown[]).map(t => cleanTile(t));
  if (tiles.includes(null) || new Set(tiles.map(t => t!.ref)).size !== tiles.length) fail(400, 'bad_tile', 'A tile is not in the right shape.');
  const db = c.env.DB, name = set as string;
  const row = await db.prepare('SELECT open FROM tile_sets WHERE name = ?').bind(name).first<{ open: number }>();
  if (row ? !row.open : !knownSet(name)) fail(404, 'unknown_set', 'This relay does not take that tileset.');
  await take(c.env, c.now, await ipHash(c.env, c.req, c.now), 'tiles_net', limits.tiles_net);
  await take(c.env, c.now, '*', 'tiles_day', limits.tiles_day);
  const who = await whoOf(name, o.tag as string), text = JSON.stringify(tiles);
  // The first part of the address only (/24, or /48 for IPv6): two PCs of one home or one provider block count as one.
  const net = (await hmacHex(ipSalt(c.env), 'tiles|' + name + '|' + ipNet(c.req.headers.get('cf-connecting-ip') || 'local', 24, 48))).slice(0, 32);
  // One statement decides whether there is room, so uploads sent together cannot pass the cap.
  const done = await db.prepare('INSERT INTO tile_samples (name, who, net, day, n, size) SELECT ?1, ?2, ?3, ?4, ?5, ?6 '
    + 'WHERE EXISTS (SELECT 1 FROM tile_samples WHERE name = ?1 AND who = ?2) OR (SELECT COUNT(*) FROM tile_samples WHERE name = ?1) < ?7 '
    + 'ON CONFLICT (name, who) DO UPDATE SET net = excluded.net, day = excluded.day, n = excluded.n, size = excluded.size')
    .bind(name, who, net, dayKey(c.now), tiles.length, text.length, limits.tiles_set).run();
  if (!done.meta.changes) return json({ ok: true, kept: 0, full: true });
  if (!row) await db.prepare('INSERT INTO tile_sets (name, open, added) VALUES (?, 1, ?) ON CONFLICT (name) DO NOTHING').bind(name, c.now).run();   // (so that the owner sees it, and can close it)
  await c.env.BLOBS.put(keyOf(name, who), text);
  return json({ ok: true, kept: tiles.length });
}

// POST /v1/tiles/forget { list: [{ set, tag }] }: this PC's samples go. The same answer whether or not they were here.
export async function postTilesForget(c: Ctx) {
  const list = c.json().list;
  if (!Array.isArray(list) || !list.length || list.length > 90 || !list.every(x => x && typeof x.set === 'string' && SET.test(x.set) && isB64u(x.tag, 32))) {
    fail(400, 'bad_request', 'Send 1 to 90 { set, tag } in "list".');
  }
  await take(c.env, c.now, await ipHash(c.env, c.req, c.now), 'tiles_forget', 20);
  const keys: [string, string][] = [];
  for (const x of list as { set: string, tag: string }[]) keys.push([x.set, await whoOf(x.set, x.tag)]);
  await c.env.BLOBS.delete(keys.map(([s, w]) => keyOf(s, w)));
  await c.env.DB.batch(keys.map(([s, w]) => c.env.DB.prepare('DELETE FROM tile_samples WHERE name = ? AND who = ?').bind(s, w)));
  return json({ ok: true });
}

// POST /v1/admin/tilesets { open?: [names], close?: [names] }: which tilesets are taken; answers with all of them.
// POST /v1/admin/tiles { set, after? }: the samples kept for a tileset, a page at a time, to look at them.
export async function postAdminTilesets(c: Ctx) {
  const caller = await adminAuth(c.env, c.req, c.url, c.body, c.now);
  if (caller.role !== 'admin') fail(403, 'not_admin', 'Only an admin can do that.');
  return listTilesets(c);
}
// The same for the moderation page, which has checked who asks.
export async function listTilesets(c: Ctx) {
  const o = c.json(), names = (v: unknown) => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > 100 || !v.every(x => typeof x === 'string' && SET.test(x))) fail(400, 'bad_request', 'Send up to 100 tileset names.');
    return v as string[];
  };
  const open = names(o.open), close = names(o.close), db = c.env.DB;
  const put = (n: string, on: number) => db.prepare('INSERT INTO tile_sets (name, open, added) VALUES (?1, ?2, ?3) ON CONFLICT (name) DO UPDATE SET open = ?2').bind(n, on, c.now);
  const stmts = [...open.map(n => put(n, 1)), ...close.map(n => put(n, 0))];
  if (stmts.length) await db.batch(stmts);
  const rows = (await db.prepare('SELECT s.name, s.open, COUNT(t.who) AS pcs, COALESCE(SUM(t.size), 0) AS bytes FROM tile_sets s LEFT JOIN tile_samples t ON t.name = s.name GROUP BY s.name').all()).results;
  return json({ sets: rows });
}
export async function postAdminTiles(c: Ctx) {
  const caller = await adminAuth(c.env, c.req, c.url, c.body, c.now);
  if (caller.role !== 'admin') fail(403, 'not_admin', 'Only an admin can do that.');
  const o = c.json(), set = o.set, after = o.after === undefined ? '' : o.after;
  if (typeof set !== 'string' || !SET.test(set) || typeof after !== 'string' || !/^([0-9a-f]{64})?$/.test(after)) fail(400, 'bad_request', 'Send a "set", and "after" from the page before.');
  const rows = (await c.env.DB.prepare('SELECT who, net, day FROM tile_samples WHERE name = ? AND who > ? ORDER BY who LIMIT ?').bind(set, after, PAGE + 1)
    .all<{ who: string, net: string, day: string }>()).results;
  const page = rows.slice(0, PAGE), bodies = await Promise.all(page.map(r => c.env.BLOBS.get(keyOf(set as string, r.who)).then(b => b?.json())));
  return json({ samples: page.map((r, i) => ({ pc: r.who.slice(0, 16), net: r.net.slice(0, 16), day: r.day, tiles: bodies[i] || [] })), next: rows.length > PAGE ? page[page.length - 1].who : null });
}

// GET /v1/tiles/samples: { sets } the tilesets that hold samples. GET /v1/tiles/samples?set=&after=: { samples, next }, a page of
// one. For the weekly workflow that merges them (src/github.ts), and only while tiles are taken at all. The relay's marks
// for a PC and a network stay here: it gets numbers instead, good for this tileset and this day's reading, which is all
// that counting the networks that agree needs.
export async function getTilesSamples(c: Ctx) {
  await tilesReader(c.env, c.req, c.now);
  if (!pagesPublished(c.env)) fail(403, 'tiles_closed', 'This relay does not take map tiles now.');
  const set = c.url.searchParams.get('set'), after = Number(c.url.searchParams.get('after') || '0');
  if (set === null) return json({ sets: (await c.env.DB.prepare('SELECT DISTINCT name FROM tile_samples ORDER BY name').all<{ name: string }>()).results.map(r => r.name) });
  if (!SET.test(set) || !int(after, 0, 1e6)) fail(400, 'bad_request', 'Give a "set", and "after" from the page before.');
  const rows = (await c.env.DB.prepare('SELECT who, day, DENSE_RANK() OVER (ORDER BY net) AS net FROM tile_samples WHERE name = ? ORDER BY who LIMIT ? OFFSET ?').bind(set, PAGE + 1, after)
    .all<{ who: string, net: number, day: string }>()).results;
  const page = rows.slice(0, PAGE), bodies = await Promise.all(page.map(r => c.env.BLOBS.get(keyOf(set, r.who)).then(b => b?.json())));
  return json({ samples: page.map((r, i) => ({ pc: 'p' + (after + i + 1), net: 'n' + r.net, day: r.day, tiles: bodies[i] || [] })), next: rows.length > PAGE ? after + PAGE : null });
}

// ---- the owner's review (the moderation page; src/mod checks who asks) ----
const REVIEWS_SET = 400, PARTS = 8, SMALLEST = 50, MARK = /^[0-9a-f]{64}$/, LOOK = 8;
// { set, after? }: the tiles kept for a tileset, 8 PCs at a time, with plain numbers in place of the PCs' and networks'
// marks. The bodies go on as they were kept (cleanTile made them), without being read here.
export async function lookAtTiles(c: Ctx) {
  const o = c.json(), set = o.set, after = o.after === undefined ? 0 : o.after;
  if (typeof set !== 'string' || !SET.test(set) || !int(after, 0, 1e6)) fail(400, 'bad_request', 'Send a "set", and "after" from the page before.');
  const rows = (await c.env.DB.prepare('SELECT who, day, DENSE_RANK() OVER (ORDER BY net) AS net FROM tile_samples WHERE name = ? ORDER BY who LIMIT ? OFFSET ?').bind(set, LOOK + 1, after)
    .all<{ who: string, net: number, day: string }>()).results;
  const page = rows.slice(0, LOOK), bodies = await Promise.all(page.map(r => c.env.BLOBS.get(keyOf(set as string, r.who)).then(b => b?.text())));
  return new Response('{"samples":[' + page.map((r, i) => JSON.stringify({ pc: (after as number) + i + 1, net: r.net, day: r.day }).slice(0, -1) + ',"tiles":' + (bodies[i] || '[]') + '}').join(',')
    + '],"next":' + (rows.length > LOOK ? (after as number) + LOOK : 'null') + '}', { headers: { 'content-type': 'application/json; charset=utf-8' } });
}
// How far apart a room's two farthest corners are: smaller ones can't be told apart by their lines.
const across = (l: number[]) => {
  const p: [number, number][] = []; let x = 0, y = 0, most = 0;
  for (let i = 0; i < l.length; i += 2) { x += l[i]; y += l[i + 1]; for (const [a, b] of p) most = Math.max(most, Math.hypot(a - x, b - y)); p.push([x, y]); }
  return most;
};
interface ReviewRow { name: string, src: string, draft: string, live: string, sum: string, saved: number, sent: number | null }
/** { set }: what was decided for a tileset. Without one: how many decisions each tileset has, and how many wait to be sent. */
export async function listReviews(c: Ctx) {
  const set = c.json().set, db = c.env.DB;
  if (set === undefined) return json({ sets: (await db.prepare('SELECT name, COUNT(*) AS decided, SUM(draft != live) AS waiting FROM tile_reviews GROUP BY name').all()).results });
  if (typeof set !== 'string' || !SET.test(set)) fail(400, 'bad_request', 'Give a "set".');
  const rows = (await db.prepare('SELECT * FROM tile_reviews WHERE name = ? ORDER BY saved DESC, src').bind(set).all<ReviewRow>()).results;
  return json({ reviews: rows.map(r => ({ src: r.src, sum: r.sum, saved: r.saved, sent: r.sent, waiting: r.draft !== r.live, out: !!r.live, ...(r.draft ? JSON.parse(r.draft) : { back: true }) })) });
}
/** { set, src, tiles, was } keeps a decision as a draft; { set, src, back: true } takes it back. Nothing leaves the relay. */
export async function saveReview(c: Ctx) {
  const o = c.json(), db = c.env.DB, set = o.set as string, src = o.src as string;
  if (typeof set !== 'string' || !SET.test(set) || typeof src !== 'string' || !MARK.test(src)) fail(400, 'bad_request', 'Send the "set" and the mark of the tile in "src".');
  let draft = '';
  if (o.back !== true) {
    if (!Array.isArray(o.tiles) || o.tiles.length > PARTS) fail(400, 'bad_request', 'Send up to ' + PARTS + ' "tiles".');
    const tiles = (o.tiles as unknown[]).map(t => cleanTile(t, true)), was = o.was === null || o.was === undefined ? null : cleanTile(o.was);
    if (tiles.includes(null) || (o.was && !was) || (!tiles.length && !was) || new Set(tiles.map(t => t!.ref)).size !== tiles.length) fail(400, 'bad_tile', 'A tile is not in the right shape.');
    if (tiles.some(t => across(t!.outline) < SMALLEST)) fail(400, 'small_tile', 'A tile is too small to be known again by its lines. Leave that part out.');
    draft = JSON.stringify({ tiles, was });
  }
  const sum = await sha256Hex(draft);
  const had = await db.prepare('SELECT live FROM tile_reviews WHERE name = ? AND src = ?').bind(set, src).first<{ live: string }>();
  if (!had && (await db.prepare('SELECT COUNT(*) AS n FROM tile_reviews WHERE name = ?').bind(set).first<{ n: number }>())!.n >= REVIEWS_SET) fail(409, 'full', 'This tileset has ' + REVIEWS_SET + ' decisions, which is the most.');
  // One taken back that never went out leaves nothing behind.
  if (!draft && !had?.live) await db.prepare('DELETE FROM tile_reviews WHERE name = ? AND src = ?').bind(set, src).run();
  else await db.prepare('INSERT INTO tile_reviews (name, src, draft, sum, saved) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (name, src) DO UPDATE SET draft = ?3, sum = ?4, saved = ?5').bind(set, src, draft, sum, c.now).run();
  return json({ ok: true, sum });
}
export interface Sending { set: string, list: [string, string][] }
export function readSending(o: Record<string, unknown>): Sending {
  const l = o.list;
  if (typeof o.set !== 'string' || !SET.test(o.set) || !Array.isArray(l) || !l.length || l.length > REVIEWS_SET || !l.every(x => Array.isArray(x) && x.length === 2 && x.every(v => typeof v === 'string' && MARK.test(v)))) {
    fail(400, 'bad_request', 'Send the "set" and, in "list", each decision with its sum.');
  }
  return { set: o.set as string, list: l as [string, string][] };
}
/** The decisions named, each only as the page showed it (its sum), are what the weekly program reads from now on. */
export async function sendReviews(c: Ctx, { set, list }: Sending) {
  const db = c.env.DB, one = db.prepare("UPDATE tile_reviews SET live = draft, sent = ?1 WHERE name = ?2 AND src = ?3 AND sum = ?4 AND draft != live");
  let sent = 0;
  for (let i = 0; i < list.length; i += 50) for (const r of await db.batch(list.slice(i, i + 50).map(([src, sum]) => one.bind(c.now, set, src, sum)))) sent += r.meta.changes;
  await db.prepare("DELETE FROM tile_reviews WHERE name = ? AND draft = '' AND live = ''").bind(set).run();
  return json({ ok: true, sent });
}
// GET /v1/tiles/reviewed: { sets } the tilesets with decisions sent on. ?set=&after=: { rooms: [{ tiles, was }], next }, the
// newest first. For the weekly workflow alone. Nothing in it says when, or from which PC's tile a review began.
export async function getTilesReviewed(c: Ctx) {
  await tilesReader(c.env, c.req, c.now);
  if (!pagesPublished(c.env)) fail(403, 'tiles_closed', 'This relay does not take map tiles now.');
  const set = c.url.searchParams.get('set'), after = Number(c.url.searchParams.get('after') || '0');
  if (set === null) return json({ sets: (await c.env.DB.prepare("SELECT DISTINCT name FROM tile_reviews WHERE live != '' ORDER BY name").all<{ name: string }>()).results.map(r => r.name) });
  if (!SET.test(set) || !int(after, 0, 1e6)) fail(400, 'bad_request', 'Give a "set", and "after" from the page before.');
  const rows = (await c.env.DB.prepare("SELECT live FROM tile_reviews WHERE name = ? AND live != '' ORDER BY sent DESC, src LIMIT ? OFFSET ?").bind(set, 51, after).all<{ live: string }>()).results;
  return new Response('{"rooms":[' + rows.slice(0, 50).map(r => r.live).join(',') + '],"next":' + (rows.length > 50 ? after + 50 : 'null') + '}', { headers: { 'content-type': 'application/json; charset=utf-8' } });
}

// Once a day: samples no newer one replaced for 180 days.
export async function expireTiles(env: Env, now: number): Promise<number> {
  const before = dayKey(now - TILES_KEEP_MS);
  let gone = 0;
  for (let round = 0; round < 10; round++) {
    const rows = (await env.DB.prepare('SELECT name, who FROM tile_samples WHERE day < ? LIMIT 500').bind(before).all<{ name: string, who: string }>()).results;
    if (!rows.length) break;
    await env.BLOBS.delete(rows.map(r => keyOf(r.name, r.who)));
    // The day again: one replaced in the meantime stays a row (its Pantheon sends the tiles again when they improve).
    await env.DB.batch(rows.map(r => env.DB.prepare('DELETE FROM tile_samples WHERE name = ? AND who = ? AND day < ?').bind(r.name, r.who, before)));
    gone += rows.length;
  }
  return gone;
}
