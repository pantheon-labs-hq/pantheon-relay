// The relay's cost per route on made-up data at a realistic size: 1,000 keys with 50 friends each, 30 days of send
// log, 14 days of counts, a day of presence, mail and feed. For each route: D1 rows read and written (from D1's own
// meta) and the time per request in this runtime (local SQLite and Durable Objects included, so an upper bound on
// CPU). Compared with the Workers free plan: 5M rows read and 100k written a day, 10 ms CPU a request.
// Run: npx vitest run -c vitest.perf.config.ts   (prints one JSON table; writes nothing outside the test database)
import { it } from 'vitest';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { E, HOST, T0, H, DAYMS, ready, signCard, sealTo, scopeEnv, authHeader, type Player } from '../test/helpers';
import { route } from '../src/router';
import { scheduled } from '../src/cron';
import { fromHex, b64u, randomBytes, friendCode } from '../src/bytes';
import type { Env } from '../src/env';

const SLOT = (name: string) => b64u(new TextEncoder().encode(name.padEnd(16, '_').slice(0, 16)));
const N = 1000, FRIENDS = 50, SCOPES = 4, SENDLOG_PER_DAY = 55, NOW = T0 + 2 * H;

// ---- counting D1: every statement's rows read and written and SQL time, by route ----
interface Acc { read: number, written: number, sqlMs: number, queries: number, bySql: Map<string, { read: number, written: number, n: number }> }
let acc: Acc = fresh();
function fresh(): Acc { return { read: 0, written: 0, sqlMs: 0, queries: 0, bySql: new Map() }; }
function note(sql: string, meta: { rows_read?: number, rows_written?: number, duration?: number }) {
  acc.read += meta.rows_read || 0; acc.written += meta.rows_written || 0; acc.sqlMs += meta.duration || 0; acc.queries++;
  const k = sql.replace(/\s+/g, ' ').slice(0, 110), s = acc.bySql.get(k) || { read: 0, written: 0, n: 0 };
  s.read += meta.rows_read || 0; s.written += meta.rows_written || 0; s.n++; acc.bySql.set(k, s);
}
type W = { _s: D1PreparedStatement, _sql: string };
function wrapStmt(s: D1PreparedStatement, sql: string): D1PreparedStatement {
  const w = {
    _s: s, _sql: sql,
    bind: (...a: unknown[]) => wrapStmt(s.bind(...a), sql),
    async first(col?: string) { const r = await s.all(); note(sql, r.meta); const row = r.results[0] as Record<string, unknown> | undefined; return row === undefined ? null : col ? row[col] : row; },
    async all() { const r = await s.all(); note(sql, r.meta); return r; },
    async run() { const r = await s.run(); note(sql, r.meta); return r; },
    async raw(o?: unknown) { const r = await s.all(); note(sql, r.meta); return (s as unknown as { raw: (o?: unknown) => Promise<unknown> }).raw(o); }
  };
  return w as unknown as D1PreparedStatement;
}
const DB = E.DB;
const wrapped = {
  prepare: (sql: string) => wrapStmt(DB.prepare(sql), sql),
  async batch(stmts: D1PreparedStatement[]) {
    const raw = stmts.map(x => (x as unknown as W)._s), res = await DB.batch(raw);
    res.forEach((r, i) => note((stmts[i] as unknown as W)._sql, r.meta));
    return res;
  },
  exec: (q: string) => DB.exec(q),
  dump: () => (DB as unknown as { dump: () => Promise<ArrayBuffer> }).dump()
} as unknown as D1Database;
const ENV = { ...E, DB: wrapped } as Env;

