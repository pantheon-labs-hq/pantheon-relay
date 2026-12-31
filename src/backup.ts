// The weekly copy of the relay's database, for a mistake found later than Cloudflare's own seven days. It is a file of SQL
// in the private R2 bucket pantheon-relay-backups. No route reads a copy or gives one out. What is in it, and for how long,
// is promised in the privacy notice ("Weekly copies"): change both together. Putting one back: README, "The weekly copy".
import { DAY, type Env } from './env';
import { fromHex } from './bytes';
import { sha256Hex } from './crypto';
import { dayKey } from './limits';

/** How long a copy stays. A rule on the bucket deletes after the same time, should this program stop. */
export const COPY_KEPT = 28 * DAY;
const WEEK = 7 * DAY;
/** From a copy's day to the day it is surely gone: the clean-up runs once a day. */
const GONE_BY = 30 * DAY;

/** Each table that is copied, with which of its rows. A new table belongs here or in LEFT_OUT: a test asks for it.
    A row whose time would end while the copy lies there is left out, so that a copy outlives no deadline of the notice.
    ?1 is that moment in ms, ?2 the same as a day. */
export const COPIED: Record<string, { where?: string, by?: (end: number) => unknown }> = {
  keys: {}, devices: {}, names: {}, refuse: {}, actions: {}, klog: {}, heads: {}, settings: {}, mod_staff: {}, tile_sets: {}, tile_reviews: {},
  boxes: { where: 'until IS NULL' },
  // Only what a report holds for a year: the rest of the send log is gone after 30 days.
  sendlog: { where: 'keep_until > ?', by: (end) => end },
  reports: { where: 'closed IS NULL OR closed > ?', by: (end) => end - 365 * DAY },
  mod_log: { where: 't > ?', by: (end) => end - 365 * DAY },
  errors: { where: 'last_day > ?', by: (end) => dayKey(end - 180 * DAY) },
  error_counts: { where: 'last_day > ?', by: (end) => dayKey(end - 180 * DAY) }
};
/** Sign-ins and codes must not come back; mail, shares and who may read them are sent again by players' Pantheons; public posts
    and players' own map tiles can be taken back at any time; the counts are short-lived. The moderators' passkeys are left out
    so that a device that was removed can't come back with a copy: the admin key makes new links. */
export const LEFT_OUT = ['sessions', 'link', 'browsers', 'mod_passkeys', 'mod_codes', 'mod_sessions', 'admin_nonce', 'device_nonce', 'mail', 'mail_ack',
  'feed', 'acl', 'public_posts', 'public_hides', 'tile_samples', 'counts', 'usage', 'near_limit', 'grants'];

/** One INSERT for each row. SQLite writes them itself: the free plan gives the Worker little time of its own to work with text. */
export async function copyOf(env: Env, now: number): Promise<string[]> {
  const names = Object.keys(COPIED), cols = new Map<string, string[]>();
  const all = await env.DB.prepare("SELECT m.name AS t, c.name AS c FROM sqlite_master m, pragma_table_info(m.name) c WHERE m.type = 'table' AND m.name IN (" + names.map(() => '?').join(',') + ') ORDER BY m.name, c.cid')
    .bind(...names).all<{ t: string, c: string }>();
  for (const r of all.results) cols.set(r.t, [...(cols.get(r.t) || []), '"' + r.c + '"']);
  // One batch is one moment: no table is newer than another.
  const rows = await env.DB.batch<{ line: string }>(names.map(t => {
    const list = cols.get(t)!, { where, by } = COPIED[t];
    const q = env.DB.prepare(`SELECT 'INSERT OR REPLACE INTO ${t} (${list.join(', ')}) VALUES (' || ${list.map(c => `quote(${c})`).join(" || ', ' || ")} || ');' AS line FROM ${t}` + (where ? ' WHERE ' + where : ''));
    return by ? q.bind(by(now + GONE_BY)) : q;
  }));
  return rows.flatMap(r => r.results.map(x => x.line));
}

/** Once a day (src/cron.ts): old copies go, and when the newest is a week old a new one is made. A failure is tried again the
    next day; the owner's daily check looks at the newest copy's day from outside. */
export async function weeklyCopy(env: Env, now: number): Promise<void> {
  const b = env.BACKUPS;
  const dayOf = (key: string) => Date.parse(key.split('/')[1].slice(0, 10));
  const copies = (await b.list({ prefix: 'copy/' })).objects.map(o => o.key), marks = (await b.list({ prefix: 'gone/' })).objects.map(o => o.key);
  const old = [...copies, ...marks].filter(k => dayOf(k) <= now - COPY_KEPT);
  if (old.length) await b.delete(old.slice(0, 1000));
  const today = Date.parse(dayKey(now)), last = Math.max(0, ...copies.map(dayOf));
  if (today - last < WEEK) return;
  await b.put('copy/' + dayKey(now) + '.sql', (await copyOf(env, now)).join('\n') + '\n');
}

/** An identity was deleted: a mark, which holds only a hash, so that tools/clean-copy.mjs takes it out of a copy before use. */
export async function markGone(env: Env, fp: string, now: number): Promise<void> {
  await env.BACKUPS.put('gone/' + dayKey(now) + '-' + await sha256Hex(fromHex(fp)!), '');
}
