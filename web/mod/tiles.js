// Players' map tiles, looked at one room at a time: the owner says which are right, corrects them, or marks a piece as wrong
// (src/mod, tiles and reviews; only the owner is let in). Decisions stay drafts on the relay until they are sent on, which
// asks for the passkey; the weekly program then puts them into every player's map tiles. The lines come from players'
// PCs: they are drawn from checked numbers alone, and nothing here says whose a tile is.
import { across, box, close, crossed, cut, doorEnds, doorOf, DOORS_MOST, inside, lay, looksLike, moved, nearest, open, rooms, SAME, shapeOf, SMALLEST } from './shape.js';
import { dropSpot, GENERAL, isSaid, isShape, KINDS, meet, MISSIONS, moveSpot, sameTag, say, seen, setSpot, shared, SPOTS_MOST, tagMission, tagName, TAGS_MOST, takeBack, told } from './tags.js';
import { roomName, tileset } from './words.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, props = {}, ...kids) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) if (v !== undefined && v !== null) el.setAttribute(k, v); el.append(...kids.flat().filter(Boolean)); return el; };
const path = (points, ring) => `M${points.map((p) => p.map((n) => Math.round(n * 100) / 100).join(' ')).join('L')}${ring ? 'Z' : ''}`;
const TOOLS = [['look', 'Move', 'Drag to move the picture. The wheel, or the buttons on it, zoom.'], ['cut', 'Cut', 'Draw a line right across the tile where one room ends and the next begins. Then leave out the part that doesn\'t belong.'],
  ['edge', 'Move the edge', 'Drag a round point of the edge. Drag a small one to add a point there.'], ['door', 'Add a door', 'Draw a line along the edge, from one side of the opening to the other.'],
  ['take', 'Take away', 'Press a door, an inner wall, a point of the edge or a numbered spot.']];
const PLACE = 'Press each place on the tile where it is. Then press Done.', PLACE_ONE = 'Press the right place on the tile.', FULL = `A tag has at most ${SPOTS_MOST} spots, and as many wrong places.`;

let on = null;      // the tileset being looked at: { set, rooms, at (the open room), tool, view, through, others, placing (the tag whose spots are pressed next: [part, tag], with the spot when one is moved) }
export const looking = () => !!on;
export const leave = () => { on = null; };
export const lookAt = (set) => { on = { set, rooms: null, at: null, tool: 'look', view: null, through: true, others: true }; };

// kit: what the page itself has ($, h, ask, press, tell, openBox, cancel, some, show, here).
export async function reviewPage(kit) {
  const mine = on;
  if (!mine.rooms) {
    const said = kit.h('p', { class: 'dim', role: 'status' }, 'Reading the tiles...'); kit.$('page').replaceChildren(said);
    const samples = []; let after = 0;
    do { const r = await kit.ask('tiles', { set: mine.set, after }); samples.push(...r.samples); after = r.next; } while (after && samples.length < 1000);
    const { reviews } = await kit.ask('reviews', { set: mine.set });
    said.textContent = 'Finding the same rooms...';
    let last = performance.now();
    const found = await rooms(samples, async () => { if (performance.now() - last > 30) { await new Promise((ok) => setTimeout(ok)); last = performance.now(); } return on === mine && kit.here() === 'tiles'; });
    if (!found) return [];
    mine.rooms = arrange(found, reviews);
    mine.at = mine.rooms.find((r) => !r.done) || (matchMedia('(min-width:821px)').matches ? mine.rooms[0] : null) || null;
  }
  return draw(kit);
}

