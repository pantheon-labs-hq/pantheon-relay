// New players and their daily limit for messages: what it is, the note made when one comes near it, and the higher limit
// an admin can give. Also the whole relay's traffic in numbers and the players who use the most of it. Reads and keeps counts and times only; what is sent stays sealed. The moderation page shows it to
// admins (src/mod), and the Discord bot asks here, without a name in the answer, whether there is something to tell.
import { WorkerEntrypoint } from 'cloudflare:workers';
import { DAY, type Env } from './env';
import { countKeys, dayKey, type Limits } from './limits';
import { isNewKey, type KeyRow } from './store';

export const NEAR_KEPT = 14 * DAY;

/** How many messages a day this key may send, and the count at which an admin is told (null: never, for older keys). */
export async function sendLimit(env: Env, key: Pick<KeyRow, 'fp' | 'made'>, limits: Limits, now: number): Promise<{ max: number, near: number | null }> {
  if (!isNewKey(key as KeyRow, now, limits.new_key_days)) return { max: limits.send, near: null };
  const given = (await env.DB.prepare('SELECT send FROM grants WHERE fp = ?').bind(key.fp).first<{ send: number }>())?.send;
  // After a raise the same four fifths apply to the new number.
  return given ? { max: given, near: Math.floor(given * 0.8) } : { max: limits.send_new, near: limits.send_new_near };
}

/** A new player's count passed the mark: one row a day, written again only when a raised limit is neared too. */
export async function noteNear(env: Env, fp: string, n: number, max: number, now: number): Promise<void> {
  await env.DB.prepare('INSERT INTO near_limit (fp, day, t, n, max) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (fp, day) DO UPDATE SET t = ?3, n = ?4, max = ?5, seen = NULL WHERE max < ?5')
    .bind(fp, dayKey(now), now, n, max).run();
}

/** One player's traffic: for each day what was counted against the limits, and for the last two days how much each hour. */
export async function trafficOf(env: Env, key: Pick<KeyRow, 'fp' | 'made'>, limits: Limits, now: number) {
  const db = env.DB, days = countKeys(now).filter(d => !d.startsWith('w'));
  const [counts, hours, near, grant] = await db.batch([
    db.prepare("SELECT day, what, n FROM counts WHERE who = ? AND what IN ('send', 'publish', 'req') AND n > 0 AND day IN (" + days.map(() => '?').join(',') + ') ORDER BY day DESC').bind(key.fp, ...days),
    db.prepare('SELECT rt - rt % 3600000 AS t, COUNT(*) AS n FROM sendlog WHERE fp = ? AND rt > ? GROUP BY 1 ORDER BY 1').bind(key.fp, now - 2 * DAY),
    db.prepare('SELECT day, t, n, max, seen FROM near_limit WHERE fp = ? ORDER BY day DESC').bind(key.fp),
    db.prepare('SELECT send, t FROM grants WHERE fp = ?').bind(key.fp)
  ]);
  const byDay = new Map<string, { day: string, send: number, publish: number, req: number }>();
  for (const c of counts.results as { day: string, what: 'send' | 'publish' | 'req', n: number }[]) {
    const d = byDay.get(c.day) ?? { day: c.day, send: 0, publish: 0, req: 0 };
    d[c.what] = c.n; byDay.set(c.day, d);
  }
  const fresh = isNewKey(key as KeyRow, now, limits.new_key_days);
  return { max: (await sendLimit(env, key, limits, now)).max, today: dayKey(now), newUntil: fresh ? key.made + limits.new_key_days * DAY : null, usual: limits.send_new, most: limits.send,
    days: [...byDay.values()], hours: hours.results as { t: number, n: number }[], near: near.results as { day: string, t: number, n: number, max: number, seen: number | null }[],
    grant: (grant.results[0] as { send: number, t: number } | undefined) ?? null };
}

