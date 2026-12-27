// Feeds: scope envelopes a player publishes (a slot replaces the older one), who may read each scope (the ACL),
// a friend's feed with cursors and 304s, deleting, and large bodies from R2 by their hash.
import { DAY } from '../env';
import { isB64u } from '../bytes';
import { sha256Hex } from '../crypto';
import { checkEnvelope } from '../format';
import { fail, json } from '../http';
import { getLimits, take } from '../limits';
import { FEED_MS, getKey, INLINE_MAX, isNewKey, PAGE, putBody, r2Key, readCursor, standingOf } from '../store';
import { sessionAuth } from '../auth';
import { hubFor, notifyAll, versionsOf } from '../hub';
import type { Parts } from '../posts/browsers';
import type { Ctx } from '../router';

const MAX_PER_CALL = 50;
// (Cost pass, 2026-12-20, the lead's call) A slotted envelope that lapses within this of its publishing is a status,
// as presence is (a slot, 15 minutes, made by Pantheon from the game, nothing typed): it gets no send-log entry, which
// was 3 of its 8 rows written. Anything typed (squad posts, help lines) lasts an hour or more and keeps its entry. While
// such a status is in the feed, a report naming its hash is still recorded, from the feed row (POST /v1/report).
export const STATUS_MS = 20 * 60000;

async function tellReaders(c: Ctx, owner: string, scopes: string[]) {
  await hubFor(c.env, owner).bumpVersion('f:' + owner);
  if (!scopes.length) return;
  const marks = scopes.map((_, i) => '?' + (i + 2)).join(',');
  const readers = (await c.env.DB.prepare('SELECT reader, scope FROM acl WHERE owner = ?1 AND scope IN (' + marks + ')').bind(owner, ...scopes).all<{ reader: string, scope: string }>()).results;
  const by = new Map<string, string[]>(), note = { t: 'feed' as const, from: owner };
  for (const r of readers) by.set(r.reader, (by.get(r.reader) || []).concat(r.scope));
  if (by.size) await notifyAll(c.env, [...[...by].map(([fp, s]) => ({ fp, note, scopes: s })), { fp: owner, note, scopes, own: true }]);
}

