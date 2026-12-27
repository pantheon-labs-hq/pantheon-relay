// Pantheon engine: a player's profile picture for friends. Asked by the owner on 2026-12-25: "Pantheon should share the
// users selected profile glyph, and that should be players' profile picture in pantheon."
//
// What is shared is the glyph's game id and nothing else, never a picture: each Pantheon draws the game's own picture of
// that id. The id comes from outside, so it counts only when it has a glyph's shape (idOf) and this PC's game data lists
// it as one (known); anything else shows as the first letter of the name, so nobody can send a picture of their own.
// Pure: no page, no network, no storage.
'use strict';

(function (global) {
  // Every glyph in DE's list of cosmetics has its id in this folder (1,725 of them, looked at on 2026-12-25).
  const GLYPH = /^\/Lotus\/Types\/StoreItems\/AvatarImages\/[A-Za-z0-9_/]{1,160}$/;
  const idOf = v => (typeof v === 'string' && GLYPH.test(v) ? v : '');
  // The id when it may be drawn, else ''. row: this PC's game-data row for it ({ category }), or null.
  const known = (v, row) => (row && row.category === 'Cosmetic' ? idOf(v) : '');
  // The part friends get. No glyph chosen (or none read) still makes a part: it takes the old picture away.
  const part = (glyph, now) => ({ glyph: idOf(glyph), updated: now });
  const clean = d => (d && typeof d === 'object' ? { glyph: idOf(d.glyph) } : null);
  const letter = name => (Array.from(String(name || '').trim())[0] || '?').toUpperCase();
  // A colour from the key, so a player without a picture keeps theirs.
  function hue(id) { let h = 0; for (const c of String(id || '')) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }

  const api = { idOf, known, part, clean, letter, hue };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PantheonProfile = api;
})(typeof window !== 'undefined' ? window : globalThis);
