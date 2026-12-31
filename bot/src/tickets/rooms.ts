// The private rooms of the tickets: who can see one, how it is made and how it goes. Needs the right Manage Channels.
import { MINUTE, type Env } from '../env';
import { call, clearNo, DiscordError, madeAt } from '../discord';
import { ADMIN, HELPER, MODERATOR } from '../roles';
import { getState, setState } from '../state';

export type Kind = 'report' | 'appeal' | 'private' | 'staff';
/** What a ticket can be about, and the lowest rung that sees it. */
export const KINDS: Record<Kind, { name: string, about: string, needs: number }> = {
  report: { name: 'Report someone', about: 'Someone breaks the rules or bothers you', needs: HELPER },
  appeal: { name: 'Appeal a decision', about: 'A warning, timeout or kick that you think was wrong', needs: MODERATOR },
  private: { name: 'Something private', about: 'Only Moderators and Admins see it', needs: MODERATOR },
  staff: { name: 'A complaint about staff', about: 'Only Admins see it', needs: ADMIN }
};
export const isKind = (k: unknown): k is Kind => typeof k === 'string' && Object.hasOwn(KINDS, k);

const VIEW = 1n << 10n, SEND = 1n << 11n, CONNECT = 1n << 20n, IN_THREADS = 1n << 38n;
const TEXT = 0, VOICE = 2, CATEGORY = 4;
const ROLE = 0, PERSON = 1;
interface Over { id: string; type: number; allow: string; deny: string }
const over = (id: string, type: number, allow: bigint, deny = 0n): Over => ({ id, type, allow: String(allow), deny: String(deny) });
const gone = (e: unknown) => e instanceof DiscordError && e.status === 404;

/** Writes down that a channel of this name, made just now, may be there for nothing. The name is in the key too: two can fail in the same millisecond. */
const unsure = (env: Env, name: string) => setState(env, `unsure:${Date.now()}:${name}`, name);
interface Channel { name: string; type: number; [more: string]: unknown }
/** Makes a channel. When it is unclear whether Discord made it, its name is written down, and sweep() looks for it. */
async function create(env: Env, body: Channel, reason: string): Promise<string> {
  try { return (await call<{ id: string }>(env, 'POST', `/guilds/${env.GUILD_ID}/channels`, body, reason)).id; } catch (e) {
    if (!clearNo(e)) await unsure(env, body.name);
    throw e;
  }
}
export interface Listed { id: string; name: string }
/** Every ten minutes: takes away channels that Discord made after all, although the bot had to give up on them. */
export async function sweep(env: Env, channels: () => Promise<Listed[]>): Promise<void> {
  const { results } = await env.DB.prepare("SELECT k, v FROM state WHERE k LIKE 'unsure:%' LIMIT 5").all<{ k: string, v: string }>();
  for (const { k, v } of results) {
    // Only one of exactly this name, made at that moment, and not in use.
    for (const c of await channels()) {
      if (c.name !== v || Math.abs(madeAt(c.id) - Number(k.split(':')[1])) > 2 * MINUTE) continue;
      if (await env.DB.prepare("SELECT 1 FROM tickets WHERE room = ?1 UNION ALL SELECT 1 FROM ticket_calls WHERE room = ?1 UNION ALL SELECT 1 FROM state WHERE k IN ('tickets_group', 'tickets_channel', 'supporters_channel') AND v = ?1").bind(c.id).first()) continue;
      await drop(env, c.id, 'made twice, or for nothing');
    }
    await env.DB.prepare('DELETE FROM state WHERE k = ?').bind(k).run();
  }
}

