// A map tile's lines, without the page: read and written as the relay keeps them, cut in two, and laid over another PC's
// drawing of the same room. A tile here is { ref, name, scale, q, full, looks, missions, outline, walls, doors }: outline a closed ring of
// [x, y], walls open lines, doors [x, y, direction in degrees, width, missions], tags what the room is for (tags.js).
// Lengths are map pixels.
import { closeTag, isShape, openTag } from './tags.js';

export const SMALLEST = 50, OUTLINE_MOST = 128, DOORS_MOST = 16;
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const unpack = (v) => { const out = []; let x = 0, y = 0; for (let i = 0; i < v.length; i += 2) out.push([x += v[i], y += v[i + 1]]); return out; };
// Whole numbers, each step from the last whole point, so rounding never adds up. A point on the one before it goes.
function pack(points) {
  const out = []; let x = 0, y = 0;
  points.forEach((p, i) => { const nx = Math.round(p[0]), ny = Math.round(p[1]); if (i && nx === x && ny === y) return; out.push(nx - x, ny - y); x = nx; y = ny; });
  return out;
}
export const open = (t) => ({ ...t, outline: unpack(t.outline), walls: t.walls.map(unpack), doors: t.doors.map((d) => [...d]), tags: (t.tags || []).map(openTag) });
export const close = (t) => ({ ref: t.ref, name: t.name, scale: t.scale, q: t.q, full: t.full, looks: t.looks, missions: t.missions, outline: pack(thin(t.outline)), walls: t.walls.map(pack).filter((w) => w.length > 3),
  doors: t.doors.map((d) => [Math.round(d[0]), Math.round(d[1]), ((Math.round(d[2]) % 360) + 360) % 360, Math.max(1, Math.round(d[3])), d[4]]),
  ...(t.tags?.some((g) => g.by) ? { tags: t.tags.filter((g) => g.by).map(closeTag) } : {}) });
// The mark a decision is kept under: the lines, walls and doors as they were sent, and nothing of who sent them.
export const mark = async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([t.outline, t.walls, t.doors, t.scale]))))].map((b) => b.toString(16).padStart(2, '0')).join('');

export function box(t) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of [t.outline, ...t.walls].flat()) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}
// The greatest distance between two corners.
export function across(ring) { let most = 0; for (let i = 0; i < ring.length; i++) for (let k = i + 1; k < ring.length; k++) most = Math.max(most, far(ring[i], ring[k])); return most; }
export function inside(p, ring) {
  let yes = false;
  for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) { const a = ring[i], b = ring[k]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) yes = !yes; }
  return yes;
}
// The nearest place on a line: { far, at: [x, y], i: the point it comes after }.
export function nearest(p, line, ring) {
  let best = { far: Infinity, at: p, i: 0 };
  for (let i = 0; i < (ring ? line.length : line.length - 1); i++) {
    const a = line[i], b = line[(i + 1) % line.length], ux = b[0] - a[0], uy = b[1] - a[1], len = ux * ux + uy * uy;
    const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ux + (p[1] - a[1]) * uy) / len)) : 0, at = [a[0] + t * ux, a[1] + t * uy], d = far(p, at);
    if (d < best.far) best = { far: d, at, i };
  }
  return best;
}
// Whether an outline crosses itself: such a tile has no inside.
export function crossed(ring) {
  const n = ring.length, side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (let i = 0; i < n; i++) for (let k = i + 2; k < n; k++) {
    if (i === 0 && k === n - 1) continue;
    const a = ring[i], b = ring[i + 1], c = ring[k], d = ring[(k + 1) % n];
    if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
  }
  return false;
}
// An outline with no more points than the relay takes: those that change it least go first.
function thin(ring) {
  const out = [...ring];
  while (out.length > OUTLINE_MOST) {
    let least = Infinity, at = 0;
    out.forEach((p, i) => { const d = nearest(p, [out[(i + out.length - 1) % out.length], out[(i + 1) % out.length]], false).far; if (d < least) { least = d; at = i; } });
    out.splice(at, 1);
  }
  return out;
}

// The shape a tile's lines look like, by the rule Pantheon has for its own drawings (TileLib.Shape): a hallway is longer than
// wide and narrow; then by the ground it covers, and by its ways in. The width is that of the widest place.
export function looksLike(t) {
  const r = t.outline, b = box({ outline: r, walls: [] }), size = Math.abs(r.reduce((n, p, i) => { const z = r[(i + 1) % r.length]; return n + p[0] * z[1] - z[0] * p[1]; }, 0) / 2);
  let step = Math.max(b.w, b.h) / 40, best = { far: 0, at: [b.x + b.w / 2, b.y + b.h / 2] };
  const look = (x, y) => { const p = [x, y]; if (!inside(p, r)) return; const d = nearest(p, r, true).far; if (d > best.far) best = { far: d, at: p }; };
  for (let y = b.y + step / 2; y < b.y + b.h; y += step) for (let x = b.x + step / 2; x < b.x + b.w; x += step) look(x, y);
  for (; step > 0.2; step /= 2) { const [x, y] = best.at; for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) look(x + u * step, y + v * step); }
  const wide = 2 * best.far;
  return !wide ? '' : wide <= 28 && size >= 2.3 * wide * wide ? 'hallway' : size >= 1400 ? 'big-room' : t.doors.length > 1 ? 'small-connector' : 'little-room';
}

