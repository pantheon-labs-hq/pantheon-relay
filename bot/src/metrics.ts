// Counts for the owner's dashboard: how often something happened on a day, and how big the server is. Totals only:
// no name, no id, no word anybody wrote. A key is one of the fixed ones below, never something a player typed.
//   use:<command>   a command or button used          ask:answered, ask:choices, ask:nothing   how /ask ended
//   answer:<id>     which written answer was given  
//   reported        reports that reached the staff     relay:up, relay:down   checks of the relay
//   voice:alert:<kind>, voice:dismissed:<kind>   alerts of the voice bot, and those that were nothing
//   dl:zip:<version>, dl:check:<version>   files of a release that were downloaded (src/downloads.ts)
//   error:<where>:<what>   something failed
import { DAY, HOUR, type Env } from './env';
import { call, DiscordError } from './discord';

export const KEPT = 400 * DAY;

/** Counts one. Never throws: a count that fails must not stop what is counted. */
export async function tally(env: Env, k: string, now = Date.now()): Promise<void> {
  try {
    await env.DB.prepare('INSERT INTO counts (day, k, n) VALUES (?, ?, 1) ON CONFLICT (day, k) DO UPDATE SET n = n + 1').bind(Math.floor(now / DAY), k).run();
  } catch (e) { console.error('count:', String(e)); }
}

/** Writes an error to Cloudflare's log and counts it. Only the kind of error is kept, as its message could hold anything. */
export async function failed(env: Env, where: string, e: unknown): Promise<void> {
  console.error(`${where}:`, String(e));
  await tally(env, `error:${where}:${e instanceof DiscordError ? `Discord ${e.status}` : e instanceof Error ? e.name : 'other'}`);
}

/** The server's size, once an hour. Discord gives numbers here, not people. */
export async function measure(env: Env, now: number): Promise<void> {
  const hour = Math.floor(now / HOUR);
  if (await env.DB.prepare('SELECT 1 FROM sizes WHERE hour = ?').bind(hour).first()) return;
  const g = await call<{ approximate_member_count?: number, approximate_presence_count?: number, premium_subscription_count?: number }>(env, 'GET', `/guilds/${env.GUILD_ID}?with_counts=true`);
  if (g.approximate_member_count === undefined) return;
  await env.DB.prepare('INSERT OR IGNORE INTO sizes (hour, members, online, boosts) VALUES (?, ?, ?, ?)')
    .bind(hour, g.approximate_member_count, g.approximate_presence_count ?? 0, g.premium_subscription_count ?? 0).run();
}
