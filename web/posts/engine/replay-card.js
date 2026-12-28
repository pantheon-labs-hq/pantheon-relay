// A mission's map replay small enough for a post (2026-12-27, the owner: "the map replay needs to be available to post on
// the social feed"). One record of at most SIZE_MAX characters:
//   { k: 'replay', v: 1, name, type (words, cleaned), at (the start, ms, whole minutes), s (seconds long),
//     w, h (the map's size in cells), floor, walls (two masks of 1 bit a cell: PantheonReplayCard.bits),
//     path: [pieces: x, y (half cells) and seconds, each the difference to the one before], doors: [[x, y, turn, long, state]],
//     events: [[type key, second, x, y]] }
// It carries no picture, so a post can't bring a photo in; the reader draws the masks in Pantheon's own colours. Nothing of
// squad mates or their companions goes in, nor any id. slim() leaves name, type, at and s: a card without its replay.
// clean() is for a record from another player: every list has a limit, only whole numbers in range, only event types from
// PantheonTrailMap's own list, words cleaned; anything else is left out, or the answer is null.
// No page and no network here: the posts page on the web carries this file too. Needs trail-map.js.
(function (global) {
  'use strict';

  const SIZE_MAX = 16000, SIDES = [500, 440, 380, 320, 270, 220], LONGEST = 6 * 3600, DOORS_MAX = 80, EVENTS_MAX = 60, PIECES_MAX = 60, POINTS_MAX = 3000;
  const SIGNS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', VALUE = {};
  for (let i = 0; i < 64; i++) VALUE[SIGNS[i]] = i;
  const whole = (v, from, to) => Number.isInteger(v) && v >= from && v <= to;
  const words = (v, n) => (typeof v === 'string' ? v.slice(0, 400).replace(/[^\p{L}\p{N} .,'\u2019()\-:/&+]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n).trim() : '');

  // Whole numbers of 0 and more as text: five bits a sign, the lowest first, 32 added while more follow.
  function pack(list) {
    let s = '';
    for (let v of list) { while (v > 31) { s += SIGNS[32 + (v % 32)]; v = Math.floor(v / 32); } s += SIGNS[v]; }
    return s;
  }
  // The numbers of such a text, or null when it isn't one or has more than most of them.
  function unpack(text, most) {
    const out = []; let v = 0, by = 1;
    for (let i = 0; i < text.length; i++) {
      const d = VALUE[text[i]]; if (d === undefined) return null;
      if (d > 31) { v += (d - 32) * by; by *= 32; if (by > 1e9) return null; continue; }
      out.push(v + d * by); v = 0; by = 1; if (out.length > most) return null;
    }
    return by === 1 ? out : null;
  }
  const zig = v => (v < 0 ? -2 * v - 1 : 2 * v), zag = v => (v % 2 ? -(v + 1) / 2 : v / 2);

  // A mask (one byte a cell, 0 or 1) as text: the cells that differ from the one above, as lengths of equal runs.
  function runs(mask, w, h) {
    const list = []; let same = 0, n = 0;
    for (let i = 0; i < w * h; i++) { const d = mask[i] ^ (i < w ? 0 : mask[i - w]); if (d === same) n++; else { list.push(n); same = d; n = 1; } }
    if (same) list.push(n);
    return pack(list);
  }
  function bits(text, w, h) {
    const list = typeof text === 'string' && text.length <= SIZE_MAX ? unpack(text, SIZE_MAX) : null; if (!list) return null;
    const mask = new Uint8Array(w * h); let at = 0, d = 0;
    for (const n of list) { if (at + n > w * h) return null; if (d) mask.fill(1, at, at + n); at += n; d ^= 1; }
    for (let i = w; i < w * h; i++) mask[i] ^= mask[i - w];
    return mask;
  }

  // The map's picture (rgba bytes, W by H) as masks of w by h cells: walls where a cell holds part of a bright line, floor
  // where most of it is filled.
  function masksOf(rgba, W, H, w, h) {
    const walls = new Uint8Array(w * h), floor = new Uint8Array(w * h), fill = new Uint32Array(w * h), all = new Uint32Array(w * h);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, k = Math.min(h - 1, Math.floor(y * h / H)) * w + Math.min(w - 1, Math.floor(x * w / W)), v = rgba[i] + rgba[i + 1] + rgba[i + 2];
      all[k]++; if (v > 330) walls[k] = 1; if (v > 100) fill[k]++;
    }
    for (let k = 0; k < w * h; k++) floor[k] = 2 * fill[k] > all[k] ? 1 : 0;
    return { walls, floor };
  }

  // The path's pieces in half cells and whole seconds from the start. A point goes when the way between its neighbours
  // passes it at that time within far half cells.
  function piecesOf(path, scale, from, far) {
    const out = [];
    path.panels.forEach(p => p.pieces.forEach((q, i) => {
      const t = (p.times || [])[i], l = (p.left || [])[i], pts = []; if (!t || !l) return;
      for (let j = 0; j < t.length; j++) {
        if (t[j] === null) continue;
        const x = Math.round(q[2 * j] * scale * 2), y = Math.round(q[2 * j + 1] * scale * 2), a = Math.max(0, Math.round((t[j] - from) / 1000)), b = l[j] === null ? a : Math.max(a, Math.round((l[j] - from) / 1000));
        pts.push([x, y, a]); if (b > a) pts.push([x, y, b]);
      }
      const keep = new Array(pts.length).fill(false), todo = [[0, pts.length - 1]]; if (pts.length < 2) return; keep[0] = keep[pts.length - 1] = true;
      while (todo.length) {
        const [a, b] = todo.pop(); let worst = far, at = -1; const A = pts[a], B = pts[b];
        for (let j = a + 1; j < b; j++) { const f = B[2] > A[2] ? (pts[j][2] - A[2]) / (B[2] - A[2]) : 0, d = Math.hypot(pts[j][0] - A[0] - (B[0] - A[0]) * f, pts[j][1] - A[1] - (B[1] - A[1]) * f); if (d > worst) { worst = d; at = j; } }
        if (at > 0) { keep[at] = true; todo.push([a, at], [at, b]); }
      }
      out.push(pts.filter((v, j) => keep[j]));
    }));
    return out.sort((a, b) => a[0][2] - b[0][2]).slice(0, PIECES_MAX);
  }
  const packPiece = pts => { let x = 0, y = 0, t = 0; const list = []; for (const p of pts) { list.push(zig(p[0] - x), zig(p[1] - y), Math.max(0, p[2] - t)); x = p[0]; y = p[1]; t = p[2]; } return pack(list); };
  // Such a text as a list of [x, y, second], or null when it leaves the map or the mission.
  function piece(text, w, h, s) {
    const list = unpack(text, 3 * POINTS_MAX); if (!list || list.length < 6 || list.length % 3) return null;
    let x = 0, y = 0, t = 0; const out = [];
    for (let i = 0; i < list.length; i += 3) { x += zag(list[i]); y += zag(list[i + 1]); t += list[i + 2]; if (!whole(x, 0, 2 * w) || !whole(y, 0, 2 * h) || !whole(t, 0, s)) return null; out.push([x, y, t]); }
    return out;
  }

  // An event that is the player's own or the mission's: nothing of a squad mate or of a companion that may be theirs.
  const own = e => e.who !== 'mate' && !/^(mate|down$|revived$|companion-)/.test(e.type.key) && !/squad mate/i.test(e.text) && (e.kind !== 'down' && e.kind !== 'revived' || e.who === 'you' || (e.who === 'companion' && e.owner === 'you'));

  // The record of a kept mission, or null when its map has no times. row: its row (startedAt, name, events), path:
  // PantheonTrailMap.parse of its path, picture: { data (rgba), width, height } of its map, said: { name, type } as words.
  function make(row, path, picture, said) {
    const T = global.PantheonTrailMap; if (!row || !path || !picture || !(picture.width > 0 && picture.height > 0)) return null;
    const told = T.eventsOf(path, row, ''), run = T.playback(path, told); if (!run) return null;
    const s = Math.min(LONGEST, Math.ceil((run.to - run.from) / 1000));
    for (const side of SIDES) {
      const scale = Math.min(1, side / Math.max(path.w, path.h)), w = Math.max(1, Math.round(path.w * scale)), h = Math.max(1, Math.round(path.h * scale));
      const m = masksOf(picture.data, picture.width, picture.height, w, h), card = { k: 'replay', v: 1, name: words((said && said.name) || row.name, 60) || 'A mission', type: words(said && said.type, 40), at: Math.floor(Number(row.startedAt) / 60000) * 60000, s, w, h, floor: runs(m.floor, w, h), walls: runs(m.walls, w, h) };
      const inMap = v => Math.max(0, v), at = (x, y) => [Math.min(2 * w, inMap(Math.round(x * scale * 2))), Math.min(2 * h, inMap(Math.round(y * scale * 2)))];
      const doors = [].concat(...path.panels.map(p => (p.doors || []).map(d => at(d.x, d.y).concat([((Math.round(d.turn * 180 / Math.PI) % 180) + 180) % 180, Math.max(1, Math.min(200, Math.round(d.long * scale * 2))), d.state])))).slice(0, DOORS_MAX);
      const events = told.placed.filter(own).slice(0, EVENTS_MAX).map(e => [e.type.key, Math.max(0, Math.min(s, Math.round((run.whenOf(e) - run.from) / 1000)))].concat(at(e.x, e.y)));
      for (const far of [1.5, 2.5, 4]) {
        card.path = piecesOf(path, scale, run.from, far).map(q => q.map(p => [Math.min(2 * w, inMap(p[0])), Math.min(2 * h, inMap(p[1])), Math.min(s, p[2])])).map(packPiece); card.doors = doors; card.events = events;
        if (JSON.stringify(card).length <= SIZE_MAX) return clean(card);
      }
    }
    return null;
  }

  const slim = card => { const c = clean(card); return c && { k: 'replay', v: 1, name: c.name, type: c.type, at: c.at, s: c.s }; };
  const full = card => !!(card && card.path);
  // The record as this version knows it, or null. A record whose replay is broken keeps its name: the card without it.
  function clean(card) {
    if (!card || typeof card !== 'object' || card.k !== 'replay' || card.v !== 1) return null;
    const name = words(card.name, 60); if (!name || !whole(card.at, 1356998400000, 4102444800000) || !whole(card.s, 1, LONGEST)) return null;
    const out = { k: 'replay', v: 1, name, type: words(card.type, 40), at: card.at, s: card.s }, small = Object.assign({}, out);
    if (!whole(card.w, 1, 500) || !whole(card.h, 1, 500) || !Array.isArray(card.path) || !card.path.length || card.path.length > PIECES_MAX || !card.path.every(q => typeof q === 'string' && q.length <= SIZE_MAX)) return small;
    const { w, h, s } = card; let points = 0;
    for (const q of card.path) { const p = piece(q, w, h, s); if (!p) return small; points += p.length; if (points > POINTS_MAX) return small; }
    if (!bits(card.floor, w, h) || !bits(card.walls, w, h)) return small;
    const types = global.PantheonTrailMap.typeKeys(), list = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
    Object.assign(out, { w, h, floor: card.floor, walls: card.walls, path: card.path.slice(),
      doors: list(card.doors, DOORS_MAX).filter(d => Array.isArray(d) && d.length === 5 && whole(d[0], 0, 2 * w) && whole(d[1], 0, 2 * h) && whole(d[2], 0, 179) && whole(d[3], 1, 200) && whole(d[4], 0, 2)).map(d => d.slice()),
      events: list(card.events, EVENTS_MAX).filter(e => Array.isArray(e) && e.length === 4 && types.includes(e[0]) && !/^(mate|companion-)/.test(e[0]) && whole(e[1], 0, s) && whole(e[2], 0, 2 * w) && whole(e[3], 0, 2 * h)).map(e => e.slice()) });
    return JSON.stringify(out).length <= SIZE_MAX ? out : small;
  }

  // A cleaned record with its replay, as PantheonTrailMap draws and plays it: { path, told, run }, in half cells.
  function open(card) {
    const T = global.PantheonTrailMap, w = 2 * card.w, h = 2 * card.h, pts = card.path.map(q => piece(q, card.w, card.h, card.s)), first = pts[0][0], last = pts.reduce((a, q) => (q[q.length - 1][2] >= a[2] ? q[q.length - 1] : a), first);
    const ms = q => q.map(p => p[2] * 1000), panel = { x: 0, y: 0, w, h, pieces: pts.map(q => [].concat(...q.map(p => [p[0], p[1]]))), joins: [], times: pts.map(ms), left: pts.map(ms), start: [first[0], first[1]], end: [last[0], last[1]],
      doors: card.doors.map(d => ({ x: d[0], y: d[1], turn: d[2] * Math.PI / 180, long: d[3], state: d[4] })) };
    const path = { w, h, line: Math.max(3, Math.max(w, h) / 250), dot: Math.max(6, Math.max(w, h) / 110), clock: 0, panels: [panel] };
    const told = { placed: card.events.map((e, i) => { const type = T.typeByKey(e[0]); return { n: i + 1, at: e[1] * 1000, kind: 'other', text: type.name, type, panel: 0, x: e[2], y: e[3] }; }), rest: [] }; T.lasting(told.placed); T.zones(path, told.placed);
    return { path, told, run: T.playback(path, told) };
  }

  const api = { SIZE_MAX, make, clean, slim, full, open, bits, runs, pack, unpack, masksOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PantheonReplayCard = api;
})(typeof window !== 'undefined' ? window : globalThis);
