// The staff commands. Each one checks the ladder (src/roles.ts), asks Discord to act, writes a case, and says so in
// mod-log. The person is told what happened and why by direct message, when they take those.
import { YEAR, DAY, MINUTE, type Env, type Member, type User } from './env';
import { call, clearNo, dm, DiscordError, enough, sendMessage, staffPost } from './discord';
import { HELPER, refusal } from './roles';
import { MARKS } from './commands';
import { FIGURE, GOLD, RED } from './look';
import { limit } from './settings';
import { failed } from './metrics';
import { getState } from './state';
import { ticketLines } from './tickets/index';

export interface Ask {
  me: User; rank: number; now: number; channel: string;
  /** The value of one option of the command. */
  get: <T extends string | number | boolean>(name: string) => T | undefined;
  sub?: string;
  /** Who agreed, for a ban that took two (src/staff/second.ts). */
  agreed?: string;
  target?: { id: string; name: string; member?: Member & { communication_disabled_until?: string | null } };
}

const when = (ms: number, style = 'f') => `<t:${Math.floor(ms / 1000)}:${style}>`;
export const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Plain words for what Discord refused. */
export function why(e: unknown): string {
  if (!clearNo(e)) return `Discord ${e instanceof DiscordError ? 'had a problem' : "didn't answer in time"}. Check whether it happened before trying again.`;
  if (e.status === 403) return "Discord doesn't let me do that. My role may be below theirs, or a permission is missing.";
  if (e.status === 404) return "Discord can't find that person or thing.";
  if (e.status === 429) return 'Discord asks me to slow down. Try again in a minute.';
  return `Discord refused it (${e.status}).`;
}

/** Bans and timeouts of the same person by two of the staff at once would mix up when they end: the first one counts. */
const AT_ONCE = 15_000, ONE_AT_A_TIME = ['ban', 'timeout'];
/** The number of the new case, or null when somebody else is doing the same right now. */
async function newCase(env: Env, a: Ask, kind: string, reason: string, until: number | null = null): Promise<number | null> {
  const r = await env.DB.prepare(`INSERT INTO cases (user_id, staff_id, kind, reason, until, at) SELECT ?1, ?2, ?3, ?4, ?5, ?6
    WHERE NOT EXISTS (SELECT 1 FROM cases WHERE user_id = ?1 AND kind = ?3 AND at > ?7 AND staff_id <> ?2) RETURNING id`)
    .bind(a.target!.id, a.me.id, kind, reason, until, a.now, ONE_AT_A_TIME.includes(kind) ? a.now - AT_ONCE : Number.MAX_SAFE_INTEGER).first<{ id: number }>();
  return r?.id ?? null;
}

export function log(env: Env, now: number, title: string, lines: string[]): Promise<boolean> {
  return staffPost(env, env.CH_LOG, { embeds: [{ title: `${FIGURE.scales} ${title}`, color: /: (ban|kick)\b(?! (ended|lifted))/.test(title) ? RED : GOLD, description: lines.join('\n'), timestamp: new Date(now).toISOString() }] }, now);
}
const whom = (a: Ask) => `**Who:** <@${a.target!.id}> (${a.target!.name}, ${a.target!.id})`;
/** Someone's name in an answer. Discord shows a mention of a person outside the server as a bare number. */
const named = (a: Ask) => a.target!.member ? `<@${a.target!.id}>` : `${a.target!.name} (${a.target!.id})`;
const by = (a: Ask) => `**By:** <@${a.me.id}>${a.agreed ? `\n**Agreed by:** <@${a.agreed}>` : ''}`;
const noLog = '\nI could not write this in mod-log: check my permissions there.';

interface Act { kind: string; done: string; told?: string; until?: number | null; run?: (audit: string) => Promise<unknown>; undo?: () => Promise<unknown>; before?: (id: number) => Promise<unknown> }

