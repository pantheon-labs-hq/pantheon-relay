// The scheduled work: every 10 minutes the log head is signed; on the hour, what has expired is deleted.
import type { Env } from './env';
import { DAY } from './env';
import { signHead } from './klog';
import { dayKey, weekKey } from './limits';

export async function expire(env: Env, now: number): Promise<Record<string, number>> {
  const db = env.DB, out: Record<string, number> = {};
  for (const table of ['mail', 'feed']) {
    for (let round = 0; round < 10; round++) {
      const rows = (await db.prepare('SELECT r2 FROM ' + table + ' WHERE exp <= ? AND r2 IS NOT NULL LIMIT 1000').bind(now).all<{ r2: string }>()).results;
      if (!rows.length) break;
      await env.BLOBS.delete(rows.map(r => r.r2));
      await db.prepare('UPDATE ' + table + ' SET r2 = NULL WHERE exp <= ? AND r2 IN (' + rows.map(() => '?').join(',') + ')').bind(now, ...rows.map(r => r.r2)).run();
    }
    out[table] = (await db.prepare('DELETE FROM ' + table + ' WHERE exp <= ?').bind(now).run()).meta.changes;
  }
  const run = async (name: string, sql: string, ...args: unknown[]) => { out[name] = (await db.prepare(sql).bind(...args).run()).meta.changes; };
  await run('mail_ack', 'DELETE FROM mail_ack WHERE NOT EXISTS (SELECT 1 FROM mail m WHERE m.to_fp = mail_ack.to_fp AND m.id = mail_ack.id)');
  await run('sendlog', 'DELETE FROM sendlog WHERE keep_until <= ?', now);
  await run('sessions', 'DELETE FROM sessions WHERE exp <= ?', now);
  await run('link', 'DELETE FROM link WHERE exp <= ?', now);
  await run('boxes', 'DELETE FROM boxes WHERE until IS NOT NULL AND until <= ?', now);
  await run('counts', "DELETE FROM counts WHERE (day NOT LIKE 'w%' AND day < ?) OR (day LIKE 'w%' AND day < ?)", dayKey(now - 14 * DAY), weekKey(now - 14 * DAY));
  await run('usage', 'DELETE FROM usage WHERE day < ?', dayKey(now - 90 * DAY));
  return out;
}

export async function scheduled(env: Env, now: number, cron: string) {
  await signHead(env, now);
  if (new Date(now).getUTCMinutes() < 10 || cron === 'expire') await expire(env, now);
}
