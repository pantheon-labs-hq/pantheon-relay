// Pantheon engine: look codes (Looks, step 3). Pure functions.
// One saved look (a config's parts and colours) becomes a line of text a friend can paste into their Pantheon:
//   PANL1.<F|W|C|O>.<the look as JSON, UTF-8, in URL-safe base64>.<check sum, 8 hex digits>
// F: a Warframe, W: a weapon, C: a companion, O: anything else. The JSON is { v: 1, item, parts, colours, u }:
//   item     the game path of the thing the look is for;
//   parts    [[place, game path], ...]: the config's Skins places that are not the default (at most 64);
//   colours  { pricol|attcol|syancol|sigcol|eyecol: { t0..t3|m0|m1|en|e1: 'RRGGBB', or 'AARRGGBB' when not opaque } };
//   u        how many parts could not be shared (a skin copy Pantheon's copy of the account doesn't name).
// A code carries game paths only: never an ItemId (a skin copy's id becomes its game path, or is left out and counted),
// never the config's name, never anything about the account. encode refuses a 24-hex string anywhere in it.
// The check sum (FNV-1a) catches a code cut short or changed by accident in a chat. It is not a guard against
// tampering, and nothing in a code is trusted: decode reads back only the shape above, checking every field, and drops
// the rest. Nothing in a code is run.
// (2026-12-28) The short code, small enough for a QR code on a fashion card:
//   PANL2.<bits in base32>
// 2 bits kind (F, W, C, O), 24 bits for the item, 6 bits how many parts, each 6 bits place and 24 bits for the part; 6 bits
// how many different colors, each 24 bits; for each block of colors 8 bits which slots are set and 6 bits a color for each;
// 16 bits check sum. An item or a part is told by 24 bits of its path's FNV-1a sum. Whoever opens the code looks that up among
// the paths their own Pantheon knows, so a part newer than their game data is counted as unknown, and so is one that two
// paths share (about 1 part in 3,000). See-through colors (alpha) are left opaque: the game doesn't use them here.
'use strict';

