// Keeps one person, or many at once, from flooding the bot. Bursts are counted by Cloudflare's rate limiter, which
// stores nothing here. Totals for a day are counted in the "uses" table, without a name except for reports and /ask.
// The limits themselves, their defaults and how far the owner can move them are in src/settings.ts.
import { DAY, type Env, type Interaction } from './env';
import { REPORT } from './commands';
import { HELPER, rank } from './roles';
import { limit } from './settings';

/** Counts one use for today and gives back how many there were. The rows go after two days (src/watch.ts). */
export async function count(env: Env, k: string, now: number): Promise<number> {
  return (await env.DB.prepare('INSERT INTO uses (k, day, n) VALUES (?, ?, 1) ON CONFLICT (k, day) DO UPDATE SET n = n + 1 RETURNING n')
    .bind(k, Math.floor(now / DAY)).first<{ n: number }>())!.n;
}
// Totals that are used up, by day: once full, no more is written to the database for them.
const full = new Map<string, string>();
export const reopen = (): void => full.clear();   // for the tests
/** Counts one use against a total for the day. "last" is true for the one that goes over it first. */
export async function within(env: Env, k: string, most: number, now: number): Promise<{ ok: boolean, last?: boolean }> {
  // The limit is part of it: when the owner raises it, the bot goes on at once.
  const day = `${Math.floor(now / DAY)}/${most}`;
  if (full.get(k) === day) return { ok: false };
  const n = await count(env, k, now);
  if (n > most) full.set(k, day);
  return { ok: n <= most, last: n === most + 1 };
}

/** Reports and tickets have limits of their own, so they go on when the players' total for the day is used up. */
const always = ({ type, data }: Interaction): boolean => (type === 2 && (data?.name === REPORT || data?.name === 'ticket')) || /^(person|ticket|call):/.test(data?.custom_id ?? '');
/** Why this use is refused, or null. A limiter in trouble refuses nobody: the day's totals still hold. */
export async function tooMany(env: Env, i: Interaction, now: number): Promise<string | null> {
  const staff = rank(env, i.member) >= HELPER;
  const burst = async (limiter: RateLimit | undefined, key: string) => limiter ? !(await limiter.limit({ key }).catch(() => ({ success: true }))).success : false;
  if (await burst(staff ? env.STAFF_BURST : env.PERSON_BURST, i.member!.user.id)) return 'That was a lot at once. Try again in a minute.';
  if (!staff && await burst(env.SERVER_BURST, 'players')) return 'Many people are asking right now. Try again in a minute.';
  if (!(await within(env, staff ? 'staff' : 'players', limit(env, staff ? 'STAFF_A_DAY' : 'PLAYERS_A_DAY'), now)).ok && !(!staff && always(i))) return `I have reached my limit for today. For anything urgent, write to ${env.CONTACT}.`;
  return null;
}