// Each room with its decision (own), or done because it is a part of a tile decided elsewhere (part). Rooms left to look at
// come first, those most networks sent before the others.
const same = (room, shape) => { const f = lay(room.versions[0].shape, shape); return !!f && f.off <= SAME; };
function arrange(found, reviews) {
  const list = found.map((r) => ({ ...r, own: null, part: false }));
  for (const v of reviews) {
    let room = list.find((r) => r.versions.some((x) => x.mark === v.src));
    const raw = v.was || v.tiles?.[0];
    if (!room && raw) {
      // The PC's own tile is gone or has been replaced since: what was looked at stands in for it.
      const tile = open(raw), shape = shapeOf(tile); room = list.find((r) => !r.own && same(r, shape));
      const kept = { mark: v.src, pc: null, net: null, day: null, tile, shape };
      if (room) room.versions.push(kept); else list.push(room = { versions: [kept], own: null, part: false });
    }
    if (room && !room.own) room.own = v;
  }
  relate(list);
  for (const r of list) { r.nets = new Set(r.versions.map((v) => v.net).filter(Boolean)).size; r.pcs = new Set(r.versions.map((v) => v.pc).filter(Boolean)).size; r.name = roomName(r.versions.map((v) => v.tile.name).find(Boolean) || ''); }
  list.sort((a, b) => a.done - b.done || b.nets - a.nets || b.pcs - a.pcs || b.versions[0].shape.across - a.versions[0].shape.across);
  list.forEach((r, i) => { r.title = r.name ? `Room ${i + 1}: ${r.name}` : `Room ${i + 1}`; });
  return list;
}
// A room without a decision that is the same as a tile kept elsewhere (half of a tile cut in two) needs none.
function relate(list) {
  const kept = list.flatMap((r) => (r.own?.tiles || []).map((t) => shapeOf(open(t))));
  for (const r of list) { if (!r.older) r.part = !r.own && kept.some((k) => same(r, k)); r.done = r.part || !!r.own && !r.own.back; }
}
function state(r) {
  const o = r.own;
  if (o?.back) return ['Taken back, not sent yet', 'look'];
  if (!o) return r.part ? ['Part of a tile you corrected', 'good'] : ['To check', 'hint'];
  return [`${!o.tiles.length ? 'Wrong piece' : o.was ? 'Corrected' : 'Right'}${o.waiting ? ', not sent yet' : ''}`, o.waiting ? 'look' : o.tiles.length ? 'good' : 'bad'];
}

// What is being worked on in a room: the parts of the tile, with what was undone kept apart.
function workOf(r) {
  if (r.work) return r.work;
  const at = r.own && !r.own.back ? r.versions.findIndex((v) => v.mark === r.own.src) : r.versions.reduce((b, v, i) => (v.tile.q > r.versions[b].tile.q ? i : b), 0);
  return start(r, Math.max(0, at));
}
function start(r, at) {
  const v = r.versions[at], own = r.own && !r.own.back && r.own.src === v.mark ? r.own : null;
  const parts = own?.tiles.length ? own.tiles.map((t) => ({ tile: open(t), keep: true })) : [{ tile: structuredClone(v.tile), keep: true }];
  // Players' tags and spots the owner said nothing of aren't in the decision: they are shown again beside its own.
  if (own) for (const g of v.tile.tags) if (g.spots.length || !parts.some((p) => p.tile.tags.some((x) => sameTag(x, g)))) shared(g, parts.length, (at) => parts.findIndex((p) => inside(at, p.tile.outline))).forEach((x, i) => x && meet(parts[i].tile.tags, x));
  if (on) { on.view = null; if (on.tool === 'place') on.tool = 'look'; }
  return (r.work = { at, parts, changed: !!own?.was && own.tiles.length > 0, touched: false, before: [] });
}
// lines: whether the tile's lines or doors change, which makes it a corrected one. A tag alone doesn't.
function change(w, make, lines = true) { const was = structuredClone(w.parts), had = w.changed; if (make() === false) { w.parts = was; return; } w.before.push([was, had]); w.touched = true; if (lines) w.changed = true; }

