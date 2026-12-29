// Runs the relay on this PC with made-up players and posts, to look at the posts page: npm run posts
// It prints a link that signs a browser in, and a made-up friend posts something new every half minute. Everything goes the
// way it does for real: sealed by the app's own code, published through the API, opened by the page. Nothing goes online,
// and nothing is kept when it stops.
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

for (const f of ['codes', 'envelope', 'crypto', 'browser', 'profile', 'milestones', 'posts', 'vocab', 'cards', 'threads']) { if (f === 'profile') await import('../web/posts/engine/share.js'); await import(`../web/posts/engine/${f === 'vocab' ? '' : 'social-'}${f}.js`); }
for (const f of ['trail-map', 'replay-card', 'looks', 'look-code']) await import(`../web/posts/engine/${f}.js`);
const { PantheonSocialCrypto: X, PantheonPosts: P, PantheonBrowserKeys: K } = globalThis;
const here = (p) => fileURLToPath(new URL(p, import.meta.url)), PORT = Number(process.env.PORT ?? 8792), ORIGIN = `http://localhost:${PORT}`;
const { outputFiles } = await build({ entryPoints: [here('../src/index.ts')], bundle: true, format: 'esm', write: false, external: ['cloudflare:workers'] });
const mf = new Miniflare(convertV4MiniflareOptions({ port: PORT, workers: [{ name: 'relay', modules: true, script: outputFiles[0].text, compatibilityDate: '2026-12-01',
  bindings: { POSTS_ORIGIN: ORIGIN, RELAY_HOST: 'relay.example', RELAY_NAME: 'Example', CONTACT: 'contact@example.com', ADMIN_KEYS: '', MOD_KEYS: '', TERMS_DATE: '2026-12-27', PUBLIC_POSTS: 'on', HUB_SHARDS: '1', DAILY_CAP: '100000', IP_SALT: 'made up' },
  d1Databases: ['DB'], r2Buckets: ['BLOBS'], durableObjects: { HUB: { className: 'Hub', useSQLite: true } },
  assets: { directory: here('../web'), binding: 'ASSETS', routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true } } }] }));
const db = await mf.getD1Database('DB');
for (const f of readdirSync(here('../migrations')).sort()) for (const s of readFileSync(here(`../migrations/${f}`), 'utf8').replace(/--.*$/gm, '').split(';')) if (s.trim()) await db.prepare(s).run();

