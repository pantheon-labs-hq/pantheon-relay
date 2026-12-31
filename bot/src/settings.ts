// What the owner can change from the dashboard, each with its default and its bounds. A default comes from
// wrangler.jsonc (ids) or from here (limits and switches); a row in the "settings" table takes its place.
// Everything is checked when it is saved, and limits are held to their bounds again whenever they are read.
import { MINUTE, type Env } from './env';
import { call } from './discord';

export interface Limit { name: string; about: string; def: number; min: number; max: number }
const limitOf = (name: string, about: string, def: number, min: number, max: number): Limit => ({ name, about, def, min, max });
/** The highest values keep the bot inside Cloudflare's free plan whatever is set here. */
export const LIMITS = {
  PLAYERS_A_DAY: limitOf('Uses a day, all players', 'Commands and buttons of everyone who is not staff.', 3000, 100, 10_000),
  STAFF_A_DAY: limitOf('Uses a day, all staff', 'Counted apart, so a flood of players never stops the staff.', 1000, 200, 3000),
  REPORTS_EACH: limitOf('Reports a day, one person', 'Reports about a message or a person.', 10, 1, 50),
  REPORTS_ALL: limitOf('Reports a day, everyone', 'The moderators are told once when it is reached.', 100, 10, 500),
  TICKETS_EACH: limitOf('Tickets a day, one person', 'Private rooms with the staff. One can be open at a time.', 3, 1, 10),
  RAID_JOINS: limitOf('Joins in ten minutes that raise an alert', 'The moderators and you are told, with a button that pauses joining.', 15, 5, 500),
  REMOVALS_A_DAY: limitOf('Kicks and bans in 24 hours, one staff member', 'So one stolen staff account cannot empty the server.', 25, 1, 100),
  ACTIONS_A_DAY: limitOf('Warnings, timeouts and lifted bans in 24 hours, one staff member', 'The same for the milder steps. Ending a timeout counts too.', 60, 10, 300),
  HELPER_TIMEOUT: limitOf('Longest timeout a Helper can give, in minutes', 'Moderators can always give up to 4 weeks.', 60, 10, 1440),
  EACH_A_DAY: limitOf('Questions a day to the AI model, one person', 'After that the bot\'s own word search answers.', 30, 0, 100),
  QUESTIONS_A_DAY: limitOf('Questions a day to the AI model, everyone', 'About 600 fit in Cloudflare\'s free daily allowance; the bot stops before.', 500, 0, 500)
};
export type LimitName = keyof typeof LIMITS;

export const SWITCHES = {
  PLAYERS: { name: 'Commands for players', about: 'Off: the bot tells players it is resting. Reports to moderators and all staff commands keep working.' },
  ASK: { name: '/ask', about: 'Answers questions about Pantheon.' },
  MODEL: { name: 'AI model for /ask', about: 'Off: the bot\'s own word search picks the answer.' },
  IDEA: { name: '/idea', about: 'Links to the form for ideas.' },
  NOTIFY: { name: '/notify', about: 'Lets players switch release mentions on and off.' },
  TICKETS: { name: 'Tickets', about: 'Off: nobody can open a new one. Open rooms stay until they are closed.' },
  RAID: { name: 'Raid alert', about: 'Tells the moderators and you when many people join at once.' },
  DUTY: { name: 'Voice bot off duty', about: 'Tells the moderators when the voice bot goes away.' },
  RELEASES: { name: 'Post new releases', about: 'In the news channel, within ten minutes. Releases that come while this is off are not posted later.' },
  RELAY: { name: 'Post when the relay is down', about: 'After about 30 minutes, and again when it is back.' },
  NEAR: { name: 'New players near the relay\'s limit', about: 'Sends you a direct message when a new player nears the daily limit for messages. Who it is stands on the moderation page.' },
  SUPPORT: { name: 'Thank supporters', about: 'A post in the supporters\' channel for each new one, and their names under a new release.' },
  BOOST: { name: 'Put up boost art', about: 'When the server reaches a boost level.' }
};
export type SwitchName = keyof typeof SWITCHES;