// ---- the page ----
function draw(kit) {
  const { h, press, some } = kit, { rooms: list, at: now } = on, name = tileset(on.set), left = list.filter((r) => !r.done).length, waiting = list.filter((r) => r.own?.waiting);
  const again = () => { if (kit.here() === 'tiles' && on) kit.$('page').replaceChildren(...draw(kit)); };
  const top = h('div', { class: 'row apart' }, h('div', { class: 'close' }, h('button', { type: 'button', class: 'link', onclick: () => { leave(); kit.show(); } }, 'All tilesets'), h('h2', {}, `${name.place}: ${name.kind}`),
    h('p', { class: 'dim' }, list.length ? `${some(list.length, 'room')}, ${left ? `${left} to check` : 'all checked'}.` : '')),
  h('div', { class: 'row' }, press('Read again', async () => { lookAt(on.set); await kit.show(); }), waiting.length > 0 && h('button', { type: 'button', class: 'main', onclick: () => sendBox(kit, waiting) }, `Send ${some(waiting.length, 'decision')}...`)));
  if (!list.length) return [h('div', { class: 'stack' }, top, h('div', { class: 'card empty' }, 'No player\'s Pantheon has sent a tile of this set yet.'))];
  const item = (r) => { const [words, tone] = state(r); return h('button', { type: 'button', class: 'item tile', 'aria-current': now === r && 'true', onclick: () => { on.at = r; on.view = null; if (on.tool === 'place') on.tool = 'look'; again(); (matchMedia('(min-width:821px)').matches ? document.querySelector('.item[aria-current]') : kit.$('page')).focus(); } },
    small(r.versions[0].tile), h('div', {}, h('b', {}, r.title), h('span', {}, r.pcs ? `${some(r.pcs, 'PC')} on ${some(r.nets, 'network')}` : 'No longer sent by any PC'), h('span', { class: tone }, words), tagsOf(r) && h('span', {}, tagsOf(r)))); };
  return [h('div', { class: 'stack' }, top, h('div', { class: `split${now ? ' open' : ''}` }, h('div', { class: 'card list tiles' }, list.map(item)), h('div', { class: 'detail' }, now ? roomCard(kit, now, again) : null)))];
}
const tagsOf = (r) => [...new Set((r.own?.tiles || []).flatMap((t) => (t.tags || []).filter((g) => g.by !== 'no').map(tagName)))].join(', ');
function small(t) { const b = box(t), m = Math.max(b.w, b.h) * 0.06; return s('svg', { class: 'small', viewBox: `${b.x - m} ${b.y - m} ${b.w + 2 * m} ${b.h + 2 * m}`, 'aria-hidden': 'true' }, s('path', { d: path(t.outline, true), class: 'ground' }), t.walls.map((w) => s('path', { d: path(w), class: 'wall' }))); }

