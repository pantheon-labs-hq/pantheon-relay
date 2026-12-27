// Runs the bot on this PC with a made-up Discord and example numbers, to look at the dashboard: npm run dashboard
// It prints a link that signs in. Nothing goes online, and nothing is kept when it stops.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare';

const here = (p) => fileURLToPath(new URL(p, import.meta.url)), PORT = Number(process.env.PORT ?? 8790);
const config = readFileSync(here('../wrangler.jsonc'), 'utf8'), v = (k) => new RegExp(`"${k}": "([^"]*)"`).exec(config)[1];
const names = ['APP_ID', 'PUBLIC_KEY', 'GUILD_ID', 'ROLE_ADMIN', 'ROLE_MODERATOR', 'ROLE_HELPER', 'ROLE_NEWS', 'ROLE_LIBRARY', 'CH_NEWS', 'CH_HELP', 'CH_MODERATORS', 'CH_LOG', 'CAT_STAFF', 'CH_CASES', 'CH_TRAINING', 'CH_ADMIN', 'CH_GUIDE_HELPER', 'CH_GUIDE_MODERATOR', 'CH_GUIDE_ADMIN', 'RELEASES_REPO', 'RELAY_INFO', 'CONTACT'];
const bindings = { ...Object.fromEntries(names.map((k) => [k, v(k)])), DISCORD_TOKEN: 'made-up' };
const now = Date.now(), DAY = 864e5, HOUR = 36e5, today = Math.floor(now / DAY), OWNER = '42';
const idAt = (ms, n = 0) => String((BigInt(Math.round(ms) - 1420070400000) << 22n) + BigInt(n));

// ---- A made-up Discord ----
const secret = [{ id: bindings.GUILD_ID, type: 0, deny: '1024' }];
const channels = [
  { id: idAt(now - 9 * DAY, 1), name: 'welcome', type: 0, last: 9 * DAY }, { id: bindings.CH_NEWS, name: 'news', type: 0, last: 26 * HOUR }, { id: idAt(now - 9 * DAY, 2), name: 'general', type: 0, last: 4 * 6e4 },
  { id: bindings.CH_HELP, name: 'help', type: 15, last: 2 * HOUR, available_tags: ['Answered', 'Planned', 'Fixed', 'Released'].map((name, i) => ({ id: String(70 + i), name })) },
  { id: idAt(now - 9 * DAY, 3), name: 'ideas', type: 15, last: 5 * HOUR, available_tags: ['Planned', 'Released'].map((name, i) => ({ id: String(80 + i), name })) }, { id: idAt(now - 9 * DAY, 4), name: 'General', type: 2 },
  { id: bindings.CH_MODERATORS, name: 'moderators', type: 0, last: 11 * HOUR, permission_overwrites: secret }, { id: bindings.CH_LOG, name: 'mod-log', type: 0, last: 3 * HOUR, permission_overwrites: secret },
  ...[['cases', 'CH_CASES', 15], ['training', 'CH_TRAINING', 0], ['admins', 'CH_ADMIN', 0]].map(([name, k, type]) => ({ id: bindings[k], name, type, permission_overwrites: secret }))
].map(({ last, ...c }, position) => ({ ...c, position, last_message_id: last ? idAt(now - last) : null }));
const roles = [[bindings.ROLE_ADMIN, 'Admin', '32'], ['901', 'Pantheon', '0', true], [bindings.ROLE_MODERATOR, 'Moderator', '8192'], [bindings.ROLE_HELPER, 'Helper', '128'], [bindings.ROLE_NEWS, 'Release news', '0'], [bindings.GUILD_ID, '@everyone', '1024']]
  .map(([id, name, permissions, managed], i, all) => ({ id, name, permissions, managed, position: all.length - 1 - i, tags: managed ? { bot_id: bindings.APP_ID } : undefined }));
