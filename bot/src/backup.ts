// The weekly copy of the bot's database, for a mistake found later than Cloudflare's own seven days. It is a file of SQL
// in the private R2 bucket pantheon-bot-backups, so it never leaves Cloudflare, where the privacy notice says these data
// are. Nothing in the bot reads a copy or gives one out. How to put one back: bot/README.md, "The weekly copy".
import { DAY, YEAR, type Env } from './env';
import { staffPost } from './discord';
import { card, FIGURE } from './look';
import { getState, setState } from './state';

/** How long a copy stays: eight of them. */
export const COPY_KEPT = 56 * DAY;
const WEEK = 7 * DAY, LATE = 9 * DAY;

// The privacy notice promises that these are gone after a year. A row that would turn a year old inside a copy is left out.
const A_YEAR = 'at > ?';
/** Each table that is copied, with which of its rows. A new table belongs here or in LEFT_OUT: a test asks for it. */
export const COPIED: Record<string, string> = {
  cases: A_YEAR, open_cases: A_YEAR, ban_asks: A_YEAR, tickets: A_YEAR, ticket_calls: A_YEAR, posts: A_YEAR, changes: A_YEAR, news: A_YEAR,
  supporters: `(founding = 1 AND name IS NOT NULL) OR ${A_YEAR}`, goals: '',
  news_kept: `kind <> 'draft' OR ${A_YEAR}`,
  bans: '', known: '', state: "k NOT IN ('voice_library', 'voice_library_id')", settings: '', answers: '', staff_docs: '', nominations: '', releases: '', server_posts: '', ticket_blocks: '', helpers: A_YEAR, helper_names: '',
  // What the voice bot listens for is left out too: the PC sends it again by itself.
  // The key of the owner's PC is not copied, not even as its hash: after a loss a new one is made.
  voice_settings: "k <> 'key'"
};
/** Sign-ins must not outlive their hours, the daily counters start again by themselves, the numbers are only statistics, and voice alerts are gone
    after two weeks, and what belongs to the text of a call or a meeting after 30 days. */
export const LEFT_OUT = ['signins', 'uses', 'counts', 'sizes', 'voice_alerts', 'call_fixes', 'meetings', 'meeting_people'];

/** One INSERT for each row. SQLite writes them itself: the free plan gives the bot little time of its own to work with text. */
export async function copyOf(env: Env, now: number): Promise<string[]> {
  const names = Object.keys(COPIED);
  const columns = await env.DB.batch<{ name: string }>(names.map((t) => env.DB.prepare('SELECT name FROM pragma_table_info(?) ORDER BY cid').bind(t)));
  // One batch is one moment: no table is newer than another.
  const rows = await env.DB.batch<{ line: string }>(names.map((t, n) => {
    const list = columns[n].results.map((c) => `"${c.name}"`);
    const q = env.DB.prepare(`SELECT 'INSERT OR REPLACE INTO ${t} (${list.join(', ')}) VALUES (' || ${list.map((c) => `quote(${c})`).join(" || ', ' || ")} || ');' AS line FROM ${t}${COPIED[t] && ` WHERE ${COPIED[t]}`}`);
    return COPIED[t].includes('?') ? q.bind(now - YEAR + COPY_KEPT) : q;
  }));
  return rows.flatMap((r) => r.results.map((x) => x.line));
}

export async function weeklyCopy(env: Env, now: number): Promise<void> {
  if (!env.BACKUPS) return;
  const last = Number((await getState(env, 'backup')) ?? 0);
  if (now - last < WEEK) return;
  try {
    const lines = await copyOf(env, now);
    await env.BACKUPS.put(`${new Date(now).toISOString().slice(0, 10)}.sql`, `${lines.join('\n')}\n`);
    await setState(env, 'backup', String(now));
  } catch (e) {
    // Tried again every ten minutes. The owner hears of it once, when a copy is two days late.
    if (last && now - last > LATE && (await getState(env, 'backup_told')) !== String(last)) {
      await staffPost(env, env.CH_ADMIN, { embeds: [card(`${FIGURE.hourglass} The weekly copy is late`, `The last copy of my database is from <t:${Math.floor(last / 1000)}:D>. I keep trying. Please tell the owner.`)] }, now);
      await setState(env, 'backup_told', String(last));
    }
    throw e;
  }
  const { objects } = await env.BACKUPS.list();
  const old = objects.filter((o) => Date.parse(o.key.slice(0, 10)) < now - COPY_KEPT).map((o) => o.key);
  if (old.length) await env.BACKUPS.delete(old);
}
