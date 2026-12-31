// What the staff are reminded of, in the Admin room: every Monday the week in numbers and the cases that have been open for over three days, and on
// the 1st of each month the check of the staff itself. Also deletes what is a year old.
import { failed } from '../metrics';
import { DAY, HOUR, MINUTE, YEAR, type Env } from '../env';
import { call, DiscordError, enough, staffPost } from '../discord';
import { card, FIGURE } from '../look';
import { getState, setState } from '../state';

const STALE = 3 * DAY, FROM_HOUR = 15;   // UTC: 8 or 9 in the morning in Denver
const gone = (e: unknown) => e instanceof DiscordError && e.status === 404;

async function weekly(env: Env, now: number): Promise<void> {
  const { results } = await env.DB.prepare("SELECT id, thread_id, staff_id, at FROM open_cases WHERE closed IS NULL AND thread_id <> '' AND at < ? ORDER BY at LIMIT 15").bind(now - STALE)
    .all<{ id: number, thread_id: string, staff_id: string, at: number }>();
  const lines: string[] = [];
  for (const c of results) {
    // A post somebody deleted by hand is no open case.
    try { await call(env, 'GET', `/channels/${c.thread_id}`); } catch (e) { if (gone(e)) { await env.DB.prepare('DELETE FROM open_cases WHERE id = ?').bind(c.id).run(); continue; } }
    lines.push(`- <#${c.thread_id}>, opened <t:${Math.floor(c.at / 1000)}:R> by <@${c.staff_id}>`);
  }
  if (lines.length && !(await staffPost(env, env.CH_ADMIN, { embeds: [card(`${FIGURE.hourglass} Cases still open`, `${lines.join('\n')}\n-# Close one with the button on its first message.`)] }, now))) throw new Error('the Admin room takes no message');
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const long = (ms: number) => ms < 90 * MINUTE ? count(Math.max(1, Math.round(ms / MINUTE)), 'minute') : ms < 2 * DAY ? count(Math.round(ms / HOUR), 'hour') : count(Math.round(ms / DAY), 'day');
/** The last seven days in totals: nobody is named. */
async function summary(env: Env, now: number): Promise<void> {
  const from = now - 7 * DAY, one = <T>(sql: string, ...b: number[]) => env.DB.prepare(sql).bind(...b).first<T>();
  const [size, was, opened, open, waits, done, reported, voice] = await Promise.all([
    one<{ members: number }>('SELECT members FROM sizes WHERE hour > ? ORDER BY hour DESC LIMIT 1', Math.floor(now / HOUR) - 6),
    one<{ members: number, hour: number }>('SELECT members, hour FROM sizes WHERE hour >= ? ORDER BY hour LIMIT 1', Math.floor(from / HOUR)),
    one<{ n: number, closed: number }>('SELECT COUNT(*) AS n, COUNT(closed) AS closed FROM tickets WHERE at > ?', from),
    one<{ n: number, oldest: number | null }>('SELECT COUNT(*) AS n, MIN(at) AS oldest FROM tickets WHERE closed IS NULL AND at <= ?', now),
    env.DB.prepare('SELECT claimed - at AS ms FROM tickets WHERE at > ? AND claimed IS NOT NULL ORDER BY ms').bind(from).all<{ ms: number }>(),
    env.DB.prepare('SELECT kind, COUNT(*) AS n FROM cases WHERE at > ? AND void = 0 GROUP BY kind').bind(from).all<{ kind: string, n: number }>(),
    one<{ n: number | null }>("SELECT SUM(n) AS n FROM counts WHERE k = 'reported' AND day > ?", Math.floor(from / DAY)),
    one<{ n: number | null }>("SELECT SUM(n) AS n FROM counts WHERE k LIKE 'voice:alert:%' AND day > ?", Math.floor(from / DAY))
  ]);
  const of = (kind: string) => done.results.find((r) => r.kind === kind)?.n ?? 0, w = waits.results, grew = size && was ? size.members - was.members : 0;
  // While the bot is younger than a week, the size is compared with the oldest it knows.
  const since = was && was.hour * HOUR > from + DAY ? ` since <t:${was.hour * 3600}:D>` : ' this week';
  if (!(await staffPost(env, env.CH_ADMIN, {
    embeds: [card(`${FIGURE.hourglass} The week in numbers`, [
      ...(size ? [`- **Members:** ${size.members}, ${grew > 0 ? `${grew} more` : grew < 0 ? `${-grew} fewer` : 'no change'}${was ? since : ''}`] : []),
      `- **Tickets:** ${opened!.n} opened, ${opened!.closed} of them closed${open!.n ? `. Open now: ${open!.n}, the oldest from <t:${Math.floor(open!.oldest! / 1000)}:R>` : ', none open now'}`,
      ...(w.length ? [`- **Wait until somebody took a ticket:** usually ${long(w[Math.floor((w.length - 1) / 2)].ms)}, at most ${long(w.at(-1)!.ms)}`] : []),
      `- **Reports from players:** ${reported?.n ?? 0}`,
      `- **Staff actions:** ${count(of('warning'), 'warning')}, ${count(of('timeout'), 'timeout')}, ${count(of('kick'), 'kick')}, ${count(of('ban'), 'ban')}`,
      ...(voice?.n ? [`- **Alerts from the voice bot:** ${voice.n}`] : []),
      '-# Discord tells me only how many members there are: the change is those who joined less those who left.'
    ].join('\n'))]
  }, now))) throw new Error('the Admin room takes no message');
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
      '- **Roles:** does everyone still need theirs?',
      `- **Spotlight:** pick this month's among the suggestions in <#${env.CH_MODERATORS}>. I ask the writer, and post it after a yes.`
    ].join('\n'))]
  }, now))) throw new Error('the Admin room takes no message');
}

export async function reminders(env: Env, now: number): Promise<void> {
  if (!env.CH_ADMIN) return;
  const d = new Date(now), day = d.toISOString().slice(0, 10);
  if (d.getUTCHours() < FROM_HOUR) return;
  // Through Tuesday, in case the bot could not write on Monday.
  const monday = new Date(now - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10), early = [1, 2].includes(d.getUTCDay());
  if (early && (await getState(env, 'weekly')) !== monday) { await weekly(env, now); await setState(env, 'weekly', monday); }
  if (early && (await getState(env, 'summary')) !== monday) { await summary(env, now); await setState(env, 'summary', monday); }
  // Up to the 3rd, in case the bot could not write on the 1st.
  if (d.getUTCDate() <= 3 && (await getState(env, 'monthly')) !== day.slice(0, 7)) { await monthly(env, now); await setState(env, 'monthly', day.slice(0, 7)); }
}

/** Case posts and ban requests go after a year, like the cases themselves. */
export async function forget(env: Env, now: number): Promise<void> {
  await env.DB.prepare('DELETE FROM ban_asks WHERE at < ?').bind(now - YEAR).run();
  await env.DB.prepare("DELETE FROM state WHERE k LIKE 'ban_ask:%' AND CAST(v AS INTEGER) < ?").bind(now - 7 * DAY).run();
  const { results } = await env.DB.prepare('SELECT id, thread_id FROM open_cases WHERE at < ? ORDER BY RANDOM() LIMIT 5').bind(now - YEAR).all<{ id: number, thread_id: string }>();
  for (const c of results) {
    if (enough(env)) return;
    try { if (c.thread_id) await call(env, 'DELETE', `/channels/${c.thread_id}`); } catch (e) { if (!gone(e)) { await failed(env, 'old case post', e); continue; } }
    await env.DB.prepare('DELETE FROM open_cases WHERE id = ?').bind(c.id).run();
  }
}