/** The one path every action on a person takes: case, message to them, the action, mod-log. */
async function act(env: Env, a: Ask, x: Act): Promise<string> {
  const reason = oneLine(a.get<string>('reason') ?? '');
  const id = await newCase(env, a, x.kind, reason, x.until ?? null);
  if (id === null) return `Somebody else is giving this person a ${x.kind} right now. Look at /history in a moment, and try again if it isn't enough.`;
  await x.before?.(id);
  // Told first: once someone is out of the server, the bot can no longer write to them.
  const told = x.told ? await dm(env, a.target!.id, `${x.told}\n**Reason:** ${reason}\nTo ask about it, write to ${env.CONTACT}.`) : undefined;
  try {
    await x.run?.(`case ${id}, by ${a.me.username}: ${reason}`);
  } catch (e) {
    // Only a clear no from Discord means that nothing happened. Otherwise it may have, so the case stays.
    if (clearNo(e)) {
      await env.DB.prepare('DELETE FROM cases WHERE id = ?').bind(id).run();
      await x.undo?.();
      if (told) await call(env, 'DELETE', `/channels/${told.channel}/messages/${told.id}`).catch(() => undefined);
    } else {
      await log(env, a.now, `Case ${id}: ${x.kind}, not confirmed`, [whom(a), by(a), `**Reason:** ${reason}`, "Discord gave no clear answer. Please check by hand."]);
    }
    return why(e);
  }
  const logged = await log(env, a.now, `Case ${id}: ${x.kind}`, [whom(a), by(a), `**Reason:** ${reason}`, ...(x.until ? [`**Until:** ${when(x.until)}`] : [])]);
  return `${x.done} (case ${id})${x.told && !told ? ". They don't take direct messages, so they were not told why" : ''}.${logged ? '' : noLog}`;
}

const member = (env: Env, id: string) => `/guilds/${env.GUILD_ID}/members/${id}`;
const banPath = (env: Env, id: string) => `/guilds/${env.GUILD_ID}/bans/${id}`;

/** The ban on someone, or null. */
export async function banOf(env: Env, id: string): Promise<{ reason: string | null } | null> {
  try { return await call<{ reason: string | null }>(env, 'GET', banPath(env, id)); } catch (e) {
    if (e instanceof DiscordError && e.status === 404) return null;
    throw e;
  }
}

async function warn(env: Env, a: Ask): Promise<string> {
  const text = await act(env, a, { kind: 'warning', done: `Warned <@${a.target!.id}>`, told: 'You were warned on the Pantheon server.' });
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM cases WHERE user_id = ? AND kind = 'warning' AND void = 0 AND at > ?").bind(a.target!.id, a.now - YEAR).first<{ n: number }>();
  return `${text} Warnings in the last year: ${n!.n}.`;
}

async function timeout(env: Env, a: Ask): Promise<string> {
  const minutes = a.get<number>('length')!;
  const most = limit(env, 'HELPER_TIMEOUT');
  if (a.rank === HELPER && minutes > most) return `A Helper can time someone out for up to ${most % 60 ? `${most} minutes` : most === 60 ? '1 hour' : `${most / 60} hours`}. Ask a Moderator for longer.`;
  const until = a.now + minutes * MINUTE;
  // Discord keeps one timeout for each person: a shorter one would cut a longer one short.
  const running = Date.parse(a.target!.member!.communication_disabled_until ?? '') || 0;
  if (running > until) return `They are already timed out until ${when(running)}. That is longer, so I left it.`;
  return act(env, a, {
    kind: 'timeout', until, done: `Timed out <@${a.target!.id}> until ${when(until)}`,
    told: `You can't write on the Pantheon server until ${when(until)}.`,
    run: (audit) => call(env, 'PATCH', member(env, a.target!.id), { communication_disabled_until: new Date(until).toISOString() }, audit)
  });
}

const untimeout = (env: Env, a: Ask) => act(env, a, {
  kind: 'timeout ended', done: `<@${a.target!.id}> can write again`, told: 'You can write on the Pantheon server again.',
  run: (audit) => call(env, 'PATCH', member(env, a.target!.id), { communication_disabled_until: null }, audit)
});

const kick = (env: Env, a: Ask) => act(env, a, {
  kind: 'kick', done: `Removed <@${a.target!.id}>`, told: 'You were removed from the Pantheon server.',
  run: (audit) => call(env, 'DELETE', member(env, a.target!.id), undefined, audit)
});

