// Pantheon engine: every WebCrypto call of the social identity (social step 1, files only), and nothing else.
// Asked: "Start step 1" (the owner), with his decisions of 2026-12-18: two levels of key ("Two levels in step 1"),
// deniable private envelopes ("Deniable"). Only the browser's own standard algorithms: Ed25519, X25519,
// HKDF-SHA-256, AES-256-GCM, SHA-256. No files, no network; keys come in and go out as bytes for the helper's
// DPAPI vault.
//
// Keys: the recovery key (Ed25519) is the identity and signs only the device list and the retirement notice; it is
// kept in the recovery kit (and in the vault only until the first kit is saved). The device key (Ed25519) signs key
// cards and open envelopes. The box key (X25519) receives sealed envelopes and proves their sender deniably.
// Seal: HPKE auth-mode style: X25519(one-time, their box) and X25519(my box, their box), HKDF (salt = the envelope id,
// info = "pantheon/v1/seal" + one-time pub + my box pub + their box pub), AES-256-GCM over the padded content with the
// envelope's header as additional data. Only the two box keys' holders can make or open it, so the reader is sure
// who sent it and can prove it to nobody. Scope: HKDF from the scope key per envelope, then a signature by the scope's
// own sender key, whose public half reaches readers only inside seals. Open: the device key signs the header.
// It refuses: an all-zero X25519 result, a signature or tag that does not check, a key card whose device is not in
// its signed device list, a kit opened with the wrong code.
'use strict';