// POST /v1/publish { envs: [ { env } ] }
export async function postPublish(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  const o = c.json();
  if (!Array.isArray(o.envs) || !o.envs.length || o.envs.length > MAX_PER_CALL) fail(400, 'bad_request', 'Send 1 to 50 envelopes in "envs".');
  const key = await getKey(c.env, caller.fp);
  if (!key) fail(404, 'not_found', 'This identity is not on the relay.');
  if (standingOf(key!, c.now) === 'banned') fail(403, 'banned', 'This key is banned from publishing.');
  const limits = await getLimits(c.env, c.now);
  const share = isNewKey(key!, c.now, limits.new_key_days) ? limits.new_key_share : 1;
  const envs = [];
  for (const it of o.envs as { env: unknown }[]) {
    const r = checkEnvelope(it && it.env, c.now);
    if (!r.ok) fail(400, 'bad_envelope', 'An envelope is not in the right shape: ' + r.error + '.');
    if (r.env.cls !== 'scope') fail(400, 'bad_envelope', 'Feeds take scope envelopes only (open posts wait for step 5).');
    if (r.env.from !== key!.rec_pub) fail(400, 'bad_envelope', 'An envelope names another sender than this session\'s identity.');
    envs.push(r);
  }
  const bytes = envs.reduce((n, r) => n + r.text.length, 0);
  await take(c.env, c.now, caller.fp, 'publish', Math.floor(limits.publish * share), envs.length, bytes, Math.floor(limits.publish_bytes * share));
  const db = c.env.DB, stmts: D1PreparedStatement[] = [], results = [], scopes = new Set<string>();
  // (Security review, 2026-12-25) Large bodies stay in storage up to 180 days: a key's feed holds at most
  // feed_store_bytes of them in all, not 50 MB more each day. A slot's older envelope is replaced, so it does not count.
  const large = envs.filter(r => r.text.length > INLINE_MAX);
  if (large.length) {
    const slots = [...new Set(large.map(r => r.env.slot).filter(Boolean))];
    const held = (await db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM feed WHERE owner = ? AND r2 IS NOT NULL' + (slots.length ? ' AND (slot IS NULL OR slot NOT IN (' + slots.map(() => '?').join(',') + '))' : ''))
      .bind(caller.fp, ...slots).first<{ n: number }>())!.n;
    if (held + large.reduce((n, r) => n + r.text.length, 0) > limits.feed_store_bytes)
      fail(400, 'limit', 'This identity\'s shared parts take up all the room the relay gives one player. Delete some first.', { what: 'feed_store', max: limits.feed_store_bytes });
  }
  // Two envelopes for one slot in one call: the later one is the slot's. (Before, both were written as if the other were
  // not there: with no row yet the older one stayed, else the older one's large body was left in storage for good.)
  const lastOf = new Map<string, unknown>();
  for (const r of envs) if (r.env.slot) lastOf.set(r.env.slot, r);
  // The slots this feed holds already, read once. An envelope for one of them takes no new row; the others count against
  // feed_rows. A status that only replaces its slot is not counted at all.
  const inSlot = new Map<string, { id: string, r2: string | null }>();
  if (lastOf.size) {
    const rows = (await db.prepare('SELECT slot, id, r2 FROM feed WHERE owner = ? AND slot IN (' + [...lastOf].map(() => '?').join(',') + ')')
      .bind(caller.fp, ...lastOf.keys()).all<{ slot: string, id: string, r2: string | null }>()).results;
    for (const r of rows) inSlot.set(r.slot, r);
  }
  const more = envs.filter(r => !r.env.slot).length + lastOf.size - inSlot.size;
  if (more && (await db.prepare('SELECT COUNT(*) AS n FROM feed WHERE owner = ? AND deleted = 0').bind(caller.fp).first<{ n: number }>())!.n + more > limits.feed_rows)
    fail(400, 'limit', 'This identity shares as many parts as the relay keeps for one player. Delete some first.', { what: 'feed_rows', max: limits.feed_rows });
  const written: { at: number, r2: string | null, old: string | null }[] = [];
  for (const r of envs) {
    const e = r.env, hash = await sha256Hex(r.text);
    if (e.slot && lastOf.get(e.slot) !== r) { results.push({ id: e.id, ok: true, rt: c.now, hash }); continue; }
    const { body, r2 } = await putBody(c.env, r.text, hash);
    const exp = Math.min(e.exp > 0 ? e.exp : Infinity, c.now + FEED_MS);
    let replaced = false;
    const row = { at: stmts.length, r2, old: null as string | null };
    written.push(row);
    if (e.slot) {
      const old = inSlot.get(e.slot);
      if (old && old.id !== e.id) {
        row.old = old.r2;
        // (Cost pass, 2026-12-20) The slot's row is rewritten in place: presence replaces its slot every few minutes,
        // and a delete and an insert wrote 6 rows (the row and its 4 indexes) where an update writes fewer.
        stmts.push(db.prepare('UPDATE OR IGNORE feed SET id = ?3, scope = ?4, epoch = ?5, rt = ?6, exp = ?7, size = ?8, body = ?9, r2 = ?10, hash = ?11, deleted = 0 WHERE owner = ?1 AND slot = ?2')
          .bind(caller.fp, e.slot, e.id, e.to, e.ep, c.now, exp, r.text.length, body, r2, hash));
        replaced = true;
      }
    }
    if (!replaced) stmts.push(db.prepare('INSERT OR IGNORE INTO feed (owner, id, scope, epoch, slot, rt, exp, size, body, r2, hash, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)')
      .bind(caller.fp, e.id, e.to, e.ep, e.slot || null, c.now, exp, r.text.length, body, r2, hash));
    if (!(e.slot && e.exp > 0 && e.exp - c.now <= STATUS_MS)) {
      stmts.push(db.prepare('INSERT OR IGNORE INTO sendlog (env_hash, fp, dev, sess, rt, keep_until) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(hash, caller.fp, caller.dev, caller.tok.slice(0, 32), c.now, c.now + 30 * DAY));
    }
    scopes.add(e.to);
    results.push({ id: e.id, ok: true, rt: c.now, hash });
  }
  const done = await db.batch(stmts);
  // What no row holds any more goes from storage: the body a slot held before, or (an id used before: no row written) the
  // body just stored, which nothing would ever expire.
  const oldR2: string[] = [];
  for (const w of written) {
    const spare = done[w.at].meta.changes ? w.old : w.r2;
    if (spare && !(await db.prepare('SELECT 1 FROM feed WHERE owner = ? AND r2 = ?').bind(caller.fp, spare).first())) oldR2.push(spare);
  }
  if (oldR2.length) await c.env.BLOBS.delete(oldR2);
  await tellReaders(c, caller.fp, [...scopes]);
  return json({ results });
}

// POST /v1/acl { scopes: [ { scope, readers: [fp] } ] }: each scope's whole reader list (replaced).
// (Cost pass, 2026-12-20) Pantheon sends every list with each share (every 6 hours, and when a reader is added), almost
// always unchanged. Deleting and adding every row wrote about 180 rows for a list of 50; now only readers added or
// taken away are written, and only the readers of a changed list are told.
export async function postAcl(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  const o = c.json();
  const list = Array.isArray(o.scopes) ? o.scopes as { scope: unknown, readers: unknown }[] : [];
  if (!list.length || list.length > 32) fail(400, 'bad_request', 'Send 1 to 32 scopes in "scopes".');
  const limits = await getLimits(c.env, c.now), max = limits.max_friends;
  const db = c.env.DB, stmts: D1PreparedStatement[] = [], changed: string[] = [], wanted = new Map<string, string[]>();
  for (const s of list) {
    if (!isB64u(s.scope, 16) || !Array.isArray(s.readers)) fail(400, 'bad_request', 'Each scope needs a 16-byte "scope" id and a "readers" list.');
    const readers = [...new Set((s.readers as unknown[]).filter(x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)) as string[])];
    if (readers.length > max) fail(400, 'limit', 'A scope has at most ' + max + ' readers.', { max });
    wanted.set(s.scope as string, readers);   // a scope named twice: the last list counts, as before
  }
  await take(c.env, c.now, caller.fp, 'acl', limits.acl);
  let rows = 0;
  for (const [scope, readers] of wanted) {
    const had = new Set((await db.prepare('SELECT reader FROM acl WHERE owner = ? AND scope = ?').bind(caller.fp, scope).all<{ reader: string }>()).results.map(r => r.reader));
    const want = new Set(readers), gone = [...had].filter(r => !want.has(r)), added = readers.filter(r => !had.has(r));
    for (let i = 0; i < gone.length; i += 90) {
      const chunk = gone.slice(i, i + 90);
      stmts.push(db.prepare('DELETE FROM acl WHERE owner = ? AND scope = ? AND reader IN (' + chunk.map(() => '?').join(',') + ')').bind(caller.fp, scope, ...chunk));
    }
    for (const r of added) stmts.push(db.prepare('INSERT OR IGNORE INTO acl (owner, scope, reader) VALUES (?, ?, ?)').bind(caller.fp, scope, r));
    if (gone.length || added.length) { changed.push(scope); rows += gone.length + added.length; }
  }
  if (rows) await take(c.env, c.now, caller.fp, 'acl_rows', limits.acl_rows, rows);
  if (stmts.length) await db.batch(stmts);
  if (changed.length) await tellReaders(c, caller.fp, changed);
  return json({ ok: true });
}

// GET /v1/feed/:fp?after=  : only the scopes whose ACL names the caller (all of them for the owner).
export async function getFeed(c: Ctx, owner: string) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  const ver = await hubFor(c.env, owner).version('f:' + owner);
  let etag = '"f' + ver + '"';
  const after = c.url.searchParams.get('after'), held = after ? null : c.req.headers.get('if-none-match');
  if (held === etag && ver) return new Response(null, { status: 304, headers: { etag } });
  const scopes = caller.fp === owner ? null : (await scopesFor(c, caller.fp, [owner])).get(owner) || [];
  if (scopes && !scopes.length) etag = NOTHING;
  if (held === etag) return new Response(null, { status: 304, headers: { etag } });
  return json({ owner, ...(await readFeed(c, owner, scopes, readCursor(after))) }, 200, { etag });
}