function roomCard(kit, r, again) {
  const { h, press, some, tell } = kit, w = workOf(r), v = r.versions[w.at], [words, tone] = state(r), kept = w.parts.filter((p) => p.keep);
  const why = kept.some((p) => crossed(p.tile.outline)) ? 'The edge crosses itself. Move the point back, or undo.' : kept.some((p) => across(p.tile.outline) < SMALLEST) ? 'A part you keep is too small to be known again by its lines. Leave it out.' : '';
  const tool = (k, label) => h('button', { type: 'button', 'aria-pressed': String(on.tool === k), onclick: () => { on.tool = k; again(); } }, label);
  const save = async (body, said) => {
    const src = body.src ?? (r.own ? r.own.src : v.mark), { sum } = await kit.ask('reviews', { do: 'save', set: on.set, ...body, src });
    r.own = body.back ? (r.own.out ? { ...r.own, sum, tiles: undefined, was: undefined, back: true, waiting: true } : null) : { src, sum, tiles: body.tiles, was: body.was, waiting: true, out: r.own?.out };
    relate(on.rooms); r.work = null; tell(said);
    const next = body.back ? r : on.rooms.find((x) => !x.done) || r; on.at = next; on.view = null; again();
  };
  // Decided anew on another PC's version: the older decision about this room goes, so that there is one.
  const decide = async (tiles, was, said) => { if (r.own && r.own.src !== v.mark) await kit.ask('reviews', { do: 'save', set: on.set, src: r.own.src, back: true }).then(({ sum }) => { if (r.own.out) on.rooms.push(goneRoom(r, sum)); r.own = null; }); await save({ tiles, was, src: v.mark }, said); };
  const right = () => { const many = kept.length > 1; return decide(kept.map((p) => close(many ? { ...p.tile, ref: ref() } : p.tile)), w.changed ? close(v.tile) : null, w.changed ? 'Kept as corrected.' : 'Kept as right.'); };
  const step = (d) => () => { start(r, (w.at + d + r.versions.length) % r.versions.length); again(); };
  return h('article', { class: 'card stack' }, h('button', { class: 'back', type: 'button', onclick: () => { on.at = null; again(); } }, 'Back to the list'),
    h('div', { class: 'row apart' }, h('h2', {}, r.title), h('span', { class: `chip ${tone}` }, words)),
    h('div', { class: 'row apart' }, h('p', { class: 'dim' }, `${some(w.parts[0].tile.missions, 'mission')} on that PC, sharpness ${v.tile.q} of 100${v.day ? `, sent ${kit.utcDay(v.day)}` : ''}`),
      r.versions.length > 1 && h('div', { class: 'row' }, h('button', { type: 'button', 'aria-label': 'The version before', onclick: step(-1) }, '\u2039'), h('span', {}, `Version ${w.at + 1} of ${r.versions.length}`), h('button', { type: 'button', 'aria-label': 'The next version', onclick: step(1) }, '\u203a'),
        h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: on.others, onchange: (e) => { on.others = e.currentTarget.checked; again(); } }), 'Show the others behind it'))),
    h('div', { class: 'row' }, h('div', { class: 'seg', role: 'group', 'aria-label': 'What the pointer does' }, TOOLS.map(([k, label]) => tool(k, label))), h('button', { type: 'button', disabled: !w.before.length, onclick: () => { [w.parts, w.changed] = w.before.pop(); if (on.tool === 'place') on.tool = 'look'; w.touched = w.before.length > 0; again(); } }, 'Undo')),
    h('p', { class: 'dim', role: 'status' }, on.tool === 'place' ? (on.placing.length > 2 ? PLACE_ONE : PLACE) : TOOLS.find(([k]) => k === on.tool)[2], on.tool === 'place' && [' ', h('button', { type: 'button', onclick: () => { on.tool = 'look'; again(); } }, 'Done')]),
    on.tool === 'cut' && h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: on.through, onchange: (e) => { on.through = e.currentTarget.checked; } }), 'There is a way through at the cut: both parts get a door there'),
    board(kit, r, w, again),
    w.parts.length > 1 && h('ul', { class: 'lines' }, w.parts.map((p, i) => h('li', { class: 'row apart' }, h('span', {}, h('b', { class: `part${i % 4}` }, `Part ${i + 1}`), p.keep ? ' is a tile of its own.' : ' is left out.'), h('button', { type: 'button', onclick: () => { change(w, () => { p.keep = !p.keep; w.parts = w.parts.map((x) => ({ ...x })); }); again(); } }, p.keep ? 'Leave it out' : 'Keep it')))),
    tagList(kit, w, again),
    why && h('p', { class: 'warn', role: 'alert' }, why),
    h('div', { class: 'row' }, press(w.changed ? `Keep ${kept.length > 1 ? `these ${kept.length} tiles` : 'the corrected tile'}` : kept.some((p) => p.tile.tags.some(told)) ? 'Right, with these tags' : 'Right as it is', right, { class: 'main', disabled: !!why || !kept.length }),
      press('Wrong piece', () => decide([], close(v.tile), 'Marked as wrong.'), { class: 'danger' }), r.own && !r.own.back && press('Take my decision back', () => save({ back: true }, 'Taken back.'))),
    h('p', { class: 'dim' }, h('small', {}, 'Right: this tile is taken, and its borders, doors and tags stay as you left them. Wrong piece: a tile like this is never taken, however many players send it. Nothing reaches players until you press Send.')));
}
// A sent decision that another one replaces stays in the list until its end is sent on too.
const goneRoom = (r, sum) => { const v = r.versions.find((x) => x.mark === r.own.src); return { ...r, versions: [v], own: { ...r.own, sum, tiles: undefined, was: undefined, back: true, waiting: true }, part: true, older: true, work: null, title: `${r.title} (older decision)` }; };
const ref = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(9)))).replace(/\+/g, '-').replace(/\//g, '_');

// ---- what the room is for ----
const looks = (t) => { const k = looksLike(t); return k ? `By its lines: ${KINDS[k][0].toLowerCase()}. Press a shape if that is wrong.` : ''; };
// A spot's number, on the drawing and in the list: the tag's own, with the spot's when there are several.
const spotNo = (k, j, g) => (g.spots.length > 1 ? `${k + 1}.${j + 1}` : `${k + 1}`);
function tagList(kit, w, again) {
  const { h } = kit, many = w.parts.length > 1, all = w.parts.flatMap((p, i) => (p.keep ? p.tile.tags.map((g, n) => ({ g, i, n })).filter(({ g }) => !isShape(g)) : []));
  const act = (label, run, words) => h('button', { type: 'button', 'aria-label': words, onclick: () => { change(w, () => { if (run() === false) { kit.tell(FULL, true); return false; } }, false); on.tool = on.tool === 'place' ? 'look' : on.tool; again(); } }, label);
  const place = (...to) => () => { on.tool = 'place'; on.placing = to; again(); };
  const kinds = (p, i) => p.keep && h('div', { class: 'row' }, many && h('b', { class: `part${i % 4}` }, `Part ${i + 1}`), h('div', { class: 'seg', role: 'group', 'aria-label': many ? `What part ${i + 1} is` : 'What this tile is' },
    GENERAL.map((k) => h('button', { type: 'button', 'aria-pressed': String(isSaid(p.tile.tags, k)), onclick: () => { change(w, () => { if (!isSaid(p.tile.tags, k) && p.tile.tags.length >= TAGS_MOST) { kit.tell(`A tile has at most ${TAGS_MOST} tags.`, true); return false; } say(p.tile.tags, k); }, false); if (on.tool === 'place') on.tool = 'look'; again(); } }, KINDS[k][0]))),
    !p.tile.tags.some((g) => isShape(g) && g.by === 'yes') && h('small', {}, looks(p.tile)));
  return h('div', { class: 'tags stack' }, h('h3', {}, 'What this tile is'), w.parts.map(kinds), h('div', { class: 'row apart' }, h('h3', {}, 'What happens in this room'), h('button', { type: 'button', onclick: () => tagBox(kit, w, again) }, 'Add a tag...')),
    !all.length && h('p', { class: 'dim' }, 'No tags yet, such as a Spy vault or a defense target.'),
    all.length > 0 && h('ul', { class: 'lines' }, all.map(({ g, i, n }, k) => {
      const name = tagName(g), tags = w.parts[i].tile.tags, said = g.by === 'no' ? 'you said it is wrong' : g.by ? 'your word' : 'learned from players\' maps';
      return h('li', { class: 'stack' }, h('div', { class: 'row apart' }, h('span', { class: g.by === 'no' && 'struck' }, h('b', {}, `${k + 1}. ${name}`), h('div', { class: 'dim' }, [tagMission(g), many && `part ${i + 1}`, seen(g), said].filter(Boolean).join(', '))),
        h('div', { class: 'row' }, g.by !== 'no' && h('button', { type: 'button', 'aria-label': `Mark spots of ${name}`, onclick: place(i, n) }, 'Mark spots'),
          !g.by && [act('Right', () => { g.by = 'yes'; }, `${name} is right`), act('Wrong', () => { g.by = 'no'; }, `${name} is wrong`)],
          told(g) && act(g.n ? 'Take back' : 'Take away', () => { takeBack(tags, g); }, g.n ? `Take back what you said of ${name}` : `Take away ${name}`))),
      g.by !== 'no' && g.spots.length + g.gone.length > 0 && h('ul', { class: 'spots' }, g.spots.map((x, j) => {
        const it = `spot ${spotNo(k, j, g)} of ${name}`;
        return h('li', { class: 'row apart' }, h('span', {}, `Spot ${spotNo(k, j, g)}: `, h('span', { class: 'dim' }, x.n ? `learned, seen there ${x.n === 1 ? 'once' : `in ${x.n} missions`}` : 'your word')), h('div', { class: 'row' }, x.n > 0 && act('Right', () => setSpot(g, x.at), `${it} is right`),
          h('button', { type: 'button', 'aria-label': `Move ${it}`, onclick: place(i, n, j) }, 'Move'), act(x.was ? 'Wrong' : 'Take away', () => dropSpot(g, x), x.was ? `${it} is wrong` : `Take away ${it}`)));
      }), g.gone.map((x) => h('li', { class: 'row apart' }, h('span', { class: 'dim' }, 'A place you said is wrong, crossed out on the tile'), act('Take back', () => { g.gone.splice(g.gone.indexOf(x), 1); if (x.was && g.spots.length < SPOTS_MOST) g.spots.push({ at: x.at, n: x.was, was: x.was }); }, `Take back a wrong place of ${name}`)))));
    })));
}
function tagBox(kit, w, again) {
  const { h } = kit, kept = w.parts.map((p, i) => i).filter((i) => w.parts[i].keep), option = ([v, words]) => h('option', { value: v }, words);
  const word = h('input', { maxlength: 32, placeholder: 'boss-door' }), other = h('label', { class: 'field', hidden: true }, h('span', {}, 'Your word for it, in small letters and hyphens'), word), kind = h('select', { onchange: () => { other.hidden = kind.value !== '*'; suggest(); } }, Object.entries(KINDS).filter(([k]) => !isShape({ kind: k })).sort((a, b) => a[1][0].localeCompare(b[1][0])).map(([k, [words]]) => option([k, words])), option(['*', 'Something else...']));
  const mission = h('select', {}), label = h('input', { maxlength: 8 }), part = h('select', {}, kept.map((i) => option([i, `Part ${i + 1}`]))), mark = h('input', { type: 'checkbox' }), bad = h('p', { class: 'warn', role: 'alert', hidden: true });
  // The missions it goes with; for one that goes with all, or an own word, every mission.
  const suggest = () => { const [, ...of] = KINDS[kind.value] || []; mission.replaceChildren(...(of.length ? of.map((m) => [m, MISSIONS[m] || m]) : [['', 'Any mission'], ...Object.entries(MISSIONS)]).map(option)); }; suggest();
  const field = (words, el) => h('label', { class: 'field' }, h('span', {}, words), el), refuse = (words) => { bad.textContent = words; bad.hidden = false; };
  kit.openBox('Add a tag', field('What it is', kind), other, field('In which missions', mission), field('Letter or number, if there are several (vault A)', label), kept.length > 1 && field('Which part', part),
    h('label', { class: 'tick' }, mark, 'Then mark where it is on the tile'), bad,
    h('div', { class: 'row end' }, kit.cancel(), h('button', { type: 'button', class: 'main', onclick: () => {
      const i = kept.length > 1 ? Number(part.value) : kept[0], tags = w.parts[i]?.tile.tags, g = { kind: kind.value === '*' ? word.value.trim() : kind.value, mission: mission.value, label: label.value.trim().toUpperCase(), n: 0, of: 0, by: 'yes', spots: [], gone: [] };
      if (!tags) return refuse('Keep a part of the tile first.');
      if (!/^[a-z][a-z-]{0,31}$/.test(g.kind)) return refuse('Use small letters and hyphens only, such as boss-door.');
      if (!/^[A-Za-z0-9]{0,8}$/.test(g.label)) return refuse('Use letters and numbers only, eight at most.');
      if (tags.length >= TAGS_MOST) return refuse(`A tile has at most ${TAGS_MOST} tags.`);
      if (tags.some((x) => sameTag(x, g))) return refuse('This tile has that tag already. Mark another spot of it in the list instead.');
      change(w, () => { tags.push(g); }, false);
      if (mark.checked) { on.tool = 'place'; on.placing = [i, tags.length - 1]; }
      kit.$('box').close(); again();
    } }, 'Add it')));
}

// ---- the drawing ----
function board(kit, r, w, again) {
  const v = r.versions[w.at], b = box(v.tile), m = Math.max(b.w, b.h) * 0.08, whole = { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m };
  on.view ??= { ...whole };
  const svg = s('svg', { class: `board tool-${on.tool}`, role: 'img', 'aria-label': `${r.title}, drawn from above` }), px = () => on.view.w / Math.max(1, Math.min(svg.clientWidth || 600, (svg.clientHeight || 420) * on.view.w / on.view.h));
  const frame = () => svg.setAttribute('viewBox', `${on.view.x} ${on.view.y} ${on.view.w} ${on.view.h}`);
  const zoom = (times, at) => { const o = on.view, wide = Math.min(whole.w * 1.5, Math.max(whole.w / 16, o.w / times)), k = wide / o.w, p = at || [o.x + o.w / 2, o.y + o.h / 2]; on.view = { x: p[0] - (p[0] - o.x) * k, y: p[1] - (p[1] - o.y) * k, w: wide, h: o.h * k }; frame(); paint(); };
  const where = (e) => { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse()); return [p.x, p.y]; };
  const behind = on.others ? r.versions.filter((x) => x !== v && x.mark !== v.mark).slice(0, 12).map((x) => { const f = lay(v.shape, x.shape); return f && s('path', { d: path(moved(x.tile, f).outline, true), class: 'other' }); }) : [];
  const line = s('path', { class: 'drawn' });
  function paint() {
    const u = px();
    svg.replaceChildren(...behind.filter(Boolean), ...w.parts.flatMap((p, i) => [s('path', { d: path(p.tile.outline, true), class: `ground part${w.parts.length > 1 ? i % 4 : ''}${p.keep ? '' : ' out'}` }),
      ...p.tile.walls.map((l, n) => s('path', { d: path(l), class: `wall${p.keep ? '' : ' out'}`, 'data-wall': `${i} ${n}` })), ...p.tile.doors.map((d, n) => s('path', { d: path(doorEnds(d)), class: `door${p.keep ? '' : ' out'}`, 'data-door': `${i} ${n}` })),
      ...(p.keep && (on.tool === 'edge' || on.tool === 'take') ? p.tile.outline.flatMap((q, n) => { const z = p.tile.outline[(n + 1) % p.tile.outline.length];
        return [on.tool === 'edge' && Math.hypot(q[0] - z[0], q[1] - z[1]) > 22 * u && s('circle', { cx: (q[0] + z[0]) / 2, cy: (q[1] + z[1]) / 2, r: 4 * u, class: 'between', 'data-add': `${i} ${n}` }), s('circle', { cx: q[0], cy: q[1], r: 7 * u, class: 'point', 'data-point': `${i} ${n}` })]; }) : [])].filter(Boolean)), ...marks(u), line);
  }
  // Each tag's spots, with their numbers in the list: full for the owner's word, hollow for learned ones, a cross where it is not.
  function marks(u) {
    return w.parts.flatMap((p, i) => (p.keep ? p.tile.tags.map((g, n) => [g, i, n]).filter(([g]) => !isShape(g)) : [])).flatMap(([g, i, n], k) => (g.by === 'no' ? [] : [
      ...g.gone.map(({ at: [x, y] }) => s('path', { d: `M${x - 6 * u} ${y - 6 * u}l${12 * u} ${12 * u}m0 ${-12 * u}l${-12 * u} ${12 * u}`, class: 'gone' })),
      ...g.spots.flatMap((x, j) => { const no = spotNo(k, j, g); return [s('circle', { cx: x.at[0], cy: x.at[1], r: 11 * u, class: `tag${x.n ? ' learned' : ''}`, 'data-spot': `${i} ${n} ${j}` }), s('text', { x: x.at[0], y: x.at[1], 'font-size': (no.length > 2 ? 10 : 13) * u, class: `tag${x.n ? ' learned' : ''}` }, no)]; })]));
  }
  let drag = null;
  const redraw = () => { on.at = r; again(); };
  svg.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    const p = where(e), hit = e.target.dataset, pick = (t) => t.split(' ').map(Number);
    if (on.tool === 'place') {
      const [i, n, j] = on.placing, tile = w.parts[i]?.tile, g = tile?.tags[n];
      if (!g || (j !== undefined && !g.spots[j])) { on.tool = 'look'; return redraw(); }
      if (!inside(p, tile.outline)) return kit.tell('Press a place inside the tile.', true);
      change(w, () => { if (!(j === undefined ? setSpot(g, p) : moveSpot(g, g.spots[j], p))) { kit.tell(FULL, true); return false; } }, false); if (j !== undefined) on.tool = 'look'; return redraw();
    }
    if (on.tool === 'take') {
      if (hit.spot) { const [i, n, j] = pick(hit.spot), g = w.parts[i].tile.tags[n]; change(w, () => { if (!dropSpot(g, g.spots[j])) { kit.tell(FULL, true); return false; } }, false); return redraw(); }
      const [i, n] = pick(hit.wall || hit.door || hit.point || '-1 0'); if (i < 0) return;
      const t = w.parts[i].tile;
      if (hit.point && t.outline.length < 4) return kit.tell('An edge needs three points.', true);
      change(w, () => { (hit.wall ? t.walls : hit.door ? t.doors : t.outline).splice(n, 1); }); return redraw();
    }
    e.preventDefault(); svg.setPointerCapture(e.pointerId);
    if (on.tool === 'edge' && (hit.point || hit.add)) {
      const [i, n] = pick(hit.point || hit.add), was = structuredClone(w.parts), had = w.changed, ring = w.parts[i].tile.outline;
      if (hit.add) ring.splice(n + 1, 0, p);
      drag = { ring, n: hit.add ? n + 1 : n, was, had };
    } else if (on.tool === 'cut' || on.tool === 'door') drag = { from: p };
    else drag = { pan: [e.clientX, e.clientY], view: { ...on.view } };
  });
  svg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (drag.pan) { const u = px(); on.view = { ...drag.view, x: drag.view.x - (e.clientX - drag.pan[0]) * u, y: drag.view.y - (e.clientY - drag.pan[1]) * u }; return frame(); }
    const p = where(e); drag.to = p;
    if (drag.ring) { drag.ring[drag.n] = p; paint(); } else line.setAttribute('d', path([drag.from, p]));
  });
  const end = (e) => {
    const d = drag; drag = null; if (!d || d.pan) return;
    if (d.ring) { if (!d.to) { w.parts = d.was; return paint(); } w.before.push([d.was, d.had]); w.changed = w.touched = true; return redraw(); }
    line.removeAttribute('d'); if (e.type === 'pointercancel' || !d.to) return;
    if (on.tool === 'cut') {
      const mid = [(d.from[0] + d.to[0]) / 2, (d.from[1] + d.to[1]) / 2], order = w.parts.map((x, i) => i).filter((i) => w.parts[i].keep).sort((x, y) => inside(mid, w.parts[y].tile.outline) - inside(mid, w.parts[x].tile.outline));
      let why = '';
      for (const i of order) { const o = cut(w.parts[i].tile, d.from, d.to, on.through); if (o.halves) { if (w.parts.length > 7) return kit.tell('Eight parts are the most.', true); change(w, () => { w.parts.splice(i, 1, ...o.halves.map((tile) => ({ tile, keep: true }))); }); return redraw(); } why ||= o.why; }
      return kit.tell(why || 'Nothing to cut here.', true);
    }
    const door = doorOf(d.from, d.to), at = [door[0], door[1]], on1 = w.parts.filter((x) => x.keep).map((x) => ({ x, far: nearest(at, x.tile.outline, true).far })).sort((x, y) => x.far - y.far)[0];
    if (door[3] < 3) return;
    if (!on1 || on1.far > 8) return kit.tell('Draw the door along the tile\'s edge.', true);
    if (on1.x.tile.doors.length >= DOORS_MOST) return kit.tell(`A tile has at most ${DOORS_MOST} doors.`, true);
    change(w, () => { on1.x.tile.doors.push(door); }); redraw();
  };
  svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
  svg.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, where(e)); }, { passive: false });
  frame(); paint(); requestAnimationFrame(() => { if (svg.isConnected) paint(); });   // (once its size on the screen is known)
  const button = (label, words, run) => kit.h('button', { type: 'button', 'aria-label': words, title: words, onclick: run }, label);
  return kit.h('div', { class: 'boardbox' }, svg, kit.h('div', { class: 'zoom' }, button('+', 'Zoom in', () => zoom(1.5)), button('\u2212', 'Zoom out', () => zoom(1 / 1.5)), button('Whole', 'Show the whole tile', () => { on.view = { ...whole }; frame(); paint(); })));
}

