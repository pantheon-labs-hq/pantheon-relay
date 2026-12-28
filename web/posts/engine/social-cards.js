// Pantheon engine: picture cards on posts (social step 4, stage two): a saved build, a Riven or an item. Asked by the
// owner on 2026-12-24 ("Go for it": picture cards come in the second stage).
//
// A card is never a picture. It is a small record that each friend's Pantheon draws with the game's own pictures: game
// ids, names, a Riven's stats as text, or a build's share code (engine/share.js). So nobody can send a picture of their
// own, nothing is fetched because a post says so, and there is nothing to look through for bad pictures.
// The figures are what the writer's Pantheon says; the page marks them so.
//   { k: 'build', code }                       PAN1 code, without the build's notes (they may be private)
//   { k: 'riven', type, name, rank, polarity, mr, rerolls, stats: [{ text, curse }] }
//   { k: 'item', id, name }
// (The owner, 2026-12-25: "loadouts that friends can copy", "Baro and vendor alerts")
//   { k: 'loadout', name, focus, slots: { frame: slot, primary: slot, ... } }   what each slot holds, with its mods. A slot
//       is { i: item, n: its name, m: [mods], x: exilus, a: aura, s: stance, r: [arcanes], h: { ability, slot } }; a mod is
//       [id, rank], its id without LONG at the front, or 0 for an empty slot. Rivens and polarities are not in it.
//       (2026-12-28) exalted, exalted2, exalted3: what the Warframe brings. t says what it is: 'F' a second body, 'G' a
//       companion, none a weapon. An older Pantheon leaves these slots out. less: how many didn't fit in SIZE_MAX.
//       (2026-12-28) f: the item's finished figures, for the posts page (cleanFigures below).
//   { k: 'alert', text, item, from, to }        something that is on, or comes: from and to in ms (0: now, not known)
//   { k: 'trade', want: [{ i, t, n }], have: [{ i, t, n, r?, g? }] }   (2026-12-25, trade-board.js) i: id, t: name, r: rank, g: 1 to give away
//   { k: 'replay', ... }                        (2026-12-28, the owner: "the map replay needs to be available to post on the social
//       feed") a mission's map as lines, my own path with its times, and what happened where: engine/replay-card.js makes and
//       checks it. No picture, and nothing of squad mates.
//   { k: 'fashion', code, name, parts: [[place, name]] }   (2026-12-28, the owner: "Make a well laid out format for sharing
//       fashion") a saved look: its look code (engine/look-code.js) and the names of its item and parts, for a page without
//       the game's data. Never the picture taken of it.
// Pure: no page, no network, no storage. clean() is what a friend's card goes through.
'use strict';