/** The whole relay's last 7 days, its last 48 hours, and the 10 players who sent and shared the most in the last `days` days (today included). */
export const TOP = 10, WEEK = 7;
export async function relayTraffic(env: Env, days: number, now: number) {
  const db = env.DB, from = dayKey(now - (WEEK - 1) * DAY), since = dayKey(now - (days - 1) * DAY), to = dayKey(now);
  // A friend request is a message too, and counted with them ('send'): it is never added a second time.
  const one = (what: string) => "SUM(CASE WHEN what = '" + what + "' THEN n ELSE 0 END)";
  const sums = one('send') + ' AS send, ' + one('publish') + ' AS publish, ' + one('req') + ' AS req';
  const RANGE = " FROM counts c WHERE day BETWEEN ? AND ? AND what IN ('send', 'publish', 'req') AND n > 0 ";
  const [usage, counts, hours, top] = await db.batch([
    db.prepare('SELECT day, requests FROM usage WHERE day BETWEEN ? AND ?').bind(from, to),
    db.prepare('SELECT day, ' + sums + ', SUM(bytes) AS bytes, COUNT(DISTINCT who) AS players' + RANGE + 'GROUP BY day').bind(from, to),
    // A line stays at least 30 days, so the newest are found through the index on keep_until.
    db.prepare('SELECT rt - rt % 3600000 AS t, COUNT(*) AS n FROM sendlog WHERE keep_until > ? AND rt > ? GROUP BY 1 ORDER BY 1').bind(now + 28 * DAY, now - 2 * DAY),
    db.prepare("SELECT t.*, k.fp, k.made, k.state, k.standing, k.standing_until, json_extract(k.card, '$.name') AS name FROM (SELECT who, " + sums + RANGE
      + 'GROUP BY who) t JOIN keys k ON k.fp = t.who ORDER BY t.send + t.publish DESC, k.fp LIMIT ' + TOP).bind(since, to)
  ]);
  type Day = { day: string, send: number, publish: number, req: number, bytes: number, players: number };
  const asked = new Map((usage.results as { day: string, requests: number }[]).map(u => [u.day, u.requests])), counted = new Map((counts.results as Day[]).map(d => [d.day, d]));
  const week = Array.from({ length: WEEK }, (_, i) => dayKey(now - i * DAY)).map(day => ({ send: 0, publish: 0, req: 0, bytes: 0, players: 0, ...counted.get(day), day, requests: asked.get(day) ?? 0 }));
  const all = week.slice(0, days).reduce((n, d) => n + d.send + d.publish, 0);
  return { cap: Number(env.DAILY_CAP) || 100000, week, all, hours: hours.results as { t: number, n: number }[],
    top: top.results as (Pick<KeyRow, 'fp' | 'made' | 'state' | 'standing' | 'standing_until'> & { name: string | null, send: number, publish: number, req: number })[] };
}

/** Once a day: old notes, and raised limits of players who are no longer new. */
export async function expireNewcomers(env: Env, limits: Limits, now: number): Promise<number> {
  return (await env.DB.prepare('DELETE FROM near_limit WHERE t < ?').bind(now - NEAR_KEPT).run()).meta.changes
    + (await env.DB.prepare('DELETE FROM grants WHERE fp NOT IN (SELECT fp FROM keys WHERE made > ?)').bind(now - limits.new_key_days * DAY).run()).meta.changes;
}

/** For Pantheon's own Discord bot, through a binding between the two Workers: no address on the internet leads here. */
export class Office extends WorkerEntrypoint<Env> {
  /** Players who came near their limit after this moment and whom no admin has dealt with: when and how much, not who. */
  async near(after: number): Promise<{ t: number, n: number, max: number }[]> {
    return (await this.env.DB.prepare('SELECT t, n, max FROM near_limit WHERE t > ? AND seen IS NULL ORDER BY t LIMIT 100').bind(after).all<{ t: number, n: number, max: number }>()).results;
  }
}