// (Security review, 2026-12-25) A reader whom no scope of a feed names gets this fixed tag, whatever the feed does. Before,
// anyone signed in (someone blocked, too) could ask for a player's feed, get no items, and still see its tag change each
// time that player published, which is to say when they were playing.
const NOTHING = '"f0"';
// Which scopes of each owner name this reader: { owner: [scope] }, owners who share nothing with them left out.
async function scopesFor(c: Ctx, reader: string, owners: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (let i = 0; i < owners.length; i += 90) {
    const chunk = owners.slice(i, i + 90);
    const rows = (await c.env.DB.prepare('SELECT owner, scope FROM acl WHERE reader = ? AND owner IN (' + chunk.map(() => '?').join(',') + ')')
      .bind(reader, ...chunk).all<{ owner: string, scope: string }>()).results;
    for (const r of rows) { const had = out.get(r.owner); if (had) had.push(r.scope); else out.set(r.owner, [r.scope]); }
  }
  return out;
}

// POST /v1/feeds { have: { <owner fp>: <etag or ""> }, inbox?: <etag or ""> }: which of these feeds changed, in one
// request. (Cost pass, 2026-12-20) Pantheon read each friend's feed on every check: with 50 friends that was 50 Worker
// requests and 50 Durable Object requests a check even when nothing had changed (each a 304), so the free plan's
// 100,000 requests a day held a few dozen players. Now a check is one request of each: the tags all come from the
// hub in one call, and each changed feed's first page comes back here (up to MAX_FEEDS_FILLED of them; the others say
// "more" and come in the next call or by GET /v1/feed). The inbox's tag is told too, so one call says whether anything
// is new. Unchanged feeds read nothing from D1.
const MAX_FEEDS_ASKED = 200, MAX_FEEDS_FILLED = 20;
export async function postFeeds(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now), o = c.json(), out: Record<string, unknown> = {};
  out.feeds = await feedsFor(c, caller.fp, o.have, typeof o.inbox === 'string' ? tag => { out.inbox = { etag: tag, unchanged: o.inbox === tag }; } : undefined);
  return json(out);
}
// inbox: told the inbox's tag.
async function feedsFor(c: Ctx, reader: string, asked: unknown, inbox?: (tag: string) => void): Promise<Record<string, unknown>> {
  const have = asked && typeof asked === 'object' && !Array.isArray(asked) ? asked as Record<string, unknown> : null;
  const owners = have ? Object.keys(have).filter(fp => /^[0-9a-f]{64}$/.test(fp)) : [];
  if (!have || owners.length !== Object.keys(have).length || owners.length > MAX_FEEDS_ASKED) fail(400, 'bad_request', 'Send "have": { owner fingerprint: the etag held, or "" } for 1 to ' + MAX_FEEDS_ASKED + ' feeds.');
  const keys = owners.map(fp => ({ fp, k: 'f:' + fp }));
  if (inbox) keys.push({ fp: reader, k: 'm:' + reader });
  const vers = await versionsOf(c.env, keys);
  const feeds: Record<string, unknown> = {};
  let filled = 0;
  const tagOf = (owner: string) => '"f' + (vers.get('f:' + owner) || 0) + '"';
  // Who shares what with this reader, asked once for the feeds whose held tag is not the newest (none: nothing is read).
  const scopes = await scopesFor(c, reader, owners.filter(o => o !== reader && (have[o] !== tagOf(o) || have[o] === NOTHING)));
  for (const owner of owners) {
    let etag = tagOf(owner);
    if (have[owner] === etag && etag !== NOTHING) { feeds[owner] = { etag, unchanged: true }; continue; }
    const mine = owner === reader ? null : scopes.get(owner) || [];
    if (mine && !mine.length) etag = NOTHING;
    if (have[owner] === etag) { feeds[owner] = { etag, unchanged: true }; continue; }
    if (mine && !mine.length) { feeds[owner] = { etag, items: [], next: null }; continue; }
    if (filled >= MAX_FEEDS_FILLED) { feeds[owner] = { more: true }; continue; }
    filled++;
    feeds[owner] = { etag, ...(await readFeed(c, owner, mine, readCursor(null))) };
  }
  if (inbox) inbox('"m' + (vers.get('m:' + reader) || 0) + '"');
  return feeds;
}