/** Whether the bot would lift this person's ban by itself one day. */
export const ends = async (env: Env, id: string): Promise<boolean> => !!(await env.DB.prepare('SELECT 1 FROM bans WHERE user_id = ?').bind(id).first());

async function ban(env: Env, a: Ask): Promise<string> {
  const id = a.target!.id, days = a.get<number>('length')!, until = days ? a.now + days * DAY : null;
  const drop = () => env.DB.prepare('DELETE FROM bans WHERE user_id = ?').bind(id).run();
  if (await banOf(env, id)) {
    if (until || !(await ends(env, id))) return 'They are already banned. To change how long, use /unban first.';
    return act(env, a, { kind: 'ban', done: `${named(a)} was banned for a while, and now is for good`, run: drop });
  }
  return act(env, a, {
    kind: 'ban', until, done: `Banned ${named(a)} ${until ? `until ${when(until)}` : 'for good'}`,
    // Someone who is not in the server gets no message: the bot shares no server with them.
    told: a.target!.member ? `You were banned from the Pantheon server${until ? ` until ${when(until)}` : ''}.` : undefined,
    // Written before the ban: if the bot stops between the two, a ban meant to end still ends.
    before: async (n) => { await drop(); if (until) await env.DB.prepare('INSERT INTO bans (user_id, case_id, until) VALUES (?, ?, ?)').bind(id, n, until).run(); },
    undo: drop,
    run: (audit) => call(env, 'PUT', banPath(env, id), { delete_message_seconds: a.get<number>('delete') ?? 0 }, audit)
  });
}

async function unban(env: Env, a: Ask): Promise<string> {
  if (!(await banOf(env, a.target!.id))) return 'They are not banned.';
  return act(env, a, {
    kind: 'ban lifted', done: `${named(a)} can join again`,
    run: async (audit) => {
      await call(env, 'DELETE', banPath(env, a.target!.id), undefined, audit);
      await env.DB.prepare('DELETE FROM bans WHERE user_id = ?').bind(a.target!.id).run();
    }
  });
}

/**
 * Work that is due is taken in no order, here and in the other jobs of this kind: one that can't be done, such as a message
 * in a channel the bot lost, would otherwise stand first at every run and hold up the rest.
 */
export const DUE = 'ORDER BY RANDOM()';
/** Lifts the timed bans that have ended. A ban somebody set again by hand is not this bot's, and stays. */
export async function endBans(env: Env, now: number): Promise<void> {
  const { results } = await env.DB.prepare(`SELECT user_id, case_id FROM bans WHERE until <= ? ${DUE} LIMIT 10`).bind(now).all<{ user_id: string, case_id: number }>();
  for (const b of results) {
    if (enough(env)) return;
    try {
      const mine = (await banOf(env, b.user_id))?.reason?.startsWith(`case ${b.case_id},`);
      if (mine) await call(env, 'DELETE', banPath(env, b.user_id), undefined, `case ${b.case_id} has ended`);
      await env.DB.prepare('DELETE FROM bans WHERE user_id = ?').bind(b.user_id).run();
      if (mine) await log(env, now, `Case ${b.case_id}: ban ended`, [`**Who:** <@${b.user_id}> (${b.user_id})`]);
    } catch (e) { await failed(env, 'ending a ban', e); }   // tried again in ten minutes
  }
}

