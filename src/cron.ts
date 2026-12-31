// The scheduled work: every 10 minutes the log head is signed; on the hour, expired mail and feed (and their acks and
// bodies) and old send-log entries go, each through an index; once a day (the 03:00 UTC run) the rest is tidied.
// (Cost pass, 2026-12-20) The tidying used to run hourly and read whole tables (counts, sessions, links, boxes, acks):
// with 1,000 players that was 95,000 rows read an hour, near half the free plan's 5M a day. Counts now go by their
// key's day range (week rows, "w...", sort after every date), and the rest runs daily.
import type { Env } from './env';
import { DAY } from './env';
import { SKEW_MS } from './auth';
import { expireTiles } from './routes/tiles';
import { expireErrors } from './routes/errors';
import { expireMod } from './mod/signin';
import { signHead } from './klog';
import { weeklyCopy } from './backup';
import { dayKey, getLimits, weekKey } from './limits';
import { expireNewcomers } from './newcomers';
import { expireBrowsers } from './posts/browsers';

export const DAILY_HOUR = 3;   // UTC

export async function expire(env: Env, now: number, daily = true): Promise<Record<string, number>> {
  const db = env.DB, out: Record<string, number> = {};
  // The acks of mail that expires go with it: the mail through mail_exp, each ack through mail_ack's key.
  out.mail_ack = (await db.prepare('DELETE FROM mail_ack WHERE (to_fp, id) IN (SELECT to_fp, id FROM mail WHERE exp <= ?1)').bind(now).run()).meta.changes;
  for (const table of ['mail', 'feed']) {
    for (let round = 0; round < 10; round++) {
      const rows = (await db.prepare('SELECT r2 FROM ' + table + ' WHERE exp <= ? AND r2 IS NOT NULL LIMIT 1000').bind(now).all<{ r2: string }>()).results;
      if (!rows.length) break;
      await env.BLOBS.delete(rows.map(r => r.r2));
      // (Review, 2026-12-25) D1 takes at most 100 values in one statement: more than about 100 large bodies expiring in one
      // hour made this fail, and nothing after it was ever tidied again.
      for (let i = 0; i < rows.length; i += 90) {
        const part = rows.slice(i, i + 90);
        await db.prepare('UPDATE ' + table + ' SET r2 = NULL WHERE exp <= ? AND r2 IN (' + part.map(() => '?').join(',') + ')').bind(now, ...part.map(r => r.r2)).run();
      }
    }
    out[table] = (await db.prepare('DELETE FROM ' + table + ' WHERE exp <= ?').bind(now).run()).meta.changes;
  }
  const run = async (name: string, sql: string, ...args: unknown[]) => { out[name] = (await db.prepare(sql).bind(...args).run()).meta.changes; };
  await run('sendlog', 'DELETE FROM sendlog WHERE keep_until <= ?', now);
  // (Admin nonce, 2026-12-23) A nonce needs keeping only while its request could still pass the time check.
  await run('admin_nonce', 'DELETE FROM admin_nonce WHERE t < ?', now - 2 * SKEW_MS);
  await run('device_nonce', 'DELETE FROM device_nonce WHERE t < ?', now - 2 * SKEW_MS);
  out.mod = await expireMod(env, now, daily);
  await run('public', 'DELETE FROM public_posts WHERE exp <= ?', now);
  out.browsers = await expireBrowsers(env, now);
  if (!daily) return out;
  // Once a day. Ended sessions are already refused by their exp; these only free space.
  await run('acks_left', 'DELETE FROM mail_ack WHERE NOT EXISTS (SELECT 1 FROM mail m WHERE m.to_fp = mail_ack.to_fp AND m.id = mail_ack.id)');
  await run('sessions', 'DELETE FROM sessions WHERE exp <= ?', now);
  await run('link', 'DELETE FROM link WHERE exp <= ?', now);
  await run('boxes', 'DELETE FROM boxes WHERE until IS NOT NULL AND until <= ?', now);
  out.counts = (await db.prepare('DELETE FROM counts WHERE day < ?').bind(dayKey(now - 14 * DAY)).run()).meta.changes
    + (await db.prepare("DELETE FROM counts WHERE day >= 'w' AND day < ?").bind(weekKey(now - 14 * DAY)).run()).meta.changes;
  await run('usage', 'DELETE FROM usage WHERE day < ?', dayKey(now - 90 * DAY));
  // (Moderation, 2026-12-22) A report goes a year after it was closed (the privacy notice); open ones stay.
  await run('reports', 'DELETE FROM reports WHERE closed IS NOT NULL AND closed <= ?', now - 365 * DAY);
  out.newcomers = await expireNewcomers(env, await getLimits(env, now), now);
  out.tiles = await expireTiles(env, now);
  out.errors = await expireErrors(env, now);
  return out;
}

export async function scheduled(env: Env, now: number, cron: string) {
  await signHead(env, now);
  const d = new Date(now);
  // On a run of its own, after the day's tidying: one run may ask the database only so many things (50 on the free plan).
  if (d.getUTCHours() === DAILY_HOUR && d.getUTCMinutes() >= 10 && d.getUTCMinutes() < 20) await weeklyCopy(env, now);
  if (d.getUTCMinutes() < 10 || cron === 'expire') await expire(env, now, cron === 'expire' || d.getUTCHours() === DAILY_HOUR);
}
