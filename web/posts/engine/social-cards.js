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
//   { k: 'alert', text, item, from, to }        something that is on, or comes: from and to in ms (0: now, not known)
//   { k: 'trade', want: [{ i, t, n }], have: [{ i, t, n, r?, g? }] }   (2026-12-25, trade-board.js) i: id, t: name, r: rank, g: 1 to give away
//   { k: 'replay', ... }                        (2026-12-28, the owner: "the map replay needs to be available to post on the social
//       feed") a mission's map as lines, my own path with its times, and what happened where: engine/replay-card.js makes and
//       checks it. No picture, and nothing of squad mates.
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
  // ---- loadouts ----
  const SLOTS = ['frame', 'primary', 'secondary', 'melee', 'companion', 'companionWeapon'], LONG = '/Lotus/Upgrades/', FOCUS = ['Madurai', 'Vazarin', 'Naramon', 'Zenurik', 'Unairu'];
  const mod = v => { const id = Array.isArray(v) && typeof v[0] === 'string' ? (v[0].charAt(0) === '/' ? idOf(v[0]) : idOf(LONG + v[0])) : ''; return id ? [id.indexOf(LONG) === 0 ? id.slice(LONG.length) : id, int(v[1], 10)] : 0; };
  const modsOf = (l, n) => { const out = (Array.isArray(l) ? l : []).slice(0, n).map(mod); while (out.length && !out[out.length - 1]) out.pop(); return out; };
  function cleanLoadout(c) {
    const slots = {};
    for (const k of SLOTS) {
      const s = c.slots && typeof c.slots === 'object' ? c.slots[k] : null, i = s && typeof s === 'object' ? idOf(s.i) : '';
      if (!i) continue;
      const o = slots[k] = { i, n: line(s.n, 60), m: modsOf(s.m, 12) }, arcanes = modsOf(s.r, 2);
      for (const f of ['x', 'a', 's']) if (mod(s[f])) o[f] = mod(s[f]);
      if (arcanes.length) o.r = arcanes;
      if (s.h && typeof s.h === 'object' && line(s.h.ability, 60)) o.h = { ability: line(s.h.ability, 60), slot: Math.max(1, int(s.h.slot, 4)) };
    }
    const out = { k: 'loadout', name: line(c.name, 60), focus: FOCUS.includes(c.focus) ? c.focus : '', slots };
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
    }
    return clean({ k: 'loadout', name: o.name, focus: o.focus, slots });
  }
  // A loadout card opened: { name, focus, slots: [{ slot, item, name, mods: [{ id, rank }], build }] } (build: the
  // saved-build shape, for the Loadout tab).
  function loadout(card) {
    const c = card && card.k === 'loadout' ? cleanLoadout(card) : null;
    if (!c) return null;
    const ref = v => (v ? { id: v[0].charAt(0) === '/' ? v[0] : LONG + v[0], rank: v[1] } : null);
    return { name: c.name, focus: c.focus, slots: SLOTS.filter(k => c.slots[k]).map(k => {
      const s = c.slots[k], mods = s.m.map(ref), arcanes = (s.r || []).map(ref);
      const build = k === 'frame' ? Object.assign({ frame: s.i, mods, aura: ref(s.a), exilus: ref(s.x), arcanes }, s.h ? { helminth: s.h } : {})
        : k === 'companion' ? { kind: 'companion', item: s.i, mods } : { weapon: s.i, mods, exilus: ref(s.x), stance: ref(s.s), arcane: arcanes[0] || null };
      return { slot: k, item: s.i, name: s.n, mods: [ref(s.s), ref(s.a)].concat(mods, [ref(s.x)], arcanes).filter(Boolean), build };
    }) };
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
    const b = build(card);
    return b ? 'Build: ' + b.name : '';
  }
  const size = card => (card ? JSON.stringify(card).length : 0);

  // What stays of a replay once newer ones took its place in the list: its title, without the map.
  const slim = card => (card && card.k === 'replay' && global.PantheonReplayCard ? clean(global.PantheonReplayCard.slim(card)) : card);

  const api = { SIZE_MAX, REPLAY_MAX, slim, TRADE_MAX, clean, ofBuild, build, ofLoadout, loadout, words, size };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PantheonCards = api;
})(typeof window !== 'undefined' ? window : globalThis);