const b64 = (b) => Buffer.from(b).toString('base64url'), sha = (b) => createHash('sha256').update(b).digest('hex'), MIN = 60000;
export async function api(p, method, path, body) {
  const r = await mf.dispatchFetch('https://relay.example' + path, { method, headers: { authorization: 'Bearer ' + p.token, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), o = await r.json();
  if (!r.ok) throw new Error(`${path}: ${r.status} ${JSON.stringify(o)}`);
  return o;
}
export async function player(name) {
  const pub = randomBytes(32), fp = sha(pub), p = { name, id: b64(pub), fp, dev: b64(randomBytes(32)), token: b64(randomBytes(32)), posts: [], sid: b64(randomBytes(16)), slot: b64(randomBytes(16)), epochs: [await X.newScopeEpoch(1, Date.now())] };
  await db.prepare("INSERT INTO keys (fp, code_prefix, rec_pub, card, devlist, dl_seq, made, state, standing) VALUES (?, ?, ?, ?, '{}', 1, ?, 'ok', 'good')").bind(fp, fp.slice(0, 15), p.id, JSON.stringify({ name }), Date.now() - 90 * 864e5).run();
  await db.prepare('INSERT INTO sessions (tok_hash, fp, dev, made, exp) VALUES (?, ?, ?, ?, ?)').bind(sha(p.token), fp, p.dev, Date.now(), Date.now() + 864e5).run();
  return p;
}
export const readers = (p, list) => api(p, 'POST', '/v1/acl', { scopes: [{ scope: p.sid, readers: list.map((r) => r.fp) }] });
/** Seals a player's whole list with their newest key and publishes it, as the app does. */
export async function send(p) {
  const e = p.epochs.at(-1), { padded, z } = await X.packContent('posts', P.part(p.posts, Date.now(), () => true), { compress: true });
  await api(p, 'POST', '/v1/publish', { envs: [{ env: await X.scopeSeal({ padded, z, from: p.id, scopeId: p.sid, epoch: e.epoch, scopeKey: e.key, sender: e.sk, t: Date.now(), slot: p.slot }) }] });
}
export async function post(p, text, tag, { ago = 0, card, reacts, comments = [] } = {}) {
  const at = Date.now() - ago * MIN;
  p.posts.unshift({ id: b64(randomBytes(16)), text, tag, at, edited: 0, ...(card ? { card } : {}), ...(reacts ? { reacts: Object.fromEntries(Object.entries(reacts).flatMap(([kind, n]) => Array.from({ length: n }, () => [b64(randomBytes(32)), kind]))) } : {}), ...(comments.length ? { comments: comments.map(([who, words, min]) => ({ id: b64(randomBytes(16)), from: who.id, name: who.name, text: words, at: Date.now() - min * MIN })) } : {}) });
}
/** A public post. */
export async function say(p, text, tag = '') { const id = b64(randomBytes(16)); await api(p, 'POST', '/v1/public', { id, text, tag }); return id; }
const keysOf = (p) => ({ [p.sid]: p.epochs.map((e) => ({ epoch: e.epoch, key: e.key, skPub: e.sk.pub })) });
/** The player's yes to browser b ({ id, pub, link }), and later a newer box for it. */
export async function sendBox(me, friends, b, hide = []) {
  const box = { v: 1, me: { id: me.id, name: me.name }, mine: keysOf(me), friends: friends.map((f) => ({ fp: f.fp, id: f.id, name: f.name, scopes: keysOf(f) })), hide: hide.map((p) => p.id), faces: Object.fromEntries([me, ...friends].filter((p) => p.face).map((p) => [p.id, p.face])) };
  await api(me, 'POST', '/v1/browsers', { id: b.id, box: await K.seal({ box, ...b }), parts: Object.fromEntries([me, ...friends].map((p) => [p.fp, [p.sid]])) });
}
/** The link that Pantheon would show, for one more browser of this player. opened: { pub, number } once it is; letIn: the yes. */
export async function link(me, friends, hide) {
  const b = { id: b64(randomBytes(16)), link: b64(randomBytes(32)) }, code = b64(randomBytes(32));
  const { url } = await api(me, 'POST', '/v1/browsers', { id: b.id, code: sha(code) });
  const opened = async () => {
    const o = (await api(me, 'GET', '/v1/browsers')).browsers.find((x) => x.id === b.id);
    if (!o?.pub) return null;
    if (!await K.checkMark(b.link, o.pub, o.mac)) throw new Error('a key of another browser');
    b.pub = o.pub;
    return { ...o, number: await K.number(code, o.pub) };
  };
  return { b, url: `${url}#${code}.${b.link}`, opened, letIn: () => sendBox(me, friends, b, hide) };
}
export const stop = () => mf.dispose();

const up = (...ids) => ids.map((id) => [id, 5]);
// (With shards, Focus ways, polarities and a Riven, and what each adds: the short fields are told in engine/social-cards.js.)
const LOADOUT = { k: 'loadout', name: 'Example set', focus: 'Madurai', fw: [['Example/ExampleWay', 3, 0, 'Example Way', '+30% physical damage']], slots: {
  frame: { i: '/Lotus/Powersuits/AntiMatter/NovaPrime', n: 'Nova Prime', m: up('Mods/Warframe/AvatarHealthMaxMod', 'Mods/Warframe/AvatarAbilityStrengthMod', 'Mods/Warframe/AvatarAbilityRangeMod'), r: up('CosmeticEnhancers/Utility/GolemArcaneRadialEnergyOnEnergyPickup'), sh: [['Azure', 'Health', 1, '+225 health'], ['Azure', 'Health', 1, '+225 health'], 0, ['Amber', 'Casting Speed', 0, '+25% casting speed']], fo: 4, q: { m: '11240000', a: '1' },
    f: { s: [[0, 'health', 225], [1, 'health', 225]], r: [['health', 1480], ['energy', 262.5], ['strength', 130], ['range', 145]] } },
  primary: { i: '/Lotus/Weapons/Tenno/Bows/PrimeHuntingBow', n: 'Paris Prime', m: up('Mods/Rifle/WeaponDamageAmountMod', 'Mods/Rifle/WeaponCritChanceMod'), fo: 2, q: { m: '11000000' },
    rv: { at: 2, i: '/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare', r: 8, p: '1', mr: 12, rr: 14, s: [['WeaponCritDamageMod', 1.72, 0, 1]], t: ['+172% Critical Damage'] },
    f: { w: [[0, 'every', 60, 75, 1]], b: [['Example Ability: +50% critical chance', 'critChance', 50]], n: ['Charged shot'], r: [['critChance', 112.5, 157.5], ['critMultiplier', 2.2], ['a0', 1040, 1300], ['Puncture', 832, 1040]], p: [['frame', 1, 'every', 120, 150]] } } } };

// A made-up mission's map with a walk through its rooms, as Pantheon makes it from a kept map.
const ROOMS = [[60, 340, 300, 200], [360, 400, 160, 80], [520, 240, 360, 340], [880, 380, 180, 90], [1060, 260, 280, 320]];
function replay() {
  const W = 1400, H = 800, data = new Uint8ClampedArray(4 * W * H).fill(10), START = Date.now() - 40 * MIN, q = [], t = [];
  for (const [x, y, w, h] of ROOMS) for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) { const edge = i < x + 5 || i >= x + w - 5 || j < y + 5 || j >= y + h - 5, door = edge && Math.abs(j - 430) < 28; data.set(edge && !door ? [150, 180, 210, 255] : [31, 44, 62, 255], 4 * (j * W + i)); }
  for (let i = 0; i <= 600; i++) { q.push(100 + i * 2, 430 + (i > 210 && i < 380 ? 110 * Math.sin((i - 210) / 17) : 12 * Math.sin(i / 9))); t.push(i); }
  const path = globalThis.PantheonTrailMap.parse({ w: W, h: H, line: 3, dot: 6, panels: [{ x: 0, y: 0, w: W, h: H, pageMs: START, pieces: [q], times: [t], left: [t], start: [100, 430], end: [1300, 430], doors: [[360, 430, 90, 56, 2], [520, 430, 90, 56, 2], [880, 430, 90, 56, 2], [1060, 430, 90, 56, 1]] }] });
  return globalThis.PantheonReplayCard.make({ startedAt: START, name: 'Example node', events: [{ at: START + 3e5, kind: 'reward', text: 'Reward' }, { at: START + 42e4, kind: 'down', who: 'you', text: 'You are down' }] }, path, { data, width: W, height: H }, { name: 'Example node, Example planet', type: 'Survival' });
}

// A look: a Warframe's parts at their places, and colors.
const SKIN = '/Lotus/Upgrades/Skins/', WEAR = [[0, 'Example/ExampleHelmet', 'Example Helmet'], [1, 'Armor/ExampleOne/ExampleOneA', 'Example Shoulder Plates'], [9, 'Armor/ExampleTwo/ExampleTwoA', 'Example Prime Shoulder Plates'], [6, 'Scarves/ExampleScarf', 'Example Syandana'], [12, 'Sigils/ExampleSigil', 'Example Sigil'], [13, 'Sigils/ExampleOtherSigil', 'Example Clan Sigil'], [16, 'Effects/ExampleSteps', 'Example Ephemera']];
function look() {
  const Skins = []; for (const [at, id] of WEAR) Skins[at] = SKIN + id;
  const c = (...hex) => Object.fromEntries(['t0', 't1', 't2', 't3', 'm0', 'en'].map((k, i) => [k, globalThis.PantheonLooks.toSigned(hex[i])]).filter((x) => x[1] != null));
  const { code } = globalThis.PantheonLookCode.encode('F', '/Lotus/Powersuits/AntiMatter/NovaPrime', { Skins, pricol: c('#2A2A2E', '#8E8E90', '#4B4B50', '#B9A95A', '#2BB8D6', '#3CC8E8'), attcol: c('#77777A', '#B9A95A', '#2A2A2E', '#C8743A', '#2BB8D6', '#3CC8E8'), syancol: c('#6B6B3A', '#2A2A2E', '#B9A95A', '#9A2A2A', '#2BB8D6', '#3CC8E8') });
  return { k: 'fashion', code, name: 'Nova Prime', parts: WEAR.map(([at, , name]) => [at, name]) };
}

// Glyphs that some of them wear.
const GLYPHS = ['/Lotus/Types/StoreItems/AvatarImages/AvatarImageCommunityQorvex', '/Lotus/Types/StoreItems/AvatarImages/AvatarImageExcaliburAction', '/Lotus/Types/StoreItems/AvatarImages/AvatarImageGlyphMashedExcalibur'];
/** Example players with a few posts: { me, friends, sol } (sol: whom me has muted). */
export async function example() {
  const [me, mara, tilo, ines, sol] = [await player('ExampleRook'), await player('ExampleMara'), await player('ExampleTilo'), await player('ExampleInes'), await player('ExampleSol')];
  Object.assign(me, { face: GLYPHS[0] }); Object.assign(mara, { face: GLYPHS[1] }); Object.assign(tilo, { face: GLYPHS[2] });
  for (const [p, list] of [[me, [mara, tilo, ines]], [mara, [me, tilo]], [tilo, [me]], [ines, [me]]]) await readers(p, list);
  await post(ines, 'Example: running Steel Path Mirror Defense tonight around 9. Bring something that hits fast.', 'other', { ago: 1500 });
  await post(tilo, 'Example: rolled this after 14 tries. Keeping it.', 'riven', { ago: 52, reacts: { gg: 5 }, card: { k: 'riven', type: '', name: 'Rubico Crita-visican', rank: 8, mr: 12, rerolls: 14, stats: [{ text: '+172% Critical Damage' }, { text: '+98% Multishot' }, { text: '-41% Zoom', curse: true }] } });
  await post(mara, 'Example: this one is stable at level cap now. Swap Hellfire if you run it with a fire frame.', 'build', { ago: 4, reacts: { fire: 3 }, comments: [[tilo, 'Does it still melt acolytes?', 3], [sol, 'Words from a muted player.', 2.5], [me, 'Trying it tonight.', 2]] });
  await post(tilo, 'Example: my set for Steel Path Survival.', 'build', { ago: 30, card: LOADOUT });
  await post(mara, 'Example: went down right at the end, of course.', 'mission', { ago: 12, card: replay() });
  await post(tilo, 'Example: gold and ice. What do you think?', 'fashion', { ago: 8, card: look() });
  await post(ines, 'Example: spare parts, take what you need.', 'trade', { ago: 90, card: { k: 'trade', want: [{ i: '/Lotus/Upgrades/Mods/Warframe/AvatarAbilityStrengthMod', t: 'Intensify', n: 1 }], have: [{ i: '/Lotus/Powersuits/AntiMatter/NovaPrime', t: 'Nova Prime', n: 1, g: 1 }] } });
  await post(me, 'Example: finally Mastery Rank 30.', 'other', { ago: 200, reacts: { nice: 2 } });
  for (const p of [me, mara, tilo, ines]) await send(p);
  const [pia, quinn] = [await player('ExamplePia'), await player('ExampleQuinn')];
  await say(pia, 'Example: looking for two more for a relaxed Netracell run, any gear.', 'mission'); await say(quinn, 'Example: what do you all put on Torid Incarnon these days?', 'build'); await say(mara, 'Example: my fashion of the week is all gold. No regrets.', 'fashion');
  return { me, friends: [mara, tilo, ines], sol, pia, quinn };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { me, friends, sol } = await example();
  const l = await link(me, friends, [sol]);
  console.log(`Made-up players, no real relay. Open this once, within 10 minutes (it is let in after 5 seconds):\n${l.url}`);
  const look = setInterval(async () => { const o = await l.opened(); if (o) { clearInterval(look); console.log(`It should show ${o.number}.`); setTimeout(l.letIn, 5000); } }, 1000);
  setInterval(async () => { await post(friends[0], `Example: posted at ${new Date().toLocaleTimeString()}.`, 'other'); await send(friends[0]); }, 30000);
}