interface Place { name: string; about: string; none?: string }
export const CHANNELS = {
  CH_NEWS: { name: 'News', about: 'Releases, relay messages and your own posts.' },
  CH_HELP: { name: 'Help', about: 'Where /ask sends people it has no answer for.' },
  CH_MODERATORS: { name: 'Moderators', about: 'Reports arrive here. Must be hidden from everyone else.' },
  CH_LOG: { name: 'Mod-log', about: 'Every staff action and every change made here. Must be hidden from everyone else.' },
  CH_CASES: { name: 'Cases', about: 'A forum with a post for each open case. Must be hidden from everyone else.' },
  CH_TRAINING: { name: 'Training', about: 'Staff commands only practise here: nothing really happens. Must be hidden from everyone else.' },
  CH_ADMIN: { name: 'Admins', about: 'The monthly check. Must be hidden from everyone else.' }
} satisfies Record<string, Place>;
export const ROLES = {
  ROLE_ADMIN: { name: 'Admin', about: 'Everything the bot can do, except this dashboard.' },
  ROLE_MODERATOR: { name: 'Moderator', about: 'Kicks, bans, long timeouts, deleting messages.' },
  ROLE_HELPER: { name: 'Helper', about: 'Warnings, short timeouts, marking posts.' },
  ROLE_NEWS: { name: 'Release news', about: 'Mentioned for new versions. Players give it to themselves, so it must hold no rights.' },
  ROLE_LIBRARY: { name: 'Decides on nominations', about: 'May approve or decline what Moderators nominate for the library, as you always can. Only counts for the staff.', none: 'Only you' }
} satisfies Record<string, Place>;
type IdName = keyof typeof CHANNELS | keyof typeof ROLES;

export interface Settings { limits: Record<LimitName, number>; off: Set<SwitchName> }
export const limit = (env: Env, k: LimitName): number => env.set?.limits[k] ?? LIMITS[k].def;
export const on = (env: Env, k: SwitchName): boolean => !env.set?.off.has(k);

const has = <T extends object>(o: T, k: string): k is Extract<keyof T, string> => Object.hasOwn(o, k);
const inside = (l: Limit, n: number) => Math.min(l.max, Math.max(l.min, Math.round(n)));

/** The bot's settings with the owner's changes over them. When the database can't be read this fails, and the bot does nothing. */
export async function withSettings(env: Env): Promise<Env> {
  const { results } = await env.DB.prepare('SELECT k, v FROM settings').all<{ k: string, v: string }>();
  const limits = Object.fromEntries(Object.entries(LIMITS).map(([k, l]) => [k, l.def])) as Settings['limits'];
  const off = new Set<SwitchName>(), ids: Partial<Record<IdName, string>> = {};
  for (const { k, v } of results) {
    if (has(LIMITS, k)) { if (Number.isFinite(Number(v))) limits[k] = inside(LIMITS[k], Number(v)); }
    else if (has(SWITCHES, k)) { if (v === '0') off.add(k); }
    else if ((has(CHANNELS, k) || has(ROLES, k)) && /^\d{1,20}$/.test(v)) ids[k as IdName] = v;
  }
  return { ...env, ...ids, set: { limits, off }, spent: 0 };
}

// ---- Checking a change ----
export interface Channel { id: string; name: string; type: number; parent_id?: string | null; position?: number; last_message_id?: string | null; permission_overwrites?: { id: string, type: number, allow?: string, deny: string }[] }
export interface Role { id: string; name: string; position: number; permissions: string; managed?: boolean; color?: number; tags?: { bot_id?: string } }
const VIEW = 1n << 10n, TEXT = 0, NEWS = 5, FORUM = 15;

/** Whether @everyone is kept out of a channel by the channel itself. */
export const hidden = (env: Env, c: Channel): boolean =>
  !!c.permission_overwrites?.some((o) => o.id === env.GUILD_ID && (BigInt(o.deny) & VIEW) !== 0n);

export function channelProblem(env: Env, k: keyof typeof CHANNELS, id: string, channels: Channel[]): string | null {
  const c = channels.find((x) => x.id === id);
  if (!c) return 'That channel is not on the server.';
  if (k === 'CH_CASES' ? c.type !== FORUM : k === 'CH_HELP' ? ![TEXT, FORUM].includes(c.type) : ![TEXT, NEWS].includes(c.type)) return 'The bot cannot write in that kind of channel.';
  const staff = k !== 'CH_NEWS' && k !== 'CH_HELP';
  // Commands only practise in the training channel, so it can't be one where they have to work.
  const twin = Object.keys(CHANNELS).find((o) => o !== k && env[o as keyof typeof CHANNELS] === id);
  if (staff && twin) return `The bot already uses #${c.name} for something else.`;
  if (staff && !hidden(env, c)) return `Everyone can see #${c.name}. Reports and staff actions would be public there.`;
  if (!staff && hidden(env, c)) return `Players cannot see #${c.name}.`;
  return null;
}