const thread = (forum, hours, replies, tag, n) => ({ id: idAt(now - hours * HOUR, n), parent_id: forum, message_count: replies, applied_tags: tag ? [tag] : [] });
const threads = [[2, 0], [9, 0], [31, 0], [12, 3, '70'], [50, 7, '70'], [70, 2, '70'], [80, 5, '72'], [90, 4, '71']].map((t, i) => thread(bindings.CH_HELP, ...[t[0], t[1], t[2]], i))
  .concat([[5, 0], [20, 6], [44, 12, '80'], [60, 3, '80'], [99, 8, '81']].map((t, i) => thread(channels[4].id, t[0], t[1], t[2], 20 + i)));
function discord(method, path) {
  const g = `/guilds/${bindings.GUILD_ID}`;
  if (path === `${g}/channels`) return channels;
  if (path === `${g}/roles`) return roles;
  if (path === `${g}/roles/member-counts`) return { [bindings.ROLE_ADMIN]: 1, [bindings.ROLE_MODERATOR]: 2, [bindings.ROLE_HELPER]: 4, [bindings.ROLE_NEWS]: 131, 901: 1 };
  if (path === `${g}/threads/active`) return { threads };
  if (path.startsWith('/users/')) return { username: ['example-one', 'example-two', 'example-three', 'example-four', 'example-five'][Number(path.at(-1)) % 5] };
  if (path.startsWith(g)) return { name: 'Pantheon', owner_id: OWNER, premium_tier: 1, premium_subscription_count: 3, features: [], roles: [], approximate_member_count: 412, approximate_presence_count: 87 };
  return { id: idAt(Date.now()) };
}

const { outputFiles } = await build({ entryPoints: [here('../src/index.ts')], bundle: true, format: 'esm', write: false });
export const calls = [];
const mf = new Miniflare(convertV4MiniflareOptions({
  port: PORT, workers: [{ name: 'bot', modules: true, script: outputFiles[0].text, compatibilityDate: '2026-12-01', bindings, d1Databases: ['DB'], assets: { directory: here('../assets'), binding: 'ASSETS', routerConfig: { has_user_worker: true } },
  outboundService: async (req) => {
    const url = new URL(req.url);
    if (url.hostname !== 'discord.com') return new Response('made up', { status: 404 });
    const path = url.pathname.replace('/api/v10', ''); calls.push({ method: req.method, path, body: await req.text() });
    return req.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json(discord(req.method, path));
  } }]
}));
const db = await mf.getD1Database('DB');
for (const f of readdirSync(here('../migrations')).sort()) for (const s of readFileSync(here(`../migrations/${f}`), 'utf8').replace(/--.*$/gm, '').split(';')) if (s.trim()) await db.prepare(s).run();

