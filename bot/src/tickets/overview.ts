// The tickets as the owner sees them in the dashboard: which are open, who has them and how long people wait. Names are
// asked from Discord each time and not stored. What a ticket is about in words, and its outcome, are not sent to the page.
import { DAY, type Env } from '../env';
import { call } from '../discord';
import { ready, type Ticket } from './index';
import { KINDS } from './rooms';

const SPAN = 30 * DAY;
/** Cloudflare's free plan allows 50 calls outside for one request. People past this are shown by their id. */
const NAMES = 30;

/** The middle one: a single ticket left open for a week does not move it, as it would an average. */
export function middle(list: number[]): number | null {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b), half = s.length >> 1;
  return s.length % 2 ? s[half] : Math.round((s[half - 1] + s[half]) / 2);
}

async function namesOf(env: Env, ids: string[]): Promise<Record<string, string>> {
  const found = await Promise.all([...new Set(ids)].slice(0, NAMES).map(async (id) => {
    const u = await call<{ username?: string, global_name?: string | null }>(env, 'GET', `/users/${id}`).catch(() => undefined);
    return [id, u?.global_name || u?.username || ''];
  }));
  return Object.fromEntries(found.filter(([, name]) => name));
}

export async function overview(env: Env, now: number): Promise<object> {
  const [open, month, blocks] = (await env.DB.batch([
    env.DB.prepare('SELECT id, user_id, kind, room, staff_id, claimed, at FROM tickets WHERE closed IS NULL ORDER BY at'),
    env.DB.prepare('SELECT kind, at, claimed, closed, closed_by FROM tickets WHERE at > ? ORDER BY at DESC LIMIT 5000').bind(now - SPAN),
    env.DB.prepare('SELECT user_id, staff_id, until FROM ticket_blocks WHERE until > ? ORDER BY until').bind(now)
  ])).map((r) => r.results) as [Ticket[], (Ticket & { closed_by: string | null })[], { user_id: string, staff_id: string, until: number }[]];
  return {
    now, guild: env.GUILD_ID, ready: await ready(env), kinds: Object.fromEntries(Object.entries(KINDS).map(([k, x]) => [k, x.name])), open, blocks,
    // Who waits comes first: names are asked for in this order.
    names: await namesOf(env, [...open.flatMap((t) => (t.staff_id ? [t.staff_id, t.user_id] : [t.user_id])), ...blocks.flatMap((b) => [b.user_id, b.staff_id])]),
    month: {
      kinds: Object.keys(KINDS).map((kind) => [kind, month.filter((t) => t.kind === kind).length]),
      claimed: middle(month.filter((t) => t.claimed).map((t) => t.claimed! - t.at)),
      // One without closed_by was closed by the bot, because its room was gone: that says nothing about the staff.
      closed: middle(month.filter((t) => t.closed && t.closed_by).map((t) => t.closed! - t.at))
    }
  };
}