// ---- for a browser on the posts page (src/posts) ----
// parts: which parts of whose feeds the player's Pantheon lets it have. What it gets is in both: that list, and what the
// player may read now. The other parts of a feed, and that they changed, are not told.
async function partsOf(c: Ctx, reader: string, parts: Parts, owners: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>(), others = owners.filter(o => o !== reader && Object.hasOwn(parts, o)), open = await scopesFor(c, reader, others);
  for (const o of others) out.set(o, (open.get(o) || []).filter(s => parts[o].includes(s)));
  if (owners.includes(reader) && Object.hasOwn(parts, reader)) out.set(reader, parts[reader]);
  return out;
}
const isFp = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
// { have: { fp: the tag held, or "" } }, as POST /v1/feeds. The tag is made from the page itself.
export async function postsFeeds(c: Ctx, reader: string, parts: Parts, asked: unknown): Promise<Record<string, unknown>> {
  const have = asked && typeof asked === 'object' && !Array.isArray(asked) ? asked as Record<string, unknown> : {}, owners = Object.keys(have);
  if (!owners.length || owners.length > MAX_FEEDS_ASKED || !owners.every(isFp)) fail(400, 'bad_request', 'Send "have": { a fingerprint: the tag held, or "" }, for 1 to ' + MAX_FEEDS_ASKED + ' feeds.');
  const may = await partsOf(c, reader, parts, owners.slice(0, MAX_FEEDS_FILLED)), feeds: Record<string, unknown> = {};
  for (const [n, o] of owners.entries()) {
    if (n >= MAX_FEEDS_FILLED) { feeds[o] = { more: true }; continue; }
    const page = await readFeed(c, o, may.get(o) || [], readCursor(null));
    const etag = (await sha256Hex(JSON.stringify([page.items.map(i => [i.id, i.rt]), page.next]))).slice(0, 32);
    feeds[o] = have[o] === etag ? { etag, unchanged: true } : { etag, ...page };
  }
  return feeds;
}
export async function feedAfter(c: Ctx, reader: string, parts: Parts, owner: unknown, after: unknown) {
  if (!isFp(owner) || typeof after !== 'string') fail(400, 'bad_request', 'Name the feed in "of" and where to go on in "after".');
  return readFeed(c, owner as string, (await partsOf(c, reader, parts, [owner as string])).get(owner as string) || [], readCursor(after as string));
}
// A part over 4 KB, of one feed. Never from mail.
export async function feedBlob(c: Ctx, reader: string, parts: Parts, owner: unknown, hash: unknown) {
  if (!isFp(owner) || !isFp(hash)) fail(400, 'bad_request', 'Name the feed in "of" and the part in "hash".');
  const may = (await partsOf(c, reader, parts, [owner as string])).get(owner as string) || [];
  const r = may.length ? await c.env.DB.prepare('SELECT scope FROM feed WHERE owner = ? AND hash = ? AND deleted = 0 AND exp > ?').bind(owner, hash, c.now).first<{ scope: string }>() : null;
  const obj = r && may.includes(r.scope) ? await c.env.BLOBS.get(r2Key(hash as string)) : null;
  if (!obj) fail(404, 'not_found', 'No such part for you.');
  return new Response(obj!.body, { headers: { 'content-type': 'application/json' } });
}