// ---- sending ----
function sendBox(kit, waiting) {
  const { h, some } = kit, right = waiting.filter((r) => r.own.tiles?.length), wrong = waiting.filter((r) => r.own.tiles && !r.own.tiles.length), back = waiting.filter((r) => r.own.back);
  kit.openBox('Send your decisions to players', h('ul', { class: 'lines' }, right.length > 0 && h('li', {}, `${some(right.reduce((n, r) => n + r.own.tiles.length, 0), 'tile')} that you found right or corrected`), wrong.length > 0 && h('li', {}, `${some(wrong.length, 'wrong piece')}, never to be taken`), back.length > 0 && h('li', {}, `${some(back.length, 'decision')} taken back`)),
    h('p', {}, 'The weekly program puts them into Pantheon\'s common map tiles, which are public and which every player\'s Pantheon fetches. Where you reviewed the same room on your PC, that review counts.'),
    back.length > 0 && h('p', { class: 'dim' }, 'A room that is out already stays out when you take its decision back, but players\' tiles may change it again.'),
    h('p', {}, h('small', {}, 'Your device then asks for your passkey: it confirms exactly these.')),
    h('div', { class: 'row end' }, kit.cancel(), kit.press('Send them', async () => {
      const { sent } = await kit.ask('reviews', { do: 'send', set: on.set, list: waiting.map((r) => [r.own.src, r.own.sum]) });
      kit.$('box').close(); kit.tell(sent === waiting.length ? `Sent. They go out with the next weekly set.` : `${sent} of ${waiting.length} were sent. The others had changed meanwhile: look at them again.`, sent !== waiting.length);
      lookAt(on.set); await kit.show();
    }, { class: 'main' })));
}