async function clear(env: Env, a: Ask): Promise<string> {
  // Discord gives this bot the messages without their words: it may not read them, and only needs their ids.
  const last = await call<{ id: string, author: User, timestamp: string, pinned?: boolean }[]>(env, 'GET', `/channels/${a.channel}/messages?limit=100`);
  const ids = last.filter((m) => !m.pinned && (!a.target || m.author.id === a.target.id) && a.now - Date.parse(m.timestamp) < 14 * DAY - 10 * MINUTE)
    .slice(0, a.get<number>('count')!).map((m) => m.id);
  if (!ids.length) return 'Nothing to delete here. Discord only lets me delete messages of the last 14 days, and I leave pinned ones.';
  const audit = `/clear by ${a.me.username}`;
  if (ids.length === 1) await call(env, 'DELETE', `/channels/${a.channel}/messages/${ids[0]}`, undefined, audit);
  else await call(env, 'POST', `/channels/${a.channel}/messages/bulk-delete`, { messages: ids }, audit);
  const logged = await log(env, a.now, 'Messages deleted', [`**Where:** <#${a.channel}>`, `**How many:** ${ids.length}`, ...(a.target ? [whom(a)] : []), by(a)]);
  return `Deleted ${ids.length} message${ids.length === 1 ? '' : 's'}.${logged ? '' : noLog}`;
}

export async function history(env: Env, a: Ask): Promise<string> {
  const { results } = await env.DB.prepare('SELECT * FROM cases WHERE user_id = ? AND at > ? ORDER BY id DESC LIMIT 15').bind(a.target!.id, a.now - YEAR)
    .all<{ id: number, kind: string, reason: string, staff_id: string, at: number, void: number }>();
  const tickets = await ticketLines(env, a.target!.id, a.rank, a.now);
  if (!results.length && !tickets.length) return `Nothing about ${named(a)} in the last year.`;
  const lines = results.map((c) => {
    const reason = c.reason.length > 60 ? `${c.reason.slice(0, 60)}...` : c.reason;
    return `${c.void ? '~~' : ''}**${c.id}** ${c.kind}, ${when(c.at, 'd')}, by <@${c.staff_id}>: ${reason}${c.void ? '~~ (struck out)' : ''}`;
  });
  return `The newest about ${named(a)} (up to 15):\n${[...lines, ...tickets].join('\n')}`.slice(0, 2000);
}

async function pardon(env: Env, a: Ask): Promise<string> {
  const id = a.get<number>('case')!;
  const c = await env.DB.prepare("UPDATE cases SET void = 1 WHERE id = ? AND kind = 'warning' AND void = 0 AND user_id <> ? RETURNING user_id").bind(id, a.me.id).first<{ user_id: string }>();
  if (!c) return `Case ${id} is not a warning that I can strike out.`;
  const logged = await log(env, a.now, `Case ${id}: warning struck out`, [`**Who:** <@${c.user_id}> (${c.user_id})`, by(a), `**Reason:** ${oneLine(a.get<string>('reason')!)}`]);
  await dm(env, c.user_id, 'A warning you got on the Pantheon server was struck out. It no longer counts.');
  return `Struck out case ${id}.${logged ? '' : noLog}`;
}

async function role(env: Env, a: Ask): Promise<string> {
  const which = a.get<string>('role')!, name = which === 'moderator' ? 'Moderator' : 'Helper';
  const id = which === 'moderator' ? env.ROLE_MODERATOR : env.ROLE_HELPER;
  if (!id) return `The ${name} role is not set up yet.`;
  const give = a.sub === 'give';
  if (a.target!.member!.roles.includes(id) === give) return give ? `They already are a ${name}.` : `They are not a ${name}.`;
  await call(env, give ? 'PUT' : 'DELETE', `${member(env, a.target!.id)}/roles/${id}`, undefined, `/role by ${a.me.username}`);
  const logged = await log(env, a.now, `${name} role ${give ? 'given' : 'taken'}`, [whom(a), by(a)]);
  return `<@${a.target!.id}> is ${give ? `now a ${name}` : `no longer a ${name}`}.${logged ? '' : noLog}`;
}

export const KNOWN_MOST = 8;
async function known(env: Env, a: Ask): Promise<string> {
  if (a.sub === 'remove') {
    const r = await env.DB.prepare('DELETE FROM known WHERE id = ?').bind(a.get<number>('number')!).run();
    return r.meta.changes ? 'Removed. /status no longer shows it.' : 'There is no known problem with that number.';
  }
  return await addKnown(env, a.get<string>('text')!, a.now) ? 'Added. /status shows it now.' : `/status shows at most ${KNOWN_MOST}. Remove one first.`;
}
/** Adds a known problem, unless the list is full. The dashboard uses this too. */
export async function addKnown(env: Env, text: string, now: number): Promise<boolean> {
  return !!(await env.DB.prepare('INSERT INTO known (text, at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM known) < ?').bind(oneLine(text), now, KNOWN_MOST).run()).meta.changes;
}