/** Checks one role together with the three others: the ladder has to stand as src/roles.ts and Discord need it. */
export function roleProblem(env: Env, k: keyof typeof ROLES, id: string, roles: Role[]): string | null {
  const role = roles.find((r) => r.id === id);
  if (!role || id === env.GUILD_ID) return 'Pick one of the server\'s roles.';
  if (role.managed) return 'That role belongs to a bot or to Discord. Nobody can be given it.';
  // This one stands beside the ladder, so it may be one of the staff's roles. The one that players give themselves it can't be.
  if (k === 'ROLE_LIBRARY') return id === env.ROLE_NEWS ? 'Players can give themselves that role.' : null;
  if (k === 'ROLE_NEWS' && id === env.ROLE_LIBRARY) return 'That role decides on nominations.';
  const now = { ROLE_ADMIN: env.ROLE_ADMIN, ROLE_MODERATOR: env.ROLE_MODERATOR, ROLE_HELPER: env.ROLE_HELPER, ROLE_NEWS: env.ROLE_NEWS, [k]: id };
  if (Object.entries(now).some(([other, x]) => other !== k && x === id)) return `The bot already uses ${role.name} for something else.`;
  const at = (x: string) => roles.find((r) => r.id === x)?.position;
  const bot = roles.find((r) => r.tags?.bot_id === env.APP_ID)?.position;
  if (k !== 'ROLE_ADMIN' && bot !== undefined && role.position >= bot) return `${role.name} stands above the bot's own role, so the bot could not give it.`;
  if (k === 'ROLE_NEWS') {
    const everyone = BigInt(roles.find((r) => r.id === env.GUILD_ID)?.permissions ?? '0');
    return (BigInt(role.permissions) & ~everyone) !== 0n ? `${role.name} holds rights that players don't have, and anyone could take it with /notify.` : null;
  }
  const order = [now.ROLE_ADMIN, now.ROLE_MODERATOR, now.ROLE_HELPER].map(at).filter((x) => x !== undefined);
  return order.some((x, i) => i > 0 && x >= order[i - 1]) ? 'On the server, Admin must stand above Moderator, and Moderator above Helper.' : null;
}

/** Why a value can't be saved, or the value as it is stored. Null as the value means the default. */
export async function check(env: Env, k: string, v: unknown): Promise<{ problem: string } | { v: string }> {
  if (has(LIMITS, k)) {
    const l = LIMITS[k];
    return typeof v === 'number' && Number.isInteger(v) && v >= l.min && v <= l.max ? { v: String(v) } : { problem: `Pick a whole number from ${l.min} to ${l.max}.` };
  }
  if (has(SWITCHES, k)) return typeof v === 'boolean' ? { v: v ? '1' : '0' } : { problem: 'On or off.' };
  if (typeof v !== 'string' || !/^\d{1,20}$/.test(v)) return { problem: 'Pick one from the list.' };
  const problem = has(CHANNELS, k) ? channelProblem(env, k, v, await call<Channel[]>(env, 'GET', `/guilds/${env.GUILD_ID}/channels`))
    : has(ROLES, k) ? roleProblem(env, k, v, await call<Role[]>(env, 'GET', `/guilds/${env.GUILD_ID}/roles`)) : 'There is no such setting.';
  return problem ? { problem } : { v };
}
/** The name of a setting for the change log, or undefined when there is none. */
export const nameOf = (k: string): string | undefined =>
  has(LIMITS, k) ? LIMITS[k].name : has(SWITCHES, k) ? SWITCHES[k].name : has(CHANNELS, k) ? `${CHANNELS[k].name} channel` : has(ROLES, k) ? `${ROLES[k].name} role` : undefined;
/** The value a setting has when the owner set none. "plain" is the environment without the owner's changes. */
export const defaultOf = (plain: Env, k: string): string =>
  has(LIMITS, k) ? String(LIMITS[k].def) : has(SWITCHES, k) ? '1' : has(CHANNELS, k) || has(ROLES, k) ? plain[k as IdName] : '';

/** How long a one-time link works, and how long a sign-in lasts. */
export const LINK_LASTS = 5 * MINUTE, SIGNIN_LASTS = 12 * 60 * MINUTE;