const turnOf = (a, b) => ((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI) % 360 + 360) % 360;
export const doorOf = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, turnOf(a, b), far(a, b), 1];
export const doorEnds = (d) => { const a = d[2] * Math.PI / 180, x = Math.cos(a) * d[3] / 2, y = Math.sin(a) * d[3] / 2; return [[d[0] - x, d[1] - y], [d[0] + x, d[1] + y]]; };

// A tile cut in two where the line from a to b runs through it, or { why } in words. The line is led on to the edges it is
// drawn towards. door: whether there is a way through at the cut, which each half then has as a door.
export function cut(t, a, b, door) {
  const long = far(a, b), ring = t.outline;
  if (long < 3) return { why: 'Draw a line right across the tile, from edge to edge.' };
  const side = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]), hits = [];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], s = side(p), e = side(q);
    if ((s >= 0) === (e >= 0)) return;
    const k = s / (s - e), at = [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
    hits.push({ i, at, t: ((at[0] - a[0]) * (b[0] - a[0]) + (at[1] - a[1]) * (b[1] - a[1])) / (long * long) });
  });
  hits.sort((x, y) => x.t - y.t);
  // Between the 1st and 2nd crossing, the 3rd and 4th and so on, the line is inside the tile.
  let best = null, most = 0;
  for (let i = 0; i + 1 < hits.length; i += 2) { const on = Math.min(1, hits[i + 1].t) - Math.max(0, hits[i].t); if (on > most) { most = on; best = [hits[i], hits[i + 1]]; } }
  if (!best || most < 0.6 * (best[1].t - best[0].t)) return { why: 'Draw a line right across the tile, from edge to edge.' };
  const [p, q] = best[0].i < best[1].i ? best : [best[1], best[0]];
  const rings = [[p.at, ...ring.slice(p.i + 1, q.i + 1), q.at], [q.at, ...ring.slice(q.i + 1), ...ring.slice(0, p.i + 1), p.at]], halves = rings.map((outline) => ({ ...t, outline, walls: [], doors: [], tags: [] }));
  const home = (at) => { const on = rings.map((r) => inside(at, r)); return on[0] !== on[1] ? (on[0] ? 0 : 1) : nearest(at, rings[0], true).far <= nearest(at, rings[1], true).far ? 0 : 1; };
  for (const w of t.walls) {
    let run = [w[0]];
    const done = () => { let len = 0; for (let i = 1; i < run.length; i++) len += far(run[i - 1], run[i]); if (len >= 2) { const m = Math.floor((run.length - 1) / 2); halves[home([(run[m][0] + run[m + 1][0]) / 2, (run[m][1] + run[m + 1][1]) / 2])].walls.push(run); } };
    for (let i = 1; i < w.length; i++) {
      const s = side(w[i - 1]), e = side(w[i]);
      if ((s >= 0) !== (e >= 0)) {
        const k = s / (s - e), at = [w[i - 1][0] + (w[i][0] - w[i - 1][0]) * k, w[i - 1][1] + (w[i][1] - w[i - 1][1]) * k];
        if (nearest(at, [p.at, q.at], false).far < 0.01) { run.push(at); done(); run = [at]; }
      }
      run.push(w[i]);
    }
    done();
  }
  for (const d of t.doors) {
    const at = [d[0], d[1]];
    if (nearest(at, [p.at, q.at], false).far < 4) { if (!door) halves.forEach((x) => x.doors.push([...d])); } else { const n = rings.map((r) => nearest(at, r, true).far); halves[Math.abs(n[0] - n[1]) < 0.01 ? home(at) : n[0] < n[1] ? 0 : 1].doors.push([...d]); }
  }
  // A tag with a place goes with it. One without stays on both, for the owner to take away where it doesn't belong.
  // The whole tile's shape (a hallway) says nothing of its halves.
  for (const g of (t.tags || []).filter((x) => !isShape(x))) (g.at ? [halves[home(g.at)]] : halves).forEach((x) => x.tags.push({ ...g }));
  if (door) halves.forEach((x) => x.doors.push(doorOf(p.at, q.at)));
  return { halves };
}