interface Channel { id: string; type: number; parent_id?: string; owner_id?: string; applied_tags?: string[]; available_tags?: { id: string, name: string }[] }
async function mark(env: Env, a: Ask): Promise<string> {
  const as = a.get<string>('as')!;
  const post = await call<Channel>(env, 'GET', `/channels/${a.channel}`);
  const forum = post.parent_id ? await call<Channel>(env, 'GET', `/channels/${post.parent_id}`) : null;
  if (!forum || forum.type !== 15 || !post.owner_id) return 'Use this inside a post of the help or ideas forum.';
  const version = await getState(env, 'release');
  if (as === 'Released' && !version) return "I don't know the newest version yet. Try again in ten minutes.";
  const text: Record<string, string> = {
    Answered: 'This has been answered. If it is still open for you, just write here.',
    Planned: 'This is planned. You will get a message here when it is out.',
    Fixed: 'This is fixed, and comes with a new version of Pantheon. You will get a message here when it is out.',
    Released: `This is out in ${version}. Pantheon offers it under **Settings > Update**.`,
    Closed: 'This post is closed now. Thank you for writing it.'
  };
  const tags = forum.available_tags ?? [];
  const tag = tags.find((t) => t.name === as);
  const others = (post.applied_tags ?? []).filter((id) => !MARKS.includes(tags.find((t) => t.id === id)?.name ?? ''));
  if (tag) await call(env, 'PATCH', `/channels/${post.id}`, { applied_tags: [tag.id, ...others].slice(0, 5) }, `/mark by ${a.me.username}`);
  await sendMessage(env, post.id, { content: `<@${post.owner_id}> ${text[as]}`, allowed_mentions: { users: [post.owner_id] } });
  if (as === 'Closed') await call(env, 'PATCH', `/channels/${post.id}`, { archived: true, locked: true }, `/mark by ${a.me.username}`);
  return `Marked as ${as} and told the author.${tag ? '' : ` This forum has no "${as}" tag, so I set none.`}`;
}

// Which commands need the person to be in the server, and which name a person at all.
const IN_SERVER = new Set(['warn', 'timeout', 'untimeout', 'kick', 'role']);
const RUN: Record<string, (env: Env, a: Ask) => Promise<string>> = { warn, timeout, untimeout, kick, ban, unban, clear, history, pardon, role, known, mark };

/** Why this person can't do this to that one now, or null. */
export async function check(env: Env, name: string, a: Ask): Promise<string | null> {
  if (a.target && name !== 'clear' && name !== 'history') {
    const no = refusal(env, { id: a.me.id, rank: a.rank }, a.target);
    if (no) return no;
    if (IN_SERVER.has(name) && !a.target.member) return 'That person is not in the server.';
  }
  // One staff account in the wrong hands must not empty the server. The milder steps have a day's total of their own.
  const removes = name === 'kick' || name === 'ban';
  if (removes || ['warn', 'timeout', 'untimeout', 'unban'].includes(name)) {
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM cases WHERE staff_id = ? AND kind IN (${removes ? "'kick', 'ban'" : "'warning', 'timeout', 'timeout ended', 'ban lifted'"}) AND at > ?`).bind(a.me.id, a.now - DAY).first<{ n: number }>();
    const most = limit(env, removes ? 'REMOVALS_A_DAY' : 'ACTIONS_A_DAY');
    if (n!.n >= most) return `You have ${removes ? `removed ${most} people` : `given ${most} warnings, timeouts and the like`} in the last 24 hours, which is my limit. An Admin can go on in Discord itself.`;
  }
  return null;
}
export async function moderate(env: Env, name: string, a: Ask): Promise<string> {
  const no = await check(env, name, a);
  if (no) return no;
  try { return await RUN[name](env, a); } catch (e) {
    await failed(env, `/${name}`, e);
    return why(e);
  }
}
