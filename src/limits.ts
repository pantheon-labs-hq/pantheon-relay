// Limits per key per day (in the counts table), the admin's overrides (settings), the relay's own request count
// (usage) and the load figure every answer carries.
import type { Env } from './env';
import { DAY } from './env';
import { fail } from './http';
import { hmacHex, ipNet, ipSalt } from './iphash';

export const DEFAULT_LIMITS = {
  session: 20, devices: 5, link: 5, card: 10, name_week: 2, card_get: 300, name_get: 60,
  send: 300, send_bytes: 20 * 1024 * 1024, req: 20, req_new: 3, publish: 500, publish_bytes: 50 * 1024 * 1024,
  report: 20, export: 1, refuse_max: 1000, new_identities_per_ip: 5, link_get_per_ip: 60,
  // (Security review, 2026-12-25) The calls that write many rows, so one key cannot use up the day's D1 writes for
  // everyone. Pantheon sends its reader lists every 6 hours and when a list changes.
  // feed_rows: parts one feed holds at a time (a slot's new version takes the place of the old one).
  acl: 200, acl_rows: 6000, refuse: 3000, feed_store_bytes: 200 * 1024 * 1024, feed_rows: 2000,
  // The posts page: browsers a player may have signed in, links made and sealed boxes sent a day (src/posts).
  browsers: 5, browser: 20, browser_box: 200,
  // Public posts: written a day, kept at a time, and pages of 25 read and players hidden a day (src/routes/public.ts).
  public_day: 5, public_kept: 20, public_read: 300, public_hide: 100,
  // Map tiles: uploads from one network a day, from everyone a day (0 turns them off), and PCs kept for each tileset.
  tiles_net: 20, tiles_day: 5000, tiles_set: 200,
  // Error reports: from one network a day, kinds not seen before from one network a day, errors from everyone a day (0 turns them off), and kinds kept in all.
  errors_net: 20, errors_new: 40, errors_day: 5000, errors_kinds: 2000,
  // A key's first days: messages a day (send_new) and the count at which an admin is told (send_new_near; src/newcomers.ts).
  // new_key_share: what new keys get of publish, publish_bytes and send_bytes.
  new_key_days: 7, new_key_share: 0.1, send_new: 75, send_new_near: 50, max_friends: 200
};
export type Limits = typeof DEFAULT_LIMITS;

let cached: { at: number, limits: Limits } | null = null;
export async function getLimits(env: Env, now: number): Promise<Limits> {
  if (cached && now - cached.at < 60_000) return cached.limits;
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = 'limits'").first<{ v: string }>();
  let over: Partial<Limits> = {};
  try { over = row ? JSON.parse(row.v) : {}; } catch { over = {}; }
  const limits = { ...DEFAULT_LIMITS };
  for (const [k, v] of Object.entries(over)) if (k in limits && typeof v === 'number' && v >= 0) (limits as Record<string, number>)[k] = v;
  cached = { at: now, limits };
  return limits;
}
export function forgetLimitsCache() { cached = null; }

export const dayKey = (now: number) => new Date(now).toISOString().slice(0, 10);
// Every day and week key a key's counts can still have (the cron keeps 14 days, run daily): for reading or deleting
// one key's counts through the table's key (day, who, what) instead of reading the whole table.
export function countKeys(now: number): string[] {
  const out: string[] = [];
  for (let i = -1; i <= 16; i++) out.push(dayKey(now - i * DAY));
  for (let i = -1; i <= 3; i++) out.push(weekKey(now - i * 7 * DAY));
  return [...new Set(out)];
}
export function weekKey(now: number) {
  const d = new Date(now), day = (d.getUTCDay() + 6) % 7;   // Monday = 0
  return 'w' + new Date(now - day * DAY).toISOString().slice(0, 10);
}

