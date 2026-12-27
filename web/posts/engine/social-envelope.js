// Pantheon engine: the social envelope's format (social step 1, files only): the byte layouts that are signed or
// bound into encryption, padding, parts, the shape checks, the content kinds and their allow lists, share bundles,
// device lists, key cards and the kit header. Asked: "Start step 1" (the owner). Pure functions, no crypto (that is
// social-crypto.js), no files, no network. Design: the owner's notes for step 1 (file 11), revised 2026-12-18: private
// envelopes deniable, open ones signed over a header with the body's hash, both key ids bound in.
//
// LP(x) is a u32 big-endian length then the bytes. Integers are their decimal ASCII text; strings UTF-8.
//   header H = "PNV1-HDR" + LP of p, from, dev, cls, to, fbox, eph, ep, sk, slot, prev, t, exp, z, iv, bh
//   AAD      = "PNV1-AAD" + LP(id) + H                      (seal and scope: bound into AES-GCM)
//   scope signature over "PNV1-SSG" + LP(id) + H + LP(SHA-256(ct)), by the scope's sender key
//   open signature over  "PNV1-OSG" + H, by the device key; id = first 16 bytes of SHA-256("PNV1-ID" + H)
// It refuses: another format, a field of the wrong size for its class, unknown fields, a time more than 10 minutes
// ahead, a body whose size is not a padding step, more than 2,000 envelopes in a bundle, kinds' unknown fields.
'use strict';

