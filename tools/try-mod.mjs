// Runs the relay on this PC with made-up players and reports, to look at the moderation page: npm run moderation
// It prints a link that adds this device. Nothing goes online, and nothing is kept when it stops.
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';

const here = (p) => fileURLToPath(new URL(p, import.meta.url)), PORT = Number(process.env.PORT ?? 8791), ORIGIN = `http://localhost:${PORT}`;
const { outputFiles } = await build({ entryPoints: [here('../src/index.ts')], bundle: true, format: 'esm', write: false, external: ['cloudflare:workers'] });
const mf = new Miniflare(convertV4MiniflareOptions({ port: PORT, workers: [{ name: 'relay', modules: true, script: outputFiles[0].text, compatibilityDate: '2026-12-01',
  bindings: { MOD_ORIGIN: ORIGIN, RELAY_HOST: 'relay.example', RELAY_NAME: 'Example', CONTACT: 'contact@example.com', ADMIN_KEYS: '', MOD_KEYS: '', TERMS_DATE: '2026-12-26', HUB_SHARDS: '1', DAILY_CAP: '100000', IP_SALT: 'made up' },
  d1Databases: ['DB'], r2Buckets: ['BLOBS'], durableObjects: { HUB: { className: 'Hub', useSQLite: true } },
  assets: { directory: here('../web'), binding: 'ASSETS', routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true } } }] }));
export const db = await mf.getD1Database('DB');
for (const f of readdirSync(here('../migrations')).sort()) for (const s of readFileSync(here(`../migrations/${f}`), 'utf8').replace(/--.*$/gm, '').split(';')) if (s.trim()) await db.prepare(s).run();