async function callW(method: string, path: string, o: { as?: Player, body?: unknown, signed?: boolean, now?: number, headers?: Record<string, string> } = {}) {
  const now = o.now ?? NOW, bodyText = o.body === undefined ? '' : JSON.stringify(o.body);
  const headers: Record<string, string> = { 'content-type': 'application/json', 'cf-connecting-ip': o.as?.ip || '203.0.113.7', ...(o.headers || {}) };
  if (o.as && o.signed) headers['x-pnth-auth'] = await authHeader(o.as.fp, o.as.devs[0], method, path, bodyText, now, HOST);
  else if (o.as?.token) headers.authorization = 'Bearer ' + o.as.token;
  const req = new Request('https://' + HOST + path, { method, headers, body: method === 'GET' ? undefined : bodyText });
  const ctx = createExecutionContext();
  const res = await route(ENV, req, ctx, now);
  await waitOnExecutionContext(ctx);
  return res;
}
const rows: Record<string, unknown>[] = [];
// Runs f `times` times (signing outside the timed part is not possible for device-signed calls: their time counts
// the test's own signing too, about 1 ms) and records the average per call.
async function measure(name: string, times: number, f: (i: number) => Promise<Response | unknown>, expect?: number) {
  acc = fresh();
  let ms = 0, status = 0;
  for (let i = 0; i < times; i++) {
    const t = performance.now();
    const r = await f(i);
    ms += performance.now() - t;
    if (r instanceof Response) { status = r.status; await r.arrayBuffer().catch(() => null); if (expect && r.status !== expect) throw new Error(name + ': ' + r.status); }
  }
  const top = [...acc.bySql.entries()].sort((a, b) => (b[1].read + b[1].written * 20) - (a[1].read + a[1].written * 20)).slice(0, 6)
    .map(([sql, s]) => ({ sql, read: Math.round(s.read / times), written: Math.round(s.written / times) }));
  rows.push({ route: name, status, read: Math.round(acc.read / times), written: +(acc.written / times).toFixed(1), ms: +(ms / times).toFixed(2), sqlMs: +(acc.sqlMs / times).toFixed(2), queries: +(acc.queries / times).toFixed(1), top });
}