(function (global) {
  const PREFIX = 'PANL1', MAX_CODE = 6000, MAX_PARTS = 64, MAX_BLOCKS = 5;
  const ID_OK = /^\/Lotus\/[A-Za-z0-9_\/]{1,200}$/, HEX24 = /^[0-9a-f]{24}$/i, COLOUR_OK = /^(?:[0-9A-F]{2})?[0-9A-F]{6}$/;
  const KINDS = { F: 'Warframe', W: 'weapon', C: 'companion', O: 'item' };
  const looks = () => global.PantheonLooks || (typeof require === 'function' ? require('./looks.js') : null);

  function sum(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  function toBase64(text) { return btoa(unescape(encodeURIComponent(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function fromBase64(code) {
    const b = code.replace(/-/g, '+').replace(/_/g, '/');
    return decodeURIComponent(escape(atob(b + '==='.slice((b.length + 3) % 4))));
  }
  // The kind of code for an arsenal group (account.js's groups).
  function kindOf(group) {
    const g = String(group || '');
    if (g === 'Warframes') return 'F';
    if (/^(Primary|Secondary|Melee|Arch-Gun|Arch-Melee|Amps|Kitguns|Zaws)$/.test(g)) return 'W';
    if (/^Companion/.test(g)) return 'C';
    return 'O';
  }

  // opts.skins: PantheonLooks.skinIndex of the sharer's account. { ok, code, unshared } or { ok: false, error }.
  function encode(kind, item, config, opts) {
    const L = looks(), o = opts || {}, skins = o.skins instanceof Map ? o.skins : new Map();
    if (!KINDS[kind] || !ID_OK.test(String(item || ''))) return { ok: false, error: 'That look is for nothing Pantheon can name.' };
    if (!config || typeof config !== 'object' || Array.isArray(config)) return { ok: false, error: 'That config has no look to share.' };
    const parts = [];
    let u = 0;
    (Array.isArray(config.Skins) ? config.Skins : []).forEach((s, place) => {
      if (typeof s !== 'string' || !s || place >= MAX_PARTS) return;
      const path = HEX24.test(s) ? skins.get(s.toLowerCase()) : s;
      if (typeof path === 'string' && ID_OK.test(path)) parts.push([place, path]); else u++;
    });
    const colours = {};
    for (const b of L.BLOCKS) {
      const v = config[b.key];
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const out = {};
      for (const s of L.SLOTS) {
        const c = v[s.key] == null ? null : L.colour(v[s.key]);
        if (c) out[s.key] = (c.a === 255 ? '' : ('0' + c.a.toString(16)).slice(-2).toUpperCase()) + c.hex.slice(1);
      }
      if (Object.keys(out).length) colours[b.key] = out;
    }
    if (!parts.length && !Object.keys(colours).length) return { ok: false, error: u ? 'None of that look’s parts can be shared yet, and its colours are the defaults.' : 'That config has no look of its own to share.' };
    const body = { v: 1, item: String(item), parts, colours };
    if (u) body.u = u;
    const json = JSON.stringify(body);
    if (/"[0-9a-fA-F]{24}"/.test(json)) return { ok: false, error: 'That look holds an id that can’t be shared.' };
    const b64 = toBase64(json), code = [PREFIX, kind, b64, sum(kind + b64)].join('.');
    if (code.length > MAX_CODE) return { ok: false, error: 'That look is too large for a code.' };
    return { ok: true, code, unshared: u };
  }

  // { ok: true, kind, thing, item, parts: [{ place, id }], colours: { block: { slot: 'RRGGBB'|'AARRGGBB' } }, unshared }
  // or { ok: false, error }.
  function decode(text) {
    const L = looks(), raw = String(text == null ? '' : text);
    if (raw.length > MAX_CODE * 2) return { ok: false, error: 'That is too long to be a look code.' };
    const code = raw.replace(/\s+/g, '');
    if (!code) return { ok: false, error: 'Paste a look code first.' };
    if (code.length > MAX_CODE) return { ok: false, error: 'That is too long to be a look code.' };
    const bits = code.split('.');
    if (bits[0] === PREFIX && bits.length < 4) return { ok: false, error: 'That look code is incomplete or was changed on the way. Ask for it again.' };
    if (bits.length !== 4 || bits[0] !== PREFIX) return { ok: false, error: 'That is not a look code (it should start with ' + PREFIX + '.).' };
    if (!KINDS[bits[1]] || !/^[A-Za-z0-9_-]+$/.test(bits[2])) return { ok: false, error: 'That look code is damaged.' };
    if (sum(bits[1] + bits[2]) !== bits[3].toLowerCase()) return { ok: false, error: 'That look code is incomplete or was changed on the way. Ask for it again.' };
    let body = null;
    try { body = JSON.parse(fromBase64(bits[2])); } catch (e) { body = null; }
    if (!body || typeof body !== 'object' || Array.isArray(body) || body.v !== 1) return { ok: false, error: 'That look code is damaged, or from a newer Pantheon.' };
    if (!ID_OK.test(String(body.item || ''))) return { ok: false, error: 'That look code names nothing Pantheon can read.' };
    const parts = [], seen = new Set();
    for (const p of Array.isArray(body.parts) ? body.parts.slice(0, MAX_PARTS) : []) {
      if (!Array.isArray(p) || p.length !== 2) continue;
      const place = p[0], id = p[1];
      if (typeof place !== 'number' || !Number.isInteger(place) || place < 0 || place >= MAX_PARTS || seen.has(place)) continue;
      if (typeof id !== 'string' || !ID_OK.test(id)) continue;
      seen.add(place); parts.push({ place, id });
    }
    const colours = {}, src = body.colours && typeof body.colours === 'object' && !Array.isArray(body.colours) ? body.colours : {};
    let blocks = 0;
    for (const b of L.BLOCKS) {
      if (blocks >= MAX_BLOCKS) break;
      const v = Object.prototype.hasOwnProperty.call(src, b.key) ? src[b.key] : null;
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const out = {};
      for (const s of L.SLOTS) {
        const c = Object.prototype.hasOwnProperty.call(v, s.key) ? v[s.key] : null;
        if (typeof c === 'string' && COLOUR_OK.test(c.toUpperCase())) out[s.key] = c.toUpperCase();
      }
      if (Object.keys(out).length) { colours[b.key] = out; blocks++; }
    }
    const u = Number.isInteger(body.u) && body.u > 0 && body.u <= MAX_PARTS ? body.u : 0;
    if (!parts.length && !blocks) return { ok: false, error: 'That look code holds no parts or colours.' };
    return { ok: true, kind: bits[1], thing: KINDS[bits[1]], item: body.item, parts, colours, unshared: u };
  }

  // ---- the short code ----
  const SHORT = 'PANL2', B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', mark = path => parseInt(sum(path).slice(2), 16), kindKeys = Object.keys(KINDS);
  // d: decode()'s look -> the short code, or '' when it can't be made.
  function short(d) {
    if (!d || !d.ok || d.parts.length > 63) return '';
    const L = looks(), bits = [], put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push(Math.floor(v / Math.pow(2, i)) % 2); }, all = [];
    const blocks = L.BLOCKS.map(b => L.SLOTS.map(s => { const c = (d.colours[b.key] || {})[s.key]; if (!c) return -1; const hex = c.slice(-6); if (all.indexOf(hex) < 0) all.push(hex); return all.indexOf(hex); }));
    put(kindKeys.indexOf(d.kind), 2); put(mark(d.item), 24); put(d.parts.length, 6);
    for (const p of d.parts) { put(p.place, 6); put(mark(p.id), 24); }
    put(all.length, 6); for (const h of all) put(parseInt(h, 16), 24);
    for (const b of blocks) { for (const i of b) put(i < 0 ? 0 : 1, 1); for (const i of b) if (i >= 0) put(i, 6); }
    while (bits.length % 5) bits.push(0);
    let text = '';
    for (let i = 0; i < bits.length; i += 5) text += B32[bits.slice(i, i + 5).reduce((a, b) => a * 2 + b, 0)];
    const check = parseInt(sum(text).slice(4), 16);
    return SHORT + '.' + text + B32[Math.floor(check / 1024) % 32] + B32[Math.floor(check / 32) % 32] + B32[check % 32];
  }
  // A short code read back. ids: the game paths this Pantheon knows (any iterable). The same answer as decode()'s.
  function openShort(text, ids) {
    const L = looks(), bad = { ok: false, error: 'That look code is incomplete or was changed on the way. Ask for it again.' };
    const m = /^PANL2\.([A-Z2-7]{8,2000})([A-Z2-7]{3})$/.exec(String(text == null ? '' : text).slice(0, 4000).replace(/\s+/g, '').toUpperCase());
    if (!m) return bad;
    const check = parseInt(sum(m[1]).slice(4), 16) % 32768, given = B32.indexOf(m[2][0]) * 1024 + B32.indexOf(m[2][1]) * 32 + B32.indexOf(m[2][2]);
    if (check !== given) return bad;
    let at = 0; const max = m[1].length * 5, get = n => { let v = 0; for (; n > 0; n--, at++) v = v * 2 + (at < max ? Math.floor(B32.indexOf(m[1][Math.floor(at / 5)]) / Math.pow(2, 4 - at % 5)) % 2 : 0); return v; };
    const kind = kindKeys[get(2)], item = get(24), count = get(6), parts = [], colours = {}, all = [], known = new Map(), wanted = new Set([item]);
    for (let i = 0; i < count; i++) { const place = get(6), id = get(24); parts.push({ place, id }); wanted.add(id); }
    for (let n = get(6); n > 0; n--) all.push(('00000' + get(24).toString(16)).slice(-6).toUpperCase());
    for (const b of L.BLOCKS) {
      const set = L.SLOTS.map(() => get(1)), out = {};
      L.SLOTS.forEach((s, i) => { if (set[i]) { const c = all[get(6)]; if (c) out[s.key] = c; } });
      if (Object.keys(out).length) colours[b.key] = out;
    }
    if (at > max) return bad;
    for (const id of ids || []) { const h = typeof id === 'string' && ID_OK.test(id) ? mark(id) : -1; if (wanted.has(h)) known.set(h, known.has(h) && known.get(h) !== id ? null : id); }
    if (!known.get(item)) return { ok: false, error: 'That look is for something this Pantheon doesn\u2019t know yet. Update Pantheon, then try again.' };
    const seen = new Set(), found = parts.filter(p => known.get(p.id) && !seen.has(p.place) && seen.add(p.place)).map(p => ({ place: p.place, id: known.get(p.id) }));
    return { ok: true, kind, thing: KINDS[kind], item: known.get(item), parts: found, colours, unshared: parts.length - found.length };
  }
  // Either code: a player can paste both in the same place.
  const open = (text, ids) => (/^\s*PANL2\./i.test(String(text == null ? '' : text).slice(0, 200)) ? openShort(text, ids) : decode(text));

  // A decoded look as a config, for PantheonLooks.readConfig: Skins by place, colours as the inventory's signed ARGB.
  function toConfig(look) {
    const L = looks(), config = { Skins: [] };
    for (const p of look && Array.isArray(look.parts) ? look.parts : []) {
      while (config.Skins.length < p.place) config.Skins.push('');
      config.Skins[p.place] = p.id;
    }
    for (const key of Object.keys(look && look.colours ? look.colours : {})) {
      const out = {};
      for (const slot of Object.keys(look.colours[key])) { const v = L.toSigned(look.colours[key][slot]); if (v != null) out[slot] = v; }
      config[key] = out;
    }
    return config;
  }

  // The skins an account holds, by game path: the raw WeaponSkins list, the kept copy's OtherHeld.WeaponSkins counts
  // and its WeaponSkinIds links.
  function ownedSkins(inventory) {
    const out = new Set(), inv = inventory && typeof inventory === 'object' ? inventory : {};
    for (const x of Array.isArray(inv.WeaponSkins) ? inv.WeaponSkins : []) if (x && typeof x.ItemType === 'string') out.add(x.ItemType);
    const kept = inv.OtherHeld && inv.OtherHeld.WeaponSkins;
    if (kept && typeof kept === 'object' && !Array.isArray(kept)) for (const id of Object.keys(kept)) out.add(id);
    const links = inv.WeaponSkinIds && typeof inv.WeaponSkinIds === 'object' && !Array.isArray(inv.WeaponSkinIds) ? inv.WeaponSkinIds : {};
    for (const id of Object.keys(links)) if (typeof links[id] === 'string') out.add(links[id]);
    return out;
  }

  const api = { PREFIX, MAX_CODE, MAX_PARTS, MAX_BLOCKS, sum, kindOf, encode, decode, short, open, toConfig, ownedSkins };
  global.PantheonLookCode = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