(function (global) {
  const C = global.PantheonSocialCodes, E = global.PantheonEnvelope;
  const subtle = () => global.crypto.subtle;
  const ED_PREFIX = '302e020100300506032b657004220420', X_PREFIX = '302e020100300506032b656e04220420';
  const fromHex = h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16)));
  const hex = b => Array.from(b, x => ('0' + x.toString(16)).slice(-2)).join('');
  const b64 = C.b64u, unb64 = v => E.bytesOf(v);
  const rnd = n => global.crypto.getRandomValues(new Uint8Array(n));
  const BOX_OLD_MS = 30 * 24 * 3600 * 1000;

  async function sha256(bytes) { return new Uint8Array(await subtle().digest('SHA-256', bytes)); }
  const fingerprint = pub => sha256(unb64(pub));

  // Does this browser have what the social features need? (Edge has Ed25519 from 137, X25519 from 133.)
  async function supported() {
    try {
      await subtle().generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']);
      await subtle().generateKey({ name: 'X25519' }, false, ['deriveBits']);
      return typeof CompressionStream === 'function';
    } catch (e) { return false; }
  }

  // ---- keys ----
  const edPkcs8FromSeed = seed => E.concat(fromHex(ED_PREFIX), unb64(seed));
  const xPkcs8FromSeed = seed => E.concat(fromHex(X_PREFIX), unb64(seed));
  const isKey = k => typeof CryptoKey !== 'undefined' && k instanceof CryptoKey;
  async function edPriv(k) { return isKey(k) ? k : subtle().importKey('pkcs8', unb64(k), { name: 'Ed25519' }, false, ['sign']); }
  async function edPub(raw) { return subtle().importKey('raw', unb64(raw), { name: 'Ed25519' }, true, ['verify']); }
  async function xPriv(k) { return isKey(k) ? k : subtle().importKey('pkcs8', unb64(k), { name: 'X25519' }, false, ['deriveBits']); }
  async function xPub(raw) { return subtle().importKey('raw', unb64(raw), { name: 'X25519' }, true, []); }
  // A new key pair as bytes for the vault: { pkcs8, pub } (Uint8Array).
  async function newKeyPair(alg) {
    const kp = await subtle().generateKey({ name: alg }, true, alg === 'Ed25519' ? ['sign', 'verify'] : ['deriveBits']);
    return { pkcs8: new Uint8Array(await subtle().exportKey('pkcs8', kp.privateKey)), pub: new Uint8Array(await subtle().exportKey('raw', kp.publicKey)) };
  }
  async function sign(priv, bytes) { return new Uint8Array(await subtle().sign('Ed25519', await edPriv(priv), bytes)); }
  async function verify(pub, bytes, sig) {
    try { return await subtle().verify('Ed25519', await edPub(pub), unb64(sig), bytes); } catch (e) { return false; }
  }
  async function dh(priv, pub) {
    const out = new Uint8Array(await subtle().deriveBits({ name: 'X25519', public: await xPub(pub) }, await xPriv(priv), 256));
    if (out.every(x => x === 0)) throw new Error('a small-order key');
    return out;
  }
  async function hkdfAes(ikm, salt, info, usage) {
    const base = isKey(ikm) ? ikm : await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveKey']);
    return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
  }
  // A scope key (32 raw bytes) kept in memory as a key that can only derive.
  const scopeBase = raw => subtle().importKey('raw', unb64(raw), 'HKDF', false, ['deriveKey']);

  // ---- device lists, cards, retirement ----
  // Signed by the recovery key, or (social step 2, guided linking) by a device already on the list: then `by` names
  // that device and its key signs. Whether that device may make the change is PantheonContacts' rule (add only).
  async function signDeviceList(dl, priv, by) {
    const out = { p: 'PNDL1', id: dl.id, seq: dl.seq, made: dl.made, devs: dl.devs.map(d => ({ k: d.k, label: String(d.label || '').slice(0, 40), since: d.since })) };
    if (by) out.by = by;
    out.sig = b64(await sign(priv, E.deviceListBytes(out)));
    return out;
  }
  async function verifyDeviceList(dl) {
    if (!E.checkDeviceList(dl)) return { ok: false, error: 'the device list is not in the right shape' };
    return (await verify(dl.by || dl.id, E.deviceListBytes(dl), dl.sig)) ? { ok: true } : { ok: false, error: 'the device list\'s signature does not check' };
  }
  async function signCard(card, devPriv) {
    const out = { p: 'PNKC1', id: card.id, dl: card.dl, dev: card.dev, box: card.box, boxSince: card.boxSince, seq: card.seq, name: String(card.name || '').slice(0, 40),
      routes: card.routes || [], made: card.made };
    out.sig = b64(await sign(devPriv, E.cardBytes(out, await sha256(E.deviceListBytes(out.dl)))));
    return out;
  }
  // { ok, error }: the shape, the device list under the identity, the device in the list, the card under the device.
  async function verifyCard(card) {
    if (!E.checkCard(card)) return { ok: false, error: 'the friend card is not in the right shape' };
    const dl = await verifyDeviceList(card.dl);
    if (!dl.ok) return dl;
    if (!card.dl.devs.some(d => d.k === card.dev)) return { ok: false, error: 'the card was signed by a device that is not in their device list' };
    return (await verify(card.dev, E.cardBytes(card, await sha256(E.deviceListBytes(card.dl))), card.sig)) ? { ok: true } : { ok: false, error: 'the friend card\'s signature does not check' };
  }
  async function signRetire(id, made, recPriv) {
    const n = { p: 'PNRT1', id: b64(unb64(id)), made };
    n.sig = b64(await sign(recPriv, E.retireBytes(n)));
    return n;
  }
  async function verifyRetire(n) { return E.checkRetire(n) && verify(n.id, E.retireBytes(n), n.sig); }

  // ---- content ----
  // Padded content bytes for a kind: { padded, z }. compress: deflate-raw first (account parts only).
  async function packContent(kind, data, opts) {
    let bytes = E.contentBytes(kind, data, opts && opts.re), z = '';
    if (opts && opts.compress) { bytes = await E.deflate(bytes); z = 'dr'; }
    return { padded: E.pad(bytes), z };
  }
  // max: the most bytes a packed content may unpack to (PantheonEnvelope.inflate); past it the content is refused.
  async function unpackContent(padded, z, max) {
    let bytes = E.unpad(padded);
    if (!bytes) return { ok: false, error: 'the padding is broken' };
    if (z === 'dr') { try { bytes = await E.inflate(bytes, max); } catch (e) { return { ok: false, error: 'the content does not unpack' }; } }
    return E.readContent(bytes);
  }

  // ---- envelopes ----
  // o: { padded, z, from (my identity pub), myBox: { pkcs8 | priv, pub }, toBox (their box pub), t, exp, slot,
  //      id, iv, eph: { pkcs8, pub } (tests only) }. Returns the envelope's JSON.
  async function seal(o) {
    const eph = o.eph || await newKeyPair('X25519');
    const env = { p: 'PNV1', id: unb64(o.id || rnd(16)), from: unb64(o.from), cls: 'seal', to: unb64(o.toBox), fbox: unb64(o.myBox.pub), eph: unb64(eph.pub),
      ep: 0, slot: unb64(o.slot || ''), t: o.t, exp: o.exp || 0, z: o.z || '', iv: unb64(o.iv || rnd(12)) };
    const ikm = E.concat(await dh(eph.pkcs8, env.to), await dh(o.myBox.priv || o.myBox.pkcs8, env.to));
    const key = await hkdfAes(ikm, env.id, E.concat(E.utf8('pantheon/v1/seal'), env.eph, env.fbox, env.to), 'encrypt');
    env.ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: env.iv, additionalData: E.aadBytes(env), tagLength: 128 }, key, o.padded));
    return E.toJson(env);
  }
  // env: checked (decoded) envelope. myBoxes: [{ priv | pkcs8, pub }]. Returns { ok, padded } or { ok: false, error }.
  async function openSeal(env, myBoxes) {
    const mine = myBoxes.find(b => E.sameBytes(unb64(b.pub), env.to));
    if (!mine) return { ok: false, error: 'sealed to a key this Pantheon does not hold' };
    try {
      const priv = mine.priv || mine.pkcs8;
      const ikm = E.concat(await dh(priv, env.eph), await dh(priv, env.fbox));
      const key = await hkdfAes(ikm, env.id, E.concat(E.utf8('pantheon/v1/seal'), env.eph, env.fbox, env.to), 'decrypt');
      return { ok: true, padded: new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: env.iv, additionalData: E.aadBytes(env), tagLength: 128 }, key, env.ct)) };
    } catch (e) { return { ok: false, error: 'the sealed envelope does not open (changed on the way, or not from who it says)' }; }
  }
  // o: { padded, z, from, scopeId, epoch, scopeKey (raw or HKDF key), sender: { pkcs8 | priv, pub }, t, exp, slot, id, iv }.
  async function scopeSeal(o) {
    const sk = (await sha256(unb64(o.sender.pub))).slice(0, 8);
    const env = { p: 'PNV1', id: unb64(o.id || rnd(16)), from: unb64(o.from), cls: 'scope', to: unb64(o.scopeId), ep: o.epoch, sk, slot: unb64(o.slot || ''),
      t: o.t, exp: o.exp || 0, z: o.z || '', iv: unb64(o.iv || rnd(12)) };
    const base = isKey(o.scopeKey) ? o.scopeKey : await scopeBase(o.scopeKey);
    const key = await hkdfAes(base, env.id, E.concat(E.utf8('pantheon/v1/scope'), env.to, E.utf8(String(env.ep)), sk), 'encrypt');
    env.ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: env.iv, additionalData: E.aadBytes(env), tagLength: 128 }, key, o.padded));
    env.sig = await sign(o.sender.priv || o.sender.pkcs8, E.scopeSignedBytes(env, await sha256(env.ct)));
    return E.toJson(env);
  }
  // held: [{ epoch, key (raw or HKDF key), skPub }] for this scope. Returns { ok, padded } or { ok: false, error }.
  async function openScope(env, held) {
    const k = (held || []).find(h => h.epoch === env.ep);
    if (!k) return { ok: false, error: 'no key for this part (not shared with you, or an older or newer key)' };
    if (!E.sameBytes((await sha256(unb64(k.skPub))).slice(0, 8), env.sk)) return { ok: false, error: 'made with a sender key this Pantheon was not given' };
    if (!(await verify(k.skPub, E.scopeSignedBytes(env, await sha256(env.ct)), env.sig))) return { ok: false, error: 'the part\'s sender signature does not check' };
    try {
      const base = isKey(k.key) ? k.key : await scopeBase(k.key);
      const key = await hkdfAes(base, env.id, E.concat(E.utf8('pantheon/v1/scope'), env.to, E.utf8(String(env.ep)), env.sk), 'decrypt');
      return { ok: true, padded: new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: env.iv, additionalData: E.aadBytes(env), tagLength: 128 }, key, env.ct)) };
    } catch (e) { return { ok: false, error: 'the part does not open (changed on the way)' }; }
  }
  // o: { padded, z, from, dev: { pkcs8 | priv, pub }, t, exp, slot, prev }.
  async function openSign(o) {
    const env = { p: 'PNV1', from: unb64(o.from), dev: unb64(o.dev.pub), cls: 'open', ep: 0, slot: unb64(o.slot || ''), prev: unb64(o.prev || ''), t: o.t, exp: o.exp || 0,
      z: o.z || '', ct: o.padded };
    env.bh = await sha256(env.ct);
    env.id = (await sha256(E.openIdInput(env))).slice(0, 16);
    env.sig = await sign(o.dev.priv || o.dev.pkcs8, E.openSignedBytes(env));
    return E.toJson(env);
  }
  // An open envelope checked: the body's hash, the id, and the device's signature. Not who the device belongs to (the
  // caller checks the device is in the sender's signed device list).
  async function verifyOpen(env) {
    if (!E.sameBytes(await sha256(env.ct), env.bh)) return { ok: false, error: 'the body does not match its hash' };
    if (!E.sameBytes((await sha256(E.openIdInput(env))).slice(0, 16), env.id)) return { ok: false, error: 'the id does not match' };
    return (await verify(env.dev, E.openSignedBytes(env), env.sig)) ? { ok: true } : { ok: false, error: 'the signature does not check' };
  }

  // ---- the recovery kit ----
  // body: the object to keep (recovery key, device list, retirement notice, name, contacts). code: 20 bytes.
  async function makeKit(body, code, made, idPub, o) {
    const kit = { p: 'PNKIT1', made, idPub: b64(unb64(idPub)), salt: b64((o && o.salt) || rnd(16)), iv: b64((o && o.iv) || rnd(12)) };
    const key = await hkdfAes(unb64(code), unb64(kit.salt), E.utf8('pantheon/v1/kit'), 'encrypt');
    kit.ct = b64(new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: unb64(kit.iv), additionalData: E.kitHeaderBytes(kit), tagLength: 128 }, key, E.utf8(JSON.stringify(body)))));
    return kit;
  }
  // { ok, body } or { ok: false, error }.
  async function openKit(kit, code) {
    if (!E.checkKit(kit)) return { ok: false, error: 'This is not a Pantheon recovery kit, or it was cut short.' };
    let plain;
    try {
      const key = await hkdfAes(unb64(code), unb64(kit.salt), E.utf8('pantheon/v1/kit'), 'decrypt');
      plain = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: unb64(kit.iv), additionalData: E.kitHeaderBytes(kit), tagLength: 128 }, key, unb64(kit.ct)));
    } catch (e) { return { ok: false, error: 'The kit does not open with that code: check the code, or that this is the right kit.' }; }
    let body;
    try { body = JSON.parse(E.fromUtf8(plain)); } catch (e) { return { ok: false, error: 'The kit is broken.' }; }
    if (!body || body.v !== 1 || typeof body.rec !== 'string') return { ok: false, error: 'The kit is from a newer Pantheon, or broken.' };
    return { ok: true, body };
  }

  // ---- making and restoring an identity ----
  // A new identity: { vault, card, kitBody }. vault (JSON, for the helper's DPAPI file) holds the recovery key
  // ("pending") until the first kit is saved. o: { name, now, label }.
  async function makeIdentity(o) {
    const rec = await newKeyPair('Ed25519'), dev = await newKeyPair('Ed25519'), box = await newKeyPair('X25519');
    const id = b64(rec.pub), now = o.now;
    const dl = await signDeviceList({ id, seq: 1, made: now, devs: [{ k: b64(dev.pub), label: o.label || 'This PC', since: now }] }, rec.pkcs8);
    const retire = await signRetire(id, now, rec.pkcs8);
    const card = await signCard({ id, dl, dev: b64(dev.pub), box: b64(box.pub), boxSince: now, seq: 1, name: o.name || '', routes: [], made: now }, dev.pkcs8);
    const vault = { v: 1, rec: { pkcs8: b64(rec.pkcs8), pub: id }, dev: { pkcs8: b64(dev.pkcs8), pub: b64(dev.pub) }, dl,
      box: [{ pkcs8: b64(box.pkcs8), pub: b64(box.pub), since: now, until: null }], scopes: {}, held: {}, retire, nostr: null, admin: null };
    return { vault, card };
  }
  // What a kit keeps: the recovery key, the device list, the retirement notice, the name, and (optional) contacts.
  function kitBody(vault, name, contacts) {
    const body = { v: 1, name: String(name || '').slice(0, 40), rec: vault.rec.pkcs8, idPub: vault.rec.pub, dl: vault.dl, retire: vault.retire };
    if (contacts) body.contacts = contacts;
    return body;
  }
  // From an opened kit: a new device key and box key, a new device list (seq + 1) with this PC (and, if asked, the
  // devices kept), a new card. Scope keys start again (new epochs are made by the caller). Returns { vault, card }.
  async function restore(body, o) {
    const rec = { pkcs8: unb64(body.rec) };
    // The recovery key's public half, from the private key itself (its JWK carries it as x).
    const recPubCheck = (await subtle().exportKey('jwk', await subtle().importKey('pkcs8', rec.pkcs8, { name: 'Ed25519' }, true, ['sign']))).x;
    const id = body.idPub || recPubCheck;
    if (id !== recPubCheck) throw new Error('The kit\'s recovery key does not match its identity.');
    const dev = await newKeyPair('Ed25519'), box = await newKeyPair('X25519'), now = o.now;
    const kept = (o.keep && body.dl ? body.dl.devs.filter(d => o.keep.includes(d.k)) : []);
    // The kit doesn't know how far the numbers went since it was made (a second PC, a new name, an earlier restore), and
    // the relay and friends refuse a list or card whose number is not higher. So a restore counts in minutes, which is
    // always ahead of the plain counting up.
    const ahead = Math.floor(now / 60000), seq = Math.max((body.dl ? body.dl.seq : 0) + 1, (o.seenSeq || 0) + 1, ahead);
    const dl = await signDeviceList({ id, seq, made: now, devs: [{ k: b64(dev.pub), label: o.label || 'This PC', since: now }].concat(kept) }, rec.pkcs8);
    const card = await signCard({ id, dl, dev: b64(dev.pub), box: b64(box.pub), boxSince: now, seq: Math.max((o.cardSeq || 0) + 1, ahead), name: o.name || body.name || '', routes: [], made: now }, dev.pkcs8);
    const vault = { v: 1, rec: null, dev: { pkcs8: b64(dev.pkcs8), pub: b64(dev.pub) }, dl, box: [{ pkcs8: b64(box.pkcs8), pub: b64(box.pub), since: now, until: null }],
      scopes: {}, held: {}, retire: body.retire || null, nostr: null, admin: null, restoredAt: now };
    return { vault, card };
  }
  // A new epoch for a scope: { epoch, key (b64u 32), sk: { pkcs8, pub } (b64u), made }.
  async function newScopeEpoch(epoch, now) {
    const sk = await newKeyPair('Ed25519');
    return { epoch, key: b64(rnd(32)), sk: { pkcs8: b64(sk.pkcs8), pub: b64(sk.pub) }, made: now };
  }

  // The vault's JSON as keys in memory: device and box private keys imported so they cannot be exported again.
  async function keyring(vault) {
    const ring = { id: vault.dl.id, dev: { priv: await edPriv(vault.dev.pkcs8), pub: vault.dev.pub }, boxes: [], scopes: {}, held: {} };
    for (const b of vault.box || []) ring.boxes.push({ priv: await xPriv(b.pkcs8), pub: b.pub, since: b.since, until: b.until });
    for (const [sid, eps] of Object.entries(vault.scopes || {})) ring.scopes[sid] = await Promise.all(eps.map(async e => ({ epoch: e.epoch, key: await scopeBase(e.key), sk: { priv: await edPriv(e.sk.pkcs8), pub: e.sk.pub }, made: e.made, label: e.label })));
    for (const [fid, scopes] of Object.entries(vault.held || {})) {
      ring.held[fid] = {};
      for (const [sid, eps] of Object.entries(scopes)) ring.held[fid][sid] = await Promise.all(eps.map(async e => ({ epoch: e.epoch, key: await scopeBase(e.key), skPub: e.skPub, label: e.label })));
    }
    return ring;
  }

  // Any envelope opened as far as this Pantheon can: { ok, cls, from (b64u), kind, known, data, re, id, t, slot,
  // dev } or { ok: false, error }. ring: keyring(); cardOf(fromB64u): the sender's verified card (contacts, or the
  // bundle's card) or null. A box key older than 30 days past its change is not used.
  async function open(json, ring, cardOf, now) {
    const sh = E.checkShape(json, now);
    if (!sh.ok) return { ok: false, error: sh.error };
    const env = sh.env, from = b64(env.from), base = { cls: env.cls, from, id: b64(env.id), t: env.t, slot: b64(env.slot) };
    if (E.expired(env, now)) return { ok: false, error: 'expired' };
    const card = cardOf ? cardOf(from) : null;
    let r;
    if (env.cls === 'seal') {
      if (!card) return { ok: false, error: 'a sealed envelope from someone this Pantheon has no card for' };
      if (b64(env.fbox) !== card.box && !(card.oldBoxes || []).some(b => b.pub === b64(env.fbox) && (!b.until || b.until + BOX_OLD_MS > now))) return { ok: false, error: 'sealed with a box key that is not in the sender\'s card' };
      const boxes = ring.boxes.filter(b => !b.until || b.until + BOX_OLD_MS > now);
      r = await openSeal(env, boxes);
    } else if (env.cls === 'scope') {
      r = await openScope(env, ((ring.held[from] || {})[b64(env.to)]) || []);
      base.scope = b64(env.to); base.epoch = env.ep;
    } else {
      const v = await verifyOpen(env);
      if (!v.ok) return { ok: false, error: v.error };
      const devs = card ? card.dl.devs : [];
      if (!devs.some(d => d.k === b64(env.dev))) return { ok: false, error: 'signed by a device that is not in the sender\'s device list' };
      r = { ok: true, padded: env.ct };
      base.dev = b64(env.dev);
    }
    if (!r.ok) return r;
    const c = await unpackContent(r.padded, env.z);
    if (!c.ok) return c;
    return Object.assign(base, { ok: true, kind: c.kind, known: c.known, data: c.data, re: c.re });
  }

  const api = { ED_PREFIX, X_PREFIX, fromHex, hex, sha256, fingerprint, supported, edPkcs8FromSeed, xPkcs8FromSeed, newKeyPair, sign, verify, dh, signDeviceList, verifyDeviceList,
    signCard, verifyCard, signRetire, verifyRetire, packContent, unpackContent, seal, openSeal, scopeSeal, openScope, openSign, verifyOpen, makeKit, openKit,
    makeIdentity, kitBody, restore, newScopeEpoch, keyring, open };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PantheonSocialCrypto = api;
})(typeof window !== 'undefined' ? window : globalThis);