(function (global) {
  const C = global.PantheonSocialCodes;
  const P = 'PNV1', CLASSES = ['seal', 'scope', 'open'];
  const ORDER = ['p', 'from', 'dev', 'cls', 'to', 'fbox', 'eph', 'ep', 'sk', 'slot', 'prev', 't', 'exp', 'z', 'iv', 'bh'];
  const FIELDS = ['p', 'id', 'from', 'dev', 'cls', 'to', 'fbox', 'eph', 'ep', 'sk', 'slot', 'prev', 't', 'exp', 'z', 'iv', 'bh', 'ct', 'sig'];
  const NUMERIC = new Set(['ep', 't', 'exp']), TEXT = new Set(['p', 'cls', 'z']);
  const STEPS = [512, 2048, 8192, 32768, 131072, 458752];
  const MAX_CONTENT = STEPS[STEPS.length - 1] - 4, PART_SIZE = 440 * 1024, AHEAD_MS = 10 * 60 * 1000;
  const MAX_BUNDLE_TEXT = 32 * 1024 * 1024, MAX_BUNDLE_ENVS = 2000;
  // What one envelope may unpack to: a friend's account part (their file is 16 MB of text at most), and a stranger's friend request.
  const MAX_UNPACKED = 32 * 1024 * 1024, MAX_UNPACKED_STRANGER = 64 * 1024;
  // Sizes per class: [dev, to, fbox, eph, sk, iv, bh, sig]; -1 means "empty".
  const SIZES = {
    seal: { dev: 0, to: 32, fbox: 32, eph: 32, sk: 0, iv: 12, bh: 0, sig: 0 },
    scope: { dev: 0, to: 16, fbox: 0, eph: 0, sk: 8, iv: 12, bh: 0, sig: 64 },
    open: { dev: 32, to: 0, fbox: 0, eph: 0, sk: 0, iv: 0, bh: 32, sig: 64 }
  };

  const enc = new TextEncoder();
  const utf8 = s => enc.encode(String(s));
  const fromUtf8 = b => new TextDecoder('utf-8', { fatal: true }).decode(b);
  function concat(...parts) {
    const n = parts.reduce((s, p) => s + p.length, 0), out = new Uint8Array(n);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  function u32(n) { return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]); }
  const lp = b => concat(u32(b.length), b);
  const num = n => utf8(String(Math.trunc(Number(n) || 0)));
  const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

  // ---- envelopes as bytes ----
  // The envelope with its byte fields as Uint8Array (decoded), or the JSON form (base64url text): both accepted.
  const bytesOf = v => (v instanceof Uint8Array ? v : (typeof v === 'string' ? (C.fromB64u(v) || new Uint8Array(0)) : new Uint8Array(0)));
  function fieldBytes(env, k) {
    if (NUMERIC.has(k)) return num(env[k]);
    if (TEXT.has(k)) return utf8(env[k] == null ? '' : env[k]);
    return bytesOf(env[k]);
  }
  function headerBytes(env) { return concat(utf8('PNV1-HDR'), ...ORDER.map(k => lp(fieldBytes(env, k)))); }
  function aadBytes(env) { return concat(utf8('PNV1-AAD'), lp(bytesOf(env.id)), headerBytes(env)); }
  function scopeSignedBytes(env, ctHash) { return concat(utf8('PNV1-SSG'), lp(bytesOf(env.id)), headerBytes(env), lp(ctHash)); }
  function openSignedBytes(env) { return concat(utf8('PNV1-OSG'), headerBytes(env)); }
  function openIdInput(env) { return concat(utf8('PNV1-ID'), headerBytes(env)); }
  // The JSON form of an envelope whose byte fields are Uint8Array.
  function toJson(env) {
    const out = {};
    for (const k of FIELDS) {
      if (NUMERIC.has(k)) out[k] = Math.trunc(Number(env[k]) || 0);
      else if (TEXT.has(k)) out[k] = env[k] == null ? '' : String(env[k]);
      else out[k] = C.b64u(bytesOf(env[k]));
    }
    return out;
  }

  // An envelope's JSON checked: { ok: true, env } (byte fields decoded) or { ok: false, error }. now: for the time check.
  function checkShape(json, now) {
    if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false, error: 'not an envelope' };
    for (const k of Object.keys(json)) if (!FIELDS.includes(k)) return { ok: false, error: 'unknown field ' + k.slice(0, 20) };
    if (json.p !== P) return { ok: false, error: 'not a PNV1 envelope' };
    if (!CLASSES.includes(json.cls)) return { ok: false, error: 'unknown class' };
    const env = { p: P, cls: json.cls };
    for (const k of FIELDS) {
      if (k === 'p' || k === 'cls') continue;
      if (NUMERIC.has(k)) {
        const v = json[k] == null ? 0 : json[k];
        if (!Number.isSafeInteger(v) || v < 0) return { ok: false, error: 'bad ' + k };
        env[k] = v;
      } else if (k === 'z') {
        const v = json.z == null ? '' : json.z;
        if (v !== '' && v !== 'dr') return { ok: false, error: 'bad z' };
        env.z = v;
      } else {
        const b = C.fromB64u(json[k] == null ? '' : json[k]);
        if (!b) return { ok: false, error: 'bad ' + k };
        env[k] = b;
      }
    }
    const want = SIZES[env.cls];
    for (const k of Object.keys(want)) if (env[k].length !== want[k]) return { ok: false, error: k + ' has the wrong size for a ' + env.cls + ' envelope' };
    if (env.id.length !== 16 || env.from.length !== 32) return { ok: false, error: 'id or from has the wrong size' };
    if ((env.slot.length !== 0 && env.slot.length !== 16) || (env.prev.length !== 0 && env.prev.length !== 16)) return { ok: false, error: 'slot or prev has the wrong size' };
    if (env.cls !== 'open' && env.prev.length) return { ok: false, error: 'prev is for open envelopes' };
    if (env.cls === 'scope' ? env.ep < 1 : env.ep !== 0) return { ok: false, error: 'bad epoch' };
    const body = env.ct.length - (env.cls === 'open' ? 0 : 16);
    if (!STEPS.includes(body)) return { ok: false, error: 'the body is not a padding step' };
    if (Number.isFinite(now) && env.t > now + AHEAD_MS) return { ok: false, error: 'made in the future' };
    return { ok: true, env };
  }
  function expired(env, now) { return env.exp > 0 && Number.isFinite(now) && env.exp < now; }

  // ---- padding and parts ----
  function pad(bytes) {
    const total = 4 + bytes.length, step = STEPS.find(s => s >= total);
    if (!step) throw new Error('content over 448 KiB: send it in parts');
    const out = new Uint8Array(step);
    out.set(u32(bytes.length), 0); out.set(bytes, 4);
    return out;
  }
  // null when the length is wrong or the padding is not zeros.
  function unpad(padded) {
    if (!(padded instanceof Uint8Array) || padded.length < 4 || !STEPS.includes(padded.length)) return null;
    const n = ((padded[0] << 24) | (padded[1] << 16) | (padded[2] << 8) | padded[3]) >>> 0;
    if (n > padded.length - 4) return null;
    for (let i = 4 + n; i < padded.length; i++) if (padded[i]) return null;
    return padded.slice(4, 4 + n);
  }
  function split(bytes, partSize) {
    const size = partSize || PART_SIZE, out = [];
    for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size));
    return out.length ? out : [new Uint8Array(0)];
  }
  // Parts' data ({ set, i, n, b }) put together: { ok, bytes } or { ok: false, error } (a missing or doubled part).
  function join(parts) {
    if (!Array.isArray(parts) || !parts.length) return { ok: false, error: 'no parts' };
    const n = parts[0].n, set = parts[0].set, got = Array.from({ length: n }, () => null);   // (not new Array(n): some() skips its holes)
    for (const p of parts) {
      if (p.n !== n || p.set !== set || !Number.isInteger(p.i) || p.i < 0 || p.i >= n || got[p.i]) return { ok: false, error: 'the parts do not belong together' };
      const b = C.fromB64u(p.b);
      if (!b) return { ok: false, error: 'a part is broken' };
      got[p.i] = b;
    }
    if (got.some(x => !x)) return { ok: false, error: 'a part is missing' };
    return { ok: true, bytes: concat(...got) };
  }

  // Deflate-raw and back through the browser's own streams (account parts only: made by Pantheon, nothing an
  // outsider puts in, so the size cannot leak a secret). Async. (2026-12-26, review) Someone else made what is unpacked:
  // 440 KB of zeros packed over and over unpack to hundreds of MB and end the page, so inflate stops at `max` bytes and throws.
  async function deflate(bytes) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); }
  async function inflate(bytes, max) {
    const most = max > 0 ? max : MAX_UNPACKED, out = [];
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    for (let n = 0; ;) {
      const r = await reader.read();
      if (r.done) return concat(...out);
      n += r.value.length;
      if (n > most) { reader.cancel().catch(() => {}); throw new Error('unpacks to more than Pantheon takes'); }
      out.push(r.value);
    }
  }

  // ---- content kinds ----
  const B64 = (v, n) => typeof v === 'string' && !!C.fromB64u(v) && (n == null || C.fromB64u(v).length === n);
  const INT = (v, min) => Number.isSafeInteger(v) && v >= (min || 0);
  const STR = (v, max) => typeof v === 'string' && v.length <= max;
  const OBJ = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const PICK_IDS = () => (global.PantheonAccountShare ? global.PantheonAccountShare.PICKS.map(p => p.id) : []);
  // Each step-1 kind: its fields and a check. Unknown fields are dropped; a failed check refuses the content.
  const KINDS = {
    'card': { fields: ['card'], ok: d => OBJ(d.card) },
    'dlist': { fields: ['dl'], ok: d => OBJ(d.dl) },
    'scope.key': { fields: ['scope', 'label', 'epoch', 'key', 'skPub', 'from'], ok: d => B64(d.scope, 16) && STR(d.label, 60) && /^[a-z][a-z0-9.:_-]*$/.test(d.label) && INT(d.epoch, 1) && B64(d.key, 32) && B64(d.skPub, 32) && INT(d.from) },
    'scope.drop': { fields: ['scope'], ok: d => B64(d.scope, 16) },
    'acct.part': { fields: ['pick', 'name', 'made', 'game', 'data'], ok: d => PICK_IDS().includes(d.pick) && STR(d.name, 40) && INT(d.made) && STR(d.game, 200) && OBJ(d.data) },
    'acct.stats': { fields: ['stats'], ok: d => OBJ(d.stats) },
    'acct.snapshot': { fields: ['file'], ok: d => OBJ(d.file) },
    'keys.again': { fields: [], ok: () => true },
    'id.retire': { fields: ['notice'], ok: d => OBJ(d.notice) },
    'part': { fields: ['set', 'i', 'n', 'b'], ok: d => B64(d.set, 16) && INT(d.i) && INT(d.n, 1) && d.i < d.n && d.n <= 64 && B64(d.b) }
  };
  // (Social step 2, piece 3, engine/social-requests.js) Friend requests: a request with the sender's card and a short
  // note, the accepter's answer with their card, and the sender taking a request back.
  Object.assign(KINDS, {
    // (glyph: the sender's profile picture, engine/social-profile.js; an older Pantheon drops it)
    'req': { fields: ['card', 'note', 'check', 'glyph'], ok: d => OBJ(d.card) && (d.glyph === undefined || STR(d.glyph, 220)) && (d.note === undefined || STR(d.note, 140)) && (d.check === undefined || (OBJ(d.check) && B64(d.check.id, 16) && B64(d.check.commit, 32))) },
    'req.ok': { fields: ['card', 'glyph'], ok: d => OBJ(d.card) && (d.glyph === undefined || STR(d.glyph, 220)) },
    'profile': { fields: ['glyph', 'updated'], ok: d => STR(d.glyph, 220) && INT(d.updated) },
    'req.cancel': { fields: [], ok: () => true },
    // (Piece 5) The whispered name check: a commitment to a 6-digit code, and the checker's answer.
    'name.check': { fields: ['id', 'commit'], ok: d => B64(d.id, 16) && B64(d.commit, 32) },
    'name.checked': { fields: ['id', 'ok'], ok: d => B64(d.id, 16) && typeof d.ok === 'boolean' },
    // (Piece 7, engine/social-presence.js) What a friend is doing now, in the presence scope.
    // (Social step 3, piece 9) Relic matching: the relics held ({ relic, ref, n }) and the Prime parts still needed.
    'relics': { fields: ['owned', 'needs', 'updated'], ok: d => Array.isArray(d.owned) && d.owned.length <= 1500 && Array.isArray(d.needs) && d.needs.length <= 1500 && INT(d.updated) },
    // (piece 10) Squad posts: the post (published again as friends join), and a friend's "I'm in" or "I'm out" (sealed).
    'squad': { fields: ['id', 'what', 'relic', 'slots', 'at', 'note', 'joined', 'state', 'made', 'find'], ok: d => (d.find === undefined || OBJ(d.find)) && STR(d.id, 40) && d.id.length > 0 && STR(d.what, 60) && STR(d.relic, 60)
      && INT(d.slots, 1) && d.slots <= 3 && INT(d.at, 1) && STR(d.note, 80) && Array.isArray(d.joined) && d.joined.length <= 3 && ['open', 'closed', 'cancelled'].includes(d.state) && INT(d.made) },
    // (relics: those a player asking to join a relic squad holds, by name)
    'squad.join': { fields: ['post', 'leave', 'bring', 'relics'], ok: d => (d.relics === undefined || (Array.isArray(d.relics) && d.relics.length <= 200 && d.relics.every(r => STR(r, 30)))) && STR(d.post, 40) && d.post.length > 0 && (d.leave === undefined || d.leave === true) && (d.bring === undefined || (Array.isArray(d.bring) && d.bring.length <= 4)) },
    // (Social step 4, engine/social-finder.js) "find" makes a squad post a search; Ready goes to its leader, sealed.
    'squad.ready': { fields: ['post', 'round'], ok: d => STR(d.post, 40) && d.post.length > 0 && INT(d.round, 1) },
    // (Social step 4, engine/social-posts.js) A player's posts, all in one part; each post is checked by clean() there.
    'posts': { fields: ['posts', 'updated'], ok: d => Array.isArray(d.posts) && d.posts.length <= 30 && INT(d.updated) },
    // A friend's comment on my post (remove: taken back) and their reaction (kind '': taken back), sealed to me.
    'post.comment': { fields: ['post', 'id', 'text', 'remove'], ok: d => STR(d.post, 40) && d.post.length > 0 && STR(d.id, 40) && d.id.length > 0 && (d.remove === true ? d.text === undefined : d.remove === undefined && STR(d.text, 500)) },
    'post.react': { fields: ['post', 'kind'], ok: d => STR(d.post, 40) && d.post.length > 0 && STR(d.kind, 20) },
    // (piece 11) Goal help: what each open goal still misses, by name.
    'goals': { fields: ['goals', 'updated'], ok: d => Array.isArray(d.goals) && d.goals.length <= 40 && INT(d.updated) },
    // (piece 12) Trades: what a player wants and what they can trade away ({ item, n, rank? }); no prices.
    'wishlist': { fields: ['items', 'updated'], ok: d => Array.isArray(d.items) && d.items.length <= 300 && INT(d.updated) },
    'tradeables': { fields: ['items', 'updated'], ok: d => Array.isArray(d.items) && d.items.length <= 300 && INT(d.updated) },
    'presence': { fields: ['state', 'since', 'where', 'type', 'sp'], ok: d => ['pantheon', 'playing', 'hub', 'mission', 'offline'].includes(d.state) && INT(d.since)
      && (d.where === undefined || STR(d.where, 60)) && (d.type === undefined || STR(d.type, 60)) && (d.sp === undefined || d.sp === true) }
  });
  // (2026-12-25, engine/social-link.js) The link between two friends' trade lists: asked, agreed, a list, ended. id: the
  // ask it belongs to. A list is checked thing by thing by clean() there.
  const LINK_ID = v => B64(v, 16);
  Object.assign(KINDS, {
    'link.ask': { fields: ['id'], ok: d => LINK_ID(d.id) },
    'link.ok': { fields: ['id'], ok: d => LINK_ID(d.id) },
    'link.end': { fields: ['id'], ok: d => LINK_ID(d.id) },
    'link.list': { fields: ['id', 'offer', 'needs', 'lacks', 'read'], ok: d => LINK_ID(d.id) && Array.isArray(d.offer) && d.offer.length <= 1000 && Array.isArray(d.needs) && d.needs.length <= 300
      && Array.isArray(d.lacks) && d.lacks.length <= 1000 && INT(d.read) }
  });
  // (2026-12-20, pieces 13 and 14, engine/social-docs.js and groups.js) Group goals and squad plans: the owner's list of
  // members, a member leaving, an edit of the shared document (a Yjs update), its whole state, and "send me what I lack"
  // (a Yjs state vector). All sealed mail between friends; the bytes are base64url text. got: the members an edit was
  // already sent to (so a member passing it on skips them).
  const GROUP_ID = v => typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v), DOC_TEXT = v => typeof v === 'string' && v.length > 0 && v.length <= 131072 && /^[A-Za-z0-9_-]+$/.test(v);
  const GOT = v => v === undefined || (Array.isArray(v) && v.length <= 12 && v.every(m => STR(m, 64)));
  Object.assign(KINDS, {
    'group': { fields: ['id', 'kind', 'name', 'owner', 'members', 'v', 'made'], ok: d => GROUP_ID(d.id) && ['goals', 'plan'].includes(d.kind) && STR(d.name, 40) && STR(d.owner, 64)
      && Array.isArray(d.members) && d.members.length >= 1 && d.members.length <= 12 && d.members.every(m => STR(m, 64)) && INT(d.v, 1) && INT(d.made) },
    'group.leave': { fields: ['group'], ok: d => GROUP_ID(d.group) },
    'doc.update': { fields: ['group', 'u', 'got'], ok: d => GROUP_ID(d.group) && DOC_TEXT(d.u) && GOT(d.got) },
    'doc.snapshot': { fields: ['group', 's', 'got'], ok: d => GROUP_ID(d.group) && DOC_TEXT(d.s) && GOT(d.got) },
    'doc.again': { fields: ['group', 'sv'], ok: d => GROUP_ID(d.group) && DOC_TEXT(d.sv) }
  });
  // (2026-12-27, linked-pcs.js) A change to the friend list, sealed from a player to their own other PCs. dev: the PC that
  // made it; state: friend, gone (removed), blocked, open (unblocked).
  Object.assign(KINDS, {
    'pc.contact': { fields: ['dev', 'id', 'state', 'at', 'card'], ok: d => B64(d.dev, 32) && B64(d.id, 32) && ['friend', 'gone', 'blocked', 'open'].includes(d.state) && INT(d.at, 1) && (d.card === undefined || OBJ(d.card)) }
  });
  // Content bytes for a kind and its data.
  function contentBytes(kind, data, re) {
    const o = { k: kind, kv: 1, d: data || {} };
    if (re) o.re = re;
    return utf8(JSON.stringify(o));
  }
  // Content read back: { ok: true, kind, known, data, re } or { ok: false, error }. An unknown kind is kept but not
  // shown (a newer Pantheon may have sent it): known false, data null.
  function readContent(bytes) {
    let o;
    try { o = JSON.parse(fromUtf8(bytes)); } catch (e) { return { ok: false, error: 'the content is not JSON' }; }
    if (!OBJ(o) || typeof o.k !== 'string' || o.k.length > 40 || !INT(o.kv, 1) || !OBJ(o.d)) return { ok: false, error: 'the content has no kind' };
    const re = B64(o.re, 16) ? o.re : '';
    const spec = Object.prototype.hasOwnProperty.call(KINDS, o.k) ? KINDS[o.k] : null;
    if (!spec) return { ok: true, kind: o.k, known: false, data: null, re };
    const data = {};
    for (const f of spec.fields) if (o.d[f] !== undefined) data[f] = o.d[f];
    if (!spec.ok(data)) return { ok: false, error: 'the ' + o.k + ' content is not in the right shape' };
    return { ok: true, kind: o.k, known: true, data, re };
  }

  // ---- device lists, key cards, retirement notices, kits ----
  const MAX_DEVICES = 8;
  function checkDeviceList(dl) {
    if (!OBJ(dl) || dl.p !== 'PNDL1' || !B64(dl.id, 32) || !INT(dl.seq, 1) || !INT(dl.made) || !Array.isArray(dl.devs) || !dl.devs.length || dl.devs.length > MAX_DEVICES || !B64(dl.sig, 64)) return false;
    if (dl.by !== undefined && !B64(dl.by, 32)) return false;
    if (Object.keys(dl).some(k => !['p', 'id', 'seq', 'made', 'devs', 'by', 'sig'].includes(k))) return false;
    return dl.devs.every(d => OBJ(d) && B64(d.k, 32) && STR(d.label, 40) && INT(d.since) && Object.keys(d).every(k => ['k', 'label', 'since'].includes(k)))
      && new Set(dl.devs.map(d => d.k)).size === dl.devs.length;
  }
  // Step 1's layout; a list signed by a device (social step 2, `by`) adds LP(by) after it, as the relay checks it.
  function deviceListBytes(dl) {
    const base = concat(utf8('PNDL1'), lp(bytesOf(dl.id)), lp(num(dl.seq)), lp(num(dl.made)), lp(num(dl.devs.length)),
      ...dl.devs.map(d => concat(lp(bytesOf(d.k)), lp(utf8(d.label)), lp(num(d.since)))));
    return dl.by ? concat(base, lp(bytesOf(dl.by))) : base;
  }
  const CARD_FIELDS = ['p', 'id', 'dl', 'dev', 'box', 'boxSince', 'seq', 'name', 'routes', 'made', 'sig'];
  function checkCard(card) {
    if (!OBJ(card) || card.p !== 'PNKC1' || Object.keys(card).some(k => !CARD_FIELDS.includes(k))) return false;
    return B64(card.id, 32) && checkDeviceList(card.dl) && card.dl.id === card.id && B64(card.dev, 32) && B64(card.box, 32) && INT(card.boxSince) && INT(card.seq, 1)
      && STR(card.name, 40) && Array.isArray(card.routes) && card.routes.length <= 4 && JSON.stringify(card.routes).length <= 600 && INT(card.made) && B64(card.sig, 64);
  }
  // dlHash: SHA-256 of deviceListBytes(card.dl) (worked out by the caller: hashing is async).
  function cardBytes(card, dlHash) {
    return concat(utf8('PNKC1'), lp(bytesOf(card.id)), lp(dlHash), lp(bytesOf(card.dev)), lp(bytesOf(card.box)), lp(num(card.boxSince)), lp(num(card.seq)),
      lp(utf8(card.name)), lp(utf8(JSON.stringify(card.routes))), lp(num(card.made)));
  }
  function checkRetire(n) { return OBJ(n) && n.p === 'PNRT1' && B64(n.id, 32) && INT(n.made) && B64(n.sig, 64) && Object.keys(n).every(k => ['p', 'id', 'made', 'sig'].includes(k)); }
  function retireBytes(n) { return concat(utf8('PNRT1'), lp(bytesOf(n.id)), lp(num(n.made))); }
  function checkKit(k) {
    return OBJ(k) && k.p === 'PNKIT1' && INT(k.made) && B64(k.idPub, 32) && B64(k.salt, 16) && B64(k.iv, 12) && B64(k.ct) && C.fromB64u(k.ct).length >= 16
      && Object.keys(k).every(x => ['p', 'made', 'idPub', 'salt', 'iv', 'ct'].includes(x));
  }
  function kitHeaderBytes(k) { return concat(utf8('PNKIT1'), lp(num(k.made)), lp(bytesOf(k.idPub)), lp(bytesOf(k.salt)), lp(bytesOf(k.iv))); }

  // ---- share bundles ----
  function bundleText(card, envs) { return JSON.stringify({ p: 'PNB1', card, envs: envs || [] }); }
  // { ok: true, card, envs (JSON, shape-checked) , bad: n } or { ok: false, error }.
  function readBundle(text, now) {
    if (typeof text !== 'string' || !text) return { ok: false, error: 'The file is empty.' };
    if (text.length > MAX_BUNDLE_TEXT) return { ok: false, error: 'The file is too large to be a Pantheon share file.' };
    let o;
    try { o = JSON.parse(text); } catch (e) { return { ok: false, error: 'This is not a Pantheon share file (it is not JSON).' }; }
    if (!OBJ(o) || o.p !== 'PNB1' || !Array.isArray(o.envs)) return { ok: false, error: 'This is not a Pantheon share file.' };
    if (!checkCard(o.card)) return { ok: false, error: 'The share file\'s friend card is broken.' };
    if (o.envs.length > MAX_BUNDLE_ENVS) return { ok: false, error: 'The share file holds too many pieces to be real.' };
    const envs = [];
    let bad = 0;
    for (const e of o.envs) { if (checkShape(e, now).ok) envs.push(e); else bad++; }
    return { ok: true, card: o.card, envs, bad };
  }

  const api = { P, CLASSES, STEPS, MAX_CONTENT, MAX_UNPACKED, MAX_UNPACKED_STRANGER, PART_SIZE, KINDS, utf8, fromUtf8, concat, lp, sameBytes, bytesOf, headerBytes, aadBytes, scopeSignedBytes, openSignedBytes, openIdInput,
    toJson, checkShape, expired, pad, unpad, split, join, deflate, inflate, contentBytes, readContent, checkDeviceList, deviceListBytes, checkCard, cardBytes,
    checkRetire, retireBytes, checkKit, kitHeaderBytes, bundleText, readBundle };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PantheonEnvelope = api;
})(typeof window !== 'undefined' ? window : globalThis);