(function (global) {
  const SIZE_MAX = 6000, REPLAY_MAX = 16000, STATS_MAX = 5, TRADE_MAX = 20;
  const ID = /^\/Lotus\/[A-Za-z0-9_/]{1,200}$/;
  const idOf = v => (typeof v === 'string' && ID.test(v) ? v : '');
  const line = (v, n) => global.PantheonPosts.cleanText(typeof v === 'string' ? v : '').replace(/\s+/g, ' ').slice(0, n).trim();
  const int = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));

  // One side of a trade card: each thing once, at most TRADE_MAX.
  function tradeSide(list, mine) {
    const seen = new Set(), out = [];
    for (const x of Array.isArray(list) ? list.slice(0, TRADE_MAX) : []) {
      const i = idOf(x && x.i), t = line(x && x.t, 80);
      if (!i || !t || seen.has(i)) continue;
      seen.add(i);
      out.push(Object.assign({ i, t, n: Math.max(1, int(x.n, 9999)) }, mine && int(x.r, 10) ? { r: int(x.r, 10) } : {}, mine && x.g === 1 ? { g: 1 } : {}));
    }
    return out;
  }
  function clean(c) {
    if (!c || typeof c !== 'object') return null;
    if (c.k === 'build') {
      const code = typeof c.code === 'string' ? c.code : '';
      return code.length <= SIZE_MAX && global.PantheonShare.decode(code).ok ? { k: 'build', code } : null;
    }
    if (c.k === 'riven') {
      const name = line(c.name, 80), stats = (Array.isArray(c.stats) ? c.stats : []).slice(0, STATS_MAX).map(s => ({ text: line(s && s.text, 60), curse: !!(s && s.curse === true) })).filter(s => s.text);
      const polarity = typeof c.polarity === 'string' && /^[A-Z_]{1,20}$/.test(c.polarity) ? c.polarity : '';
      return name && stats.length ? { k: 'riven', type: idOf(c.type), name, rank: int(c.rank, 8), polarity, mr: int(c.mr, 99), rerolls: int(c.rerolls, 99999), stats } : null;
    }
    if (c.k === 'item') { const id = idOf(c.id), name = line(c.name, 80); return id && name ? { k: 'item', id, name } : null; }
    if (c.k === 'loadout') return cleanLoadout(c);
    if (c.k === 'fashion') return cleanLook(c);
    if (c.k === 'replay') { const R = global.PantheonReplayCard, r = R ? R.clean(c) : null; return r && r.k === 'replay' && size(r) <= REPLAY_MAX ? r : null; }
    if (c.k === 'alert') {
      const text = line(c.text, 200), at = v => (Number.isSafeInteger(v) && v > 0 && v < 8e15 ? v : 0);
      return text ? { k: 'alert', text, item: line(c.item, 80), from: at(c.from), to: at(c.to) } : null;
    }
    if (c.k === 'trade') {
      const want = tradeSide(c.want, false), have = tradeSide(c.have, true), out = { k: 'trade', want, have };
      return want.length + have.length && size(out) <= SIZE_MAX ? out : null;
    }
    return null;
  }
  // ---- looks ----
  // (No PantheonLookCode on the page: such a card is none there.)
  function cleanLook(c) {
    const K = global.PantheonLookCode, d = K && typeof c.code === 'string' && c.code.length <= SIZE_MAX ? K.decode(c.code) : null;
    if (!d || !d.ok) return null;
    const names = new Map((Array.isArray(c.parts) ? c.parts : []).slice(0, K.MAX_PARTS).filter(Array.isArray).map(p => [p[0], line(p[1], 60)]));
    const out = { k: 'fashion', code: c.code.replace(/\s+/g, ''), name: line(c.name, 60), parts: d.parts.filter(p => names.get(p.place)).map(p => [p.place, names.get(p.place)]) };
    return size(out) <= SIZE_MAX ? out : null;
  }
  // code: a look code; sheet: PantheonFashion.sheet's, for the names.
  function ofLook(code, sheet) {
    const d = global.PantheonLookCode.decode(code), names = new Map();
    for (const g of sheet.groups) for (const r of g.rows) names.set(r.id, r.name);
    return d.ok ? clean({ k: 'fashion', code, name: sheet.title, parts: d.parts.filter(p => names.has(p.id)).map(p => [p.place, names.get(p.id)]) }) : null;
  }
  // A fashion card opened: { kind, item, name, code, look (a config, for PantheonLooks.readConfig), names: Map id -> name,
  // unshared }.
  function look(card) {
    const c = card && card.k === 'fashion' ? cleanLook(card) : null;
    if (!c) return null;
    const K = global.PantheonLookCode, d = K.decode(c.code), named = new Map(c.parts);
    return { kind: d.kind, item: d.item, name: c.name, code: c.code, look: K.toConfig(d), names: new Map(d.parts.map(p => [p.id, named.get(p.place) || ''])), unshared: d.unshared };
  }
  // ---- loadouts ----
  const EXALTED = ['exalted', 'exalted2', 'exalted3'], SLOTS = ['frame'].concat(EXALTED, ['primary', 'secondary', 'melee', 'companion', 'companionWeapon']), LONG = '/Lotus/Upgrades/', FOCUS = ['Madurai', 'Vazarin', 'Naramon', 'Zenurik', 'Unairu'];
  const mod = v => { const id = Array.isArray(v) && typeof v[0] === 'string' ? (v[0].charAt(0) === '/' ? idOf(v[0]) : idOf(LONG + v[0])) : ''; return id ? [id.indexOf(LONG) === 0 ? id.slice(LONG.length) : id, int(v[1], 10)] : 0; };
  const modsOf = (l, n) => { const out = (Array.isArray(l) ? l : []).slice(0, n).map(mod); while (out.length && !out[out.length - 1]) out.pop(); return out; };
  // (2026-12-28) A slot's finished figures, for the posts page, which can't work a build out: f = { n: the names of its
  // attacks, r: [[key, arsenal, all on]] (all on left out when the same), p: [[slot, place in that slot's list of mods, key,
  // arsenal, all on]] }: its numbers, and what a mod or Arcane elsewhere in the loadout adds to them (place -1: that item
  // itself). They are worked out from the card alone, so they hold nothing of the Rivens, Archon shards or Focus that
  // stay with the writer. key: one of FIGURES, a damage type, or a0 to a7 (an attack's total).
  const FIGURES = { critChance: ['Critical chance', '%'], critMultiplier: ['Critical multiplier', 'x'], statusChance: ['Status chance', '%'], fireRate: ['Fire rate', ''], attackSpeed: ['Attack speed', ''], chargeTime: ['Charge time', 's'],
    multishot: ['Multishot', ''], magazine: ['Magazine', ''], reload: ['Reload', 's'], punchThrough: ['Punch through', ''], every: ['Damage, every attack', ''], most: ['Damage, most attacks', ''],
    health: ['Health', ''], shields: ['Shields', ''], armor: ['Armour', ''], energy: ['Energy', ''], sprint: ['Sprint speed', ''], effective: ['Effective health', ''], strength: ['Ability Strength', '%'], duration: ['Ability Duration', '%'],
    range: ['Ability Range', '%'], efficiency: ['Ability Efficiency', '%'], castSpeed: ['Casting speed', '%'], regen: ['Health a second', ''], overguard: ['Overguard, up to', ''] };
  const damageType = k => { const d = global.PantheonVocab && global.PantheonVocab.DATA.damage; return !!d && (d.slots.includes(k) || Object.values(d.tauCombine).includes(k)); };   // (engine/vocab.js; without it those lines go)
  const figureKey = k => typeof k === 'string' && (Object.prototype.hasOwnProperty.call(FIGURES, k) || damageType(k) || /^a[0-7]$/.test(k));
  const figure = v => (typeof v === 'number' && Math.abs(v) < 1e12 ? Math.round(v * 100) / 100 : 0);
  // (Two numbers, the second left out when it is the same.)
  const pair = (a, b) => { const x = figure(a), y = typeof b === 'number' ? figure(b) : x; return x === y ? [x] : [x, y]; };
  function cleanFigures(f) {
    if (!f || typeof f !== 'object' || !Array.isArray(f.r)) return null;
    const out = { r: f.r.slice(0, 24).filter(x => Array.isArray(x) && figureKey(x[0])).map(x => [x[0]].concat(pair(x[1], x[2]))) };
    const n = (Array.isArray(f.n) ? f.n : []).slice(0, 8).map(x => line(x, 30)), p = (Array.isArray(f.p) ? f.p : []).slice(0, 12)
      .filter(x => Array.isArray(x) && SLOTS.includes(x[0]) && Number.isInteger(x[1]) && x[1] >= -1 && x[1] < 20 && figureKey(x[2])).map(x => x.slice(0, 3).concat(pair(x[3], x[4])));
    if (n.length) out.n = n;
    if (p.length) out.p = p;
    return out.r.length ? out : null;
  }
  // The card without its figures (the same card when it has none).
  function bare(card) {
    if (!card || card.k !== 'loadout' || !Object.values(card.slots).some(s => s.f)) return card;
    const slots = {};
    for (const k of Object.keys(card.slots)) { slots[k] = Object.assign({}, card.slots[k]); delete slots[k].f; }
    return Object.assign({}, card, { slots });
  }
  // The card with the figures given ({ slot: f }): as many slots' as fit in a post, in the order of the slots.
  function withFigures(card, figures) {
    let out = card;
    for (const k of SLOTS) {
      if (!out || !figures[k] || !out.slots[k]) continue;
      const more = cleanLoadout(Object.assign({}, out, { slots: Object.assign({}, out.slots, { [k]: Object.assign({}, out.slots[k], { f: figures[k] }) }) }));
      if (more) out = more;
    }
    return out;
  }
  function cleanLoadout(c) {
    const slots = {};
    for (const k of SLOTS) {
      const s = c.slots && typeof c.slots === 'object' ? c.slots[k] : null, i = s && typeof s === 'object' ? idOf(s.i) : '';
      if (!i) continue;
      const o = slots[k] = { i, n: line(s.n, 60), m: modsOf(s.m, 12) }, arcanes = modsOf(s.r, 2);
      if (EXALTED.includes(k) && (s.t === 'F' || s.t === 'G')) o.t = s.t;
      for (const f of ['x', 'a', 's']) if (mod(s[f])) o[f] = mod(s[f]);
      if (arcanes.length) o.r = arcanes;
      if (s.h && typeof s.h === 'object' && line(s.h.ability, 60)) o.h = { ability: line(s.h.ability, 60), slot: Math.max(1, int(s.h.slot, 4)) };
      if (cleanFigures(s.f)) o.f = cleanFigures(s.f);
    }
    const out = { k: 'loadout', name: line(c.name, 60), focus: FOCUS.includes(c.focus) ? c.focus : '', slots };
    if (int(c.less, EXALTED.length)) out.less = int(c.less, EXALTED.length);
    return Object.keys(slots).length && JSON.stringify(out).length <= SIZE_MAX ? out : null;
  }
  // From the builds of its slots. builds: { slot: { build (the saved-build shape), name (the item's) } }. A Riven goes
  // out as an empty slot: its stats stay with its owner.
  function ofLoadout(o) {
    const ref = r => (r && r.id ? [r.id, r.rank] : 0), slots = {};
    for (const k of SLOTS) {
      const x = o.builds && o.builds[k], b = x && x.build;
      if (!b) continue;
      const mods = (b.mods || []).map(r => (r && b.riven && /\/Randomized\//.test(r.id) ? 0 : ref(r)));
      slots[k] = { i: b.frame || b.weapon || b.item, n: x.name, m: mods, x: ref(b.exilus), a: ref(b.aura), s: ref(b.stance), r: (b.arcanes || [b.arcane]).map(ref), h: b.helminth };
      if (EXALTED.includes(k)) slots[k].t = b.frame ? 'F' : b.kind === 'companion' ? 'G' : '';
    }
    // Too large for a post: exalted items go, the last first, and the card says how many.
    const make = less => clean(Object.assign({ k: 'loadout', name: o.name, focus: o.focus, slots }, less ? { less } : {}));
    let out = make(0), less = 0;
    for (const k of EXALTED.slice().reverse()) if (!out && slots[k]) { delete slots[k]; out = make(++less); }
    return out;
  }
  // A loadout card opened: { name, focus, slots: [{ slot, item, name, mods: [{ id, rank }], build }] } (build: the
  // saved-build shape, for the Loadout tab). A slot with figures also has figures: { rows: [{ key, label, unit, value,
  // full }], parts: [{ slot, id, rank, name, key, label, unit, arsenal, allOn }] } (rank null and the item's name for an
  // item itself).
  function loadout(card) {
    const c = card && card.k === 'loadout' ? cleanLoadout(card) : null;
    if (!c) return null;
    const ref = v => (v ? { id: v[0].charAt(0) === '/' ? v[0] : LONG + v[0], rank: v[1] } : null);
    const open = { name: c.name, focus: c.focus, less: c.less || 0, slots: SLOTS.filter(k => c.slots[k]).map(k => {
      const s = c.slots[k], mods = s.m.map(ref), arcanes = (s.r || []).map(ref);
      const build = k === 'frame' || s.t === 'F' ? Object.assign({ frame: s.i, mods, aura: ref(s.a), exilus: ref(s.x), arcanes }, s.h ? { helminth: s.h } : {})
        : k === 'companion' || s.t === 'G' ? { kind: 'companion', item: s.i, mods } : { weapon: s.i, mods, exilus: ref(s.x), stance: ref(s.s), arcane: arcanes[0] || null };
      return { slot: k, item: s.i, name: s.n, mods: [ref(s.s), ref(s.a)].concat(mods, [ref(s.x)], arcanes).filter(Boolean), build };
    }) };
    for (const s of open.slots) {
      const f = c.slots[s.slot].f, names = (f && f.n) || [];
      if (!f) continue;
      const word = k => { const a = /^a(\d)$/.exec(k); return a ? { label: names.length > 1 ? (names[Number(a[1])] || 'Attack') + ': damage' : 'Total damage', unit: '' } : FIGURES[k] ? { label: FIGURES[k][0], unit: FIGURES[k][1] } : { label: k, unit: '' }; };
      const two = (x, i) => [x[i], x.length > i + 1 ? x[i + 1] : x[i]];
      s.figures = { rows: f.r.map(x => Object.assign({ key: x[0] }, word(x[0]), { value: two(x, 1)[0], full: two(x, 1)[1] })),
        parts: (f.p || []).map(x => { const from = open.slots.find(z => z.slot === x[0]), m = from && (x[1] < 0 ? { id: from.item, rank: null } : from.mods[x[1]]);
          return m ? Object.assign({ slot: x[0], id: m.id, rank: m.rank, name: x[1] < 0 ? from.name : '', key: x[2] }, word(x[2]), { arsenal: two(x, 3)[0], allOn: two(x, 3)[1] }) : null; }).filter(Boolean) };
    }
    return open;
  }
  // kind: W, F or G (engine/share.js). null: the build is too large for a post, or makes no code.
  const ofBuild = (kind, build) => clean({ k: 'build', code: global.PantheonShare.encode(kind, Object.assign({}, build, { notes: '' })) });
  // A build card opened: { kind, words, item, name, mods: [{ id, rank }], build } (build: ready to save, with a new id).
  function build(card) {
    const d = global.PantheonShare.decode(card.code);
    if (!d.ok) return null;
    const b = d.build, item = b[{ W: 'weapon', F: 'frame', G: 'item' }[d.kind]];
    const slots = [b.stance, b.aura, b.aurab, b.aura2].concat(Array.isArray(b.mods) ? b.mods.slice(0, 12) : [], [b.exilus, b.arcane, b.arcane2], Array.isArray(b.arcanes) ? b.arcanes.slice(0, 4) : []);
    const mods = slots.filter(m => m && typeof m === 'object' && idOf(m.id)).map(m => ({ id: m.id, rank: int(m.rank, 10) }));
    return { kind: d.kind, words: d.words, item: String(item || ''), name: line(b.name, 60).replace(/ \(shared\)$/, ''), mods, build: b };
  }
  // The card in words, for a report and for the post's text when it has none.
  function words(card) {
    if (!card) return '';
    if (card.k === 'riven') return 'Riven: ' + card.name + ' (' + card.stats.map(s => s.text).join(', ') + ')';
    if (card.k === 'item') return 'Item: ' + card.name;
    if (card.k === 'loadout') return 'Loadout: ' + [card.name].concat(Object.values(card.slots).map(s => s.n)).filter(Boolean).join(', ');
    if (card.k === 'alert') return 'Alert: ' + card.text;
    if (card.k === 'trade') return [['Wants', card.want], ['Has', card.have]].filter(x => x[1].length).map(x => x[0] + ': ' + x[1].map(y => (y.n > 1 ? y.n + ' x ' : '') + y.t).join(', ')).join('. ');
    if (card.k === 'replay') return 'Map replay: ' + card.name;
    if (card.k === 'fashion') return 'Fashion: ' + [card.name].concat(card.parts.map(p => p[1])).filter(Boolean).join(', ');
    const b = build(card);
    return b ? 'Build: ' + b.name : '';
  }
  function size(card) { return card ? JSON.stringify(card).length : 0; }

  // What stays of a replay once newer ones took its place in the list: its title, without the map.
  const slim = card => (card && card.k === 'replay' && global.PantheonReplayCard ? clean(global.PantheonReplayCard.slim(card)) : card);

  const api = { SIZE_MAX, REPLAY_MAX, slim, TRADE_MAX, clean, ofBuild, build, ofLook, look, ofLoadout, withFigures, bare, loadout, words, size };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PantheonCards = api;
})(typeof window !== 'undefined' ? window : globalThis);