/** The group the rooms stand in. Made when it is first needed, and again when somebody deleted it. */
async function group(env: Env, deleted = ''): Promise<string> {
  const kept = deleted ? null : await getState(env, 'tickets_group');
  if (kept) return kept;
  const id = await create(env, {
    name: 'Private rooms', type: CATEGORY, permission_overwrites: [over(env.GUILD_ID, ROLE, 0n, VIEW), over(env.APP_ID, PERSON, VIEW | CONNECT)]
  }, 'for tickets');
  // Two rooms opened at the same moment make two groups: the first one written down stays.
  if (await env.DB.prepare("INSERT INTO state (k, v) VALUES ('tickets_group', ?1) ON CONFLICT (k) DO UPDATE SET v = excluded.v WHERE v = ?2 RETURNING v").bind(id, deleted).first()) return id;
  await undo(env, id, 'Private rooms');
  return (await getState(env, 'tickets_group'))!;
}
async function make(env: Env, body: Channel, reason: string): Promise<string> {
  const go = (parent: string) => create(env, { ...body, parent_id: parent }, reason);
  const parent = await group(env);
  try { return await go(parent); } catch (e) {
    // The group may have been deleted by hand: look, and make a new one only then.
    if (!(e instanceof DiscordError && e.status === 400)) throw e;
    try { await call(env, 'GET', `/channels/${parent}`); } catch (x) { if (gone(x)) return go(await group(env, parent)); }
    throw e;
  }
}

/** Closed to everyone, open to this person, the bot, and the staff roles from this kind's rung up. */
export function textRoom(env: Env, ticket: number, kind: Kind, user: string): Promise<string> {
  const roles = [[HELPER, env.ROLE_HELPER], [MODERATOR, env.ROLE_MODERATOR], [ADMIN, env.ROLE_ADMIN]] as [number, string][];
  return make(env, {
    name: `ticket-${ticket}`, type: TEXT,
    permission_overwrites: [
      over(env.GUILD_ID, ROLE, 0n, VIEW), over(env.APP_ID, PERSON, VIEW), over(user, PERSON, VIEW),
      ...roles.filter(([rung, id]) => id && rung >= KINDS[kind].needs).map(([, id]) => over(id, ROLE, VIEW))
    ]
  }, `ticket ${ticket}`);
}
/** Open to the two alone, and to the voice bot when it writes the call down. Not to the rest of the staff. */
export function voiceRoom(env: Env, ticket: number, people: string[]): Promise<string> {
  return make(env, {
    name: `call-${ticket}`, type: VOICE, user_limit: people.length,
    permission_overwrites: [over(env.GUILD_ID, ROLE, 0n, VIEW | CONNECT), ...[env.APP_ID, ...people].map((id) => over(id, PERSON, VIEW | CONNECT))]
  }, `call in ticket ${ticket}`);
}
/** After closing, the person can still read the room until it goes. */
export const quiet = (env: Env, room: string, user: string): Promise<unknown> =>
  call(env, 'PUT', `/channels/${room}/permissions/${user}`, { type: PERSON, allow: String(VIEW), deny: String(SEND | IN_THREADS) }, 'ticket closed');

/** Takes away a room that was made just now and is of no use, at once or with the next sweep. */
export const undo = (env: Env, room: string, name: string): Promise<void> => drop(env, room, 'for nothing').catch(() => unsure(env, name));
/** Deletes a room. One that is gone already is fine. */
export async function drop(env: Env, room: string, reason: string): Promise<void> {
  try { await call(env, 'DELETE', `/channels/${room}`, undefined, reason); } catch (e) { if (!gone(e)) throw e; }
}
export async function exists(env: Env, room: string): Promise<boolean> {
  try { await call(env, 'GET', `/channels/${room}`); return true; } catch (e) { if (gone(e)) return false; throw e; }
}

/** A public channel that everyone sees and only the bot writes in, beside welcome. */
export async function openChannel(env: Env, name: string, topic: string, reason: string): Promise<string> {
  const beside = env.CH_WELCOME ? (await call<{ parent_id?: string | null }>(env, 'GET', `/channels/${env.CH_WELCOME}`)).parent_id : null;
  return create(env, {
    name, type: TEXT, ...(beside ? { parent_id: beside } : {}), topic,
    permission_overwrites: [over(env.GUILD_ID, ROLE, VIEW, SEND | IN_THREADS), over(env.APP_ID, PERSON, VIEW | SEND)]
  }, reason);
}
/** The one with the button. */
export const deskChannel = (env: Env): Promise<string> => openChannel(env, '🕯️・talk-to-staff', 'A private room with the staff', 'where tickets are opened');
