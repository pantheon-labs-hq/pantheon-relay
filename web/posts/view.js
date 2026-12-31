// Draws the posts page. Everything is put on the page as text or as elements made here, never as HTML from a string:
// what a friend writes is shown exactly as they wrote it, and nothing in a post is ever a link or the address of a picture.
// Pictures of items come from Digital Extremes' own server, at addresses from this page's own list (pictures.json).
// What it draws has already gone through the app's own checks (engine/social-posts.js and social-cards.js, clean()).

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false && x !== ''));
  return el;
}
const some = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export function when(ms, now = Date.now()) {
  const min = Math.floor((now - ms) / 60000), d = new Date(ms), today = new Date(now);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `today, ${time}`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' }) + `, ${time}`;
}
// A time that stays right while the page is open: posts.js writes it anew every minute.
const clock = (ms) => h('time', { 'data-at': ms, datetime: new Date(ms).toISOString() }, when(ms));
// The game's own pictures, from Digital Extremes' server and nowhere else (the page's content policy allows only that folder).
// An address comes from this page's own lists (tools/make-pictures.mjs), by game id: an id that isn't in them gets none, so
// neither a post nor a friend can make a browser ask for anything of their choosing. No referrer is sent.
// none(): what to do when there is no picture after all.
const PICTURES = 'https://content.warframe.com/PublicExport/Lotus/', FILE = /^[A-Za-z0-9_\-./' ]{1,300}\.(png|jpg)!00_[A-Za-z0-9_+-]{1,80}$/;
function picture(lists, id, none) {
  const key = String(id).replace('/Lotus/', ''), list = lists.find((p) => p && Object.hasOwn(p.ids, key)), file = list && list.files[list.ids[key]];
  if (typeof file !== 'string' || !FILE.test(file) || file.includes('..')) return null;
  const img = h('img', { loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', alt: '' });
  img.addEventListener('error', none || (() => img.remove()), { once: true });
  img.src = PICTURES + encodeURI(file);
  return img;
}
const icon = (s, id, cls = '') => h('span', { class: `icon ${cls}`, 'aria-hidden': 'true' }, picture(s.pictures, id));
// The round picture beside a name: the glyph the player wears in Warframe, else the same letter and color as in the app.
// Which glyph comes sealed, from this player's own Pantheon: s.faces, { player: glyph id }; s.glyphs is the page's list.
function face(id, name, small, s) {
  const el = h('span', { class: small ? 'face s' : 'face', 'aria-hidden': 'true' });
  const letter = () => { el.style.background = `hsl(${PantheonProfile.hue(id)} 45% 38%)`; el.replaceChildren(PantheonProfile.letter(name)); };
  const img = Object.hasOwn(s.faces, id) ? picture([s.glyphs], s.faces[id], letter) : null;
  if (img) el.append(img); else letter();
  return el;
}

// ---- cards ----
// names: { id without /Lotus/: English name }, or null while it loads. A name it doesn't have is said, never the id.
const nameOf = (names, id) => (names && names[String(id).replace('/Lotus/', '')]) || '';
function mods(s, list) {
  const names = s.names;
  if (!list.length) return null;
  if (!names) return h('p', { class: 'dim' }, some(list.length, 'mod'));
  const known = list.map((m) => [nameOf(names, m.id), m.rank, m.id]).filter((x) => x[0]), rest = list.length - known.length;
  return h('ul', {}, known.map(([n, r, id]) => h('li', { class: 'tag pic' }, icon(s, id), h('span', {}, n, r ? h('span', { class: 'dim' }, ` rank ${r}`) : null))), rest ? h('li', { class: 'tag dim' }, `${rest} more`) : null);
}
// A map replay, as Pantheon draws and plays it (engine/replay-card-view.js): lines and times, no picture. A post keeps the same
// element when the page is drawn anew, so one that plays goes on.
const replays = new Map();
function replay(card, post) {
  const key = `${post} ${PantheonCards.size(card)}`, view = replays.get(key) || window.replayCardView(card);
  replays.delete(key); replays.set(key, view);
  if (replays.size > 6) replays.delete(replays.keys().next().value);
  return view;
}
const SLOT = { frame: 'Warframe', primary: 'Primary', secondary: 'Secondary', melee: 'Melee', companion: 'Companion', companionWeapon: 'Companion weapon', exalted: 'Exalted', exalted2: 'Exalted', exalted3: 'Exalted', archgun: 'Arch-gun', companionClaws: 'Claws', archwing: 'Archwing', archwingGun: 'Archwing gun', archwingMelee: 'Archwing melee', necramech: 'Necramech', necramechGun: 'Necramech gun', necramechExalted: 'Necramech exalted' };
const goods = (s, title, list, mine) => (list.length ? h('div', {}, h('h3', {}, title), h('ul', {}, list.map((x) => h('li', { class: 'tag pic' }, icon(s, x.i), h('span', {}, x.n > 1 ? `${x.n} x ` : '', x.t, x.r ? ` (rank ${x.r})` : '', mine && x.g ? ' - to give away' : ''))))) : null);
const itemName = (s, x) => nameOf(s.names, x.item) || x.name || 'an item';
// ---- one item of a loadout, large: its stats, its mods, and what the rest of the loadout adds to it ----
// The figures came with the post: the writer's own Pantheon worked them out (engine/social-cards.js, loadout()). A loadout
// from an older Pantheon has none, and shows its mods alone. l: the opened card; who: whose Pantheon made the figures.
const amount = (n, unit) => n.toLocaleString(undefined, { maximumFractionDigits: Math.abs(n) < 10 ? 2 : 1 }) + (unit === 'x' ? '\u00d7' : unit === 's' ? ' s' : unit);
const more = (n, unit) => (n > 0 ? '+' : '') + amount(n, unit);
function stats(rows) {
  const total = (r) => /^a\d$/.test(r.key);
  return h('table', {}, h('caption', {}, 'Stats'), h('thead', {}, h('tr', {}, h('td', {}), h('th', { scope: 'col' }, 'Arsenal'), h('th', { scope: 'col' }, 'All on'))),
    h('tbody', {}, rows.map((r) => h('tr', { class: total(r) ? 'total' : null }, h('th', { scope: 'row' }, r.label), h('td', {}, amount(r.value, r.unit)), h('td', { class: r.full > r.value ? 'up' : null }, amount(r.full, r.unit))))));
}
// One slot as the game's card: the picture in the border of the mod's rarity (rarities.json), its rank, and the slot's
// polarity by name. m: { id, rank } or nothing (an empty slot).
const refOf = (m) => (m && typeof m === 'object' && typeof m.id === 'string' ? { id: m.id, rank: Number.isInteger(m.rank) ? m.rank : 0 } : null);
const rarity = (s, id) => (/\/Randomized\//.test(id) ? 'riven' : ['common', 'uncommon', 'rare', 'legendary'].find((r) => s.rarities && s.rarities.has(r) && s.rarities.get(r).has(String(id).replace('/Lotus/', ''))) || 'plain');
function slotCard(s, m, what, polarity, name) {
  const pol = polarity ? PantheonVocab.name('polarity', polarity) : '', under = [what, pol].filter(Boolean).join(', ');
  if (!m) return h('li', { class: 'slot' }, h('span', { class: 'mod-pic empty', role: 'img', 'aria-label': 'Empty slot' }), under ? h('span', { class: 'dim small' }, under) : null);
  return h('li', { class: 'slot' }, h('span', { class: `mod-pic ${what === 'Arcane' ? 'arcane' : rarity(s, m.id)}` }, picture(s.pictures, m.id)), h('b', {}, name || nameOf(s.names, m.id) || (s.names ? 'A mod this page doesn\'t know yet' : 'A mod')),
    h('span', { class: 'dim small' }, [m.rank ? `rank ${m.rank}` : '', under].filter(Boolean).join(', ')));
}
// The mods as the app's upgrade screen lays them out: stance or aura and Exilus on top, the mods in rows of four, and the
// Arcanes (with a gun's Exilus) beside them. b: a build; riven: its Riven, opened (social-cards.js), or null.
function board(s, b, riven) {
  const P = b.polarities || {}, Q = P.mods || [], list = Array.isArray(b.mods) ? b.mods.slice(0, 12).map(refOf) : [], frame = !!b.frame, weapon = !!b.weapon;
  while (list.length < 8 || list.length % 4) list.push(null);
  const top = [frame ? slotCard(s, refOf(b.aura), 'Aura', P.aura) : null, refOf(b.stance) ? slotCard(s, refOf(b.stance), 'Stance', P.stance) : null, frame || (b.stance && b.exilus) ? slotCard(s, refOf(b.exilus), 'Exilus', P.exilus) : null].filter(Boolean);
  const arcanes = (frame ? (Array.isArray(b.arcanes) ? b.arcanes.slice(0, 2) : []) : [b.arcane, b.arcane2]).map(refOf).filter(Boolean);
  const beside = [...arcanes.map((a) => slotCard(s, a, 'Arcane')), weapon && !b.stance && b.exilus ? slotCard(s, refOf(b.exilus), 'Exilus', P.exilus) : null].filter(Boolean);
  const card = (m, i) => (riven && m && /\/Randomized\//.test(m.id) ? slotCard(s, { id: m.id, rank: riven.rank }, 'Riven', Q[i]) : slotCard(s, m, '', Q[i]));
  return h('div', { class: beside.length ? 'board' : 'board alone' }, h('div', {}, top.length ? h('ul', { class: 'slots top' }, top) : null, h('ul', { class: 'slots' }, list.map(card))), beside.length ? h('ul', { class: 'slots beside' }, beside) : null);
}
const shardName = (z) => `${z.tauforged ? 'Tauforged ' : ''}${z.colour} Archon Shard`;
// Under the mods: what else the item carries.
function carried(x) {
  const b = x.build, line = (what, words) => h('p', { class: 'small' }, h('span', { class: 'dim' }, `${what}: `), words), evo = (b.perks || []).filter(Boolean);
  return [x.riven ? line('Riven', x.riven.stats.map((t) => t.text + (t.curse ? ' (curse)' : '')).join(', ')) : null, b.helminth && b.helminth.ability ? line('Helminth', String(b.helminth.ability)) : null,
    evo.length ? line('Evolutions', evo.join(', ')) : null, b.valence && b.valence.percent > 0 ? line('Bonus element', `+${amount(b.valence.percent, '%')} ${b.valence.element}`) : null, x.forma ? line('Forma', String(x.forma)) : null];
}
// What the rest of the loadout adds, by the item it comes from, with each mod, Arcane, shard, ability or Focus way under it.
// Folded away, the mods get its room; that lasts while the page is open.
let folded = false;
function added(s, l, x) {
  const f = x.figures, frame = l.slots.find((o) => o.slot === 'frame');
  const gain = (c) => h('span', { class: 'gain' }, h('span', { class: 'dim' }, c.label), h('span', {}, c.arsenal || c.allOn === c.arsenal ? more(c.arsenal, c.unit) : null, c.allOn !== c.arsenal ? h('span', { class: 'dim' }, c.arsenal ? ` (all on ${more(c.allOn, c.unit)})` : `all on ${more(c.allOn, c.unit)}`) : null));
  // One entry a thing, however many of the numbers it changes.
  const things = (list, keyOf, titleOf, note) => { const by = new Map(); for (const c of list) by.set(keyOf(c), [...(by.get(keyOf(c)) || []), c]); return h('ul', {}, [...by.values()].map((cs) => h('li', {}, h('b', {}, titleOf(cs[0])), note ? h('span', { class: 'dim small' }, note(cs[0])) : null, cs.map(gain)))); };
  const from = (o, what) => h('p', { class: 'from' }, icon(s, o.item, 'm'), h('span', {}, h('span', { class: 'dim small' }, what), h('b', {}, itemName(s, o))));
  const groups = l.slots.filter((o) => f.parts.some((p) => p.slot === o.slot) || (o === frame && x !== frame && (f.shards.length || f.buffs.length))).map((o) => h('div', {}, from(o, SLOT[o.slot] || 'Item'),
    things(f.parts.filter((p) => p.slot === o.slot), (p) => `${p.id} ${p.rank}`, (p) => (p.rank === null ? 'The item itself' : nameOf(s.names, p.id) || 'A mod'), (p) => (p.rank ? ` rank ${p.rank}` : '')),
    o === frame && x !== frame ? [f.shards.length ? things(f.shards, (c) => frame.shards.indexOf(c.shard), (c) => shardName(c.shard), (c) => ` ${c.shard.words || c.shard.stat}`) : null,
      f.buffs.length ? [h('p', { class: 'dim small' }, 'Its abilities, while they are up. Not counted in the stats.'), things(f.buffs, (c) => c.name, (c) => c.name)] : null] : null));
  // (Shards of one kind stand together, with what one of them gives.)
  const alike = (z) => `${shardName(z)} ${z.words || z.stat}`, kinds = x === frame ? [...new Set(x.shards.filter(Boolean).map(alike))].map((k) => x.shards.filter((z) => z && alike(z) === k)) : [];
  if (kinds.length) groups.push(h('div', {}, h('h4', {}, 'Archon Shards'), h('ul', {}, kinds.map((zs) => h('li', {}, h('b', {}, shardName(zs[0]), zs.length > 1 ? ` \u00d7${zs.length}` : ''), h('span', { class: 'dim small' }, ` ${zs.length > 1 ? 'each ' : ''}${zs[0].words || zs[0].stat}`), f.shards.filter((c) => c.shard === zs[0]).map(gain))))));
  if (f.ways.length) groups.push(h('div', {}, h('p', { class: 'from' }, h('span', {}, h('span', { class: 'dim small' }, 'Focus school'), h('b', {}, l.focus || 'Focus'))), things(f.ways, (c) => c.way.id, (c) => c.way.name, (c) => (c.whileUp ? ' while it is up, not counted in the stats' : ''))));
  const fold = h('button', { type: 'button', class: 'fold', 'aria-expanded': String(!folded), 'aria-label': `${folded ? 'Show' : 'Fold away'} what the rest of the loadout adds`, onclick: () => { folded = !folded; const now = added(s, l, x); box.closest('.panel-parts').classList.toggle('folded', folded); box.replaceWith(now); now.querySelector('.fold').focus(); } }, folded ? '\u00ab' : '\u00bb');
  const box = h('section', { class: folded ? 'adds shut' : 'adds' }, h('div', { class: 'adds-top' }, folded ? null : h('h3', {}, 'From the rest of the loadout'), fold), folded ? h('p', { class: 'dim small' }, `${groups.length}`) : groups.length ? groups : h('p', { class: 'dim' }, 'Nothing else in this loadout changes these stats.'));
  return box;
}
export function itemPanel(l, slot, s, who) {
  const box = h('dialog', { class: 'panel', 'aria-labelledby': 'panel-title', onclose: () => box.remove() });
  const show = (key, focus) => {
    const x = l.slots.find((o) => o.slot === key), f = x.figures;
    box.replaceChildren(h('div', { class: 'panel-top' }, icon(s, x.item, 'l'), h('div', {}, h('h2', { id: 'panel-title' }, itemName(s, x)), h('p', { class: 'dim' }, `${SLOT[key]}, in "${l.name || 'Loadout'}"`)), h('button', { type: 'button', onclick: () => box.close() }, 'Close')),
      l.slots.length > 1 ? h('div', { class: 'items', role: 'group', 'aria-label': 'Items of this loadout' }, l.slots.map((o) => h('button', { type: 'button', 'aria-pressed': String(o.slot === key), 'data-slot': o.slot, onclick: () => show(o.slot, true) }, icon(s, o.item, 's'), itemName(s, o)))) : null,
      h('div', { class: f ? (folded ? 'panel-parts folded' : 'panel-parts') : 'panel-parts only' }, f ? h('section', { class: 'stats' }, stats(f.rows)) : null, h('section', { class: 'stack' }, board(s, x.build, x.riven), carried(x)), f ? added(s, l, x) : null),
      h('p', { class: 'dim small' }, f ? `Worked out by ${who} Pantheon${l.whole ? '' : ', an older one: Rivens, Archon Shards and Focus are not counted'}. Each figure at the right is the difference when only that part is taken away. "All on" is with every effect that has to be earned in play at its highest.` : 'This loadout came without stats: it is from an older Pantheon, or they did not fit into the post.'));
    box.scrollTop = 0;
    if (focus) box.querySelector(`[data-slot=${key}]`).focus();
  };
  show(slot); document.body.append(box); box.showModal();
}
// A Warframe build's Archon Shards, in a line. What a friend's code holds is checked here: only known colors, short words.
function shardLine(b) {
  const colors = PantheonVocab.list('shardColour').map((c) => c.name), all = (Array.isArray(b.shards) ? b.shards.slice(0, 5) : []).filter((z) => z && colors.includes(z.colour) && typeof z.stat === 'string');
  return all.length ? h('p', { class: 'small' }, h('span', { class: 'dim' }, 'Archon Shards: '), all.map((z) => `${shardName(z)} (${z.stat.slice(0, 60).replace(/ Max$/, '')})`).join(', ')) : null;
}
// A look: its parts under the colors they take, as the app groups them (engine/fashion.js). The page has no list of the game's
// palettes, so a color is shown with its place in the game's menu and its hex value. A part's name comes with the post.
function fashion(card, s) {
  const f = PantheonCards.look(card);
  if (!f) return null;
  const sheet = PantheonFashion.sheet(PantheonLooks.readConfig(f.look, 0, { nameOf: (id) => (f.names.get(id) ? { name: f.names.get(id) } : null) }), { title: f.name, item: f.item, kind: f.kind });
  const swatch = (c) => { const el = h('li', { title: `${c.label}: ${c.hex}` }, h('span', { class: 'sr' }, `${c.label}: ${c.hex}`)); el.style.background = c.hex; return el; };
  return h('div', { class: 'thing' }, h('p', { class: 'dim small' }, 'Fashion'), h('h3', { class: 'named' }, icon(s, f.item, 'l'), nameOf(s.names, f.item) || f.name),
    sheet.groups.map((g) => h('section', { class: 'look' }, h('div', { class: 'look-head' }, h('b', {}, g.label), g.colours ? h('ul', { class: 'swatches', 'aria-label': `Colors: ${g.label}` }, g.colours.filter(Boolean).map(swatch)) : h('span', { class: 'dim small' }, 'Default colors')),
      g.rows.length ? h('ul', { class: 'wear' }, g.rows.map((r) => h('li', {}, icon(s, r.id, 'm'), h('span', {}, h('span', { class: 'dim small' }, r.slot), r.name)))) : null)));
}
// who: whose Pantheon made the card, as "Mara's" or "your".
function thing(card, s, post, who) {
  if (!card) return null;
  const C = PantheonCards, names = s.names, box = (what, ...kids) => h('div', { class: 'thing' }, h('p', { class: 'dim small' }, what), ...kids);
  if (card.k === 'riven') {
    const facts = [card.mr ? `Mastery Rank ${card.mr}` : '', `rank ${card.rank}`, card.rerolls ? some(card.rerolls, 'roll') : 'never rolled'].filter(Boolean).join(', ');
    return box('Riven', h('h3', { class: 'named' }, card.type ? icon(s, card.type, 'm') : null, card.name), h('ul', {}, card.stats.map((x) => h('li', { class: x.curse ? 'tag curse' : 'tag' }, x.text, x.curse ? ' (curse)' : ''))), h('p', { class: 'dim small' }, facts));
  }
  if (card.k === 'replay') return box('Map replay', replay(card, post));
  if (card.k === 'item') return box('Item', h('h3', { class: 'named' }, icon(s, card.id, 'l'), card.name));
  if (card.k === 'alert') return box('Alert', h('h3', {}, card.text), card.to ? h('p', { class: 'dim small' }, (card.to > Date.now() ? 'Until ' : 'Ended ') + new Date(card.to).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) : null);
  if (card.k === 'trade') return h('div', { class: 'thing' }, h('p', { class: 'dim small' }, 'Trade'), h('div', { class: card.want.length && card.have.length ? 'two' : '' }, goods(s, 'Wants', card.want), goods(s, 'Has', card.have, true)));
  if (card.k === 'loadout') {
    const l = C.loadout(card);
    return l && box('Loadout', h('h3', {}, l.name || 'Loadout', l.focus ? h('span', { class: 'dim' }, ` - ${l.focus}`) : null),
      h('ul', { class: 'gear' }, l.slots.map((x) => h('li', {}, h('button', { type: 'button', 'aria-haspopup': 'dialog', onclick: () => itemPanel(l, x.slot, s, who) }, icon(s, x.item, 'm'), h('span', {}, h('span', { class: 'dim' }, `${SLOT[x.slot]}: `), itemName(s, x), x.mods.length ? h('span', { class: 'dim' }, `, ${some(x.mods.length, 'mod or Arcane', 'mods and Arcanes')}`) : null, x.mods.length ? h('span', { class: 'strip' }, x.mods.map((m) => icon(s, m.id, 's'))) : null))))),
      l.less ? h('p', { class: 'dim small' }, `${some(l.less, 'exalted item')} did not fit into the post.`) : null);
  }
  if (card.k === 'fashion') return fashion(card, s);
  const b = C.build(card);
  if (!b) return null;
  const item = nameOf(names, b.item), kind = { W: 'Weapon build', F: 'Warframe build', G: 'Companion or vehicle build' }[b.kind];
  return box(kind, h('h3', { class: 'named' }, icon(s, b.item, 'l'), h('span', {}, b.name, item && !b.name.includes(item) ? h('span', { class: 'dim' }, ` - ${item}`) : null)), s.names ? board(s, b.build, null) : mods(s, b.mods), shardLine(b.build));
}
// Which of the page's own lists the cards among these posts need: names, and where the pictures are.
export function needs(list) {
  const has = (...kinds) => list.some((x) => x.post.card && kinds.includes(x.post.card.k)), more = has('item', 'trade', 'fashion');
  return [has('build', 'loadout', 'fashion') && 'names', has('build', 'loadout') && 'rarities', (more || has('build', 'loadout', 'riven')) && 'pictures', more && 'pictures-more'].filter(Boolean);
}

// ---- posts ----
const LAST = 3;   // comments shown before "Show all"
// x: one of PantheonPosts.timeline()'s entries. s: { me, names, pictures, open (the posts whose comments are all shown), hidden (keys), faces, glyphs }.
function post(x, s, on) {
  const p = x.post, T = PantheonThreads, name = x.mine ? 'You' : x.name;
  const about = [PantheonPosts.tagLabel(p.tag), p.edited ? 'edited' : '', p.auto ? 'posted by Pantheon' : ''].filter(Boolean).map((t) => ` \u00b7 ${t}`);
  const counts = T.REACTIONS.filter((r) => (p.reacts || {})[r.id]).map((r) => h('span', {}, `${r.label} ${p.reacts[r.id]}`));
  const all = (p.comments || []).filter((c) => !s.hidden.has(c.from)).sort((a, b) => a.at - b.at), shown = s.open.has(p.id) ? all : all.slice(-LAST);
  const by = (c) => (c.from === s.me.id ? 'You' : s.known.get(c.from) || c.name || 'A player');
  // A comment can come from a friend of the friend, under any name: then it says so, with that player's code, as the app does.
  const other = (c) => (c.from === s.me.id || s.known.has(c.from) ? null : h('span', { class: 'dim small' }, ' Not your friend, ', h('span', { 'data-code-of': c.from }), ' \u00b7 '));
  return h('li', { class: 'card stack', 'data-post': p.id },
    h('div', { class: 'head' }, face(x.mine ? s.me.id : x.from, x.mine ? s.me.name || 'You' : name, false, s), h('div', {}, h('b', {}, name), h('span', { class: 'dim small' }, clock(p.at), about))),
    p.text ? h('p', { class: 'words' }, p.text) : null, thing(p.card, s, p.id, x.mine ? 'your' : `${name}'s`),
    counts.length ? h('p', { class: 'counts', 'aria-label': 'Reactions' }, counts) : null,
    all.length ? h('div', { class: 'thread stack' },
      all.length > shown.length ? h('button', { type: 'button', onclick: () => on.open(p.id) }, `Show all ${all.length} comments`) : null,
      h('ul', { 'aria-label': 'Comments' }, shown.map((c) => h('li', { class: 'comment' }, face(c.from, c.from === s.me.id ? s.me.name || 'You' : by(c), true, s),
        h('div', { class: 'bubble' }, h('b', {}, by(c)), ' ', other(c), h('span', { class: 'dim small' }, clock(c.at)), h('p', { class: 'words' }, c.text)))))) : null);
}

// The page once signed in. s, beside what post() takes: { list, show, waiting (names of friends whose newest posts this
// browser has no key for), tab, tabs }.
export function feed(s, on) {
  const none = { all: 'Nothing here yet. When a friend posts in Pantheon, it shows here at once.', mine: 'You have not posted anything yet.' }[s.show] || 'No posts about this yet.';
  return [h('div', { class: 'stack' }, tabs(s, on),
    h('div', { class: 'filter' }, views([['all', 'Everything'], ['mine', 'My posts']], s.show, on.show), topics(PantheonPosts.tagLabel(s.show) ? s.show : '', (t) => on.show(t || 'all'))),
    s.waiting.length ? h('p', { class: 'note', role: 'status' }, `New posts from ${s.waiting.join(', ')} can't be opened here yet. Start Pantheon on your PC once, and they show here.`) : null,
    s.list.length ? h('ul', { class: 'stack' }, s.list.map((x) => post(x, s, on))) : h('p', { class: 'card empty dim' }, none)),
  side(s)];
}
// What to show: whose posts, and one topic. The same row as in Pantheon's own feed.
const views = (list, now, go) => h('div', { class: 'views', role: 'group', 'aria-label': 'What to show' }, list.map(([id, label]) => h('button', { type: 'button', 'aria-pressed': String(now === id), 'data-show': id, onclick: () => go(id) }, label)));
const topics = (now, go) => h('select', { 'aria-label': 'Show one topic', 'data-topic': 'all', onchange: (e) => go(e.target.value) }, h('option', { value: '' }, 'Any topic'), PantheonPosts.TAGS.map((t) => h('option', { value: t.id, selected: t.id === now }, t.label)));
const tabs = (s, on) => (s.tabs ? h('div', { class: 'tabs', role: 'group', 'aria-label': 'Whose posts' }, s.tabs.map(([id, label]) => h('button', { type: 'button', 'aria-pressed': String(s.tab === id), 'data-tab': id, onclick: () => on.tab(id) }, label))) : h('h2', {}, 'Your friends\' posts'));
const side = (s) => h('aside', { class: 'side card stack' }, h('h2', {}, 'This browser'),
    h('p', {}, 'Signed in as ', h('b', {}, s.me.name || 'you'), '.'),
    h('p', { class: 'dim' }, 'It only reads posts. To post, comment or react, open Mitra in Pantheon on your PC.'),
    h('p', { class: 'dim' }, 'Friends\' posts are sealed. They are opened here, in your browser. Our server can\'t read them.'),
    s.tabs ? h('p', { class: 'dim' }, 'Public posts are not sealed: every player who is signed in can read them, and so can our server.') : null,
    h('p', { class: 'dim' }, 'On a shared computer, sign out when you are done.'));

// ---- public posts: from players who may be strangers. Their words only, and always with their friend code ----
function open(p, s, on) {
  const tag = PantheonPosts.tagLabel(p.tag), name = p.mine ? 'You' : s.known.get(p.key) || p.name || 'A player';
  return h('li', { class: 'card stack', 'data-post': p.id },
    h('div', { class: 'head' }, face(p.key, p.name || name, false, s), h('div', {}, h('b', {}, name), h('span', { class: 'dim small' }, p.mine ? null : [s.known.has(p.key) ? 'Your friend, ' : '', h('span', { 'data-code-of': p.key }), ' \u00b7 '], clock(p.t), tag ? ` \u00b7 ${tag}` : ''))),
    h('p', { class: 'words' }, p.text),
    p.mine ? h('p', { class: 'dim small' }, 'You can delete it in Pantheon.') : h('div', { class: 'row' }, h('button', { type: 'button', class: 'quiet', 'aria-label': `Report this post by ${name}`, onclick: () => on.report(p) }, 'Report'), h('button', { type: 'button', class: 'quiet', 'aria-label': `Hide ${name}`, onclick: () => on.hide(p) }, 'Hide this player')));
}
// s.pub: { list, next, fresh (there are newer ones), busy, said, hides, tag }.
export function publicFeed(s, on) {
  const p = s.pub, list = p.list && p.list.filter((x) => !s.hidden.has(x.key));
  return [h('div', { class: 'stack' }, tabs(s, on),
    h('p', { class: 'dim' }, 'From players you may not know. A name can be anyone\'s; the code beside it can\'t. Never share your password or meet a trade outside Warframe.'),
    h('div', { class: 'filter' }, topics(p.tag, on.tag)),
    p.said ? h('p', { class: 'note', role: 'status' }, p.said) : null,
    p.fresh ? h('button', { type: 'button', class: 'new', onclick: on.fresh }, 'Show new posts') : null,
    list ? (list.length ? h('ul', { class: 'stack' }, list.map((x) => open(x, s, on))) : h('p', { class: 'card empty dim' }, 'No public posts here yet. Write one in Pantheon: Mitra, then the Feed tab.')) : h('p', { class: 'card empty dim' }, s.live ? 'Loading...' : 'They show as soon as this page is connected.'),
    p.next ? h('button', { type: 'button', class: 'new', onclick: on.more, disabled: p.busy }, 'Show older posts') : null,
    p.hides ? h('p', { class: 'dim' }, `${some(p.hides, 'player')} hidden here. `, h('button', { type: 'button', class: 'quiet', onclick: on.unhide }, 'Show them again')) : null),
  side(s)];
}
const REASONS = [['harassment', 'Harassment or hate'], ['sexual', 'Sexual content'], ['threats', 'Threats'], ['child_safety', 'Danger to a child'], ['personal_info', 'Personal information about someone'], ['spam', 'Spam or a scam'], ['rmt', 'Real-money trading or account selling'], ['cheating', 'Cheats or exploits offered'], ['impersonation', 'Pretending to be someone else'], ['other', 'Something else']];
// The window to report a public post. send(reason, note, hide) sends it, or throws.
export function reportBox(name, send) {
  const said = h('p', { role: 'status' }), note = h('textarea', { rows: 3, maxlength: 400, 'aria-label': 'What is wrong with it (optional)', placeholder: 'What is wrong with it (optional)' }), hide = h('input', { type: 'checkbox', checked: true });
  const go = h('button', { type: 'submit', class: 'main' }, 'Send the report');
  const box = h('dialog', { 'aria-labelledby': 'report-title', onclose: () => box.remove() }, h('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    const reason = box.querySelector('input[name=reason]:checked')?.value;
    if (!reason) { said.textContent = 'Choose what is wrong first.'; return; }
    go.disabled = true;
    try { await send(reason, note.value, hide.checked); box.close(); } catch (x) { said.textContent = x.message; go.disabled = false; }
  } }, h('h2', { id: 'report-title' }, `Report this post by ${name}`),
  h('p', { class: 'dim' }, 'Pantheon\'s moderators get the post, your reason and your note. The player is not told who reported it.'),
  h('fieldset', {}, h('legend', { class: 'dim' }, 'What is wrong'), REASONS.map(([id, label]) => h('label', {}, h('input', { type: 'radio', name: 'reason', value: id }), ` ${label}`))),
  note, h('label', {}, hide, ' Also hide this player here'), said,
  h('div', { class: 'row' }, go, h('button', { type: 'button', onclick: () => box.close() }, 'Cancel'))));
  document.body.append(box); box.showModal();
}

// A link was opened: nothing happens until the player presses. signedIn: whom this browser shows already, if anyone.
export function invite(signedIn, on) {
  return h('div', { class: 'card stack' }, h('h2', {}, 'Let this browser read your friends\' posts?'),
    h('p', {}, 'Go on only if you made this link yourself, in Pantheon, just now.'),
    signedIn ? h('p', { class: 'note' }, 'This browser is signed in already. That sign-in ends once Pantheon has let this one in.') : null,
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'main', onclick: on.yes }, 'Go on'), h('button', { type: 'button', onclick: on.no }, signedIn ? 'Stay as it is' : 'Cancel')),
    h('p', { class: 'dim' }, 'Next, this page shows a number, and Pantheon asks whether it is the same.'));
}
// Waiting for the player's yes in Pantheon.
export function waiting(number, cancel) {
  return h('div', { class: 'card stack' }, h('h2', {}, 'One more step, in Pantheon'), h('p', {}, 'Pantheon on your PC now asks whether to let this browser in. Check that it shows the same number:'),
    h('p', { class: 'number' }, `${number.slice(0, 3)} ${number.slice(3)}`), h('p', { class: 'dim' }, 'Then press "Yes, let it in" there. This page goes on by itself.'),
    h('div', { class: 'row' }, h('button', { type: 'button', onclick: cancel }, 'Cancel')));
}
// The posts are off the screen: another tab has them, nobody looked, or the relay can't be reached.
export function away(title, words, label, go) {
  return h('div', { class: 'card stack' }, h('h2', {}, title), h('p', {}, words), h('div', { class: 'row' }, h('button', { type: 'button', class: 'main', onclick: go }, label)));
}

// Not signed in. why: what happened, if something did.
export function door(why) {
  return h('div', { class: 'card stack' }, h('h2', {}, 'See your friends\' posts'), why ? h('p', { class: 'note', role: 'status' }, why) : null,
    h('p', {}, 'You sign in from Pantheon on your PC. There is no password.'),
    h('ul', { class: 'steps' }, h('li', {}, 'In Pantheon, open Mitra, then the You tab.'), h('li', {}, 'Under "Posts in your browser", press "Open in this PC\'s browser", or "Show a code for my phone" and point your phone\'s camera at it.')),
    h('p', { class: 'dim' }, 'You stay signed in here until you sign out, until 30 days pass without a visit, or for 90 days at most.'),
    h('p', { class: 'dim' }, 'No Pantheon yet? ', h('a', { href: 'https://www.pantheon-labs-hq.com/download' }, 'Get it here'), '.'));
}
