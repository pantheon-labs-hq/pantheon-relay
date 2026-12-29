// The last mission's map, big (plan 55; 2026-12-21, the owner: "I want a map printout available of the last mission
// with a toggle for traversal trail"). The helper keeps, for each of the newest missions, the map alone as a picture
// and the path as points in that picture's pixels (PantheonTrail.cs TrailMission.MapLayer). This reads the path and
// draws it on a canvas, so the page shows each level's panel with or without the trail, and saves either as a PNG.
// Pure: no file or network access; draw() only calls the 2D context it is given.
// This file runs in chakra.dll too: no `??`, no `?.`, no `{ ...object }`, no bare `globalThis`.
(function (global) {
  'use strict';

  const LINE = 'rgb(255,190,60)', EDGE = 'rgb(18,20,24)', START = 'rgb(70,210,110)', END = 'rgb(235,70,70)';
  const MAX_SIDE = 4096, MAX_POINTS = 200000, MAX_DOORS = 500, MAX_JUMPS = 500;
  const BEACON = 'rgb(90,230,130)', JUMP = 'rgb(200,210,225)', BLINK = 'rgb(130,215,255)';
  const num = v => (typeof v === 'number' && isFinite(v) ? v : NaN);
  const point = p => (Array.isArray(p) && p.length === 2 && isFinite(num(p[0])) && isFinite(num(p[1])) ? [p[0], p[1]] : null);

  // The path's JSON text (or the object) -> { w, h, line, dot, panels: [{ x, y, w, h, pieces: [[x, y, ...]], start, end }] },
  // or null when it is not one. Anything odd is left out: a piece with a bad number, an odd count or under 2 points,
  // a panel outside the picture; at most MAX_POINTS points in all.
  function parse(text) {
    let o = text;
    if (typeof text === 'string') { try { o = JSON.parse(text); } catch (e) { return null; } }
    if (!o || typeof o !== 'object') return null;
    const w = num(o.w), h = num(o.h);
    if (!(w >= 1 && h >= 1 && w <= MAX_SIDE && h <= MAX_SIDE) || !Array.isArray(o.panels)) return null;
    const line = num(o.line) > 0 && num(o.line) <= 64 ? o.line : 3, dot = num(o.dot) > 0 && num(o.dot) <= 64 ? o.dot : 4;
    const panels = [];
    let left = MAX_POINTS;
    for (const p of o.panels) {
      if (!p || typeof p !== 'object') continue;
      const x = num(p.x), y = num(p.y), pw = num(p.w), ph = num(p.h);
      if (!(x >= 0 && y >= 0 && pw >= 1 && ph >= 1 && x < w && y < h)) continue;
      const pieces = [];
      for (const q of Array.isArray(p.pieces) ? p.pieces : []) {
        if (!Array.isArray(q) || q.length < 4 || q.length % 2 || q.length / 2 > left || !q.every(v => isFinite(num(v)))) continue;
        pieces.push(q.slice()); left -= q.length / 2;
      }
      // (2026-12-25) The joins: where the map was not seen for a moment, the end of one piece to the start of the next.
      const joins = [];
      for (const q of Array.isArray(p.joins) ? p.joins : []) {
        if (!Array.isArray(q) || q.length !== 4 || left < 2 || !q.every(v => isFinite(num(v)))) continue;
        joins.push(q.slice()); left -= 2;
      }
      const panel = { x, y, w: Math.min(pw, w - x), h: Math.min(ph, h - y), pieces, joins, start: point(p.start), end: point(p.end) };
      // (plan 56b) Where the panel sits in its level's map, for the names on hover (pointAt); left out when odd.
      if (isFinite(num(p.mx)) && isFinite(num(p.my))) { panel.mx = p.mx; panel.my = p.my; }
      if (Number.isInteger(p.page) && p.page >= 0) panel.page = p.page;
      // (2026-12-25) The doors between tiles: { x, y, turn (the door line's direction, radians), long, state (0 not passed,
      // 1 came very close, 2 passed) }. Only the whole map (PantheonTrailWide.cs) has them; none is an empty list there.
      if (Array.isArray(p.doors)) panel.doors = p.doors.filter(q => Array.isArray(q) && q.length === 5 && q.every(v => isFinite(num(v))) && q[3] > 0 && q[3] <= 400 && [0, 1, 2].includes(q[4]))
        .slice(0, MAX_DOORS).map(q => ({ x: q[0], y: q[1], turn: q[2] * Math.PI / 180, long: q[3], state: q[4] }));
      // (2026-12-23) The page's start (ms): its kept level map's name since then (its place before).
      if (Number.isInteger(p.pageMs) && p.pageMs > 0) panel.pageMs = p.pageMs;
      // (2026-12-25) When each point was reached (times) and last seen at (left): ms, a list a piece as pieces, null where
      // not known. Left out unless both fit the pieces as they came.
      const given = Array.isArray(p.pieces) ? p.pieces : [];
      const fits = all => Array.isArray(all) && all.length === given.length && given.length === pieces.length && all.every((t, i) => Array.isArray(t) && t.length === pieces[i].length / 2);
      const inMs = all => all.map(t => t.map(s => (isFinite(num(s)) ? panel.pageMs + s * 1000 : null)));
      if (panel.pageMs && fits(p.times) && fits(p.left)) { panel.times = inMs(p.times); panel.left = inMs(p.left); }
      // (2026-12-25) Which points two sources agree on (1) or only one vouches for (0), a list a piece as pieces.
      if (fits(p.checked)) panel.checked = p.checked.map(t => t.map(v => v === 1));
      // Jumps: { x0, y0, x1, y1, beacon (the Zariman's teleport beacon), blink (a warframe's teleport or portal; else unnamed), from, to (ms) }: moved, never walked.
      if (Array.isArray(p.jumps)) panel.jumps = p.jumps.filter(q => Array.isArray(q) && q.length === 7 && q.every(v => isFinite(num(v)))).slice(0, MAX_JUMPS)
        .map(q => ({ x0: q[0], y0: q[1], x1: q[2], y1: q[3], beacon: q[4] === 1, blink: q[4] === 2, from: panel.pageMs + q[5] * 1000, to: panel.pageMs + q[6] * 1000 }));
      if (Math.abs(num(p.fixed)) <= 180) panel.fixed = p.fixed;
      // (2026-12-28) Where a place of the game's log (x, z in metres) lies on this panel: a x + b z + c, d x + e z + f. Only
      // when the log's places and the path agree far better than chance (TrailWide.CheckLog).
      if (Array.isArray(p.at) && p.at.length === 6 && p.at.every(v => isFinite(num(v)))) panel.at = p.at.slice();
      panels.push(panel);
    }
    if (!panels.length) return null;
    const out = { w, h, line, dot, panels };
    if (num(o.k) > 0 && num(o.k) <= 64) out.k = o.k;
    // (2026-12-27) The rooms drawn with a finished tile of the library, and those of them the mission showed only in part.
    if (Number.isInteger(o.finished) && o.finished > 0 && o.finished < 1000) { out.finished = o.finished; out.parts = Number.isInteger(o.parts) && o.parts > 0 ? Math.min(o.parts, o.finished) : 0; }
    if (o.north === true) out.north = true;   // the way the player first went points up
    // (the owner: "accounting for proper delays in EE log reading") What the log's times lack to be the path's (ms).
    out.clock = Math.abs(num(o.clock)) <= 5000 ? o.clock : 0;
    return out;
  }

  // (2026-12-25, the owner: "an option to change the movement line to be a color gradient to indicate direct of time and
  // movement") The path's colours from its start (0) to its end (1): violet, rose, orange, yellow, each lighter than the
  // one before, so the order reads without telling the hues apart.
  const RAMP = [[118, 92, 236], [206, 74, 170], [246, 126, 72], [250, 226, 84]];
  function colourAt(t) {
    const v = Math.min(1, Math.max(0, num(t) || 0)) * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(v)), f = v - i;
    return 'rgb(' + RAMP[i].map((c, k) => Math.round(c + (RAMP[i + 1][k] - c) * f)).join(',') + ')';
  }
  // (2026-12-25, asked: a switch between the start's direction up and a fixed one) The path with each panel turned by its
  // own `fixed` (degrees), at which its biggest tile stands the same in every mission: { path, cut: a panel each, { x, y, w,
  // h (its part of the kept picture), turn (radians) } }. The picture is turned the same way about each panel's middle.
  function turned(path) {
    let left = 0; const cut = [];
    const panels = path.panels.map(p => {
      const t = (p.fixed || 0) * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), w = Math.ceil(Math.abs(p.w * c) + Math.abs(p.h * s) - 1e-6), h = Math.ceil(Math.abs(p.w * s) + Math.abs(p.h * c) - 1e-6), x = left;
      cut.push({ x: p.x, y: p.y, w: p.w, h: p.h, turn: t }); left += w + 12;
      const at = (u, v) => { const dx = u - p.x - p.w / 2, dy = v - p.y - p.h / 2; return [x + w / 2 + c * dx - s * dy, h / 2 + s * dx + c * dy]; };
      const all = q => { const o = []; for (let i = 0; i + 1 < q.length; i += 2) o.push(...at(q[i], q[i + 1])); return o; };
      const o = Object.assign({}, p, { x, y: 0, w, h, pieces: p.pieces.map(all), joins: p.joins.map(all), start: p.start && at(...p.start), end: p.end && at(...p.end) });
      if (p.doors) o.doors = p.doors.map(d => { const m = at(d.x, d.y); return Object.assign({}, d, { x: m[0], y: m[1], turn: d.turn + t }); });
      if (p.at) { const z = at(p.at[2], p.at[5]), u = at(p.at[2] + p.at[0], p.at[5] + p.at[3]), v = at(p.at[2] + p.at[1], p.at[5] + p.at[4]); o.at = [u[0] - z[0], v[0] - z[0], z[0], u[1] - z[1], v[1] - z[1], z[1]]; }
      if (p.jumps) o.jumps = p.jumps.map(j => { const a = at(j.x0, j.y0), b = at(j.x1, j.y1); return Object.assign({}, j, { x0: a[0], y0: a[1], x1: b[0], y1: b[1] }); });
      delete o.mx; delete o.my; return o;   // (the names on hover know only the kept way round)
    });
    return { path: Object.assign({}, path, { w: Math.max(1, left - 12), h: Math.max(...panels.map(p => p.h)), panels }), cut };
  }
  // The part of the way (0 to 1, by points) two sources agree on; null when the map does not say (saved before that).
  function finishedWords(path) {
    if (!path.finished) return '';
    return PantheonFormat.plural(path.finished, 'room') + (path.finished === 1 ? ' is' : ' are') + ' drawn with finished tiles from your library' + (path.parts ? ', ' + path.parts + ' of them seen only in part this time' : '') + '. ';
  }
  function checkedPart(path) {
    let all = 0, sure = 0;
    for (const p of path.panels) for (const t of p.checked || []) { all += t.length; sure += t.filter(Boolean).length; }
    return all ? sure / all : null;
  }
  // The stretches of a panel only one source vouches for, as lists of points like the pieces.
  function uncheckedOf(panel) {
    const out = [];
    (panel.checked || []).forEach((t, i) => {
      const q = panel.pieces[i]; let run = null;
      for (let j = 0; j + 1 < t.length; j++) {
        if (t[j] && t[j + 1]) { run = null; continue; }
        if (!run) { run = [q[2 * j], q[2 * j + 1]]; out.push(run); }
        run.push(q[2 * j + 2], q[2 * j + 3]);
      }
    });
    return out;
  }
  // A jump: a numbered ring where the player went in and the same one where they came out, no line between. A warframe's
  // teleport or portal (blink; there can be many): a line of dots from the one place to the other with a small ring there.
  function drawJumps(ctx, path, panel, dx, dy) {
    const ox = (dx || 0) - panel.x, oy = (dy || 0) - panel.y, r = Math.max(7, path.dot * 1.6);
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = 'bold ' + Math.round(r * 1.3) + 'px sans-serif';
    let n = 0;
    (panel.jumps || []).forEach(q => {
      if (q.blink) {
        const far = Math.hypot(q.x1 - q.x0, q.y1 - q.y0), small = Math.max(3, path.line), gap = Math.max(4, path.line * 2.2), dots = Math.min(200, Math.floor((far - small) / gap));
        ctx.fillStyle = BLINK; for (let k = 1; k <= dots; k++) { const f = k * gap / far; ctx.beginPath(); ctx.arc(q.x0 + (q.x1 - q.x0) * f + ox, q.y0 + (q.y1 - q.y0) * f + oy, Math.max(1, path.line * 0.4), 0, 2 * Math.PI); ctx.fill(); }
        ctx.beginPath(); ctx.arc(q.x1 + ox, q.y1 + oy, small, 0, 2 * Math.PI); ctx.fillStyle = EDGE; ctx.fill(); ctx.lineWidth = Math.max(1.5, path.line * 0.6); ctx.strokeStyle = BLINK; ctx.stroke();
        return;
      }
      n++;
      for (const [x, y] of [[q.x0, q.y0], [q.x1, q.y1]]) {
        ctx.beginPath(); ctx.arc(x + ox, y + oy, r, 0, 2 * Math.PI); ctx.fillStyle = EDGE; ctx.fill();
        ctx.lineWidth = Math.max(1.5, path.line * 0.8); ctx.strokeStyle = q.beacon ? BEACON : JUMP; ctx.stroke();
        ctx.fillStyle = q.beacon ? BEACON : JUMP; ctx.fillText(String(n), x + ox, y + oy);
      }
    });
    ctx.restore();
  }
  const pieceLength = q => { let s = 0; for (let i = 2; i + 1 < q.length; i += 2) s += Math.hypot(q[i] - q[i - 2], q[i + 1] - q[i - 1]); return s; };
  // Where each piece begins and ends on the whole mission's way (0 to 1, by the distance walked, the levels in order):
  // one list a panel, of [from, to].
  function wayOf(path) {
    const lengths = path.panels.map(p => p.pieces.map(pieceLength));
    let all = 0, done = 0;
    for (const l of lengths) for (const v of l) all += v;
    return lengths.map(l => l.map(v => { const from = all > 0 ? done / all : 0; done += v; return [from, all > 0 ? done / all : 0]; }));
  }
  const STEPS = 48;   // the colours along the way: a stroke each, so a long path stays quick to draw

  // Draws one panel's trail on ctx (a CanvasRenderingContext2D, or anything with its methods): its joins dashed, its
  // pieces as amber lines over a dark edge, a green dot where it starts and a red one where it ends. dx, dy: where the panel's own top left is
  // on ctx (0, 0 for a canvas of the panel alone; the panel's x, y for the whole picture).
  // way: this panel's list from wayOf, for the path in the colours of its order (colourAt) instead of amber.
  function drawPanel(ctx, path, panel, dx, dy, way) {
    const ox = (dx || 0) - panel.x, oy = (dy || 0) - panel.y;
    ctx.save();
    const trace = (list, colour, width) => {
      ctx.strokeStyle = colour; ctx.lineWidth = width;
      for (const q of list) {
        ctx.beginPath();
        ctx.moveTo(q[0] + ox, q[1] + oy);
        for (let i = 2; i + 1 < q.length; i += 2) ctx.lineTo(q[i] + ox, q[i + 1] + oy);
        ctx.stroke();
      }
    };
    ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
    if (panel.joins.length) {
      const thin = Math.max(1, path.line * 0.6);
      ctx.setLineDash([3 * thin, 3 * thin]);
      if (!way) trace(panel.joins, LINE, thin);
      // A join has the colour of the piece it leads to, or of the one it leaves; one between two places seen only once
      // (no piece of their own) goes on with the join before it.
      else {
        const same = (x, y, u, v) => Math.abs(x - u) < 0.2 && Math.abs(y - v) < 0.2;
        let t = way.length ? way[0][0] : 0;
        for (const q of panel.joins) {
          const to = panel.pieces.findIndex(p => same(p[0], p[1], q[2], q[3])), from = panel.pieces.findIndex(p => same(p[p.length - 2], p[p.length - 1], q[0], q[1]));
          if (to >= 0) t = way[to][0]; else if (from >= 0) t = way[from][1];
          trace([q], colourAt(t), thin);
        }
      }
      ctx.setLineDash([]);
    }
    ctx.lineCap = 'round';
    trace(panel.pieces, EDGE, path.line + 2); if (!way) trace(panel.pieces, LINE, path.line);
    else panel.pieces.forEach((q, i) => {
      const from = way[i][0], part = way[i][1] - from, len = pieceLength(q);
      let run = [q[0], q[1]], at = 0, step = Math.floor(from * STEPS + 1e-9);
      for (let j = 2; j + 1 < q.length; j += 2) {
        const ax = q[j - 2], ay = q[j - 1], d = Math.hypot(q[j] - ax, q[j + 1] - ay);
        // A stretch that crosses into the next colours is cut where each begins.
        while (part > 0 && step + 1 < STEPS) {
          const cut = ((step + 1) / STEPS - from) * len / part - at;
          if (!(cut < d - 1e-6)) break;
          const x = ax + (q[j] - ax) * cut / d, y = ay + (q[j + 1] - ay) * cut / d;
          run.push(x, y); trace([run], colourAt((step + 0.5) / STEPS), path.line); run = [x, y]; step++;
        }
        run.push(q[j], q[j + 1]); at += d;
      }
      if (run.length >= 4) trace([run], colourAt((step + 0.5) / STEPS), path.line);
    });
    // Cut into short strokes where only one source vouches for the place.
    const unsure = uncheckedOf(panel);
    if (unsure.length) { ctx.lineCap = 'butt'; ctx.setLineDash([path.line * 1.5, path.line * 2.5]); trace(unsure, EDGE, path.line + 1); ctx.setLineDash([]); }
    const dots = [[panel.start, START], [panel.end, END]];
    for (let i = 0; i < dots.length; i++) {
      const p = dots[i][0];
      if (!p) continue;
      ctx.fillStyle = dots[i][1]; ctx.beginPath(); ctx.arc(p[0] + ox, p[1] + oy, path.dot, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // (2026-12-25, the owner: "I also want the map viewer to indicate where spawn is and extraction is", "properly correlated
  // with mission start/stop and tile name data from the logs") The mission's two marks: { start: { panel, x, y, text,
  // colour }, end: { ... } }, either null without a path. The game's log says when, not where: the spawn is the first place
  // seen after the mission began, the extraction the place reached when the log says the squad left (on open worlds the path
  // goes on after it). They are named so only when the path has a place within SPAWN_MS after the one and EXTRACT_MS before
  // the other; else the marks are the path's two ends, "First seen" and "Last seen". log: the mission's record, { spawnedAt,
  // extractAt (ms), spawnTile, extractTile (a tile's name, only where the log is sure of it) }.
  const SPAWN_MS = 15000, EXTRACT_MS = 20000;
  const tileWords = t => (typeof t === 'string' ? t.replace(/[^A-Za-z0-9]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim().slice(0, 40) : '');
  function marksOf(path, log) {
    const l = log || {}, n = k => (num(l[k]) > 0 ? l[k] + (path.clock || 0) : 0), named = (word, tile) => word + (tileWords(tile) ? ': ' + tileWords(tile) : '');
    let spawn = null, exit = null;
    path.panels.forEach((p, panel) => (p.times || []).forEach((t, i) => t.forEach((at, j) => {
      const to = p.left ? p.left[i][j] : null;
      if (at === null || to === null) return;
      const place = () => ({ panel, at, x: p.pieces[i][2 * j], y: p.pieces[i][2 * j + 1] });
      // The log's times and the looks' own may be a second apart.
      if (n('spawnedAt') && to >= n('spawnedAt') - 1000 && at <= n('spawnedAt') + SPAWN_MS && (!spawn || at < spawn.at)) spawn = place();
      if (n('extractAt') && at <= n('extractAt') + 1000 && to >= n('extractAt') - EXTRACT_MS && (!exit || at >= exit.at)) exit = place();
    })));
    const out = { start: null, end: null }, first = path.panels.findIndex(p => p.start);
    let a = first, b = path.panels.length - 1; while (b >= 0 && !path.panels[b].end) b--;
    // (an open world's panels are its surface and its caves, not one after the other: there the last to be on is told by the times)
    if (path.world && a >= 0) {
      const when = path.panels.map(p => (p.times || []).reduce((all, t) => all.concat(t.filter(v => v !== null)), []));
      when.forEach((t, i) => { if (!t.length) return; if (!when[a].length || Math.min(...t) < Math.min(...when[a])) a = i; if (!when[b].length || Math.max(...t) > Math.max(...when[b])) b = i; });
    }
    if (spawn) out.start = { panel: spawn.panel, x: spawn.x, y: spawn.y, text: named('Spawn', l.spawnTile), colour: START };
    else if (a >= 0) out.start = { panel: a, x: path.panels[a].start[0], y: path.panels[a].start[1], text: 'First seen', colour: START };
    if (exit) out.end = { panel: exit.panel, x: exit.x, y: exit.y, text: named('Extraction', l.extractTile), colour: END };
    else if (b >= 0) out.end = { panel: b, x: path.panels[b].end[0], y: path.panels[b].end[1], text: 'Last seen', colour: END };
    return out;
  }
  // (2026-12-25, the owner: "an option to show event data correlated to where the player is on the map ... based on the
  // mission type") What the log says happened (log.events: [{ at (ms), kind, text, who (downs and revives: you, mate, companion or unknown), owner (a companion's: you, mate; none: not known) }], chosen by the mission's type where
  // the log is read) at the thing's own place where the log gives one and agrees with the map, else where the player was then: { placed: [{ n, panel, x, y, at, kind, text }], rest: [{ n, at, kind,
  // text }] }, numbered in order of time. rest: the place at that time is not known; never a guess.
  const EVENT_GAP = 3000, MAX_EVENTS = 200;
  // Each type of event: its name in the legend, its colour and its icon, the same on the map and beside it. A type is
  // told by the event's words first (word), else by its kind. An icon is drawn on a disc of radius 1: a list of lines,
  // each its points, closed and filled when it starts with 0; a single number is a circle's radius round the middle.
  const BOLT = [0, .15, -.7, -.45, .1, -.05, .1, -.15, .7, .45, -.1, .05, -.1], SHIELD = [0, 0, -.65, .55, -.42, .5, .15, 0, .68, -.5, .15, -.55, -.42], TICK = [-.5, .05, -.12, .42, .52, -.4], CROSS = [[-.42, -.42, .42, .42], [.42, -.42, -.42, .42]];
  const DOWN = [[0, -.6, 0, .55], [-.42, .15, 0, .55, .42, .15]], UP = [[0, .6, 0, -.55], [-.42, -.15, 0, -.55, .42, -.15]];
  const HEAD = [0, -.55, -.75, -.22, -.42, .22, -.42, .55, -.75, .45, -.1, 0, .3, -.45, -.1], SMALL = HEAD.map((v, i) => (i ? v * .7 : 0));
  const BLUE = 'rgb(110,190,255)', GOLD = 'rgb(240,215,120)', RED = 'rgb(240,80,80)', GREEN = 'rgb(120,220,150)', VIOLET = 'rgb(180,150,255)', ORANGE = 'rgb(255,120,90)';
  const BOX = [-.5, -.35, .5, -.35, .5, .45, -.5, .45, -.5, -.35], SCREEN = [[-.6, -.5, .6, -.5, .6, .25, -.6, .25, -.6, -.5], [0, .25, 0, .55], [-.35, .55, .35, .55]], GEM = [[0, -.6, .45, 0, 0, .6, -.45, 0, 0, -.6], [0, 0, -.22, .16, 0, 0, .22, -.16, 0]];
  const SKULL = [[-.5, -.05, -.42, -.42, 0, -.62, .42, -.42, .5, -.05, .26, .2, .26, .55, -.26, .55, -.26, .2, -.5, -.05], [0, -.3, -.28, -.08, -.28, -.08, -.05, -.3, -.05], [0, .3, -.28, .08, -.28, .08, -.05, .3, -.05]];
  const WALK = [[-.5, -.4, -.1, 0, -.5, .4], [.05, -.4, .45, 0, .05, .4]], DRILL = [[0, -.4, -.55, .4, -.55, .4, -.1, -.4, -.1], [0, -.24, 0, .24, 0, 0, .65]], PILLAR = [[-.22, -.6, -.22, .6], [.22, -.6, .22, .6], [-.45, .6, .45, .6], [-.45, -.6, .45, -.6]];
  // (2026-12-28, the owner: "a defense/excavator will be marked on the map when active, a kill zone for netracells, a boss with a
  // special icon ... and all sorts of other mission events") The marks: the ids of the project's list of mission events. The log's
  // reader names an event's mark, its step (start, end, lost; else it is over at once) and which of several it is (n); an event
  // kept before it did is told by its words. Each: id, name, icon, colour, the words of its start, its end and its loss, and what
  // the last two are called. One that lasts (all with an end) stands out in the playback from its start to its end.
  const MARKS = [
    ['excavator', 'Excavator', DRILL, GOLD, /^Excavator \d+ set down/i, /^Dig done/i, /^Excavator.*\b(destroyed|lost)\b/i, 'Dig done', 'Excavator lost'],
    ['excavator-power', 'Excavator out of power', [BOLT], ORANGE, /^Excavator out of power/i],
    ['kill-zone', 'Kill zone', [.65, [0, -.3, 0, .3], [-.3, 0, .3, 0]], ORANGE, /^Netracell started/i, /^Vault open: search the Netracell/i, null, 'Netracell open'],
    ['netracell', 'Netracell', [BOX, [-.5, -.05, .5, -.05]], GOLD, /\bNetracell\b/i],
    ['search-terminal', 'Search terminal', SCREEN, BLUE, /^Search terminal/i],
    ['keyglyph', 'Keyglyph', GEM, GOLD, /^Keyglyph/i],
    ['escort', 'Escort', WALK, VIOLET, /^(The engineer moves on|The convoy moves again|Hostage freed: lead|Engineer Defense: escort)/i, /^(Convoy \d+ delivered|Engineer Defense complete)/i, null, 'Escort done'],
    ['escort-stop', 'Defend the engineer', [SHIELD], VIOLET, /^The engineer stopped/i, /^Point \d+ defended/i, null, 'Point defended'],
    ['md-terminal', 'Terminal', SCREEN, BLUE, /^Terminal \d+ of \d+ started/i, /^Terminal \d+ of \d+ done/i, /terminal was destroyed/i, 'Terminal done', 'Terminal lost'],
    ['defense-target', 'Defense target', [SHIELD], VIOLET, /^The defense targets moved/i, /^The defense is done/i, null, 'Target defended', 'Target lost'],
    ['exodamper', 'Exodamper under attack', PILLAR, VIOLET, /^Exodamper \w+ is under attack/i, /^Exodamper \w+ held/i, /^Exodamper \w+ (was )?lost/i, 'Exodamper held', 'Exodamper lost'],
    ['exolizer', 'Exolizer corrupt', PILLAR, VIOLET, /^An exolizer turned corrupt/i, /^An exolizer cleansed/i, null, 'Exolizer cleansed'],
    ['rupture', 'Void rupture', [BOLT, .75], VIOLET, null, /^Fracture closed/i, null, 'Rupture sealed'],
    ['capture-target', 'Capture target', [.6, .2], 'rgb(255,170,80)', /^The target is running/i, null, null, 'Target captured', 'Target escaped'],
    ['legacyte', 'Legacyte', [.6, [0, 0, -.3, .26, .2, -.26, .2]], 'rgb(255,170,80)', /^Legacyte found/i, /^Legacyte captured/i, null, 'Legacyte caught', 'Legacyte lost'],
    ['sister-beacon', 'Sister beacon', [[0, 0, -.6, .5, .4, -.5, .4]], GOLD, /^A Sister beacon picked up/i],
    ['sister', 'Sister of Parvos', SKULL, GOLD, /^The beacons summoned your Sister/i, /^Sister of Parvos killed/i, null, 'Sister of Parvos beaten'],
    ['adversary', 'Lich, Sister or Coda', [[-.55, .45, -.55, -.35, -.2, .05, 0, -.5, .2, .05, .55, -.35, .55, .45, -.55, .45]], ORANGE, /\b(Lich|Sister of Parvos|Coda)\b.*\b(hunting|kill her|is here)\b/i, /\b(Lich|Sister of Parvos|Coda)\b.*\b(killed|got away|was beaten for good)\b/i, null, 'Lich, Sister or Coda gone'],
    ['medallion', 'Medallion', [.6, [0, 0, -.32, .3, 0, 0, .32, -.3, 0]], GOLD, /\bmedallion\b/i],
    ['ayatan', 'Ayatan Sculpture', [[0, 0, -.65, .2, -.2, .65, 0, .2, .2, 0, .65, -.2, .2, -.65, 0, -.2, -.2]], GOLD, /\bAyatan\b/i],
    ['resource-cache', 'Cache', [BOX, [-.5, -.05, .5, -.05], [0, -.05, 0, .18]], GOLD, /\bcache\b.*\b(found|opened)\b/i],
    ['supply-cache', 'Supply crate', [BOX, [-.5, -.35, .5, .45], [.5, -.35, -.5, .45]], GOLD, /^Supply crate: 2 minutes/i, /^Supply crate opened/i, /^Supply crate lost/i, 'Supply crate opened', 'Supply crate lost'],
    ['techrot-safe', 'Safe', [BOX, .22], GOLD, null],
    ['vault-jester', 'Joker with the code', [[0, 0, -.6, .42, 0, 0, .6], [0, -.6, -.42, 0, 0, .6]], GOLD, /^Vault.*\b(Joker|Jester)\b/i],
    ['vault-waterfall', 'Vault console', SCREEN, BLUE, null],
    ['jester', 'Jester used', [[0, 0, -.6, .42, 0, 0, .6], [0, -.6, -.42, 0, 0, .6]], VIOLET, /^Jester (buff|weapon)/i],
    ['start-terminal', 'Console hacked', SCREEN, BLUE, /^(Alarm panel hacked|Reactor console hacked)/i],
    ['scaldra-terminal', 'Paratrooper console', SCREEN, ORANGE, /calling paratroopers/i, /^Paratrooper call stopped/i, /^Paratroopers called in/i, 'Paratrooper call stopped', 'Paratroopers called in'],
    ['kuva-siphon', 'Kuva Siphon', [[0, -.6, .42, .15, .25, .5, -.25, .5, -.42, .15, 0, -.6]], RED, /^(A Kuva siphon is up|Kuva siphon started)/i, /^Kuva siphon (destroyed|finished)/i, null, 'Kuva Siphon destroyed', 'Kuva Siphon escaped'],
    ['kuva-braid', 'Siphon tendril', [CROSS[0]], RED, /^Siphon tendril destroyed/i],
    ['hit-squad', 'Hit squad', [[0, -.6, -.4, 0, -.05, -.6, .3], [0, .6, -.4, .6, .3, 0, -.05]], ORANGE, /hit squad is coming/i, /^Hit squad killed/i, null, 'Hit squad killed'],
    ['reinforcements', 'Scaldra vehicle with troops', [[-.65, .25, -.65, -.05, -.4, -.1, -.2, -.45, .3, -.45, .5, -.1, .65, -.05, .65, .25, -.65, .25], [-.35, .5, -.35, .25], [.35, .5, .35, .25]], ORANGE, /^A Scaldra (?:car|vehicle) brings troops/i],
    ['racket-kin', 'Chips delivered', [.55, .25], GOLD, /^Chips delivered/i],
    ['boss-fight', 'The mission\u2019s boss', SKULL, ORANGE, /: the fight begins$|^The Archon arrives|^The Orowyrm fight began|^All three control relays charged/i, /: beaten$|\bdefeated$|^Profit-Taker destroyed/i, null, 'Boss beaten'],
    ['eidolon', 'Eidolon', SKULL, BLUE, /^The (Tera|Gantu|Hydro)lyst is out/i, /^(Tera|Gantu|Hydro)lyst captured/i, null, 'Eidolon captured'],
    ['lure', 'Lure captured', [.6, [0, -.35, 0, .35], [-.35, 0, .35, 0]], BLUE, /\bcaptured a lure\b/i],
    ['void-angel', 'Void Angel', SKULL, VIOLET, /^Void Angel spawned|^The Void Angel is coming/i, /^Void Angel killed/i, null, 'Void Angel killed'],
    ['thrax', 'Thrax', [.55, [0, -.35, 0, .35]], VIOLET, /\bThrax\b/i],
    ['vault-code', 'Vault code console', [BOX, [-.2, -.1, -.2, .2], [0, -.1, 0, .2], [.2, -.1, .2, .2]], BLUE, /^(You|A squad mate) pressed a code console/i],
    ['console', 'Console hacked', SCREEN, BLUE, /\bhacked a console\b/i],
    ['tower', 'Tower taken', [[-.4, .6, 0, -.55, .4, .6], [-.22, .15, .22, .15]], BLUE, /^The enemy took (Alpha|Bravo|Charlie|Delta)/i, null, /^The squad took (Alpha|Bravo|Charlie|Delta)/i, null, 'Tower lost'],   // (the words of missions kept before events had marks: Pantheon had the sides the other way round then)
    ['mirror-side', 'Side changed', [[-.6, -.2, .5, -.2, .25, -.45], [.6, .2, -.5, .2, -.25, .45]], VIOLET, null],
    ['bypass', 'Bypass key', GEM, GOLD, /\b(Bypass key dropped|Security Bypass)\b/i],
    ['crucible', 'Crucible', [[-.5, -.45, -.35, .5, .35, .5, .5, -.45], [-.42, 0, .42, 0]], GOLD, /^Mixing:/i, /^Crucible \d+/i, null, 'Crucible done'],
    ['scanner', 'Scanner', [[-.5, .5, -.5, -.1], [.5, .5, .5, -.1], .3, [-.6, .5, .6, .5]], BLUE, /^Scanner chosen/i, /^Scanner charged/i, /^Scanner (given up|no longer needed)/i, 'Scanner charged', 'Scanner no longer needed'],
    ['bounty-stage', 'Bounty stage', [[-.3, .65, -.3, -.6, .5, -.3, -.3, 0]], GOLD, /^Stage \d+ begins/i, /^Stage \d+ done:/i, /^Stage \d+ failed/i, 'Bounty stage done', 'Bounty stage failed'],
    ['reactor', 'Reactor', [.6, BOLT], ORANGE, null],
    ['sabotage-step', 'Sabotage step', [BOX, BOLT], ORANGE, /^(Coolant cell removed|Fuel cell in)/i],
    ['scrubber', 'Hell-Scrubber', PILLAR, BLUE, null, null, null, null, 'Hell-Scrubber overtaken'],
    ['archon-gateway', 'Deacon or helmet', PILLAR, GOLD, /^(Helmet placed|Deacon killed|A Deacon stands here)/i],
    ['netracell-drones', 'Netracell drones', [[-.6, -.2, .6, -.2], [-.6, .1, -.6, -.45], [.6, .1, .6, -.45], [0, -.3, -.2, 0, .45, .3, -.2]], RED, /^Drone phase/i, /^Drones done/i, null, 'Drones destroyed'],
    ['treasurer', 'Aristocrat Treasurer', [.6, .25], GOLD, /\bTreasurer\b/i],
    ['kalymos', 'Kalymos tracking', [[0, 0, -.6, .5, .4, -.5, .4], .85], BLUE, /^Kalymos is tracking/i],
    ['acolyte', 'Acolyte or Stalker', SKULL, VIOLET, null, null, null, 'Acolyte or Stalker gone'],
    ['rogue-necramech', 'Necramech', SKULL, RED, null, null, null, 'Necramech stopped'],
    ['prison-cell', 'Prison cell', [BOX, [-.2, -.35, -.2, .45], [.2, -.35, .2, .45]], GOLD, /^(This cell is empty|The hostage.s cell)/i],
    ['warden-alarm', 'Wardens coming', [.6, BOLT], RED, /^Wardens are coming/i],
    ['rocket-launcher', 'Rocket launcher', [[-.55, .35, .3, -.4], [0, .55, -.6, .1, -.45, .4, -.15]], GOLD, /^A rocket launcher was dropped/i],
    ['gruzzling', 'Gruzzling', SKULL, 'rgb(255,170,80)', null, null, null, 'Gruzzling gone'],
    ['extraction-open', 'Extraction', [[0, -.5, -.5, -.5, -.5, .5, 0, .5], [-.15, 0, .6, 0], [.35, -.25, .6, 0, .35, .25]], GREEN, /^Extraction is open|\breached the way out$/i]];
  const TYPES = [
    { key: 'demolyst-end', name: 'Demolyst killed', word: /^Demolyst killed/i, mark: 'demolisher', step: 'end', colour: GREEN, icon: [.5, [-.25, 0, -.05, .2, .3, -.2]] },
    { key: 'demolyst', name: 'Demolyst', word: /demolyst/i, lasts: true, mark: 'demolisher', colour: ORANGE, icon: [.5, [0, -.85, 0, -.5], [0, .85, 0, .5], [-.85, 0, -.5, 0], [.85, 0, .5, 0]] },
    ...MARKS.flatMap(m => [{ key: m[0], mark: m[0], name: m[1], word: m[4], colour: m[3], icon: m[2], lasts: !!(m[5] || m[7]) && !!m[4] }, m[7] && { key: m[0] + '-end', mark: m[0], step: 'end', name: m[7], word: m[5], colour: GREEN, icon: m[2] }, m[8] && { key: m[0] + '-lost', mark: m[0], step: 'lost', name: m[8], word: m[6], colour: RED, icon: m[2] }]).filter(Boolean),
    { key: 'conduit-held', name: 'Conduit held', word: /conduit.*\b(held|done)\b/i, mark: 'conduit', step: 'end', colour: GREEN, icon: [TICK] },
    { key: 'conduit-lost', name: 'Conduit lost', word: /conduit.*\blost\b/i, mark: 'conduit', step: 'lost', colour: RED, icon: CROSS },
    { key: 'conduit', name: 'Conduit started', word: /conduit/i, mark: 'conduit', lasts: true, colour: BLUE, icon: [BOLT] },
    { key: 'vault-failed', name: 'Vault failed', word: /^vault.*\b(failed|alarm!)/i, mark: 'vault', step: 'lost', colour: RED, icon: CROSS },
    { key: 'vault', name: 'Vault', word: /\bvaults?\b/i, mark: 'vault', colour: BLUE, icon: [[0, -.5, -.1, .5, -.1, .5, .55, -.5, .55], [-.3, -.1, -.3, -.45, 0, -.65, .3, -.45, .3, -.1]] },
    { key: 'terminal', name: 'Terminal', word: /^terminal\b/i, colour: BLUE, icon: [[-.6, -.5, .6, -.5, .6, .25, -.6, .25, -.6, -.5], [0, .25, 0, .55], [-.35, .55, .35, .55]] },
    { key: 'air-used', name: 'Life support used', word: /life support capsule used/i, mark: 'life-support', step: 'end', colour: GREEN, icon: [[0, -.55, 0, .55], [-.55, 0, .55, 0]] },
    { key: 'air', name: 'Life support', word: /life support/i, mark: 'life-support', colour: BLUE, icon: [[0, -.55, 0, .55], [-.55, 0, .55, 0]] },
    { key: 'wave', name: 'Wave', kind: 'wave', colour: VIOLET, icon: [[-.5, .05, 0, -.4, .5, .05], [-.5, .5, 0, .05, .5, .5]] },
    { key: 'defence', name: 'Defended or attacked', kind: 'defence', colour: VIOLET, icon: [SHIELD] },
    { key: 'capture', name: 'Target captured', kind: 'capture', colour: 'rgb(255,170,80)', icon: [.6, .2] },
    { key: 'boss', name: 'Boss or strong enemy', kind: 'boss', colour: ORANGE, icon: [[0, -.6, .45, -.65, -.4, -.25, 0, 0, -.55, .25, 0, .65, -.4, .6, .45]] },
    { key: 'pickup', name: 'Found or picked up', kind: 'pickup', colour: GOLD, icon: [[0, 0, -.6, .55, 0, 0, .6, -.55, 0]] },
    { key: 'reward', name: 'Reward', kind: 'reward', colour: GOLD, icon: [[0, 0, -.68, .18, -.22, .65, -.21, .28, .09, .4, .55, 0, .28, -.4, .55, -.28, .09, -.65, -.21, -.18, -.22]] },
    // (the owner: "ups and downs need to be differentiated between companions and players") who: the log's word on whom it was
    // (you, mate, companion, unknown); a companion has an animal's head over the arrow's
    // head, a squad mate's arrow a ring round it. Events kept before the log's reader said whom are told by their first words.
    { key: 'my-companion-down', name: 'Your companion down', kind: 'down', who: 'companion', owner: 'you', colour: RED, icon: [HEAD, [-.32, .42, 0, .72, .32, .42]] },
    { key: 'my-companion-up', name: 'Your companion up again', kind: 'revived', who: 'companion', owner: 'you', colour: GREEN, icon: [HEAD, [-.32, .72, 0, .42, .32, .72]] },
    { key: 'mate-companion-down', name: 'Squad mate\u2019s companion down', kind: 'down', who: 'companion', owner: 'mate', colour: RED, icon: [.8, SMALL, [-.24, .32, 0, .54, .24, .32]] },
    { key: 'mate-companion-up', name: 'Squad mate\u2019s companion up again', kind: 'revived', who: 'companion', owner: 'mate', colour: GREEN, icon: [.8, SMALL, [-.24, .54, 0, .32, .24, .54]] },
    // Whose it was, the log didn't say.
    { key: 'companion-down', name: 'Companion down', kind: 'down', who: 'companion', colour: RED, icon: [HEAD, [-.32, .42, 0, .72, .32, .42]] },
    { key: 'companion-up', name: 'Companion up again', kind: 'revived', who: 'companion', colour: GREEN, icon: [HEAD, [-.32, .72, 0, .42, .32, .72]] },
    { key: 'mate-down', name: 'Squad mate down', kind: 'down', who: 'mate', colour: RED, icon: [.78, [0, -.45, 0, .42], [-.32, .1, 0, .42, .32, .1]] },
    { key: 'mate-up', name: 'Squad mate up again', kind: 'revived', who: 'mate', colour: GREEN, icon: [.78, [0, .45, 0, -.42], [-.32, -.1, 0, -.42, .32, -.1]] },
    { key: 'you-down', name: 'You down', kind: 'down', who: 'you', colour: RED, icon: DOWN },
    { key: 'you-up', name: 'You up again', kind: 'revived', who: 'you', colour: GREEN, icon: UP },
    { key: 'down', name: 'Down', kind: 'down', colour: RED, icon: DOWN },
    { key: 'revived', name: 'Up again', kind: 'revived', colour: GREEN, icon: UP },
    { key: 'beacon', name: 'Teleport beacon', kind: 'beacon', colour: BEACON, icon: [.65, .3] },
    { key: 'objective', name: 'Objective', kind: 'objective', colour: BLUE, icon: [[-.35, -.6, -.35, .65], [0, -.35, -.6, .5, -.3, -.35, 0]] },
    { key: 'other', name: 'Other', kind: 'other', colour: 'rgb(200,210,225)', icon: [.25] }];
  // e's type; mission: the mission type's name ("Rescue"), for what has no better name of its own.
  function typeOf(e, mission) {
    // Words that say more than the mark: an excavator without power, an engineer's stop (to the log a terminal like any other), a capsule used.
    const said = e.mark && TYPES.find(o => /^(excavator-power|escort-stop|air-used|scanner-lost)/.test(o.key) && o.word && o.word.test(e.text)); if (said) return said;
    if (e.mark === 'kill-zone' && e.step === 'once') return TYPES.find(o => o.key === (/^Drones done/i.test(e.text) ? 'netracell-drones-end' : 'netracell-drones'));   // (before the log's reader told the drones from the zone)
    const named = e.mark ? TYPES.filter(o => o.mark === e.mark) : [];   // (a mark's end or loss without a look of its own has the start's)
    if (named.length) return named.find(o => (o.step || '') === (e.step === 'end' || e.step === 'lost' ? e.step : '')) || named.find(o => !o.step) || named[0];
    if (e.boss === 'own') return TYPES.find(o => o.key === 'boss-fight');
    if (!e.who && (e.kind === 'down' || e.kind === 'revived')) {
      const own = /^(Your|A squad mate(?:'|\u2019)s) companion\b/.exec(e.text);
      e = Object.assign({}, e, own ? { who: 'companion', owner: own[1] === 'Your' ? 'you' : 'mate' } : { who: /^You\b/.test(e.text) ? 'you' : /^A squad mate\b/.test(e.text) ? 'mate' : /\bcompanion\b/i.test(e.text) ? 'companion' : '' });
    }
    const t = TYPES.find(o => o.word && o.word.test(e.text)) || TYPES.find(o => o.kind === e.kind && (!o.who || o.who === e.who) && (!o.owner || o.owner === e.owner)) || TYPES[TYPES.length - 1];
    if (t.kind === 'wave') { const w = /^(Round|Rotation|Stage)\b/i.exec(e.text); return w ? Object.assign({}, t, { key: 'wave-' + w[1].toLowerCase(), name: w[1] }) : t; }
    if (t.kind === 'objective' && mission) return Object.assign({}, t, { name: mission + ' objective' });
    return t;
  }
  // The types by key, for a replay in a post (replay-card.js): a round, rotation or stage has a key of its own.
  const STEPS_OF = ['round', 'rotation', 'stage'], typeKeys = () => TYPES.map(t => t.key).concat(STEPS_OF.map(k => 'wave-' + k));
  function typeByKey(key) {
    const step = STEPS_OF.find(k => key === 'wave-' + k); if (step) return Object.assign({}, TYPES.find(t => t.key === 'wave'), { key, name: step[0].toUpperCase() + step.slice(1) });
    return TYPES.find(t => t.key === key) || TYPES[TYPES.length - 1];
  }
  // The legend: the types seen in this mission in the order they first happened, [{ type, count, off }]; off: how many of
  // them have no known place.
  function legendOf(told) {
    const out = [];
    for (const e of told.placed.concat(told.rest).sort((a, b) => a.n - b.n)) { let o = out.find(q => q.type.key === e.type.key); if (!o) out.push(o = { type: e.type, count: 0, off: 0 }); o.count++; if (e.panel === undefined) o.off++; }
    return out;
  }
  function drawIcon(ctx, type, x, y, r) {
    ctx.save(); ctx.lineJoin = ctx.lineCap = 'round';
    ctx.fillStyle = EDGE; ctx.beginPath(); ctx.arc(x, y, r + 2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = type.colour; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = ctx.strokeStyle = EDGE; ctx.lineWidth = r * 0.2;
    for (const l of type.icon) {
      ctx.beginPath();
      if (typeof l === 'number') { ctx.arc(x, y, r * l, 0, Math.PI * 2); ctx.stroke(); continue; }
      const full = l.length % 2 === 1;
      for (let i = full ? 1 : 0; i + 1 < l.length; i += 2) { if (i < 2) ctx.moveTo(x + r * l[i], y + r * l[i + 1]); else ctx.lineTo(x + r * l[i], y + r * l[i + 1]); }
      if (full) ctx.fill(); else ctx.stroke();
    }
    ctx.restore();
  }
  function placeAt(path, at) {
    for (let panel = 0; panel < path.panels.length; panel++) {
      const p = path.panels[panel];
      for (let i = 0; i < (p.times || []).length; i++) {
        const t = p.times[i], l = p.left[i], q = p.pieces[i];
        for (let j = 0; j < t.length; j++) {
          if (t[j] === null || l[j] === null) continue;
          const here = Math.max(t[j], l[j]);
          if (at >= t[j] && at <= here) return { panel, x: q[2 * j], y: q[2 * j + 1] };
          if (j + 1 >= t.length || t[j + 1] === null || at < here || at > t[j + 1] || t[j + 1] - here > EVENT_GAP) continue;
          const f = (at - here) / Math.max(1, t[j + 1] - here);
          return { panel, x: q[2 * j] + (q[2 * j + 2] - q[2 * j]) * f, y: q[2 * j + 1] + (q[2 * j + 3] - q[2 * j + 1]) * f };
        }
      }
    }
    return null;
  }
  // Until when each mark that lasts stood (ev.until, as ev.at): the first end or loss after it, of the same one where the log
  // says which (its number, else its own place), else of the one longest there. One whose end was not told stands until extraction opens, else to
  // the mission's end.
  const SEVERAL = /^(excavator|exodamper|exolizer|conduit|kuva-siphon|demolisher|scanner|adversary)$/;   // more than one can run at once; of the others a new one ends the one before (a bounty's stage too: a left bounty tells no end)
  function lasting(all) {
    const open = [], close = i => (i >= 0 ? open.splice(i, 1)[0] : {});
    for (const e of all) {
      const mark = e.type.mark; if (!mark) continue;
      if (mark === 'escort' || mark === 'escort-stop') close(open.findIndex(o => o.type.mark !== mark && /^escort/.test(o.type.mark))).until = e.at;   // it walks or it stands
      if (e.type.lasts && e.step !== 'once') { if (mark === 'bounty-stage' || (!SEVERAL.test(mark) && !e.of)) close(open.findIndex(o => o.type.mark === mark)).until = e.at; open.push(e); continue; }
      if (!e.type.step) continue;
      const near = (o, far) => !!(o.spot && e.spot) && Math.hypot(...o.spot.map((v, k) => v - e.spot[k])) <= far, same = o => o.type.mark === mark && (!o.of || !e.of || o.of === e.of);
      const done = close(open.findIndex(o => same(o) && (o.spot && e.spot ? near(o, 3) : true))); done.until = e.at;
      // The log never says where an excavator is. The player stood at it as it was set down, and may be anywhere when its dig ends.
      if (mark === 'excavator' && !e.spot && done.panel !== undefined) Object.assign(e, { panel: done.panel, x: done.x, y: done.y });
    }
    for (const e of open) { const out = all.find(o => o.type.mark === 'extraction-open' && o.at >= e.at); e.until = out ? out.at : Infinity; }
  }
  // A place of the log (pos: metres) on the map: { panel, x, y }, or null. was: where the player was then, on another level's
  // map it says nothing.
  function spotAt(path, pos, was) {
    const panel = path.panels.findIndex(p => p.at); if (!pos || panel < 0 || (was && was.panel !== panel)) return null;
    const p = path.panels[panel], a = p.at, x = a[0] * pos[0] + a[1] * pos[2] + a[2], y = a[3] * pos[0] + a[4] * pos[2] + a[5];
    return x >= p.x && y >= p.y && x <= p.x + p.w && y <= p.y + p.h ? { panel, x, y } : null;
  }
  // (2026-12-28) A Netracell's kill zone: the log says when it charges, never where it is. The player fights in it, so it is
  // taken from their own path between its start and its end, without the drones' phases (they come elsewhere): its middle, and
  // as far round as three quarters of that time were spent. An estimate, drawn as a broken ring (zone: its radius).
  function zones(path, all) {
    const list = all.slice().sort((a, b) => a.at - b.at);
    for (const e of list) {
      if (e.type.mark !== 'kill-zone' || !e.until || e.panel === undefined) continue;
      const from = e.at + (path.clock || 0), to = Math.min(e.until + (path.clock || 0), from + 3600000), off = []; let went = null;
      for (const o of list) {
        if (o.type.mark !== 'netracell-drones' || o.at < e.at || o.at > e.until) continue;
        if (o.type.step) { if (went !== null) off.push([went, o.at]); went = null; } else if (went === null) went = o.at;
      }
      if (went !== null) off.push([went, e.until]);
      const pts = [];
      for (let t = from; t <= to; t += 500) { if (off.some(q => t - (path.clock || 0) >= q[0] && t - (path.clock || 0) <= q[1])) continue; const q = placeAt(path, t); if (q && q.panel === e.panel) pts.push(q); }
      if (pts.length < 20) continue;
      const mid = v => v.sort((a, b) => a - b)[Math.floor(v.length / 2)], x = mid(pts.map(q => q.x)), y = mid(pts.map(q => q.y)), far = pts.map(q => Math.hypot(q.x - x, q.y - y)).sort((a, b) => a - b);
      Object.assign(e, { x, y, zone: Math.max(path.dot * 2, far[Math.floor(far.length * .75)]) });
    }
  }
  function drawZone(ctx, path, panel, e, dx, dy) {
    ctx.save(); ctx.strokeStyle = e.type.colour; ctx.lineWidth = Math.max(1.5, path.line * .8); if (ctx.setLineDash) ctx.setLineDash([path.dot * 1.2, path.dot]);
    ctx.beginPath(); ctx.arc(e.x - panel.x + (dx || 0), e.y - panel.y + (dy || 0), e.zone, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
  function eventsOf(path, log, mission) {
    const list = (log && Array.isArray(log.events) ? log.events : []).filter(e => e && num(e.at) > 0 && typeof e.text === 'string' && e.text.trim()).slice(0, MAX_EVENTS).sort((a, b) => a.at - b.at);
    const out = { placed: [], rest: [] }; let digs = 0;
    list.forEach((e, i) => {
      const ev = { n: i + 1, at: e.at, kind: typeof e.kind === 'string' ? e.kind : 'other', text: e.text.trim().slice(0, 80), who: typeof e.who === 'string' ? e.who : '', owner: typeof e.owner === 'string' ? e.owner : '', mark: typeof e.mark === 'string' ? e.mark : '', step: typeof e.step === 'string' ? e.step : '', of: e.n === undefined || e.n === null ? '' : String(e.n).slice(0, 8), boss: e.boss === 'own' ? 'own' : '', spot: Array.isArray(e.pos) && e.pos.length === 3 && e.pos.every(Number.isFinite) ? e.pos : null }, was = placeAt(path, e.at + (path.clock || 0)), place = spotAt(path, ev.spot, was) || was;
      // (Until 2026-12-28 the log's reader took a finished dig for a companion killed by one of the level's own parts.)
      if (digs > 0 && /^A companion was killed by \/Layer\d/.test(ev.text)) Object.assign(ev, { kind: 'objective', text: 'Dig done', who: '', owner: '', mark: 'excavator', step: 'end' });
      ev.type = typeOf(ev, mission); if (ev.type.mark === 'excavator') digs = Math.max(0, digs + (ev.type.step ? -1 : 1));
      if (place) out.placed.push(Object.assign(ev, place)); else out.rest.push(ev);
    });
    const all = out.placed.concat(out.rest).sort((a, b) => a.n - b.n); lasting(all);
    out.placed = all.filter(e => e.panel !== undefined); out.rest = all.filter(e => e.panel === undefined); zones(path, out.placed);
    return out;
  }
  // One panel's events as their types' icons where they happened. Those in one place stand side by side, one icon a type
  // with how many there were. clockOf (else null): e.at to the words shown under an icon. Answers what was drawn, for the
  // words on hover: [{ x, y, w, h, events }].
  function drawEvents(ctx, path, panel, events, dx, dy, clockOf) {
    const r = Math.max(9, path.dot * 1.35), groups = [], hits = [], size = Math.max(11, Math.round(r * 1.05));
    for (const e of events) if (e.zone) drawZone(ctx, path, panel, e, dx, dy);
    for (const e of events) {
      let g = groups.find(o => Math.hypot(o.x - e.x, o.y - e.y) < (clockOf ? 4 : 2.4) * r); if (!g) groups.push(g = { x: e.x, y: e.y, types: [] });
      let t = g.types.find(o => o.type.key === e.type.key); if (!t) g.types.push(t = { type: e.type, all: [] }); t.all.push(e);
    }
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '600 ' + size + 'px "Segoe UI", sans-serif';
    const plate = (word, x, y) => { const w = ctx.measureText(word).width + 6; ctx.fillStyle = 'rgba(18,20,24,0.85)'; ctx.fillRect(x - w / 2, y - size * 0.65, w, size * 1.3); ctx.fillStyle = 'rgb(255,255,255)'; ctx.fillText(word, x, y); };
    for (const g of groups) {
      const words = g.types.map(t => (clockOf ? t.all.slice(0, 3).map(e => clockOf(e.at)).join(' ') + (t.all.length > 3 ? ' \u2026' : '') : ''));
      const wide = words.map(w => Math.max(2 * r + 6, w ? ctx.measureText(w).width + 10 : 0)), y = g.y - panel.y + (dy || 0);
      let x = g.x - panel.x + (dx || 0) - wide.reduce((a, b) => a + b, 0) / 2;
      g.types.forEach((t, i) => {
        const cx = x + wide[i] / 2; x += wide[i]; drawIcon(ctx, t.type, cx, y, r);
        if (t.all.length > 1) plate('\u00d7' + t.all.length, cx + r * 0.9, y - r * 0.9);
        if (words[i]) plate(words[i], cx, y + r + size * 0.8);
        hits.push({ x: cx - r, y: y - r, w: 2 * r, h: 2 * r, events: t.all });
      });
    }
    ctx.restore(); return hits;
  }
  // Draws one mark: a ringed dot and its word on a dark plate beside it, kept inside a picture of w by h. dx, dy as for
  // drawPanel; panel: the mark's own.
  function drawMark(ctx, path, panel, mark, dx, dy, w, h) {
    const x = mark.x - panel.x + (dx || 0), y = mark.y - panel.y + (dy || 0), r = path.dot * 1.25, size = Math.max(12, Math.min(22, Math.round(path.dot * 1.8)));
    ctx.save();
    ctx.fillStyle = mark.colour; ctx.strokeStyle = 'rgb(255,255,255)'; ctx.lineWidth = Math.max(1.5, path.dot / 4);
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.font = '600 ' + size + 'px "Segoe UI", sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const tw = ctx.measureText(mark.text).width + size * 0.7, th = size * 1.4;
    let px = x + r + 4, py = y - th / 2;
    if (px + tw > w) px = x - r - 4 - tw;
    px = Math.max(0, px); py = Math.max(0, Math.min(h - th, py));
    ctx.fillStyle = 'rgba(18,20,24,0.85)'; ctx.fillRect(px, py, tw, th);
    ctx.fillStyle = mark.colour; ctx.fillRect(px, py, 3, th);
    ctx.fillStyle = 'rgb(255,255,255)'; ctx.fillText(mark.text, px + size * 0.4, py + th / 2);
    ctx.restore();
  }

  // (2026-12-25, the owner: "If a place where a door is hasn't been passed through by the player in that mission mark it
  // yellow. If a player gets very close to it and never passes through, mark it red. Otherwise marked used doorways blue.",
  // "only where a defined tile ends") The doors by their state, and what each colour says.
  const DOORS = ['rgb(250,215,70)', 'rgb(240,80,80)', 'rgb(80,150,255)'], DOOR_WORDS = ['not passed', 'came very close', 'used'];
  // Draws a panel's doors: a short bar across each way through, over a dark edge. dx, dy as for drawPanel.
  function drawDoors(ctx, path, panel, dx, dy) {
    const ox = (dx || 0) - panel.x, oy = (dy || 0) - panel.y, wide = Math.max(3, path.line * 1.4);
    ctx.save(); ctx.lineCap = 'butt';
    for (const d of panel.doors || []) {
      const hx = Math.cos(d.turn) * d.long / 2, hy = Math.sin(d.turn) * d.long / 2;
      for (const s of [[EDGE, wide + 2], [DOORS[d.state], wide]]) {
        ctx.strokeStyle = s[0]; ctx.lineWidth = s[1];
        ctx.beginPath(); ctx.moveTo(d.x - hx + ox, d.y - hy + oy); ctx.lineTo(d.x + hx + ox, d.y + hy + oy); ctx.stroke();
      }
    }
    ctx.restore();
  }

  // The saved picture's name: "pantheon-map-<mission>-<yyyy-mm-dd>[-trail].png", the mission's name in plain letters.
  function fileName(name, at, trail) {
    const stem = String(name || 'mission').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'mission';
    const d = new Date(Number(at) || 0), two = n => (n < 10 ? '0' : '') + n;
    const day = isFinite(d.getTime()) && Number(at) > 0 ? d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) : 'undated';
    return 'pantheon-map-' + stem + '-' + day + (trail ? '-trail' : '') + '.png';
  }

  // (plan 56b) A point of the whole picture (px, py) as a point of its level's map: { panel (its index), page, x, y },
  // or null outside every panel, or when the path does not say where its panels sit (kept before it did).
  function pointAt(path, px, py) {
    if (!path || !(num(path.k) > 0) || !isFinite(num(px)) || !isFinite(num(py))) return null;
    for (let i = 0; i < path.panels.length; i++) {
      const p = path.panels[i];
      if (px < p.x || py < p.y || px >= p.x + p.w || py >= p.y + p.h || !isFinite(num(p.mx)) || !isFinite(num(p.my))) continue;
      return { panel: i, page: Number.isInteger(p.page) ? p.page : i, x: p.mx + (px - p.x) / path.k, y: p.my + (py - p.y) / path.k };
    }
    return null;
  }

  // (2026-12-25, the owner: "a time lapse feature that can show an animated playback of what the events look like and where
  // they happened on the map", "based on what we've collected") The mission as it went: { from, to (ms, the path's clock),
  // at(ms) }, or null for a path that has no times (kept before they were). at answers what was known then:
  // { path (its pieces, joins, jumps and doors up to then), now (where the player was: { panel, x, y, turn (radians, null
  // while standing since long), known (false: the place at that moment is not known, this is the last one) } or null),
  // told (the events so far, as eventsOf) }. told: eventsOf's answer. A door has its colour from when the path first came to it.
  const DOOR_NEAR = 0.8;
  function playback(path, told) {
    let from = Infinity, to = -Infinity;
    for (const p of path.panels) (p.times || []).forEach((t, i) => t.forEach((v, j) => { if (v === null) return; from = Math.min(from, v); to = Math.max(to, v, p.left[i][j] || 0); }));
    if (!(to > from)) return null;
    const same = (x, y, u, v) => Math.abs(x - u) < 0.2 && Math.abs(y - v) < 0.2, whenOf = e => e.at + (path.clock || 0);
    const first = t => { const v = t.find(q => q !== null); return v === undefined ? Infinity : v; }, last = t => first(t.slice().reverse());
    const known = path.panels.map(p => {
      const times = p.times || p.pieces.map(q => new Array(q.length / 2).fill(null));
      return {
        start: Math.min(...times.map(first), Infinity), end: Math.max(...(p.left || []).map(t => (last(t) === Infinity ? -Infinity : last(t))), -Infinity),
        joins: p.joins.map(q => {
          const a = p.pieces.findIndex(o => same(o[0], o[1], q[2], q[3])), b = p.pieces.findIndex(o => same(o[o.length - 2], o[o.length - 1], q[0], q[1]));
          return a >= 0 ? first(times[a]) : b >= 0 ? last(times[b]) : null;
        }),
        doors: (p.doors || []).map(d => { let at = Infinity; p.pieces.forEach((q, i) => times[i].forEach((v, j) => { if (v !== null && v < at && Math.hypot(q[2 * j] - d.x, q[2 * j + 1] - d.y) <= Math.max(8, d.long * DOOR_NEAR)) at = v; })); return at; }),
      };
    });
    // A join between two places seen only once has no time of its own: the time of the one before it on its level.
    for (const k of known) { let was = k.start; k.joins = k.joins.map(v => (was = v === null ? was : v)); }
    const place = at => {
      const p = placeAt(path, at); if (p) return Object.assign(p, { known: true });
      let best = null, when = -Infinity;
      path.panels.forEach((q, panel) => (q.times || []).forEach((t, i) => t.forEach((v, j) => { const w = v === null ? NaN : Math.max(v, q.left[i][j] || 0); if (!(w <= at && w > when)) return;
        // Between two points too far apart in time to be sure: along the line all the same, so the arrow stays at its tip.
        const n = t[j + 1], s = q.pieces[i], f = n > at ? (at - w) / (n - w) : 0;
        when = w; best = { panel, x: s[2 * j] + (f ? (s[2 * j + 2] - s[2 * j]) * f : 0), y: s[2 * j + 1] + (f ? (s[2 * j + 3] - s[2 * j + 1]) * f : 0), known: false };
      })));
      return best;
    };
    const at = ms => {
      const panels = path.panels.map((p, n) => {
        const k = known[n], o = Object.assign({}, p, { pieces: [], times: [], left: [], joins: p.joins.filter((q, i) => k.joins[i] <= ms), start: k.start <= ms ? p.start : null, end: k.end <= ms ? p.end : null });
        if (p.checked) o.checked = [];
        p.pieces.forEach((q, i) => {
          const t = (p.times || [])[i]; if (!t) return;
          let c = 0; while (c < t.length && (t[c] === null || t[c] <= ms)) c++;
          if (!c) return;
          const cut = q.slice(0, 2 * c), more = c < t.length && t[c - 1] !== null && t[c] !== null, was = more ? Math.max(t[c - 1], p.left[i][c - 1] || 0) : 0, times = t.slice(0, c), left = p.left[i].slice(0, c), sure = p.checked ? p.checked[i].slice(0, c) : null;
          if (more && ms > was) { const f = (ms - was) / Math.max(1, t[c] - was); cut.push(q[2 * c - 2] + (q[2 * c] - q[2 * c - 2]) * f, q[2 * c - 1] + (q[2 * c + 1] - q[2 * c - 1]) * f); times.push(ms); left.push(ms); if (sure) sure.push(p.checked[i][c]); }
          if (cut.length < 4) return;
          o.pieces.push(cut); o.times.push(times); o.left.push(left); if (sure) o.checked.push(sure);
        });
        if (p.doors) o.doors = p.doors.map((d, i) => (d.state && k.doors[i] > ms && ms < to ? Object.assign({}, d, { state: 0 }) : d));
        if (p.jumps) o.jumps = p.jumps.filter(j => j.to <= ms);
        return o;
      });
      const now = place(ms);
      if (now) { now.turn = null; for (let i = 1; i <= 12 && now.turn === null; i++) { const b = place(ms - i * 700); if (b && b.panel === now.panel && Math.hypot(now.x - b.x, now.y - b.y) > path.line) now.turn = Math.atan2(now.y - b.y, now.x - b.x); } }
      return { path: Object.assign({}, path, { panels }), now, told: { placed: told.placed.filter(e => whenOf(e) <= ms), rest: told.rest.filter(e => whenOf(e) <= ms) }, active: told.placed.filter(e => e.until && whenOf(e) <= ms && ms < e.until + (path.clock || 0)) };
    };
    return { from, to, at, whenOf };
  }
  // (2026-12-25, the owner: "I want the replay data from the mission to also include like defense targets health", "As it
  // changes") What was guarded and its health over time, of a kept row: [{ key, name, unit, max, low, points: [[at, until,
  // value]] }] by the PC's clock (the path's), in order of time; low: the least seen. Odd ones are left out.
  const HEALTH_GAP = 15000;
  function healthOf(row) {
    const from = Number(row && row.startedAt), all = [].concat((row && row.health) || []), out = [];
    if (!(from > 0)) return out;
    for (const h of all.slice(0, 8)) {
      if (!h || typeof h.name !== 'string' || typeof h.points !== 'string' || !(h.max > 0)) continue;
      const points = h.points.split(';').slice(0, 2000).map(t => t.split(' ').map(Number)).filter(p => p.length === 3 && p.every(Number.isFinite) && p[1] >= p[0] && p[2] >= 0).map(p => [from + p[0], from + p[1], p[2]]).sort((a, b) => a[0] - b[0]);
      if (points.length) out.push({ key: String(h.key), name: h.name.slice(0, 40), unit: String(h.unit), max: h.max, low: Math.min(...points.map(p => p[2])), points });
    }
    return out;
  }
  // From when to when each value stood: until the next one, but not over a stretch where it could not be read.
  function healthSpans(h) {
    return h.points.map((p, i) => { const next = i + 1 < h.points.length ? h.points[i + 1][0] : Infinity; return { from: p[0], to: next - p[1] <= HEALTH_GAP ? next : p[1] + (next === Infinity ? HEALTH_GAP : 0), value: p[2], share: Math.min(1, p[2] / h.max) }; });
  }
  // Its value at a moment: { value, share }, or null when it was not read then.
  function healthAt(h, at) { const s = healthSpans(h).filter(q => q.from <= at && at <= q.to).pop(); return s ? { value: s.value, share: s.share } : null; }

  // The player at a moment of the playback: a white arrow the way they went, a ring while they stood; faint while the place
  // is not known. dx, dy as for drawPanel.
  function drawPlayer(ctx, path, panel, now, dx, dy) {
    const x = now.x - panel.x + (dx || 0), y = now.y - panel.y + (dy || 0), r = Math.max(9, path.dot * 1.5);
    ctx.save(); ctx.globalAlpha = now.known ? 1 : 0.45; ctx.translate(x, y); ctx.lineJoin = 'round'; ctx.fillStyle = 'rgb(255,255,255)'; ctx.strokeStyle = EDGE; ctx.lineWidth = Math.max(2, r * 0.25);
    ctx.beginPath();
    if (now.turn === null) ctx.arc(0, 0, r * 0.7, 0, Math.PI * 2);
    else { ctx.rotate(now.turn); ctx.moveTo(r * 1.2, 0); ctx.lineTo(-r * 0.8, r * 0.85); ctx.lineTo(-r * 0.4, 0); ctx.lineTo(-r * 0.8, -r * 0.85); ctx.closePath(); }
    ctx.stroke(); ctx.fill(); ctx.restore();
  }
  // What is going on just now (playback's active: an excavator that runs, a kill zone): its icon in a bright ring with a wide
  // soft one round it, so it stands out from what is over.
  function drawActive(ctx, path, panel, event, dx, dy) {
    const x = event.x - panel.x + (dx || 0), y = event.y - panel.y + (dy || 0), r = Math.max(9, path.dot * 1.35) * 1.25; if (event.zone) drawZone(ctx, path, panel, event, dx, dy);
    ctx.save(); ctx.fillStyle = ctx.strokeStyle = event.type.colour; ctx.globalAlpha = 0.22; ctx.beginPath(); ctx.arc(x, y, r * 2.6, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1; ctx.lineWidth = Math.max(2, path.line); ctx.beginPath(); ctx.arc(x, y, r * 1.6, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    drawIcon(ctx, event.type, x, y, r);
  }
  // An event that has just happened: its icon large, a ring going out from it (age: 0 now, 1 over) and, with words, what it
  // was on a plate above it, kept inside a picture of w by h.
  function drawFresh(ctx, path, panel, event, age, words, dx, dy, w, h) {
    const x = event.x - panel.x + (dx || 0), y = event.y - panel.y + (dy || 0), r = Math.max(9, path.dot * 1.35) * (1 + 0.6 * (1 - age)), size = Math.max(13, Math.round(path.dot * 1.9));
    ctx.save(); ctx.globalAlpha = 1 - age; ctx.strokeStyle = event.type.colour; ctx.lineWidth = Math.max(2, path.line); ctx.beginPath(); ctx.arc(x, y, r * (1.2 + 2.2 * age), 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
    drawIcon(ctx, event.type, x, y, r);
    if (words) {
      ctx.font = '600 ' + size + 'px "Segoe UI", sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      const tw = ctx.measureText(words).width + size, th = size * 1.6, px = Math.max(0, Math.min(w - tw, x - tw / 2)); let py = y - r * 1.5 - th; if (py < 0) py = Math.min(h - th, y + r * 1.5);
      ctx.fillStyle = 'rgba(18,20,24,0.9)'; ctx.fillRect(px, py, tw, th); ctx.fillStyle = event.type.colour; ctx.fillRect(px, py, 3, th); ctx.fillStyle = 'rgb(255,255,255)'; ctx.fillText(words, px + size * 0.55, py + th / 2);
    }
    ctx.restore();
  }

  const api = { finishedWords, LINE, START, END, playback, healthOf, healthSpans, healthAt, drawPlayer, drawFresh, drawActive, lasting, zones, parse, drawPanel, colourAt, wayOf, marksOf, drawMark, DOORS, DOOR_WORDS, drawDoors, BEACON, JUMP, BLINK, drawJumps, checkedPart, uncheckedOf, eventsOf, typeKeys, typeByKey, legendOf, drawIcon, drawEvents, turned, fileName, pointAt };
  global.PantheonTrailMap = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