// One page of a feed: only the scopes given (those whose ACL names the reader, scopesFor); null for the owner, all of them.
async function readFeed(c: Ctx, owner: string, scopes: string[] | null, cur: { rt: number, id: string }) {
  // (Cost pass, 2026-12-20) The scopes this reader may see are read once (acl_reader), and the cursor is one range on
  // feed_owner ((rt, id) after the cursor): a whole feed of 12 parts read 75 rows, now about 16, and "after" reads
  // only what is new.
  if (scopes && !scopes.length) return { items: [], next: null };
  const marks = scopes ? scopes.map((_, i) => '?' + (i + 6)).join(',') : '';
  const rows = (await c.env.DB.prepare(
    'SELECT id, scope, epoch, slot, rt, size, body, hash, r2, deleted FROM feed f WHERE owner = ?1 AND (rt, id) > (?2, ?3) AND exp > ?4 ' +
    (scopes ? 'AND scope IN (' + marks + ') ' : '') + 'ORDER BY rt, id LIMIT ?5'
  ).bind(owner, cur.rt, cur.id, c.now, PAGE + 1, ...(scopes || [])).all<{ id: string, scope: string, epoch: number, slot: string | null, rt: number, size: number,
    body: string | null, hash: string, r2: string | null, deleted: number }>()).results;
  const page = rows.slice(0, PAGE);
  const items = page.map(r => r.deleted ? { id: r.id, rt: r.rt, deleted: true }
    : { id: r.id, rt: r.rt, scope: r.scope, ep: r.epoch, slot: r.slot, size: r.size, hash: r.hash, ...(r.body ? { env: JSON.parse(r.body) } : { blob: r.hash }) });   // (moderation) hash: as the inbox
  const last = page[page.length - 1];
  return { items, next: rows.length > PAGE && last ? last.rt + '.' + last.id : null };
}