// ---- the same room from two PCs ----
// Only to put them side by side on the page: what is merged is decided by the weekly program's own matcher, not by this.
const N = 48;
function sampled(ring) {
  let all = 0; const steps = ring.map((p, i) => { const d = far(p, ring[(i + 1) % ring.length]); all += d; return d; }), out = [];
  for (let k = 0, i = 0, at = 0; k < N; k++) { const want = all * k / N; while (i < ring.length - 1 && at + steps[i] < want) at += steps[i++]; const a = ring[i], b = ring[(i + 1) % ring.length], f = steps[i] ? (want - at) / steps[i] : 0; out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]); }
  return out;
}
export function shapeOf(t) {
  let area = 0, x = 0, y = 0; const r = t.outline;
  r.forEach((a, i) => { const b = r[(i + 1) % r.length], c = a[0] * b[1] - b[0] * a[1]; area += c; x += (a[0] + b[0]) * c; y += (a[1] + b[1]) * c; });
  const b = box(t), mid = Math.abs(area) < 1 ? [b.x + b.w / 2, b.y + b.h / 2] : [x / (3 * area), y / (3 * area)];
  return { points: sampled(r).map((p) => [p[0] - mid[0], p[1] - mid[1]]), mid, area: Math.abs(area / 2), across: across(r), scale: t.scale };
}
// How shape b lies on shape a: { off (0: exactly; of the room's size), move(point of b) }, or null when they can't be one room.
export function lay(a, b) {
  const k = a.scale && b.scale ? a.scale / b.scale : 1, wide = b.across * k / a.across, area = b.area * k * k / Math.max(1, a.area);
  if (wide < 0.88 || wide > 1.14 || area < 0.75 || area > 1.33) return null;
  const pts = b.points.map((p) => [p[0] * k, p[1] * k]), other = a.points;
  const off = (turn, dx, dy) => {
    const c = Math.cos(turn), s = Math.sin(turn), least = new Float64Array(N).fill(Infinity); let sum = 0;
    for (const p of pts) { const x = p[0] * c - p[1] * s + dx, y = p[0] * s + p[1] * c + dy; let m = Infinity; for (let i = 0; i < N; i++) { const u = other[i][0] - x, v = other[i][1] - y, d = u * u + v * v; if (d < m) m = d; if (d < least[i]) least[i] = d; } sum += Math.sqrt(m); }
    for (const d of least) sum += Math.sqrt(d);
    return sum / (2 * N * a.across);
  };
  let best = { off: Infinity, turn: 0, dx: 0, dy: 0 };
  for (let i = 0; i < 72; i++) { const turn = i * Math.PI / 36, o = off(turn, 0, 0); if (o < best.off) best = { off: o, turn, dx: 0, dy: 0 }; }
  if (best.off > 0.08) return null;
  for (let step = 1; step > 0.1; step /= 2) for (let again = 0; again < 4; again++) {
    const was = best.off, m = a.across * 0.02 * step, r = 0.05 * step;
    for (const [t, x, y] of [[r, 0, 0], [-r, 0, 0], [0, m, 0], [0, -m, 0], [0, 0, m], [0, 0, -m]]) { const o = off(best.turn + t, best.dx + x, best.dy + y); if (o < best.off) best = { off: o, turn: best.turn + t, dx: best.dx + x, dy: best.dy + y }; }
    if (best.off === was) break;
  }
  const c = Math.cos(best.turn) * k, s = Math.sin(best.turn) * k;
  return { off: best.off, move: (p) => { const x = p[0] - b.mid[0], y = p[1] - b.mid[1]; return [x * c - y * s + best.dx + a.mid[0], x * s + y * c + best.dy + a.mid[1]]; } };
}
export const SAME = 0.022;
export const moved = (t, f) => ({ ...t, outline: t.outline.map(f.move), walls: t.walls.map((w) => w.map(f.move)), doors: t.doors.map((d) => { const [a, b] = doorEnds(d).map(f.move); return [...doorOf(a, b).slice(0, 4), d[4]]; }) });

// Rooms out of the PCs' tiles: [{ versions: [{ tile (opened), mark, pc, net, day, shape, fit }] }]. pause() is called between
// comparisons, so that the page stays usable; it answers false to stop.
export async function rooms(samples, pause) {
  const out = [], marks = new Map();
  for (const s of samples) for (const raw of s.tiles) {
    if (!await pause()) return null;
    const m = await mark(raw), v = { mark: m, pc: s.pc, net: s.net, day: s.day, tile: open(raw) }, twin = marks.get(m);
    if (twin) { twin.room.versions.push({ ...v, shape: twin.v.shape, fit: twin.v.fit }); continue; }
    v.shape = shapeOf(v.tile);
    let best = null;
    for (const r of out) { const f = lay(r.versions[0].shape, v.shape); if (f && f.off <= SAME && (!best || f.off < best.f.off)) best = { r, f }; }
    v.fit = best ? best.f : null;
    const room = best ? best.r : { versions: [] };
    if (!best) out.push(room);
    room.versions.push(v); marks.set(m, { room, v });
  }
  return out;
}
