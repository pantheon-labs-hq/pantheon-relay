// Pantheon engine: share codes for saved builds (plan 27 item 1, session s50). Pure functions.
// A saved build (Hephaestus's own shape, a weapon's or a Warframe's) becomes a line of text a friend can paste into
// their Pantheon:   PAN1.<W|F>.<the build as JSON, UTF-8, in URL-safe base64>.<check sum, 8 hex digits>
// A code is outside text. decode() only ever gives back a plain object of the few shapes a build may hold, with a
// new id; the helper then checks every field again when the build is saved (helper/Pantheon.Builds.psm1) and drops
// what it does not know. Nothing in a code is run, and nothing about an account is in one.
'use strict';

(function (global) {
  const PREFIX = 'PAN1', MAX_CODE = 24000, ID_OK = /^\/Lotus\/[A-Za-z0-9_\/]{1,200}$/;
  // A weapon build's weapon may also be a Kitgun or Zaw, named by Pantheon's own id of its parts (engine/modular.js), as
  // the helper takes it: the friend's Pantheon makes the weapon again from the id (PantheonModular.fromId).
  const MODULAR_OK = /^\/Pantheon\/Modular\/(?:(?:Shotgun|Zaw)\/)?[A-Za-z0-9][A-Za-z0-9 ]{0,39}\/[A-Za-z0-9][A-Za-z0-9 ]{0,39}\/[A-Za-z0-9][A-Za-z0-9 ]{0,39}$/;
  const idOk = (kind, id) => ID_OK.test(String(id || '')) || (kind === 'W' && MODULAR_OK.test(String(id || '')));
  // (G, s52: a companion, Archwing or Necramech build; its item is under `item`.)
  const KINDS = { W: { item: 'weapon', words: 'weapon build', thing: 'weapon' }, F: { item: 'frame', words: 'Warframe build', thing: 'Warframe' }, G: { item: 'item', words: 'companion or vehicle build', thing: 'companion or vehicle' } };

  // FNV-1a over the text, as 8 hex digits: catches a code cut short or changed in a chat, not tampering (the
  // helper's own checks are what guard a pasted build).
  function sum(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  function toBase64(text) {
    const bytes = unescape(encodeURIComponent(text));
    return btoa(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function fromBase64(code) {
    const b = code.replace(/-/g, '+').replace(/_/g, '/');
    return decodeURIComponent(escape(atob(b + '==='.slice((b.length + 3) % 4))));
  }
  function newId(now, random) {
    const r = Math.floor((random == null ? Math.random() : random) * 1679616);
    return 's' + Number(now == null ? Date.now() : now).toString(36) + ('000' + r.toString(36)).slice(-4);
  }

  // kind: 'W' (a weapon build) or 'F' (a Warframe build). The id and the save time stay behind.
  function encode(kind, build) {
    const k = KINDS[kind];
    if (!k || !build || typeof build !== 'object' || !idOk(kind, build[k.item])) return '';
    const copy = {};
    for (const key of Object.keys(build)) if (key !== 'id' && key !== 'savedAt') copy[key] = build[key];
    const body = toBase64(JSON.stringify(copy));
    const code = [PREFIX, kind, body, sum(kind + body)].join('.');
    return code.length <= MAX_CODE ? code : '';
  }

  // { ok: true, kind, words, build } (the build with a new id and "(shared)" after its name), or { ok: false, error }.
  function decode(text, now, random) {
    const code = String(text == null ? '' : text).replace(/\s+/g, '');
    if (!code) return { ok: false, error: 'Paste a share code first.' };
    if (code.length > MAX_CODE) return { ok: false, error: 'That is too long to be a share code.' };
    const parts = code.split('.');
    // (BH2-009) The right start with parts missing is a code cut short, not something else.
    if (parts[0] === PREFIX && parts.length < 4) return { ok: false, error: 'That share code is incomplete or was changed on the way. Ask for it again.' };
    if (parts.length !== 4 || parts[0] !== PREFIX) return { ok: false, error: 'That is not a Pantheon share code (it should start with ' + PREFIX + '.).' };
    const k = KINDS[parts[1]];
    if (!k || !/^[A-Za-z0-9_-]+$/.test(parts[2])) return { ok: false, error: 'That share code is damaged.' };
    if (sum(parts[1] + parts[2]) !== parts[3].toLowerCase()) return { ok: false, error: 'That share code is incomplete or was changed on the way. Ask for it again.' };
    let build = null;
    try { build = JSON.parse(fromBase64(parts[2])); } catch (e) { build = null; }
    if (!build || typeof build !== 'object' || Array.isArray(build)) return { ok: false, error: 'That share code is damaged.' };
    if (!idOk(parts[1], build[k.item])) return { ok: false, error: 'That share code names no ' + k.thing + '.' };
    const name = String(build.name == null ? '' : build.name).replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069<>]/g, ' ').trim().slice(0, 50) || 'Build';
    const out = {};
    for (const key of Object.keys(build)) if (key !== '__proto__' && key !== 'constructor' && key !== 'prototype') out[key] = build[key];
    out.id = newId(now, random);
    out.name = /\(shared\)$/.test(name) ? name : name + ' (shared)';
    delete out.savedAt;
    return { ok: true, kind: parts[1], words: k.words, build: out };
  }

  const api = { PREFIX, MAX_CODE, encode, decode, newId, sum };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PantheonShare = api;
})(typeof window !== 'undefined' ? window : globalThis);
