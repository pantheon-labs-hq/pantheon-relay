// Pantheon engine: the text forms of the social identity (social step 1, files only): base64url, Crockford base32
// with its check symbol, friend codes, friend links and recovery codes. Asked: "Start step 1" (the owner, after
// deciding the social app's design). Pure functions over bytes and text: no crypto, no network, no files. The
// fingerprint a code is made from (SHA-256 of the recovery public key) is worked out by social-crypto.js.
//
// Friend code: the first 75 bits of the fingerprint as 15 Crockford base32 characters, then Crockford's mod-37 check
// symbol over that number, shown as PNTH-XXXX-XXXX-XXXX-XXXX. Reading forgives case, spaces, dashes, O for 0 and
// I or L for 1. A friend link is pantheon://friend/1/<base64url of { c: key card, t: token, x: expiry }>; this file
// checks its shape only (the card's signatures are checked by social-crypto.js). It refuses anything else.
'use strict';

(function (global) {
  const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const CHECK = B32 + '*~$=U';   // Crockford's check symbols for 0..36
  const CODE_PREFIX = 'PNTH-', LINK_PREFIX = 'pantheon://friend/1/', MAX_LINK = 3000;

  // ---- base64url (no padding) ----
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function b64u(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
    let out = '';
    for (let i = 0; i < b.length; i += 3) {
      const n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0);
      out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '') + (i + 2 < b.length ? B64[n & 63] : '');
    }
    return out;
  }
  // Bytes from base64url text; null for anything that is not strict base64url (no padding, no other characters).
  function fromB64u(text) {
    if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
    const out = new Uint8Array(Math.floor(text.length * 3 / 4));
    let bits = 0, acc = 0, j = 0;
    for (let i = 0; i < text.length; i++) {
      acc = (acc << 6) | B64.indexOf(text[i]); bits += 6;
      if (bits >= 8) { bits -= 8; out[j++] = (acc >> bits) & 255; }
    }
    if (bits && (acc & ((1 << bits) - 1))) return null;   // stray bits: not a canonical encoding
    return out;
  }

  // ---- Crockford base32 ----
  // The first nChars * 5 bits of bytes, as Crockford base32.
  function crockford(bytes, nChars) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
    let out = '';
    for (let c = 0; c < nChars; c++) {
      let v = 0;
      for (let k = 0; k < 5; k++) { const bit = c * 5 + k, byte = b[bit >> 3] || 0; v = (v << 1) | ((byte >> (7 - (bit & 7))) & 1); }
      out += B32[v];
    }
    return out;
  }
  // Crockford text back to bits (MSB first), nChars * 5 bits packed into bytes; null on a character outside the set.
  function fromCrockford(text) {
    const out = new Uint8Array(Math.ceil(text.length * 5 / 8));
    for (let c = 0; c < text.length; c++) {
      const v = B32.indexOf(text[c]);
      if (v < 0) return null;
      for (let k = 0; k < 5; k++) if ((v >> (4 - k)) & 1) { const bit = c * 5 + k; out[bit >> 3] |= 1 << (7 - (bit & 7)); }
    }
    return out;
  }
  // The mod-37 check symbol over the number the Crockford text stands for.
  function checkSymbol(text) {
    let r = 0;
    for (const ch of String(text)) { const v = B32.indexOf(ch); if (v < 0) return ''; r = (r * 32 + v) % 37; }
    return CHECK[r];
  }
  // Typed text made canonical: upper case; spaces, dashes and dots gone; O read as 0, I and L as 1.
  function canon(text) {
    return String(text == null ? '' : text).toUpperCase().replace(/[\s\-.]+/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  }

  // ---- friend codes ----
  const group4 = s => s.match(/.{1,4}/g).join('-');
  function friendCode(fingerprint) {
    const body = crockford(fingerprint, 15);
    return CODE_PREFIX + group4(body + checkSymbol(body));
  }
  // A typed code read back: { ok: true, code: 'PNTH-...' } or { ok: false, error }.
  function readCode(text) {
    let t = canon(text);
    if (t.startsWith('PNTH')) t = t.slice(4);
    if (!t) return { ok: false, error: 'Type a friend code: PNTH- and 16 letters and digits.' };
    if (t.length !== 16) return { ok: false, error: 'A friend code has 16 letters and digits after PNTH- (this has ' + t.length + ').' };
    const body = t.slice(0, 15), check = t[15];
    if (![...body].every(ch => B32.includes(ch))) return { ok: false, error: 'That code has a letter friend codes never use.' };
    if (checkSymbol(body) !== check) return { ok: false, error: 'That code has a typing mistake: check it with your friend.' };
    return { ok: true, code: CODE_PREFIX + group4(t) };
  }
  // Does a typed code belong to this fingerprint?
  function codeMatches(text, fingerprint) { const r = readCode(text); return r.ok && r.code === friendCode(fingerprint); }
  // The full check for the careful: 64 hex characters in 16 groups of 4.
  function fullCheck(fingerprint) {
    return Array.from(fingerprint instanceof Uint8Array ? fingerprint : new Uint8Array(fingerprint || 0), x => ('0' + x.toString(16)).slice(-2)).join('').toUpperCase().match(/.{1,4}/g).join(' ');
  }

  // ---- recovery codes (160 random bits, no check: the kit itself fails to open on a mistake) ----
  function recoveryCodeText(bytes20) {
    if (!bytes20 || bytes20.length !== 20) throw new Error('A recovery code is made from 20 bytes.');
    return group4(crockford(bytes20, 32));
  }
  // { ok: true, bytes } or { ok: false, error }.
  function readRecoveryCode(text) {
    const t = canon(text);
    if (t.length !== 32) return { ok: false, error: 'A recovery code has 32 letters and digits (this has ' + t.length + ').' };
    const bytes = fromCrockford(t);
    if (!bytes) return { ok: false, error: 'That recovery code has a letter recovery codes never use.' };
    return { ok: true, bytes };
  }

  // ---- friend links ----
  const utf8 = s => new TextEncoder().encode(s), fromUtf8 = b => new TextDecoder('utf-8', { fatal: true }).decode(b);
  function linkText(card, token, expires) {
    const body = { c: card };
    if (token) body.t = token;
    if (expires) body.x = Number(expires) || 0;
    return LINK_PREFIX + b64u(utf8(JSON.stringify(body)));
  }
  // { ok: true, card, token, expires } or { ok: false, error }. Shape only.
  function readLink(text) {
    const t = String(text == null ? '' : text).trim();
    if (!t.startsWith(LINK_PREFIX)) return { ok: false, error: 'This is not a Pantheon friend link (they start with pantheon://friend/).' };
    if (t.length > MAX_LINK) return { ok: false, error: 'This friend link is too long to be real.' };
    const bytes = fromB64u(t.slice(LINK_PREFIX.length));
    if (!bytes) return { ok: false, error: 'This friend link was cut or changed: ask your friend to copy it again.' };
    let body;
    try { body = JSON.parse(fromUtf8(bytes)); } catch (e) { return { ok: false, error: 'This friend link was cut or changed: ask your friend to copy it again.' }; }
    if (!body || typeof body !== 'object' || Array.isArray(body) || !body.c || typeof body.c !== 'object' || Array.isArray(body.c)) return { ok: false, error: 'This friend link holds no friend card.' };
    if (body.t != null && (typeof body.t !== 'string' || !fromB64u(body.t) || fromB64u(body.t).length !== 16)) return { ok: false, error: 'This friend link has a strange invite in it.' };
    return { ok: true, card: body.c, token: body.t || '', expires: Number(body.x) || 0 };
  }
  // The strict pattern a link must match to be handed over by Windows (the opt-in link switch).
  const LINK_PATTERN = /^pantheon:\/\/friend\/1\/[A-Za-z0-9_-]{1,3000}$/;

  const api = { B32, CODE_PREFIX, LINK_PREFIX, LINK_PATTERN, b64u, fromB64u, crockford, fromCrockford, checkSymbol, canon, friendCode, readCode, codeMatches, fullCheck,
    recoveryCodeText, readRecoveryCode, linkText, readLink };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PantheonSocialCodes = api;
})(typeof window !== 'undefined' ? window : globalThis);
