// Looks (plan cosmetic-looks, step 1): one item's saved appearances, read from the inventory's own Configs[], as named
// parts and colours. Nothing here is sent anywhere; the page (app/js/looks.js) draws what this returns.
//
// The inventory keeps, for each Warframe, weapon, companion and the rest, a list of configs (the A, B, C... the
// arsenal shows). Each config may hold:
//   Skins: the cosmetic parts, one place a part (helmet, skin, syandana, armour, sigil...), '' for the default. A
//          place holds a game path ("/Lotus/Upgrades/Skins/...") or the 24-hex id of an owned copy of a skin, kept in
//          the inventory's WeaponSkins list with its game path.
//   pricol, attcol, syancol, sigcol, eyecol: colour blocks (the item, its attachments, the syandana, the sigil, the
//          eyes). Each has slots t0..t3 (primary to tertiary, accents), m0, m1 (the emissive colours) and en, e1 (the energy colours),
//          each a colour as a signed 32-bit ARGB number. An unset block is an empty list.
// This file runs in chakra.dll too: no `??`, no `?.`, no `{ ...object }`, no bare `globalThis`.
(function (global) {
  'use strict';

  const BLOCKS = [
    { key: 'pricol', label: 'Main' },
    { key: 'attcol', label: 'Attachments' },
    { key: 'syancol', label: 'Syandana' },
    { key: 'sigcol', label: 'Sigil' },
    { key: 'eyecol', label: 'Eyes' }
  ];
  // (2026-12-28) The game's menu has eight: Primary, Secondary, Tertiary, Accents, two Emissive and two Energy colours
  // (https://wiki.warframe.com/Warframe_Cosmetics, read 2026-12-28 [S]). t3, m0 and m1 were called Quaternary, Accents and
  // Second accents before; that t3 is Accents and m the Emissive ones follows from that list's order [?].
  const SLOTS = [
    { key: 't0', label: 'Primary' }, { key: 't1', label: 'Secondary' }, { key: 't2', label: 'Tertiary' }, { key: 't3', label: 'Accents' },
    { key: 'm0', label: 'Emissive' }, { key: 'm1', label: 'Emissive 2' }, { key: 'en', label: 'Energy' }, { key: 'e1', label: 'Energy 2' }
  ];
  const HEX24 = /^[0-9a-f]{24}$/i;
  const two = n => (n < 16 ? '0' : '') + n.toString(16).toUpperCase();

  // A colour as the inventory keeps it (a signed 32-bit ARGB number, or the same number unsigned) ->
  // { argb (unsigned), a, r, g, b, hex: '#RRGGBB', alpha: 0..1 }; null for anything that is not a whole number in range.
  function colour(value) {
    const n = typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : value;
    if (typeof n !== 'number' || !isFinite(n) || Math.floor(n) !== n || n < -2147483648 || n > 4294967295) return null;
    const u = n >>> 0, a = (u >>> 24) & 255, r = (u >>> 16) & 255, g = (u >>> 8) & 255, b = u & 255;
    return { argb: u, a, r, g, b, hex: '#' + two(r) + two(g) + two(b), alpha: Math.round(a / 255 * 100) / 100 };
  }
  // Back to the inventory's own form (signed 32-bit) from '#RRGGBB' or '#AARRGGBB' (alpha 255 when not given); null when
  // it is not a colour.
  function toSigned(hex) {
    const s = String(hex || '').replace(/^#/, '');
    if (!/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(s)) return null;
    return parseInt(s.length === 6 ? 'FF' + s : s, 16) | 0;
  }

  // The owned skin copies' ids -> their game paths: from the inventory's own WeaponSkins list, and from a kept map
  // { <ItemId>: <game path> } (WeaponSkinIds, at the top or under OtherHeld) where Pantheon's copy of an account has one.
  function skinIndex(inventory) {
    const out = new Map(), inv = inventory && typeof inventory === 'object' ? inventory : {};
    for (const w of Array.isArray(inv.WeaponSkins) ? inv.WeaponSkins : []) {
      if (!w || typeof w.ItemType !== 'string') continue;
      const id = w.ItemId && (w.ItemId.$oid || w.ItemId.$id);
      if (typeof id === 'string') out.set(id.toLowerCase(), w.ItemType);
    }
    const other = inv.OtherHeld && typeof inv.OtherHeld === 'object' ? inv.OtherHeld : {};
    for (const map of [inv.WeaponSkinIds, other.WeaponSkinIds]) {
      if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
      for (const id of Object.keys(map)) if (HEX24.test(id) && typeof map[id] === 'string' && /^\/Lotus\//.test(map[id])) out.set(id.toLowerCase(), map[id]);
    }
    return out;
  }

  // One colour block -> { key, label, slots: [{ key, label, hex, alpha, argb }] } with only the slots that are set;
  // null when the block is unset (an empty list, nothing in it, or not an object).
  function block(def, value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const slots = [];
    for (const s of SLOTS) {
      const c = colour(value[s.key]);
      if (c) slots.push({ key: s.key, label: s.label, hex: c.hex, alpha: c.alpha, argb: c.argb });
    }
    return slots.length ? { key: def.key, label: def.label, slots } : null;
  }

  // One config -> { index, name, parts: [{ place, id, name, picture, kind }], unknown: parts with a game path but no name
  // in the game data, unresolved: owned skin copies (24-hex ids) the inventory given does not name (Pantheon's kept
  // copy of an account leaves WeaponSkins' ids behind), colours: [block], empty: nothing set }.
  //   opts.nameOf(gamePath) -> { name, picture, kind } | null (the catalogue; the page gives it); opts.skins: skinIndex().
  // A part is never shown by its game path: one with no name is only counted (unknown).
  function readConfig(config, index, opts) {
    const o = opts || {}, nameOf = typeof o.nameOf === 'function' ? o.nameOf : () => null, skins = o.skins instanceof Map ? o.skins : new Map();
    const c = config && typeof config === 'object' && !Array.isArray(config) ? config : {};
    const parts = [];
    let unknown = 0, unresolved = 0;
    (Array.isArray(c.Skins) ? c.Skins : []).forEach((raw, place) => {
      if (typeof raw !== 'string' || !raw) return;
      const path = HEX24.test(raw) ? skins.get(raw.toLowerCase()) || '' : raw;
      if (!path) { unresolved++; return; }
      let found = null;
      try { found = path ? nameOf(path) : null; } catch (e) { found = null; }
      const name = found && typeof found.name === 'string' ? found.name.trim() : '';
      if (!name || /^\/Lotus\//.test(name)) { unknown++; return; }
      parts.push({ place, id: path, name, picture: found.picture || path, kind: typeof found.kind === 'string' ? found.kind : '' });
    });
    const colours = [];
    for (const def of BLOCKS) { const b = block(def, c[def.key]); if (b) colours.push(b); }
    const name = typeof c.Name === 'string' ? c.Name.trim().slice(0, 60) : '';
    return { index: typeof index === 'number' ? index : 0, name, parts, unknown, unresolved, colours, empty: !parts.length && !unknown && !unresolved && !colours.length };
  }

  // One inventory item (a Suits, LongGuns, KubrowPets... entry) -> { configs: [readConfig], saved: how many are not empty,
  // none: it has no configs at all }.
  function ofItem(item, opts) {
    const list = item && Array.isArray(item.Configs) ? item.Configs : [];
    const configs = list.map((c, i) => readConfig(c, i, opts));
    return { configs, saved: configs.filter(c => !c.empty).length, none: !list.length };
  }

  // The inventory entry for an arsenal item: by its ItemId when given, else the first entry of that game path in any
  // list. null when there is none.
  function findItem(inventory, itemId, type) {
    if (!inventory || typeof inventory !== 'object') return null;
    const want = typeof itemId === 'string' ? itemId.toLowerCase() : '';
    let byType = null;
    for (const key of Object.keys(inventory)) {
      const list = inventory[key];
      if (!Array.isArray(list)) continue;
      for (const x of list) {
        if (!x || typeof x !== 'object' || !Array.isArray(x.Configs)) continue;
        const id = x.ItemId && (x.ItemId.$oid || x.ItemId.$id);
        if (want && typeof id === 'string' && id.toLowerCase() === want) return x;
        if (!byType && type && x.ItemType === type) byType = x;
      }
    }
    return byType;
  }

  // Palettes (Looks, step 2a): DE's export lists each colour palette's colours in `hexColours` ([{ value: '0x00RRGGBB' }]),
  // row by row. The 90-colour palettes are 5 colours wide (checked against the wiki's grids, 2026-12-19): colour i is
  // row floor(i/5)+1, column (i mod 5)+1. Other sizes (the Operator skin tones: 108, 55, 40) have no confirmed width,
  // so their colours are named by position only. rows: catalogue rows ({ id, name, entry: { hexColours } }).
  const PALETTE_WIDTH = { 90: 5 };
  function palettes(rows) {
    const list = [], byRgb = new Map();
    for (const r of Array.isArray(rows) ? rows : []) {
      const hc = r && r.entry && Array.isArray(r.entry.hexColours) ? r.entry.hexColours : null;
      if (!hc || !hc.length || typeof r.id !== 'string') continue;
      const p = { id: r.id, name: String(r.name || '').trim() || 'A palette', size: hc.length, width: PALETTE_WIDTH[hc.length] || 0 };
      list.push(p);
      hc.forEach((c, i) => {
        const m = /^(?:0x)?[0-9a-f]{2}([0-9a-f]{6})$/i.exec(String(c && c.value != null ? c.value : ''));
        if (!m) return;
        const rgb = m[1].toUpperCase(), at = byRgb.get(rgb) || [];
        if (!at.some(x => x.palette === p)) at.push({ palette: p, pos: i });
        byRgb.set(rgb, at);
      });
    }
    return { list, byRgb };
  }
  // The palettes an account holds: the kept copy's OtherHeld.FlavourItems ids, or a raw inventory's FlavourItems.
  function ownedPalettes(inventory) {
    const out = new Set(), inv = inventory && typeof inventory === 'object' ? inventory : {};
    const kept = inv.OtherHeld && inv.OtherHeld.FlavourItems;
    if (kept && typeof kept === 'object' && !Array.isArray(kept)) for (const id of Object.keys(kept)) out.add(id);
    for (const x of Array.isArray(inv.FlavourItems) ? inv.FlavourItems : []) if (x && typeof x.ItemType === 'string') out.add(x.ItemType);
    return out;
  }
  // Where a colour ('#RRGGBB', alpha ignored) sits: { custom, total, places: [{ id, name, owned, row, column, position }] },
  // at most `max` places (3), palettes the player owns first, then by name. row/column are 0 when the width isn't known.
  function nameColour(index, hex, owned, max) {
    const rgb = String(hex || '').replace(/^#/, '').toUpperCase().slice(-6), at = index && index.byRgb ? index.byRgb.get(rgb) || [] : [];
    const own = owned instanceof Set ? owned : new Set();
    const places = at.map(x => {
      const w = x.palette.width;
      return { id: x.palette.id, name: x.palette.name, owned: own.has(x.palette.id), position: x.pos + 1, row: w ? Math.floor(x.pos / w) + 1 : 0, column: w ? x.pos % w + 1 : 0 };
    }).sort((a, b) => (b.owned - a.owned) || (/^Color Picker/.test(a.name) - /^Color Picker/.test(b.name)) || a.name.localeCompare(b.name) || a.position - b.position);
    return { custom: !places.length, total: places.length, places: places.slice(0, max || 3) };
  }
  function placeText(p) { return p.row ? p.name + ', row ' + p.row + ', column ' + p.column : p.name + ', position ' + p.position; }

  // (Looks, step 3) Where a part comes from, as short tags, from the shop offers PantheonGoals.vendorIndex/offersFor give
  // ({ shop, when }): 'Baro' (Baro Ki'Teer), 'Event' (an event's shop), else the shop's name ('Nightwave Cred Offerings',
  // 'Steel Meridian'). At most 3, in the offers' order, each once. [] when nothing says: no tag is ever guessed.
  // (No source in Pantheon says a skin is sold in the Market or is TennoGen, so neither tag is given yet.)
  function sourceTags(offers) {
    const out = [];
    for (const o of Array.isArray(offers) ? offers : []) {
      if (!o) continue;
      const shop = String(o.shop || '');
      const tag = o.when === 'baro' || /^Baro Ki.Teer$/.test(shop) ? 'Baro' : o.when === 'event' ? 'Event' : shop;
      if (tag && !out.includes(tag)) out.push(tag);
      if (out.length >= 3) break;
    }
    return out;
  }

  // (Looks, 2026-12-20) Where each part goes on the body. No published list names the Skins places (DE's exports, the
  // wiki and the open-source server code were read, 2026-12-20: none does), so a part is placed by its own game path,
  // whose folders and names in DE's ExportCustoms (https://content.warframe.com/PublicExport/Manifest/, read
  // 2026-12-20) say what it is: Skins/Armor/... "Arm"/"Chest"/"Leg" or a set's last letter A/C/L ("Lodestar Leg Plates" is
  // .../SundialL, "Tannukai Chest Plate" .../TnShinaiArmorC), Scarves (syandanas), Sigils, Clan (emblems), Effects
  // (ephemeras), Crowns (signas), Sentinels/Masks, /Wings, /Tails, Kubrows/Collars, HolsterCustomizations, MeleeDangles.
  // [S] from the export's names. The place only says the side of a pair: a Warframe's arm armour at place 1 is the
  // left (Banshee's own arm armour, .../BansheeArmLeftArmor, is kept there), at place 9 the right; legs at 2 and 10 follow
  // the same pairing (no leg part names its side there; the source below does).
  // (2026-12-28) A Warframe's places are named in another open-source app, WFHelper (ProfileAppearance.svelte, SUIT_SLOT_KEYS,
  // https://github.com/WFHelper/WFHelper, read 2026-12-28 [S]): 0 helmet, 1 and 9 left and right shoulder, 2 and 10 left and
  // right leg, 5 animation, 6 syandana, 7 skin, 8 chest, 12 front sigil, 13 back sigil, 16 ephemera, 25 signa. It agrees with
  // what was told from the paths, so legs and sigils have their side now.
  // A part none of this places goes under "Other parts" with its own name: nothing is guessed.
  // AREAS: the body's cells, in reading order (the narrow-window list keeps this order).
  const AREAS = ['head', 'back', 'larm', 'chest', 'rarm', 'marks', 'skin', 'lleg', 'rleg', 'feet', 'holster', 'attach', 'other'];
  const AREA_LABEL = {
    head: 'Head', back: 'Back', larm: 'Left side', chest: 'Chest', rarm: 'Right side', marks: 'Sigils and emblems', skin: 'Skin',
    lleg: 'Left leg', rleg: 'Right leg', feet: 'At the feet', holster: 'Holster', attach: 'Attachments', other: 'Other parts'
  };
  // A part's game path, Skins place and English name -> { area, label }; kind: 'F' Warframe, 'W' weapon, 'C' companion, else 'O'.
  function placeOf(path, place, kind, name) {
    const p = String(path || ''), last = p.split('/').pop() || '', k = String(kind || 'O');
    const side = (a, l, r) => (place === 9 || place === 10 ? r : place === 1 || place === 2 ? l : a);
    // (2026-12-28, the owner: "sigils can be two separate front and back selections")
    const sigil = k === 'F' && place === 12 ? 'Front sigil' : k === 'F' && place === 13 ? 'Back sigil' : 'Sigil';
    if (/\bSyandana$/.test(String(name || ''))) return { area: 'back', label: 'Syandana' };
    const called = (/ (Signa|Ephemera|Sigil|Emblem)$/.exec(String(name || '')) || [])[1];   // (2026-12-28) a few lie in a holiday's folder
    if (called) return { area: { Signa: 'head', Ephemera: 'feet' }[called] || 'marks', label: called === 'Sigil' ? sigil : called };
    if (/ Animation Set$/.test(String(name || ''))) return { area: 'other', label: 'Animation set' };
    if (/\/Skins\/Armor\//.test(p)) {
      // The part's English name says it first ("... Chest Plate", "... Leg Plates", "Left ... Shoulder Guard"); else its path's
      // name without the trailing "Armor" ("Dex2020ArmorCArmor" -> "Dex2020ArmorC"). A "Left"/"Right" in either wins.
      const t = String(name || ''), n = last.replace(/Armou?r$/, ''), n2 = n.replace(/(Left|Right)$/, '');
      const named = /^Left\b/.test(t) || /Left$/.test(n) ? 'l' : /^Right\b/.test(t) || /Right$/.test(n) ? 'r' : '';
      const what = /Chest|Torso/i.test(t) ? 'c' : /\b(Legs?|Knee)\b/i.test(t) ? 'l' : /\b(Shoulders?|Arms?)\b/i.test(t) ? 'a'
        : /Chest/.test(n2) || /C$/.test(n2) ? 'c' : /Leg$/.test(n2) || /L$/.test(n2) ? 'l' : /Arm$/.test(n2) || /A$/.test(n2) ? 'a' : '';
      if (what === 'c') return { area: 'chest', label: 'Chest armour' };
      if (what === 'l' && !named && k === 'F' && (place === 2 || place === 10)) return place === 2 ? { area: 'lleg', label: 'Left leg armour' } : { area: 'rleg', label: 'Right leg armour' };
      if (what === 'l') return { area: named === 'l' ? 'lleg' : named === 'r' ? 'rleg' : side('lleg', 'lleg', 'rleg'), label: named === 'l' ? 'Left leg armour' : named === 'r' ? 'Right leg armour' : 'Leg armour' };
      if (what === 'a') {
        const s = named || (place === 1 ? 'l' : place === 9 ? 'r' : '');
        return { area: s === 'r' ? 'rarm' : 'larm', label: s === 'l' ? 'Left arm armour' : s === 'r' ? 'Right arm armour' : 'Arm armour' };
      }
      return { area: k === 'F' && place === 11 ? 'back' : 'other', label: k === 'F' && place === 11 ? 'Back attachment' : 'Armour' };
    }
    if (/\/Scarves\//.test(p)) return { area: 'back', label: 'Syandana' };
    if (/\/Sigils\//.test(p)) return { area: 'marks', label: sigil };
    if (/\/Skins\/Clan\//.test(p)) return { area: 'marks', label: 'Emblem' };
    if (/\/Skins\/Effects\//.test(p)) return { area: 'feet', label: 'Ephemera' };
    if (/\/Crowns\//.test(p)) return { area: 'head', label: 'Signa' };
    if (/\/Masks\//.test(p)) return { area: 'head', label: 'Mask' };
    if (/\/Heads\//.test(p)) return { area: 'head', label: 'Head' };
    if (/Helmet/i.test(last) || / Helmet$/.test(String(name || ''))) return { area: 'head', label: 'Helmet' };
    if (/\/Wings\//.test(p)) return { area: side('back', 'larm', 'rarm'), label: 'Wings' };
    if (/\/Tails\//.test(p)) return { area: 'back', label: 'Tail' };
    if (/\/Collars\//.test(p)) return { area: 'chest', label: 'Collar' };
    if (/\/(Kubrows|Catbrows)\/Armor\//.test(p)) return { area: 'chest', label: 'Armour' };
    if (/\/HolsterCustomizations\//.test(p)) return { area: 'holster', label: 'Holster style' };
    if (/\/MeleeDangles\//.test(p)) return { area: 'attach', label: 'Sugatra' };
    if (/Projectile/i.test(last)) return { area: 'attach', label: 'Projectile' };
    if (/\/BodyTypes\//.test(p)) return { area: 'skin', label: 'Body' };
    if (/\/Patterns\//.test(p)) return { area: 'skin', label: 'Pattern' };
    if (/Skin$/i.test(last) || / Skin$/.test(String(name || ''))) return { area: 'skin', label: 'Skin' };
    if (k === 'F' && place === 11) return { area: 'back', label: 'Back attachment' };
    return { area: 'other', label: '' };
  }
  // A config's parts (readConfig's) -> [{ area, label (the area's), parts: [part + { slot: its own label }] }], only the
  // areas that hold a part, in AREAS order; a part's own order (its place) is kept inside an area.
  function layout(parts, kind) {
    const by = new Map();
    for (const part of Array.isArray(parts) ? parts : []) {
      if (!part) continue;
      const at = placeOf(part.id, part.place, kind, part.name);
      if (!by.has(at.area)) by.set(at.area, []);
      by.get(at.area).push(Object.assign({}, part, { slot: at.label }));
    }
    return AREAS.filter(a => by.has(a)).map(a => ({ area: a, label: AREA_LABEL[a], parts: by.get(a).sort((x, y) => x.place - y.place) }));
  }

  // (2026-12-20) Which loadouts wear which of an item's appearance configs. A loadout slot keeps its appearance config
  // (`cus`, PantheonAccount.presets()'s looks) apart from its mod config (`mod`): the owner, "not all fashions are
  // correlated to a loadout config". presets: PantheonAccount.presets() (looks, and more.looks for the companion and
  // Archwing); vehicles: PantheonAccount.vehicles() (the Necramech and K-Drive, no loadout of their own); itemId: the
  // item's ItemId. -> { by: { <config index>: [loadout names, in the presets' order] }, active: the index the loadout
  // that is on wears (else the one the vehicles wear), or null }.
  function wornBy(presets, vehicles, itemId) {
    const want = String(itemId || '').toLowerCase(), by = {};
    let active = null, vehicle = null;
    if (!want) return { by, active };
    const hit = (items, looks) => {
      const out = [];
      if (!items || !looks) return out;
      for (const slot of Object.keys(items)) if (String(items[slot]).toLowerCase() === want && Number.isInteger(looks[slot]) && looks[slot] >= 0 && !out.includes(looks[slot])) out.push(looks[slot]);
      return out;
    };
    for (const p of Array.isArray(presets) ? presets : []) {
      if (!p || typeof p !== 'object') continue;
      const name = String(p.name || '').trim() || 'Unnamed loadout';
      const got = hit(p.items, p.looks).concat(hit(p.more && p.more.items, p.more && p.more.looks));
      for (const n of got) {
        if (!by[n]) by[n] = [];
        if (!by[n].includes(name)) by[n].push(name);
        if (p.active && active === null) active = n;
      }
    }
    if (vehicles && typeof vehicles === 'object') { const v = hit(vehicles.items, vehicles.looks); if (v.length) vehicle = v[0]; }
    return { by, active: active !== null ? active : vehicle };
  }
  // "Worn by loadout Eidolon" / "Worn by loadouts Eidolon, Steel Path"; '' when none.
  function wornText(names) {
    const l = Array.isArray(names) ? names.filter(Boolean) : [];
    return l.length ? 'Worn by loadout' + (l.length > 1 ? 's ' : ' ') + l.join(', ') : '';
  }

  const api = { BLOCKS, SLOTS, AREAS, colour, toSigned, skinIndex, readConfig, ofItem, findItem, palettes, ownedPalettes, nameColour, placeText, sourceTags, placeOf, layout, wornBy, wornText };
  global.PantheonLooks = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
