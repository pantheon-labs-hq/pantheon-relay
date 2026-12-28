// Fashion cards (the owner, 2026-12-28: "Make a well laid out format for sharing fashion. warframe, attachments, syndana,
// sigils, signas, ephemeras, and colors for all of them"): one saved look as the sheet a card shows. Pure: no page, no
// network. app/js/fashion-card.js draws the picture, app/js/feed-cards.js the card on a post.
//
// The sheet follows the game's own colour menus: a part stands under the colours it takes. The inventory keeps one block
// of colours for the item, one for its attachments, one for the syandana and one for the sigils (engine/looks.js BLOCKS).
// An ephemera takes the attachments' colours since Update 25.0 (https://wiki.warframe.com/w/Emissive_Color, read
// 2026-12-28 [S]). A signa has no block of its own in the inventory, and the wiki counts it among the attachments, so it
// stands there too [?]: no source says so in words.
// A colour is named as players write it: its palette, the column's letter and the row's number ("Classic C10").
'use strict';

(function (global) {
  const looks = () => global.PantheonLooks || (typeof require === 'function' ? require('./looks.js') : null);
  const MAIN = { F: 'Warframe', W: 'Weapon', C: 'Companion', O: 'Item' };
  const GROUPS = [{ key: 'pricol', label: '' }, { key: 'attcol', label: 'Attachments' }, { key: 'syancol', label: 'Syandana' }, { key: 'sigcol', label: 'Sigil' }, { key: 'eyecol', label: 'Eyes' }];
  // looks.js's slot labels -> [the group, the word on the card], in the order they are listed.
  const SLOT = {
    'Skin': ['pricol', 'Skin'], 'Body': ['pricol', 'Body'], 'Pattern': ['pricol', 'Pattern'], 'Helmet': ['pricol', 'Helmet'], 'Head': ['pricol', 'Head'], 'Projectile': ['pricol', 'Projectile'],
    'Mask': ['attcol', 'Mask'], 'Collar': ['attcol', 'Collar'], 'Chest armour': ['attcol', 'Chest'], 'Left arm armour': ['attcol', 'Left shoulder'], 'Right arm armour': ['attcol', 'Right shoulder'], 'Arm armour': ['attcol', 'Shoulder'],
    'Left leg armour': ['attcol', 'Left knee'], 'Right leg armour': ['attcol', 'Right knee'], 'Leg armour': ['attcol', 'Knee'], 'Armour': ['attcol', 'Armor'], 'Back attachment': ['attcol', 'Back'], 'Wings': ['attcol', 'Wings'], 'Tail': ['attcol', 'Tail'],
    'Sugatra': ['attcol', 'Sugatra'], 'Holster style': ['attcol', 'Holster'], 'Signa': ['attcol', 'Signa'], 'Ephemera': ['attcol', 'Ephemera'],
    'Syandana': ['syancol', 'Syandana'], 'Front sigil': ['sigcol', 'Front sigil'], 'Back sigil': ['sigcol', 'Back sigil'], 'Sigil': ['sigcol', 'Sigil'], 'Emblem': ['sigcol', 'Emblem'], '': ['pricol', 'Other']
  };
  const ORDER = Object.keys(SLOT);
  // (The owner, 2026-12-28: "player's can choose different left and right shoulder and knee attachments", "sigils can be
  // two separate front and back selections") Each side is a line
  // of its own; only when both wear the same is it one line.
  const PAIR = { 'Left shoulder': 'Shoulders', 'Right shoulder': 'Shoulders', 'Shoulder': 'Shoulders', 'Left knee': 'Knees', 'Right knee': 'Knees', 'Knee': 'Knees', 'Front sigil': 'Sigil, front and back', 'Back sigil': 'Sigil, front and back' };

  // Where a colour sits, as players write it: { palette, code } or, in no palette, { palette: '', code: '#RRGGBB' }.
  function colourWords(hex, named) {
    const p = named && !named.custom && named.places && named.places[0];
    if (!p) return { palette: '', code: String(hex).toUpperCase() };
    return { palette: String(p.name).replace(/ (Color|Colour) (Palette|Picker)$| Palette$/i, ''), code: p.row ? 'ABCDE'.charAt(p.column - 1) + p.row : 'no. ' + p.position };
  }

  // look: PantheonLooks.readConfig's. o: { title (the item's name), item (its game path), kind ('F', 'W', 'C', 'O'),
  // nameColour(hex) -> PantheonLooks.nameColour's answer }.
  // -> { title, item, kind, groups: [{ key, label, rows: [{ slot, name, id, picture }], colours: null (the game's
  //      defaults) or one entry a colour slot: { label, hex, alpha, palette, code } or null (default) }], left: parts
  //      that could not be named }. A group with neither a part nor a colour is left out; animation sets too (a picture
  //      doesn't show them).
  function sheet(look, o) {
    const L = looks(), c = look || {}, kind = MAIN[o && o.kind] ? o.kind : 'O', found = [];
    for (const area of L.layout(c.parts, kind)) for (const p of area.parts) {
      if (p.slot === 'Animation set') continue;
      const at = SLOT[p.slot] || SLOT[''];
      found.push({ group: at[0], slot: at[1], order: ORDER.indexOf(SLOT[p.slot] ? p.slot : ''), place: p.place, name: p.name, id: p.id, picture: p.picture });
    }
    found.sort((a, b) => a.order - b.order || a.place - b.place);
    const groups = [];
    for (const g of GROUPS) {
      const rows = [], block = (c.colours || []).find(b => b.key === g.key);
      for (const f of found) {
        if (f.group !== g.key) continue;
        // The two sides of one armour are one line ("Shoulders"), and the same sigil in front and behind is one, too.
        const bare = n => n.replace(/^(Left|Right) /, ''), twin = rows.find(r => bare(r.name) === bare(f.name) && (r.slot === f.slot || (PAIR[f.slot] && PAIR[r.slot] === PAIR[f.slot]) || r.slot === PAIR[f.slot]));
        if (twin) { twin.slot = PAIR[f.slot] || f.slot; twin.name = bare(f.name); continue; }
        rows.push({ slot: f.slot, name: f.name, id: f.id, picture: f.picture });
      }
      if (!rows.length && !block) continue;
      groups.push({ key: g.key, label: g.label || MAIN[kind], rows, colours: block ? L.SLOTS.map(s => {
        const x = block.slots.find(y => y.key === s.key);
        return x ? Object.assign({ label: s.label, hex: x.hex, alpha: x.alpha }, colourWords(x.hex, o && o.nameColour ? o.nameColour(x.hex) : null)) : null;
      }) : null });
    }
    return { title: String((o && o.title) || 'A look'), item: (o && o.item) || '', kind, groups, left: (c.unknown || 0) + (c.unresolved || 0) };
  }

  // The light behind the figure: the look's own strongest colour, its energy first; Pantheon's gold when it has none.
  // -> { glow: [r, g, b], night: [r, g, b] (the same, nearly black) }.
  function tone(s) {
    let best = [201, 162, 74], score = 0;
    for (const g of s.groups) (g.colours || []).forEach((c, i) => {
      if (!c) return;
      const n = parseInt(c.hex.slice(1), 16), rgb = [n >> 16, (n >> 8) & 255, n & 255], top = Math.max(...rgb), low = Math.min(...rgb);
      const v = top ? (top - low) / top * (top / 255) * (i === 6 ? 3.5 : i === 7 ? 2.5 : i >= 4 ? 2 : 1) * (g.key === 'pricol' ? 1.3 : 1) : 0;
      if (v > score && v > 0.25) { score = v; best = rgb; }
    });
    return { glow: best, night: best.map((v, i) => Math.round([9, 13, 26][i] * 0.75 + v * 0.05)) };
  }

  // The words to paste under a picture. code: the look code, left out when all would pass max (Instagram takes 2,200).
  function caption(s, code, max) {
    const lines = [s.title + ' fashion', ''];
    for (const g of s.groups) for (const r of g.rows) lines.push(r.slot + ': ' + r.name);
    lines.push('', 'Colors (' + looks().SLOTS.map(x => x.label.toLowerCase()).join(', ') + ')');
    for (const g of s.groups) lines.push(g.label + ': ' + (g.colours ? g.colours.map(c => (c ? (c.palette ? c.palette + ' ' : '') + c.code : 'default')).join(', ') : 'default'));
    const tags = '#warframe #fashionframe #warframefashion #warframecaptura', body = lines.join('\n') + '\n\n', long = body + 'Paste this look code in Pantheon to see every part:\n' + code + '\n\n' + tags;
    return code && long.length <= (max || 2200) ? long : body + tags;
  }

  const api = { MAIN, GROUPS, colourWords, sheet, tone, caption };
  global.PantheonFashion = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