// ---- the made-up population, made in SQL (no route is called for it, nothing is counted) ----
async function seed() {
  const run = (sql: string, ...a: unknown[]) => DB.prepare(sql).bind(...a).run();
  const seq = (n: number) => `WITH RECURSIVE c(x) AS (SELECT 0 UNION ALL SELECT x + 1 FROM c WHERE x < ${n - 1})`;
  const fp = (x: string) => `printf('%064x', ${x} + 1000000)`;
  const card = `'{"p":"PNKC1","pad":"' || hex(randomblob(400)) || '"}'`;
  await run(`INSERT INTO keys (fp, code_prefix, rec_pub, box_pub, card, seq, devlist, dl_seq, made, seen, listed) ${seq(N)}
    SELECT ${fp('x')}, substr(${fp('x')}, 50, 15), 'rec' || x, 'box' || x, ${card}, 3, '{"pad":"' || hex(randomblob(150)) || '"}', 1, ?1, ?2, 1 FROM c`, NOW - 60 * DAYMS, NOW - DAYMS);
  await run(`INSERT INTO devices (fp, dev, added) ${seq(N)} SELECT ${fp('x')}, 'dev' || x, ?1 FROM c`, NOW - 60 * DAYMS);
  await run(`INSERT INTO boxes (box_pub, fp) ${seq(N)} SELECT 'box' || x, ${fp('x')} FROM c`);
  await run(`INSERT INTO sessions (tok_hash, fp, dev, made, exp) ${seq(N * 3)} SELECT printf('%064x', x + 5000000), ${fp('x % ' + N)}, 'dev' || (x % ${N}), ?1, ?2 + (x % 24) * 3600000 FROM c`, NOW - DAYMS, NOW - 12 * H);
  await run(`INSERT INTO names (name_key, name, fp, since) ${seq(N)} SELECT 'tenno' || x, 'Tenno' || x, ${fp('x')}, ?1 FROM c`, NOW - 30 * DAYMS);
  // 4 scopes per owner, each read by the owner's 50 friends (the next 50 keys round the ring)
  await run(`INSERT INTO acl (owner, scope, reader) ${seq(N * SCOPES * FRIENDS)}
    SELECT ${fp('(x / ' + (SCOPES * FRIENDS) + ')')}, 's' || (x / ${FRIENDS}), ${fp('((x / ' + (SCOPES * FRIENDS) + ') + 1 + x % ' + FRIENDS + ') % ' + N)} FROM c`);
  // feeds: 8 live slotted envelopes per key (presence, relics, goals, ...) and 4 tombstones
  await run(`INSERT INTO feed (owner, id, scope, epoch, slot, rt, exp, size, body, r2, hash, deleted) ${seq(N * 12)}
    SELECT ${fp('(x / 12)')}, 'f' || x, 's' || ((x / 12) * ${SCOPES} + x % ${SCOPES}), 1, CASE WHEN x % 12 < 8 THEN 'slot' || (x % 12) END, ?1 - (x % 1440) * 60000, ?1 + 90 * 86400000, 1500,
      CASE WHEN x % 12 < 8 THEN '{"pad":"' || hex(randomblob(700)) || '"}' END, NULL, printf('%064x', x + 9000000), CASE WHEN x % 12 < 8 THEN 0 ELSE 1 END FROM c`, NOW);
  // mail waiting: 5 per key, and acks of two thirds of it by the key's one device
  await run(`INSERT INTO mail (to_fp, id, from_fp, rt, exp, size, body, hash) ${seq(N * 5)}
    SELECT ${fp('(x / 5)')}, 'm' || x, ${fp('((x / 5) + 1 + x % 50) % ' + N)}, ?1 - (x % 600) * 60000, ?1 + 29 * 86400000, 900, '{"pad":"' || hex(randomblob(400)) || '"}', printf('%064x', x + 7000000) FROM c`, NOW);
  await run(`INSERT INTO mail_ack (to_fp, id, dev) SELECT to_fp, id, 'dev' || (CAST(substr(id, 2) AS INTEGER) / 5) FROM mail WHERE CAST(substr(id, 2) AS INTEGER) % 3 > 0`);
  // the send log: 30 days of 55 envelopes a key a day (mail and feed)
  for (let d = 0; d < 30; d++) {   // a day at a time (one statement of 1.65M rows is too long for local D1)
    await run(`INSERT INTO sendlog (env_hash, fp, dev, sess, rt, keep_until) ${seq(N * SENDLOG_PER_DAY)}
      SELECT printf('%064x', x + 20000000 + ?2 * ${N * SENDLOG_PER_DAY}), ${fp('x % ' + N)}, 'dev' || (x % ${N}), 'sess', ?1 - ?2 * 86400000, ?1 + (30 - ?2) * 86400000 FROM c`, NOW, d);
  }
  // counts: 14 days of 6 limits per key, and this week's names
  await run(`INSERT INTO counts (day, who, what, n, bytes) ${seq(N * 6 * 14)}
    SELECT date(?1 / 1000 - (x / ${N * 6}) * 86400, 'unixepoch'), ${fp('x % ' + N)}, CASE (x / ${N}) % 6 WHEN 0 THEN 'send' WHEN 1 THEN 'publish' WHEN 2 THEN 'session' WHEN 3 THEN 'req' WHEN 4 THEN 'card_get' ELSE 'name_get' END, 5, 9000 FROM c`, NOW);
  await run(`INSERT INTO klog (n, prev, kind, entry, rt, hash) ${seq(N * 3)} SELECT x + 1, printf('%064x', x), 'card', '{"f":"' || printf('%064x', x) || '"}', ?1 - (${N * 3} - x) * 60000, printf('%064x', x + 1) FROM c`, NOW);
  await run(`INSERT INTO heads (n, hash, sig, rt) ${seq(500)} SELECT (x + 1) * 6, printf('%064x', (x + 1) * 6), 'sig', ?1 - (500 - x) * 600000 FROM c`, NOW);
  await run(`INSERT OR IGNORE INTO refuse (owner, fp) ${seq(N * 2)} SELECT ${fp('x % ' + N)}, ${fp('(x * 7 + 3) % ' + N)} FROM c`);
  await run(`INSERT INTO reports (target, by_fp, reason, lane, note, t, state, weight, ip_day) ${seq(200)} SELECT ${fp('x * 5')}, ${fp('x * 5 + 1')}, 'spam', 'normal', '', ?1, 'open', 1, 'ip' || x FROM c`, NOW);
  await run(`INSERT INTO usage (day, requests) ${seq(90)} SELECT date(?1 / 1000 - x * 86400, 'unixepoch'), 20000 FROM c`, NOW);
  await run(`INSERT INTO link (id, owner, msgs, exp) ${seq(50)} SELECT 'link' || x, ${fp('x')}, '[]', ?1 + 600000 FROM c`, NOW);
}