// ---- Example numbers, the same each time ----
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, some = (n) => Math.round(n * (0.6 + 0.8 * rnd()));
const todo = [], put = (sql, ...x) => todo.push(db.prepare(sql).bind(...x)), count = (day, k, n) => n && put('INSERT INTO counts VALUES (?, ?, ?)', day, k, n);
for (let d = 89; d >= 0; d--) {
  const day = today - d, grow = 1 - d / 110, busy = grow * ([0, 6].includes(new Date(day * DAY).getUTCDay()) ? 1.5 : 1);
  const asked = some(38 * busy), answered = Math.round(asked * 0.78), offered = Math.round(asked * 0.13);
  for (const [k, n] of [['ask', asked], ['status', some(14 * busy)], ['help', some(9 * busy)], ['notify', some(4 * busy)], ['report', some(3 * busy)], ['idea', some(2 * busy)], ['Report to moderators', some(1.2 * busy)], ['mark', some(3 * busy)], ['warn', some(0.8 * busy)], ['history', some(0.7 * busy)]]) count(day, `use:${k}`, n);
  count(day, 'ask:answered', answered); count(day, 'ask:choices', offered); count(day, 'ask:nothing', asked - answered - offered); count(day, 'reported', some(1.2 * busy));
  count(day, 'relay:up', 144 - (d === 12 ? 9 : 0)); count(day, 'relay:down', d === 12 ? 9 : 0);
  for (const [id, n] of [['install', 7], ['update', 5], ['smartscreen', 5], ['ban', 4], ['cost', 3], ['systems', 3], ['console', 2], ['what', 2]]) count(day, `answer:${id}`, some(n * busy));
  if (d % 23 === 11) count(day, 'error:answer:Discord 404', 1);
  if (d === 12) count(day, 'error:relay check:TimeoutError', 2);
  for (const [kind, n] of [['warning', 0.8], ['timeout', 0.5], ['kick', 0.1], ['ban', 0.15]]) for (let i = 0; i < Math.round(n * busy + rnd() * 0.7 - 0.2); i++) put('INSERT INTO cases (user_id, staff_id, kind, reason, at) VALUES (?, ?, ?, ?, ?)', '1', '2', kind, 'example', day * DAY + i);
  for (let h = 0; h < 24; h++) { const hour = day * 24 + h; if (hour * HOUR <= now) put('INSERT INTO sizes VALUES (?, ?, ?, ?)', hour, Math.round(40 + 372 * grow ** 1.4 / (1 ** 1.4) + 2 * rnd()), Math.round((20 + 80 * grow) * (0.7 + 0.35 * Math.sin((h - 9) / 24 * 6.283)) + 4 * rnd()), d < 40 ? 3 : 1); }
}
// Made-up downloads: each version is taken mostly in its first days.
const versions = Array.from({ length: 20 }, (_, i) => ({ tag: `v0.1.${94 - i}`, age: 1 + i * 6 }));
for (const { tag, age } of versions) {
  let zips = 0, checks = 0;
  for (let d = age; d >= 0; d--) { const check = some(40 / (1 + (age - d) * 2)), zip = check + (age - d < 6 ? some(9) : 0); zips += zip; checks += check; if (d < 45) { count(today - d, `dl:zip:${tag}`, zip); count(today - d, `dl:check:${tag}`, check); } }
  put('INSERT INTO releases VALUES (?, ?, ?, ?)', tag, now - age * DAY, zips, checks);
}
put('INSERT INTO state VALUES (?, ?)', 'downloads_from', String(now - 44 * DAY)); put('INSERT INTO state VALUES (?, ?)', 'downloads_read', String(now - 3 * 6e4));
for (const [k, n] of [['players', 131], ['staff', 8], ['reports', 2], ['ask', 69]]) put('INSERT INTO uses VALUES (?, ?, ?)', k, today, n);
for (const [k, x] of [['release', 'Pantheon 0.1.94'], ['relay', '0'], ['notice', '11'], ['ran', String(now - 3 * 6e4)]]) put('INSERT INTO state VALUES (?, ?)', k, x);
put('INSERT INTO known (text, at) VALUES (?, ?)', 'Example: a page stays empty after an update. Restarting Pantheon helps.', now - 3 * DAY);
put('INSERT INTO known (text, at) VALUES (?, ?)', 'Example: a second problem, in one line.', now - DAY);
put('INSERT INTO settings VALUES (?, ?)', 'REPORTS_EACH', '5');
for (const [h, what, old, next] of [[70, 'Signed in to the dashboard'], [70, 'Reports a day, one person: 10 to 5', '10', '5'], [69, 'Known problem added', null, 'Example: a page stays empty after an update. Restarting Pantheon helps.'], [26, 'News post sent: Example post: the ideas forum is open', null, 'Tell us what you miss in Pantheon.']]) put('INSERT INTO changes (at, what, old, new) VALUES (?, ?, ?, ?)', now - h * HOUR, what, old ?? null, next ?? null);
put('INSERT INTO news (once, message_id, channel_id, title, text, at) VALUES (?, ?, ?, ?, ?, ?)', crypto.randomUUID(), idAt(now - 26 * HOUR), bindings.CH_NEWS, 'Example post: the ideas forum is open', '## Tell us what you miss\n- **One idea a post** keeps it easy to answer\n- We mark each one: planned, released or closed', now - 26 * HOUR);
for (const [n, title, covers] of [[0, 'Example: first steps', 'What to do on your first day'], [1, 'Example: when to warn', 'Warnings and their reasons'], [2, 'Example: reports', 'How a report is handled']]) put('INSERT INTO staff_docs (id, kind, title, covers, text, position, level) VALUES (?, ?, ?, ?, ?, ?, ?)', `s${n}`, 'sop', title, covers, '### Example words\n- **First:** look at what was reported\n- **Then:** decide, and write down why', n, n + 1);
put('INSERT INTO staff_docs (id, kind, title, text, choices) VALUES (?, ?, ?, ?, ?)', 't0', 'training', 'Example: spam in general', 'Someone new posts the same link five times.', JSON.stringify([{ label: 'Warn them', right: true, why: 'A first time, and nobody was hurt.' }, { label: 'Ban for good', right: false, why: 'Too hard for a first time.' }]));
for (const [user, kind, ago, claimed, closed] of [[600, 'staff', 95], [601, 'report', 12], [602, 'appeal', 1700, 25], [603, 'report', 3000, 8, 60], [604, 'report', 9000, 14, 240], [600, 'private', 15000, 40, 1500], [601, 'report', 20000, 6, 45], [602, 'appeal', 30000, 70, 2900]])
  put('INSERT INTO tickets (user_id, kind, room, staff_id, at, claimed, closed, closed_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', String(user), kind, '900', claimed ? '503' : null, now - ago * 6e4, claimed ? now - (ago - claimed) * 6e4 : null, closed ? now - (ago - closed) * 6e4 : null, closed ? '503' : null);
