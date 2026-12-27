// The keys between Pantheon and a browser that reads posts ("Posts in your browser", posts-browser.js). The page itself
// (pantheon-relay, web/posts) runs a copy of this very file.
//
// How a browser is let in: the link holds a code, for the relay, and a link key, which stays after the # and which the
// relay never gets. The browser makes a key pair of its own; its private half can't be taken out of that browser. It sends
// its public key with a mark (HMAC) made with the link key, so the relay can't put another key in its place. Both sides
// work out the same 6 digits from the code and the public key, and the player compares them before saying yes.
// How its box is sealed: X25519 with a one-time key to that public key, HKDF-SHA-256 with a salt made with the link key,
// AES-256-GCM. To open it takes the browser's private key; to make one takes the link key, which the relay doesn't have.
// So the link by itself, such as what a browser's history keeps of it, opens nothing.
// What it refuses: a public key whose mark is not right, and a box changed or made for another browser.
'use strict';
(function (global) {
  const C = global.PantheonSocialCodes, E = global.PantheonEnvelope, X = global.PantheonSocialCrypto;
  const subtle = () => global.crypto.subtle, isKey = k => typeof CryptoKey !== 'undefined' && k instanceof CryptoKey;
  const bytes = (v, n) => { const b = C.fromB64u(String(v || '')); if (!b || (n && b.length !== n)) throw new Error('Damaged key.'); return b; };
  // The link key as a key that can only make and check marks.
  const linkKey = k => (isKey(k) ? Promise.resolve(k) : subtle().importKey('raw', bytes(k, 32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']));
  async function newKeys() {
    const p = await subtle().generateKey({ name: 'X25519' }, false, ['deriveBits']);
    return { priv: p.privateKey, pub: C.b64u(new Uint8Array(await subtle().exportKey('raw', p.publicKey))) };
  }
  const joinText = pub => E.concat(E.utf8('PNWEB1/join'), bytes(pub, 32));
  async function mark(link, pub) { return C.b64u(new Uint8Array(await subtle().sign('HMAC', await linkKey(link), joinText(pub)))); }
  async function checkMark(link, pub, mac) {
    try { return await subtle().verify('HMAC', await linkKey(link), bytes(mac, 32), joinText(pub)); } catch (e) { return false; }
  }
  // The 6 digits both screens show.
  async function number(code, pub) {
    const h = await X.sha256(E.concat(E.utf8('PNWEB1/code'), bytes(code, 32), bytes(pub, 32)));
    return String((((h[0] << 24) >>> 0) + (h[1] << 16) + (h[2] << 8) + h[3]) % 1000000).padStart(6, '0');
  }
  async function boxKey(shared, link, eph, pub, id, use) {
    const salt = new Uint8Array(await subtle().sign('HMAC', await linkKey(link), E.concat(E.utf8('PNWEB1/box'), eph, pub, E.utf8(id))));
    const base = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey']);
    return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: E.utf8('PNWEB1/box') }, base, { name: 'AES-GCM', length: 256 }, false, [use]);
  }
  const about = id => E.utf8('pantheon/v1/browser|' + id);
  // o: { box, link, pub (the browser's), id }: the sealed box as text: one-time key (32), iv (12), the rest.
  async function seal(o) {
    const one = await newKeys(), eph = bytes(one.pub, 32), pub = bytes(o.pub, 32), iv = global.crypto.getRandomValues(new Uint8Array(12));
    const key = await boxKey(await X.dh(one.priv, o.pub), o.link, eph, pub, o.id, 'encrypt');
    return C.b64u(E.concat(eph, iv, new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: about(o.id) }, key, E.utf8(JSON.stringify(o.box))))));
  }
  // o: { text, link, priv, pub, id }: what was in it. Throws when it isn't for this browser.
  async function open(o) {
    const raw = bytes(o.text), eph = raw.slice(0, 32), iv = raw.slice(32, 44);
    const key = await boxKey(await X.dh(o.priv, C.b64u(eph)), o.link, eph, bytes(o.pub, 32), o.id, 'decrypt');
    return JSON.parse(new TextDecoder().decode(await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: about(o.id) }, key, raw.slice(44))));
  }
  const api = { linkKey, newKeys, mark, checkMark, number, seal, open };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PantheonBrowserKeys = api;
})(typeof window !== 'undefined' ? window : globalThis);