// POST /v1/delete { ids }: my own feed envelopes; a tombstone is kept 30 days so readers drop them too.
export async function postDelete(c: Ctx) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  const o = c.json();
  const ids = Array.isArray(o.ids) ? (o.ids as unknown[]).filter(x => isB64u(x, 16)) as string[] : [];
  if (!ids.length || ids.length > 200) fail(400, 'bad_request', 'Send 1 to 200 ids in "ids".');
  const db = c.env.DB, r2: string[] = [], scopes = new Set<string>();
  let n = 0;
  for (const id of ids) {
    const row = await db.prepare('SELECT scope, r2 FROM feed WHERE owner = ? AND id = ? AND deleted = 0').bind(caller.fp, id).first<{ scope: string, r2: string | null }>();
    if (!row) continue;
    await db.prepare('UPDATE feed SET deleted = 1, body = NULL, r2 = NULL, slot = NULL, rt = ?3, exp = ?4 WHERE owner = ?1 AND id = ?2')
      .bind(caller.fp, id, c.now, c.now + 30 * DAY).run();
    scopes.add(row.scope); n++;
    if (row.r2) r2.push(row.r2);
  }
  if (r2.length) await c.env.BLOBS.delete(r2);
  await tellReaders(c, caller.fp, [...scopes]);
  return json({ deleted: n });
}

// GET /v1/blob/:hash : a large body, for a caller it was sent to or who may read its feed.
export async function getBlob(c: Ctx, hash: string) {
  const caller = await sessionAuth(c.env, c.req, c.now);
  const etag = '"' + hash + '"';
  const ok = await c.env.DB.prepare(
    'SELECT 1 AS ok FROM mail WHERE to_fp = ?1 AND hash = ?2 UNION ALL ' +
    'SELECT 1 FROM feed f WHERE f.hash = ?2 AND f.deleted = 0 AND (f.owner = ?1 OR f.scope IN (SELECT scope FROM acl a WHERE a.owner = f.owner AND a.reader = ?1)) LIMIT 1'
  ).bind(caller.fp, hash).first();
  if (!ok) fail(404, 'not_found', 'No such body for you.');
  const headers = { etag, 'cache-control': 'private, max-age=31536000, immutable' };
  if (c.req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  const obj = await c.env.BLOBS.get('b/' + hash.slice(0, 2) + '/' + hash);
  if (!obj) fail(404, 'not_found', 'The body has expired.');
  return new Response(obj!.body, { headers: { ...headers, 'content-type': 'application/json' } });
}