it('measures each route on 1,000 keys with 50 friends each', async () => {
  await seed();
  const counts: Record<string, number> = {};
  for (const t of ['keys', 'acl', 'feed', 'mail', 'mail_ack', 'sendlog', 'counts', 'sessions', 'klog']) counts[t] = (await DB.prepare('SELECT COUNT(*) AS n FROM ' + t).first<{ n: number }>())!.n;

  // real players (signed in through the routes): P[0] measures; P[1..7] are its friends on the relay
  const P: Player[] = [];
  for (let i = 0; i < 9; i++) P.push(await ready('Made-up ' + i, NOW - 30 * DAYMS));
  for (const p of P) await callW('POST', '/v1/session', { as: p, signed: true, body: {} }).then(async r => { p.token = ((await r.json()) as { token: string }).token; });
  const friendsOf0 = P.slice(1, 8).map(p => p.fp).concat(Array.from({ length: FRIENDS - 7 }, (_, i) => (1000000 + i).toString(16).padStart(64, '0')));
  const scope = b64u(randomBytes(16));

  await measure('GET /v1/info', 20, () => callW('GET', '/v1/info'), 200);
  await measure('POST /v1/session (device-signed)', 5, () => callW('POST', '/v1/session', { as: P[8], signed: true, body: {} }), 200);
  let seqN = 1;
  await measure('POST /v1/card (a new card)', 3, async () => { seqN++; const card = await signCard({ rec: P[8].rec, box: P[8].box, name: P[8].name }, P[8].dl, P[8].devs[0], seqN, NOW); return callW('POST', '/v1/card', { as: P[8], signed: true, body: { card } }); });
  const code = friendCode(fromHex(P[1].fp)!);
  await measure('GET /v1/card/:code', 10, () => callW('GET', '/v1/card/' + encodeURIComponent(code), { as: P[0] }), 200);
  await measure('GET /v1/name?q=', 10, () => callW('GET', '/v1/name?q=Tenno5', { as: P[0] }), 200);
  await measure('POST /v1/acl (a new scope, 50 readers)', 1, () => callW('POST', '/v1/acl', { as: P[0], body: { scopes: [{ scope, readers: friendsOf0 }] } }), 200);
  await measure('POST /v1/acl (the same list again)', 3, () => callW('POST', '/v1/acl', { as: P[0], body: { scopes: [{ scope, readers: friendsOf0 }] } }), 200);
  await measure('POST /v1/acl (one reader added)', 1, () => callW('POST', '/v1/acl', { as: P[0], body: { scopes: [{ scope, readers: [...friendsOf0, P[8].fp] }] } }), 200);
  await measure('POST /v1/publish (presence: replaces its slot)', 20, () => callW('POST', '/v1/publish', { as: P[0], body: { envs: [{ env: { ...scopeEnv(P[0], scope, SLOT('presence'), 512, NOW), exp: NOW + 15 * 60000 } }] } }), 200);
  await measure('POST /v1/publish (8 parts, new slots)', 3, (i) => callW('POST', '/v1/publish', { as: P[0], body: { envs: Array.from({ length: 8 }, (_, k) => ({ env: scopeEnv(P[0], scope, SLOT('part' + i + '_' + k), 2048, NOW) })) } }), 200);
  // A 304 alone: the tag is fetched first, outside the measurement.
  const feedTag = await (async () => { const r = await callW('GET', '/v1/feed/' + P[0].fp, { as: P[1] }); await r.arrayBuffer(); return r.headers.get('etag') || ''; })();
  await measure('GET /v1/feed/:fp (304)', 20, () => callW('GET', '/v1/feed/' + P[0].fp, { as: P[1], headers: { 'if-none-match': feedTag } }), 304);
  // (Cut H) One request for all 50 friends' feeds and the inbox.
  const feedsTags = await (async () => {
    const r = await callW('POST', '/v1/feeds', { as: P[1], body: { have: Object.fromEntries([P[0].fp, ...friendsOf0.slice(0, 49)].map(f => [f, ''])), inbox: '' } });
    const o = await r.json() as { feeds: Record<string, { etag: string }>, inbox: { etag: string } };
    return { have: Object.fromEntries(Object.entries(o.feeds).map(([k, v]) => [k, v.etag])), inbox: o.inbox.etag };
  })();
  await measure('POST /v1/feeds (50 friends, none changed)', 10, () => callW('POST', '/v1/feeds', { as: P[1], body: feedsTags }), 200);
  await measure('POST /v1/feeds (50 friends, 1 changed)', 1, async () => {
    await callW('POST', '/v1/publish', { as: P[0], body: { envs: [{ env: { ...scopeEnv(P[0], scope, SLOT('presence'), 512, NOW), exp: NOW + 15 * 60000 } }] } });
    acc = fresh();   // the publish is not part of this
    return callW('POST', '/v1/feeds', { as: P[1], body: feedsTags });
  }, 200);
  await measure('GET /v1/feed/:fp (whole, a friend)', 10, () => callW('GET', '/v1/feed/' + P[0].fp, { as: P[1] }), 200);
  await measure('GET /v1/feed/:fp?after= (one new)', 10, async () => {
    await callW('POST', '/v1/publish', { as: P[0], body: { envs: [{ env: { ...scopeEnv(P[0], scope, SLOT('presence'), 512, NOW), exp: NOW + 15 * 60000 } }] } });
    return callW('GET', '/v1/feed/' + P[0].fp + '?after=' + (NOW - 1) + '.', { as: P[1] });
  });
  await measure('POST /v1/send (1 envelope)', 20, () => callW('POST', '/v1/send', { as: P[0], body: { envs: [{ env: sealTo(P[0], P[1].box, 512, NOW) }] } }), 200);
  await measure('POST /v1/send (7 envelopes, 7 friends)', 5, () => callW('POST', '/v1/send', { as: P[0], body: { envs: P.slice(1, 8).map(p => ({ env: sealTo(P[0], p.box, 512, NOW) })) } }), 200);
  const inboxTag = await (async () => { const r = await callW('GET', '/v1/inbox', { as: P[2] }); await r.arrayBuffer(); return r.headers.get('etag') || ''; })();
  await measure('GET /v1/inbox (304)', 20, () => callW('GET', '/v1/inbox', { as: P[2], headers: { 'if-none-match': inboxTag } }), 304);
  await measure('GET /v1/inbox (with mail)', 10, () => callW('GET', '/v1/inbox', { as: P[1] }), 200);
  const inbox = (await (await callW('GET', '/v1/inbox', { as: P[1] })).json()) as { items: { id: string }[] };
  const ids = inbox.items.map(x => x.id);
  await measure('POST /v1/ack (5 ids, one device)', Math.floor(ids.length / 5), (i) => callW('POST', '/v1/ack', { as: P[1], body: { ids: ids.slice(i * 5, i * 5 + 5) } }), 200);
  await measure('POST /v1/refuse (one key)', 5, (i) => callW('POST', '/v1/refuse', { as: P[0], body: { add: [(2000000 + i).toString(16).padStart(64, '0')] } }), 200);
  const sent = (await (await callW('POST', '/v1/send', { as: P[3], body: { envs: [{ env: sealTo(P[3], P[0].box, 512, NOW) }] } })).json()) as { results: { hash: string }[] };
  await measure('POST /v1/report', 1, () => callW('POST', '/v1/report', { as: P[0], body: { target: P[3].fp, reason: 'spam', note: 'made up', hash: sent.results[0].hash } }));
  await measure('GET /v1/log/head', 10, () => callW('GET', '/v1/log/head'), 200);
  await measure('GET /v1/log?after=', 5, () => callW('GET', '/v1/log?after=2500'), 200);
  await measure('GET /v1/me', 10, () => callW('GET', '/v1/me', { as: P[0] }), 200);
  await measure('POST /v1/name (list)', 1, () => callW('POST', '/v1/name', { as: P[5], signed: true, body: { list: true } }));
  await measure('GET /v1/export', 1, () => callW('GET', '/v1/export', { as: P[6] }), 200);
  await measure('POST /v1/forget', 1, () => callW('POST', '/v1/forget', { as: P[7], signed: true, body: {} }), 200);
  await measure('cron: every 10 minutes (sign the log head)', 1, () => scheduled(ENV, NOW + 5 * 60000 + 600000 * 7, '*/10 * * * *'));
  await measure('cron: on the hour (sign + expire)', 1, () => scheduled(ENV, Date.UTC(2026, 11, 21, 5, 0, 0), '*/10 * * * *'));
  await measure('cron: once a day, 03:00 UTC (+ tidying)', 1, () => scheduled(ENV, Date.UTC(2026, 11, 22, 3, 0, 0), '*/10 * * * *'));
  console.log('PERF ' + JSON.stringify({ population: counts, routes: rows }));
});