const now = Date.now(), H = 36e5, D = 24 * H, put = (sql, ...v) => db.prepare(sql).bind(...v).run();
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export async function player(name, days, standing = 'good', until = null) {
  const pub = randomBytes(32), fp = createHash('sha256').update(pub).digest('hex');
  const bits = [...Buffer.from(fp, 'hex')].map((b) => b.toString(2).padStart(8, '0')).join(''), code = Array.from({ length: 15 }, (_, i) => B32[parseInt(bits.slice(i * 5, i * 5 + 5), 2)]).join('');
  await put('INSERT INTO keys (fp, code_prefix, rec_pub, card, devlist, dl_seq, made, state, standing, standing_until) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)', fp, code, pub.toString('base64url'), JSON.stringify({ name }), '{}', now - days * D, standing === 'banned' ? 'banned' : 'ok', standing, until);
  return fp;
}
const report = (target, by, reason, hours, note, { proof = true, weight = 1, state = 'open' } = {}) => put('INSERT INTO reports (target, by_fp, reason, lane, note, record, t, state, weight, closed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  target, by, reason, reason === 'child_safety' ? 'child' : ['threats', 'personal_info'].includes(reason) ? 'urgent' : 'normal', note, proof ? '{"sender":"x","matchesTarget":true}' : null, now - hours * H, state, weight, state === 'open' ? null : now - hours * H / 2);
const did = (fp, what, reason, days, until, notice, by) => put('INSERT INTO actions (fp, what, reason, since, until, by, notice) VALUES (?, ?, ?, ?, ?, ?, ?)', fp, what, reason, now - days * D, until, by, notice);

await put("INSERT INTO mod_staff (name, role, handle, made) VALUES ('Example owner', 'admin', 'AAAAAAAAAAAAAAAAAAAAAA', ?), ('Example moderator', 'mod', 'BAAAAAAAAAAAAAAAAAAAAA', ?)", now - 20 * D, now - 9 * D);
await put("INSERT INTO mod_passkeys (id, staff, label, alg, pub, made, used) VALUES ('ZXhhbXBsZQ', 2, 'Laptop', -7, '', ?, ?)", now - 9 * D, now - 5 * H);
const [rook, vex, mara, tilo, ines, junco, sol] = [await player('ExampleRook', 40, 'warned', now + 61 * D), await player('ExampleVex', 3), await player('ExampleMara', 210), await player('ExampleTilo', 95), await player('ExampleInes', 12), await player('ExampleJunco', 150, 'banned', null), await player('ExampleSol', 60)];
await did(rook, 'warn', 'Rule 1 (be decent)', 29, now + 61 * D, 'This is a warning for breaking Rule 1 (be decent) of the Pantheon friends rules. Nothing else changes now; a warning lasts 90 days. If it happens again, the next step is a limit.', 'staff:2');
await did(junco, 'limit', 'Rule 3 (no scams, real-money trading or cheats)', 41, now - 34 * D, 'Your identity is limited for 7 days for breaking Rule 3.', 'staff:2');
await did(junco, 'ban', 'Rule 3 (no scams, real-money trading or cheats)', 30, null, 'Your identity is banned from the relay for good for breaking Rule 3.', 'staff:1');
await report(vex, mara, 'child_safety', 2, 'About a friend request. It said: "(made-up example text)". Please look at this one, they said they are 10.');
await report(rook, tilo, 'threats', 5, 'About a comment (as passed on by the Pantheon of the player whose post it is on). It said: "(a made-up threat, for the picture)". This was under my squad post.', { proof: false });
await report(rook, mara, 'harassment', 9, 'About a post. It said: "Example words: nobody should squad with Tilo, ever. Ask me why.". They keep posting about my friend.');
await report(ines, sol, 'spam', 26, 'About a squad post. It said: "Example: cheap platinum, write me".', { weight: 0.25 });
await report(tilo, rook, 'other', 50, 'About a post. It said: "Example: Riven for trade".');
await report(junco, mara, 'rmt', 760, 'About a friend request. It said: "Example: account for sale".', { state: 'actioned' });
await put("INSERT INTO errors (id, src, step, type, msg, stack, first_day, last_day) VALUES (?, 'helper', 'Reading the inventory', 'System.IO.IOException', 'Example: the file is in use by another program.', '[\"Read-Example Pantheon.Example.psm1:120\"]', '2026-12-20', '2026-12-26')", 'ab'.repeat(16));
await put("INSERT INTO error_counts (id, app, win, n, pcs, last_day) VALUES (?1, '0.1.93', '10.0.26100', 12, 4, '2026-12-25'), (?1, '0.1.94', '10.0.26100', 3, 2, '2026-12-26')", 'ab'.repeat(16));
for (const [name, open] of [['KuvaFortress_Grineer', 1], ['Lua_Orokin', 1], ['Deimos_EntratiLab', 0]]) await put('INSERT INTO tile_sets (name, open, added) VALUES (?, ?, ?)', name, open, now);

// Map tiles of nine made-up PCs for one tileset: five rooms, each turned, moved and drawn a little otherwise by each PC, and
// two rooms that some PCs took for one.
const blobs = await mf.getR2Bucket('BLOBS'), D90 = 90;
const ROOMS = [
  { name: 'Orokin/ObjSpyVault', o: [[0, 0], [150, 0], [150, 60], [190, 60], [190, 130], [70, 130], [70, 90], [0, 90]], w: [[[30, 20], [30, 60], [90, 60]], [[110, 100], [160, 100]]], d: [[0, 45, D90, 16], [190, 95, D90, 16], [100, 0, 0, 16]] },
  { name: '', o: [[0, 0], [100, 0], [100, 23], [112, 23], [112, 0], [200, 0], [200, 70], [112, 70], [112, 38], [100, 38], [100, 70], [0, 70]], w: [[[20, 20], [60, 20]], [[140, 45], [180, 45]]], d: [[0, 35, D90, 14], [200, 35, D90, 14]] },
  { name: 'Orokin/ConCornerNorth', o: [[0, 0], [120, 0], [120, 30], [32, 30], [32, 110], [0, 110]], w: [], d: [[120, 15, D90, 14], [16, 110, 0, 14]] },
  { name: '', o: [[40, 0], [90, 0], [130, 40], [130, 90], [90, 130], [40, 130], [0, 90], [0, 40]], w: [[[45, 45], [85, 45], [85, 85], [45, 85], [45, 45]]], d: [[65, 0, 0, 14], [130, 65, D90, 14], [65, 130, 0, 14], [0, 65, D90, 14]] },
  { name: 'Orokin/CapRoom', o: [[0, 0], [80, 0], [80, 50], [55, 72], [0, 72]], w: [[[20, 50], [40, 50]]], d: [[40, 0, 0, 14]] },
  { name: '', o: [[0, 0], [100, 0], [100, 70], [0, 70]], w: [[[20, 20], [60, 20]]], d: [[0, 35, D90, 14], [100, 30, D90, 15]] }];
for (let pc = 0; pc < 9; pc++) {
  const near = (n) => n + ((pc * 7 + Math.round(n)) % 3 - 1) * 0.8, turn = pc * 0.7, at = ([x, y]) => [near(x) * Math.cos(turn) - near(y) * Math.sin(turn) + pc * 13, near(x) * Math.sin(turn) + near(y) * Math.cos(turn) - pc * 9].map(Math.round);
  const steps = (l) => l.map(at).flatMap((p, i, all) => (i ? [p[0] - all[i - 1][0], p[1] - all[i - 1][1]] : p));
  const tiles = ROOMS.filter((_, i) => (i === 1 ? pc < 5 : i === 5 ? pc >= 5 : (pc + i) % 4)).map((r) => ({ ref: randomBytes(9).toString('base64url'), name: r.name, scale: 250, outline: steps(r.o), walls: r.w.map(steps),
    doors: r.d.map(([x, y, a, w]) => [...at([x, y]), Math.round(a + turn * 180 / Math.PI) % 360, w, 1 + pc % 4]), ...(r.name.endsWith('SpyVault') ? { tags: [{ kind: 'spy-vault', mission: 'MT_INTEL', label: 'B', n: 2, of: 2 + pc % 3, at: at([120, 80]), spots: [[...at([120, 80]), 2], [...at([40, 40]), 1]] }] } : {}), q: 85 + pc, full: 1, looks: 9, missions: 2 + pc % 5 }));
  const who = createHash('sha256').update('tile pc ' + pc).digest('hex'), text = JSON.stringify(tiles);
  await blobs.put(`tiles/Lua_Orokin/${who}`, text);
  await put('INSERT INTO tile_samples (name, who, net, day, n, size) VALUES (?, ?, ?, ?, ?, ?)', 'Lua_Orokin', who, `net${pc % 6}`, new Date(now - pc * D).toISOString().slice(0, 10), tiles.length, text.length);
}
for (const [h, staff, what, fp, rep, detail] of [[696, 2, 'signin'], [696, 2, 'warn', rook, null, 'Rule 1 (be decent)'], [30, 2, 'signin'], [29, 2, 'look', junco]]) await put('INSERT INTO mod_log (t, staff, what, fp, report, detail, done) VALUES (?, ?, ?, ?, ?, ?, 1)', now - h * H, staff, what, fp ?? null, rep ?? null, detail ?? null);

// New players near their daily limit: one waiting, one given more.
const near = async (fp, day, hoursAgo, n, max, seen) => put('INSERT INTO near_limit (fp, day, t, n, max, seen) VALUES (?, ?, ?, ?, ?, ?)', fp, new Date(now - day * D).toISOString().slice(0, 10), now - hoursAgo * H, n, max, seen);
const nova = await player('ExampleNova', 2), pike = await player('ExamplePike', 5);
for (const [fp, days] of [[nova, [[0, 56, 31, 2], [1, 27, 18, 3], [2, 12, 22, 1]]], [pike, [[0, 71, 25, 0], [1, 75, 40, 3], [2, 8, 12, 0]]]]) for (const [ago, ...n] of days) for (const [i, what] of ['send', 'publish', 'req'].entries()) await put('INSERT INTO counts (day, who, what, n, bytes) VALUES (?, ?, ?, ?, 0)', new Date(now - ago * D).toISOString().slice(0, 10), fp, what, n[i]);
for (const fp of [nova, pike]) for (let i = 0; i < 90; i++) await put('INSERT INTO sendlog (fp, env_hash, dev, sess, rt, keep_until) VALUES (?, ?, ?, ?, ?, ?)', fp, randomBytes(32).toString('hex'), 'x', 'x', Math.round(now - ([0, 1, 1, 1, 2, 2, 7, 20, 21, 21, 26, 26, 26, 27, 44][Math.floor(i * i / 7) % 15] + Math.random()) * H), now + 30 * D);
await near(nova, 0, 1, 51, 75, null); await near(pike, 1, 27, 75, 75, now - 26 * H); await put('INSERT INTO grants (fp, send, t) VALUES (?, 100, ?)', pike, now - 26 * H);

// The whole relay's traffic: requests for 7 days, and what the other players sent.
for (const [ago, n] of [6120, 9480, 8210, 7004, 5230, 4410, 3890].entries()) await put('INSERT INTO usage (day, requests) VALUES (?1, ?2) ON CONFLICT (day) DO UPDATE SET requests = requests + ?2', new Date(now - ago * D).toISOString().slice(0, 10), n);
const others = [rook, vex, mara, tilo, ines, sol]; for (const [i, name] of ['ExampleLark', 'ExampleOnyx', 'ExampleFinn', 'ExampleWren'].entries()) others.push(await player(name, 20 + 30 * i));
for (const [i, fp] of others.entries()) for (let ago = 0; ago < 7; ago++) for (const [what, n, bytes] of [['send', (i * 37 + ago * 13) % 88 + 3, 9e4], ['publish', (i * 23 + ago * 7) % 61 + 2, 7e5], ['req', (i + ago) % 3, 0]]) await put('INSERT INTO counts (day, who, what, n, bytes) VALUES (?, ?, ?, ?, ?)', new Date(now - ago * D).toISOString().slice(0, 10), fp, what, n, bytes);

/** A fresh link for a person: 1 the example owner, 2 the example moderator. */
export async function newLink(staff = 1) {
  const code = randomBytes(32).toString('base64url');
  await put("INSERT INTO mod_codes (hash, kind, staff, exp) VALUES (?, 'door', ?, ?)", createHash('sha256').update(code).digest('hex'), staff, Date.now() + 6e5);
  return `${ORIGIN}/#${code}`;
}
export const stop = () => mf.dispose();
if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`Made-up players, no real relay. Open this once, within 10 minutes:\n${await newLink()}`);
