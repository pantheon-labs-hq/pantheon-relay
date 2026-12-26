// What the staff are reminded of, in the Admin room: every Monday the cases that have been open for over three days, and on
// the 1st of each month the check of the staff itself. Also deletes what is a year old.
import { failed } from '../metrics';
import { DAY, YEAR, type Env } from '../env';
import { call, DiscordError, staffPost } from '../discord';
import { card, FIGURE } from '../look';
import { getState, setState } from '../state';

const STALE = 3 * DAY, FROM_HOUR = 15;   // UTC: 8 or 9 in the morning in Denver
const gone = (e: unknown) => e instanceof DiscordError && e.status === 404;

async function weekly(env: Env, now: number): Promise<void> {
  const { results } = await env.DB.prepare('SELECT id, thread_id, staff_id, at FROM open_cases WHERE closed IS NULL AND at < ? ORDER BY at LIMIT 15').bind(now - STALE)
    .all<{ id: number, thread_id: string, staff_id: string, at: number }>();
  const lines: string[] = [];
  for (const c of results) {
    // A post somebody deleted by hand is no open case.
    try { await call(env, 'GET', `/channels/${c.thread_id}`); } catch (e) { if (gone(e)) { await env.DB.prepare('DELETE FROM open_cases WHERE id = ?').bind(c.id).run(); continue; } }
    lines.push(`- <#${c.thread_id}>, opened <t:${Math.floor(c.at / 1000)}:R> by <@${c.staff_id}>`);
  }
  if (lines.length) await staffPost(env, env.CH_ADMIN, { embeds: [card(`${FIGURE.hourglass} Cases still open`, `${lines.join('\n')}\n-# Close one with the button on its first message.`)] }, now);
}

async function monthly(env: Env, now: number): Promise<void> {
  const { results } = await env.DB.prepare(`SELECT staff_id, COUNT(*) AS n, SUM(kind = 'warning') AS warnings, SUM(kind = 'timeout') AS timeouts, SUM(kind = 'kick') AS kicks, SUM(kind = 'ban') AS bans, SUM(void) AS struck
    FROM cases WHERE at > ? GROUP BY staff_id ORDER BY n DESC LIMIT 20`).bind(now - 31 * DAY).all<Record<'n' | 'warnings' | 'timeouts' | 'kicks' | 'bans' | 'struck', number> & { staff_id: string }>();
  const list = results.map((r) => `- <@${r.staff_id}>: ${r.n} in all (warnings ${r.warnings}, timeouts ${r.timeouts}, kicks ${r.kicks}, bans ${r.bans}${r.struck ? `, struck out ${r.struck}` : ''})`);
  const owner = (await call<{ owner_id?: string }>(env, 'GET', `/guilds/${env.GUILD_ID}`)).owner_id;
  if (!(await staffPost(env, env.CH_ADMIN, {
    content: owner ? `<@${owner}>` : undefined, users: owner ? [owner] : [],
    embeds: [card(`${FIGURE.hourglass} The monthly staff check`, [
      '### What each of the staff did in the last 31 days', ...(list.length ? list : ['Nothing was written down.']),
      '### To look at',
      '- **Quiet staff:** I can only see who used the commands above, not who holds a role. Compare with Server Settings > Members.',
      '- **Fairness:** read a few cases in mod-log. Would you have decided the same?',
      '- **Roles:** does everyone still need theirs?'
    ].join('\n'))]
  }, now))) throw new Error('the Admin room takes no message');
}

export async function reminders(env: Env, now: number): Promise<void> {
  if (!env.CH_ADMIN) return;
  const d = new Date(now), day = d.toISOString().slice(0, 10);
  if (d.getUTCHours() < FROM_HOUR) return;
  if (d.getUTCDay() === 1 && (await getState(env, 'weekly')) !== day) { await setState(env, 'weekly', day); await weekly(env, now); }
  // Up to the 3rd, in case the bot could not write on the 1st.
  if (d.getUTCDate() <= 3 && (await getState(env, 'monthly')) !== day.slice(0, 7)) { await monthly(env, now); await setState(env, 'monthly', day.slice(0, 7)); }
}

/** Case posts and ban requests go after a year, like the cases themselves. */
export async function forget(env: Env, now: number): Promise<void> {
  await env.DB.prepare('DELETE FROM ban_asks WHERE at < ?').bind(now - YEAR).run();
  await env.DB.prepare("DELETE FROM state WHERE k LIKE 'ban_ask:%' AND CAST(v AS INTEGER) < ?").bind(now - 7 * DAY).run();
  const { results } = await env.DB.prepare('SELECT id, thread_id FROM open_cases WHERE at < ? ORDER BY at LIMIT 5').bind(now - YEAR).all<{ id: number, thread_id: string }>();
  for (const c of results) {
    try { await call(env, 'DELETE', `/channels/${c.thread_id}`); } catch (e) { if (!gone(e)) { await failed(env, 'old case post', e); continue; } }
    await env.DB.prepare('DELETE FROM open_cases WHERE id = ?').bind(c.id).run();
  }
}