put('INSERT INTO ticket_blocks VALUES (?, ?, ?)', '604', '503', now + 5 * DAY);
for (const [w, kind, place, state, days] of [['example phrase', 'advertising', 'both', 'yes', 6], ['another example', 'insult', 'voice', 'open', 1], ...Array.from({ length: 30 }, (_, i) => [`example word ${i + 1}`, 'hate', 'chat', 'yes', 2])]) put('INSERT INTO nominations (word, k, kind, place, state, at) VALUES (?, ?, ?, ?, ?, ?)', w, w, kind, place, state, now - days * DAY);
put('INSERT INTO state VALUES (?, ?)', 'tickets_desk', '1');
put('INSERT INTO state VALUES (?, ?)', 'voice', JSON.stringify({ at: now, here: true, ready: true, rooms: [{ channel: channels[5].id, call: false, people: 4 }] }));
// Harmless stand-ins: the real words are never written into this repository.
put('INSERT INTO state VALUES (?, ?)', 'voice_library', JSON.stringify({ id: '0123456789abcdef', at: now - 36e5, missed: ['Languages other than English (example).', 'New codes that nobody has added yet (example).'], kinds: [
  { kind: 'hate', catches: 'Slurs, and open attacks on a group of people.', how: 'words+ai', after: 'The moderators are told at once, with what was said around it.', missed: ['Mockery and imitated accents (example).'], lists: [{ name: 'Slurs', words: Array.from({ length: 60 }, (_, i) => `example slur ${i + 1}`) }, { name: 'Phrases', words: ['I hate + a group', 'go back to your country'] }] },
  { kind: 'threat', catches: 'Saying that somebody will be hurt or found.', how: 'words+ai', after: 'The moderators are told at once.', missed: [], lists: [{ name: 'Phrases', words: ['example threat', 'another example threat'] }] },
  { kind: 'noise', catches: 'A microphone that is loud for a while.', how: 'sound', after: 'A reminder first, then the staff.', missed: ['One short shout (example).'], lists: [] }] }));
for (const [k, x] of [['key', 'made-up'], ['strictness', '"normal"'], ['own_words', '["example word","another example"]']]) put('INSERT INTO voice_settings VALUES (?, ?)', k, x);
for (const [k, a, d] of [['insult', 6, 2], ['noise', 3, 0], ['repeat', 2, 0], ['threat', 1, 1]]) { count(today - 2, `voice:alert:${k}`, a); count(today - 2, `voice:dismissed:${k}`, d); }
for (let i = 0; i < todo.length; i += 80) await db.batch(todo.slice(i, i + 80));

/** A fresh link, as /dashboard gives it to the owner. */
export async function newLink() {
  const code = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code))).toString('hex');
  await db.prepare("INSERT INTO signins VALUES (?, 'link', ?, ?)").bind(hash, OWNER, Date.now() + 6e5).run();
  return `http://localhost:${PORT}/dashboard/#${code}`;
}
export const stop = () => mf.dispose();
if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`Example numbers, no real server. Open this once, within 10 minutes:\n${await newLink()}`);
