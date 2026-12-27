// Runs the relay on this PC with made-up players and posts, to look at the posts page: npm run posts
// It prints a link that signs a browser in, and a made-up friend posts something new every half minute. Everything goes the
// way it does for real: sealed by the app's own code, published through the API, opened by the page. Nothing goes online,
// and nothing is kept when it stops.
import { createHash, randomBytes, webcrypto } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

for (const f of ['codes', 'envelope', 'crypto', 'profile', 'milestones', 'posts', 'cards', 'threads']) { if (f === 'profile') await import('../web/posts/engine/share.js'); await import(`../web/posts/engine/social-${f}.js`); }
const { PantheonSocialCrypto: X, PantheonPosts: P } = globalThis;
const here = (p) => fileURLToPath(new URL(p, import.meta.url)), PORT = Number(process.env.PORT ?? 8792), ORIGIN = `http://localhost:${PORT}`;
const { outputFiles } = await build({ entryPoints: [here('../src/index.ts')], bundle: true, format: 'esm', write: false, external: ['cloudflare:workers'] });
const mf = new Miniflare(convertV4MiniflareOptions({ port: PORT, workers: [{ name: 'relay', modules: true, script: outputFiles[0].text, compatibilityDate: '2026-12-01',
  bindings: { POSTS_ORIGIN: ORIGIN, RELAY_HOST: 'relay.example', RELAY_NAME: 'Example', CONTACT: 'contact@example.com', ADMIN_KEYS: '', MOD_KEYS: '', TERMS_DATE: '2026-12-27', HUB_SHARDS: '1', DAILY_CAP: '100000', IP_SALT: 'made up' },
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
  await db.prepare("INSERT INTO keys (fp, code_prefix, rec_pub, card, devlist, dl_seq, made, state, standing) VALUES (?, ?, ?, '{}', '{}', 1, ?, 'ok', 'good')").bind(fp, fp.slice(0, 15), p.id, Date.now() - 90 * 864e5).run();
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
const keysOf = (p) => ({ [p.sid]: p.epochs.map((e) => ({ epoch: e.epoch, key: e.key, skPub: e.sk.pub })) });
export async function sealBox(me, friends, k, id, hide = []) {
  const box = { v: 1, me: { id: me.id, name: me.name }, mine: keysOf(me), friends: friends.map((f) => ({ fp: f.fp, id: f.id, name: f.name, scopes: keysOf(f) })), hide: hide.map((p) => p.id) };
  const iv = randomBytes(12), key = await webcrypto.subtle.importKey('raw', k, 'AES-GCM', false, ['encrypt']);
  return b64(Buffer.concat([iv, Buffer.from(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: Buffer.from(`pantheon/v1/browser|${id}`) }, key, Buffer.from(JSON.stringify(box))))]));
}
/** The link that Pantheon would show, for one more browser of this player. letIn: the player's yes, once it is open. */
export async function link(me, friends, hide) {
  const id = b64(randomBytes(16)), code = b64(randomBytes(32)), k = randomBytes(32);
  const { url } = await api(me, 'POST', '/v1/browsers', { id, code: sha(code) });
  const opened = async () => (await api(me, 'GET', '/v1/browsers')).browsers.find((b) => b.id === id);
  return { id, k, url: `${url}#${code}.${b64(k)}`, opened, letIn: async () => api(me, 'POST', '/v1/browsers', { id, box: await sealBox(me, friends, k, id, hide) }) };
}
export const stop = () => mf.dispose();

/** Example players with a few posts: { me, friends, sol } (sol: whom me has muted). */
export async function example() {
  const [me, mara, tilo, ines, sol] = [await player('ExampleRook'), await player('ExampleMara'), await player('ExampleTilo'), await player('ExampleInes'), await player('ExampleSol')];
  for (const [p, list] of [[me, [mara, tilo, ines]], [mara, [me, tilo]], [tilo, [me]], [ines, [me]]]) await readers(p, list);
  await post(ines, 'Example: running Steel Path Mirror Defense tonight around 9. Bring something that hits fast.', 'other', { ago: 1500 });
  await post(tilo, 'Example: rolled this after 14 tries. Keeping it.', 'riven', { ago: 52, reacts: { gg: 5 }, card: { k: 'riven', type: '', name: 'Rubico Crita-visican', rank: 8, mr: 12, rerolls: 14, stats: [{ text: '+172% Critical Damage' }, { text: '+98% Multishot' }, { text: '-41% Zoom', curse: true }] } });
  await post(mara, 'Example: this one is stable at level cap now. Swap Hellfire if you run it with a fire frame.', 'build', { ago: 4, reacts: { fire: 3 }, comments: [[tilo, 'Does it still melt acolytes?', 3], [sol, 'Words from a muted player.', 2.5], [me, 'Trying it tonight.', 2]] });
  await post(me, 'Example: finally Mastery Rank 30.', 'other', { ago: 200, reacts: { nice: 2 } });
  for (const p of [me, mara, tilo, ines]) await send(p);
  return { me, friends: [mara, tilo, ines], sol };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { me, friends, sol } = await example();
  const l = await link(me, friends, [sol]);
  console.log(`Made-up players, no real relay. Open this once, within 10 minutes (it is let in after 5 seconds):\n${l.url}`);
  const look = setInterval(async () => { if (await l.opened()) { clearInterval(look); setTimeout(l.letIn, 5000); } }, 1000);
  setInterval(async () => { await post(friends[0], `Example: posted at ${new Date().toLocaleTimeString()}.`, 'other'); await send(friends[0]); }, 30000);
}