// Counts n more (and bytes) against a limit; refuses with 429 when it would pass it. One D1 write. Answers
// the new count.
export async function take(env: Env, now: number, who: string, what: string, max: number, n = 1, bytes = 0, maxBytes = Infinity, period = dayKey(now)): Promise<number> {
  const row = await env.DB.prepare(
    'INSERT INTO counts (day, who, what, n, bytes) VALUES (?1, ?2, ?3, ?4, ?5) ' +
    'ON CONFLICT (day, who, what) DO UPDATE SET n = n + ?4, bytes = bytes + ?5 ' +
    'WHERE counts.n + ?4 <= ?6 AND counts.bytes + ?5 <= ?7 RETURNING n, bytes'
  ).bind(period, who, what, n, bytes, max, maxBytes === Infinity ? Number.MAX_SAFE_INTEGER : maxBytes).first<{ n: number, bytes: number }>();
  // A first row is inserted without the WHERE: check it too.
  if (!row || row.n > max || row.bytes > maxBytes) {
    if (row) await env.DB.prepare('UPDATE counts SET n = n - ?4, bytes = bytes - ?5 WHERE day = ?1 AND who = ?2 AND what = ?3').bind(period, who, what, n, bytes).run();
    fail(429, 'limit', 'Over the limit for ' + what.replace(/_/g, ' ') + '. Try again tomorrow.', { what, max });
  }
  return row!.n;
}

/** What is counted today. */
export async function countOf(env: Env, now: number, who: string, what: string): Promise<number> {
  return (await env.DB.prepare('SELECT n FROM counts WHERE day = ? AND who = ? AND what = ?').bind(dayKey(now), who, what).first<{ n: number }>())?.n ?? 0;
}

export async function refund(env: Env, now: number, who: string, what: string, n = 1, bytes = 0, period = dayKey(now)) {
  await env.DB.prepare('UPDATE counts SET n = n - ?4, bytes = bytes - ?5 WHERE day = ?1 AND who = ?2 AND what = ?3').bind(period, who, what, n, bytes).run();
}

// The hash of the caller's IP with a daily salt (the address itself is never stored).
export async function ipHash(env: Env, req: Request, now: number): Promise<string> {
  // An IPv6 home gets a whole /64 (18 quintillion addresses): the limits count the /64, not the address.
  return (await hmacHex(ipSalt(env), dayKey(now) + '|' + ipNet(req.headers.get('cf-connecting-ip') || 'local', 32, 64))).slice(0, 32);
}

// ---- the relay's own requests and the load figure ----
let pending = 0, lastFlush = 0, loadCache = { at: 0, load: 0, day: '' };
export function resetLoadCache() { loadCache = { at: 0, load: 0, day: "" }; pending = 0; lastFlush = 0; }
export function countRequest(env: Env, ctx: ExecutionContext, now: number) {
  pending++;
  if (pending >= 50 || now - lastFlush > 60_000) {
    const n = pending, day = dayKey(now);
    pending = 0; lastFlush = now;
    ctx.waitUntil(env.DB.prepare('INSERT INTO usage (day, requests) VALUES (?1, ?2) ON CONFLICT (day) DO UPDATE SET requests = requests + ?2')
      .bind(day, n).run().catch(() => {}));
  }
}
export async function load(env: Env, now: number): Promise<number> {
  const day = dayKey(now);
  if (loadCache.day === day && now - loadCache.at < 60_000) return loadCache.load;
  const row = await env.DB.prepare('SELECT requests FROM usage WHERE day = ?').bind(day).first<{ requests: number }>();
  const cap = Number(env.DAILY_CAP) || 100000;
  const value = Math.min(1, Math.round((((row?.requests || 0) + pending) / cap) * 100) / 100);
  loadCache = { at: now, load: value, day };
  return value;
}
// Fallback polling interval Pantheon should use at this load (minutes; 0 = only on demand).
export const pollMinutes = (l: number) => (l >= 0.9 ? 0 : l >= 0.7 ? 60 : l >= 0.5 ? 15 : 5);
