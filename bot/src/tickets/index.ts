// Tickets: a person asks to talk to the staff, and gets a private room with the right ones. A staff member claims it, and
// closes it with an outcome. The bot reads nothing that is written there: it keeps who, what kind, who took care of it,
// when, and the outcome. The room is deleted a day after closing.
import { DAY, HOUR, MINUTE, YEAR, type Env, type Interaction } from '../env';
import { call, DiscordError, enough, post, say, staffPost, type Out } from '../discord';
import { card, FIGURE } from '../look';
import { failed } from '../metrics';
import { log, oneLine, why } from '../moderation';
import { ADMIN, MODERATOR, RANK_NAMES, rank } from '../roles';
import { count } from '../limits';
import { limit, on } from '../settings';
import { getState, setState } from '../state';
import { noticed } from '../staff/area';
import { deskChannel, drop, exists, isKind, KINDS, quiet, sweep, textRoom, undo, type Kind, type Listed } from './rooms';
import { endCalls } from './calls';

/** Rooms hold more about a person than notice 10 says: tickets start with the notice that names them. */
export const NOTICE_WITH_TICKETS = 11;
/** Discord allows 50 channels in a group. Closed rooms wait a day in it, and calls need some too. */
export const ROOMS_MOST = 40;
const PAUSE = 10 * MINUTE, REMIND = 30 * MINUTE, TELL_ADMINS = 3 * HOUR;

export interface Ticket {
  id: number; user_id: string; kind: Kind; room: string | null; alert_channel: string | null; alert_id: string | null;
  staff_id: string | null; claimed: number | null; reminded: number; at: number; closed: number | null; outcome: string | null;
}
export const ticketOf = (env: Env, id: number) => env.DB.prepare('SELECT * FROM tickets WHERE id = ?').bind(id).first<Ticket>();
export const button = (label: string, custom_id: string, style = 2) => ({ type: 2, style, label, custom_id });
export const row = (...components: object[]) => [{ type: 1, components }];

/** Where the staff hear of it. A complaint about staff is told to the Admins only. */
export const staffChannel = (env: Env, kind: Kind): string => kind === 'staff' ? env.CH_ADMIN : env.CH_MODERATORS;
/** Whether this person may take care of it: one of the staff, high enough, and not on their own ticket. */
export const mayHandle = (env: Env, i: Interaction, t: Ticket): boolean => t.user_id !== i.member!.user.id && rank(env, i.member) >= KINDS[t.kind].needs;
const tooLow = (t: Ticket) => `This takes ${KINDS[t.kind].needs === ADMIN ? 'an' : 'a'} ${RANK_NAMES[KINDS[t.kind].needs]}${KINDS[t.kind].needs < ADMIN ? ' or higher' : ''}, and not the one who opened it.`;

// ---- Opening ----
export const ready = async (env: Env): Promise<boolean> => on(env, 'TICKETS') && await noticed(env, NOTICE_WITH_TICKETS) && !!(await getState(env, 'tickets_desk'));

/** Why this person can't open one now, or null. */
async function refused(env: Env, user: string, now: number): Promise<string | null> {
  if (!(await ready(env))) return `Tickets are closed for now. Please write to ${env.CONTACT}.`;
  const block = await env.DB.prepare('SELECT until FROM ticket_blocks WHERE user_id = ? AND until > ?').bind(user, now).first<{ until: number }>();
  if (block) return `You can open a ticket again <t:${Math.floor(block.until / 1000)}:R>. For anything urgent, write to ${env.CONTACT}.`;
  const t = await env.DB.prepare('SELECT * FROM tickets WHERE user_id = ? AND closed IS NULL').bind(user).first<Ticket>();
  if (!t) {
    const last = await env.DB.prepare('SELECT MAX(closed) AS at FROM tickets WHERE user_id = ?').bind(user).first<{ at: number | null }>();
    return last?.at && now - last.at < PAUSE ? `Your last ticket was just closed. You can open another <t:${Math.floor((last.at + PAUSE) / 1000)}:R>.` : null;
  }
  // A room that somebody deleted by hand, or that was never finished, must not shut the person out.
  // The form has to open within three seconds, so a slow answer counts as a yes.
  const there = (room: string) => Promise.race([exists(env, room).catch(() => true), new Promise<boolean>((ok) => setTimeout(ok, 1500, true))]);
  if (t.room ? await there(t.room) : now - t.at < MINUTE) return t.room ? `You have an open ticket: <#${t.room}>` : 'Your ticket is being opened.';
  await roomGone(env, t, now);
  return null;
}
/** Somebody deleted the room by hand: the ticket is over with it, and so is a call in it. */
async function roomGone(env: Env, t: Ticket, now: number): Promise<void> {
  await env.DB.prepare("UPDATE tickets SET closed = ?, outcome = 'The room was gone', room_gone = 1 WHERE id = ? AND closed IS NULL").bind(now, t.id).run();
  await endCalls(env, t.id).catch((e) => failed(env, 'closing a ticket', e));
  await showAlert(env, t, true);
}
/** The button in talk-to-staff, and /ticket: a small form. */
export async function form(env: Env, i: Interaction, now: number): Promise<object> {
  const no = await refused(env, i.member!.user.id, now);
  if (no) return say(no);
  return {
    type: 9, data: {
      custom_id: 'ticket:opened', title: 'Talk to staff', components: [
        { type: 18, label: 'What is it about?', component: { type: 3, custom_id: 'kind', placeholder: 'Pick one', options: Object.entries(KINDS).map(([value, k]) => ({ value, label: k.name, description: k.about })) } },
        { type: 18, label: 'In a few words', description: 'You can say more in the room.', component: { type: 4, custom_id: 'words', style: 2, min_length: 5, max_length: 1000, required: true } }
      ]
    }
  };
}
const field = (i: Interaction, id: string) => i.data!.components?.find((c) => c.component?.custom_id === id)?.component;

const alert = (t: Pick<Ticket, 'id' | 'user_id' | 'kind' | 'room' | 'staff_id'>, closed = false): Out => ({
  embeds: [card(`${FIGURE.torch} Ticket ${t.id}: ${KINDS[t.kind].name}`, [
    `**Who:** <@${t.user_id}>`, `**Room:** ${closed ? 'closed' : `<#${t.room}>`}`, `**Taken care of by:** ${t.staff_id ? `<@${t.staff_id}>` : 'nobody yet'}`
  ].join('\n'))],
  components: closed ? [] : row(t.staff_id ? button('Take over or give back', `ticket:claim:${t.id}`) : button('Claim', `ticket:claim:${t.id}`, 3))
});

export async function opened(env: Env, i: Interaction, now: number): Promise<string> {
  const me = i.member!.user, kind = field(i, 'kind')?.values?.[0], words = field(i, 'words')?.value;
  if (!isKind(kind) || !words) return "I couldn't read that form.";
  const no = await refused(env, me.id, now);
  if (no) return no;
  const rooms = await env.DB.prepare('SELECT COUNT(*) AS n FROM tickets WHERE room_gone = 0').first<{ n: number }>();
  const each = limit(env, 'TICKETS_EACH');
  if (rooms!.n >= ROOMS_MOST) return `All rooms are taken right now. Please try later, or write to ${env.CONTACT}.`;
  if (await count(env, `ticket:${me.id}`, now) > each) return `You have opened ${each} tickets today. For anything urgent, write to ${env.CONTACT}.`;
  // The database holds one open ticket for each person, so two presses at once make one room.
  const made = await env.DB.prepare('INSERT INTO tickets (user_id, kind, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING id').bind(me.id, kind, now).first<{ id: number }>();
  if (!made) return 'Your ticket is being opened.';
  let room: string | undefined;
  try {
    room = await textRoom(env, made.id, kind, me.id);
    await post(env, room, {
      content: `<@${me.id}>`, users: [me.id],
      embeds: [card(`${FIGURE.torch} ${KINDS[kind].name}`, `>>> ${words}`), {
        color: 0xC9A24A, description: [
          kind === 'staff' ? '- **Who sees this room:** you and the Admins.' : `- **Who sees this room:** you and the staff, from ${RANK_NAMES[KINDS[kind].needs]} up.`,
          '- **Next:** one of them takes care of it and writes to you here.',
          '- **After it is closed:** this room and everything in it is deleted a day later.',
          ...(kind === 'staff' ? [`- **About an Admin?** Then write to ${env.CONTACT} instead.`] : [])
        ].join('\n')
      }],
      components: row(button('Claim (staff)', `ticket:claim:${made.id}`), button('Ask for a voice call', `ticket:call:${made.id}`), button('Close', `ticket:close:${made.id}`, 4))
    });
    await env.DB.prepare('UPDATE tickets SET room = ? WHERE id = ?').bind(room, made.id).run();
  } catch (e) {
    await failed(env, 'opening a ticket', e);
    if (room) await undo(env, room, `ticket-${made.id}`);
    await env.DB.prepare('DELETE FROM tickets WHERE id = ?').bind(made.id).run();
    return `That didn't work. Please write to ${env.CONTACT}.`;
  }
  const where = staffChannel(env, kind);
  try {
    const { id } = await post(env, where, alert({ id: made.id, user_id: me.id, kind, room, staff_id: null }));
    await env.DB.batch([
      env.DB.prepare('UPDATE tickets SET alert_channel = ?, alert_id = ? WHERE id = ?').bind(where, id, made.id),
      env.DB.prepare('INSERT INTO posts (message_id, channel_id, at) VALUES (?, ?, ?)').bind(id, where, now)   // deleted after a year
    ]);
  } catch (e) { await failed(env, 'telling the staff of a ticket', e); }   // the reminder tells them
  return `Your room is open: <#${room}>`;
}

// ---- Taking care of it ----
async function showAlert(env: Env, t: Ticket, closed = false): Promise<void> {
  if (!t.alert_id) return;
  const m = alert(t, closed);
  await call(env, 'PATCH', `/channels/${t.alert_channel}/messages/${t.alert_id}`, { embeds: m.embeds, components: m.components, allowed_mentions: { parse: [] } }).catch((e) => failed(env, 'ticket message', e));
}
async function claim(env: Env, i: Interaction, t: Ticket, now: number): Promise<string> {
  const me = i.member!.user.id, mine = rank(env, i.member);
  if (!mayHandle(env, i, t)) return tooLow(t);
  if (t.staff_id && t.staff_id !== me && mine < MODERATOR) return `<@${t.staff_id}> takes care of this. A Moderator can take it over.`;
  if (t.kind === 'appeal' && mine < ADMIN && t.staff_id !== me
    && await env.DB.prepare('SELECT 1 FROM cases WHERE user_id = ? AND staff_id = ? AND at > ?').bind(t.user_id, me, now - YEAR).first()) return 'You acted on this person before, so somebody else should look at the appeal.';
  const next = t.staff_id === me ? null : me;
  // Only one press can win.
  const won = await env.DB.prepare('UPDATE tickets SET staff_id = ?, claimed = ? WHERE id = ? AND closed IS NULL AND staff_id IS ? RETURNING id').bind(next, next && now, t.id, t.staff_id).first();
  if (!won) return 'Somebody else was faster.';
  // It is theirs now, whatever becomes of this message: pressing again would give it back.
  try { await post(env, t.room!, { content: next ? `<@${me}> takes care of this now. <@${t.user_id}>` : `<@${me}> gave this back. Another of the staff will take over.`, users: next ? [t.user_id] : [] }); } catch (e) {
    if (e instanceof DiscordError && e.status === 404) { await roomGone(env, t, now); return 'Somebody deleted the room of this ticket, so it is closed.'; }
    await failed(env, 'ticket', e);
  }
  await showAlert(env, { ...t, staff_id: next });
  return next ? `It is yours: <#${t.room}>` : 'Given back.';
}

const AGAIN: Record<string, [string, number]> = { yes: ['Yes', 0], week: ['Not for a week', 7 * DAY], month: ['Not for 30 days', 30 * DAY] };
function closing(env: Env, i: Interaction, t: Ticket): object {
  if (t.user_id === i.member!.user.id) return { type: 4, data: { flags: 64, content: 'Close this ticket? The room and everything in it is deleted a day later.', components: row(button('Yes, close it', `ticket:done:${t.id}`, 4)) } };
  if (!mayHandle(env, i, t)) return say(tooLow(t));
  return {
    type: 9, data: {
      custom_id: `ticket:closed:${t.id}`, title: `Close ticket ${t.id}`, components: [
        { type: 18, label: 'What came out of it?', description: 'Kept for a year. The room is not, so write what matters.', component: { type: 4, custom_id: 'outcome', style: 2, min_length: 3, max_length: 500, required: true } },
        { type: 18, label: 'May they open another ticket?', component: { type: 3, custom_id: 'again', options: Object.entries(AGAIN).map(([value, [label]]) => ({ value, label, default: value === 'yes' })) } }
      ]
    }
  };
}
async function close(env: Env, t: Ticket, by: string, outcome: string, block: number, now: number): Promise<string> {
  const won = await env.DB.prepare('UPDATE tickets SET closed = ?, closed_by = ?, outcome = ? WHERE id = ? AND closed IS NULL RETURNING id').bind(now, by, outcome, t.id).first();
  if (!won) return 'This ticket is closed already.';
  if (block) await env.DB.prepare('INSERT INTO ticket_blocks (user_id, staff_id, until) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET staff_id = excluded.staff_id, until = excluded.until').bind(t.user_id, by, now + block).run();
  // Closed is closed: what goes wrong below is counted, and the room goes in any case.
  const step = async (what: () => Promise<unknown>) => { try { await what(); } catch (e) { await failed(env, 'closing a ticket', e); } };
  await step(() => endCalls(env, t.id));
  await step(() => post(env, t.room!, { embeds: [card(`${FIGURE.torch} Closed`, `**By:** <@${by}>\nThis room is deleted <t:${Math.floor((now + DAY) / 1000)}:R>.`)] }));
  await step(() => quiet(env, t.room!, t.user_id));
  await showAlert(env, t, true);
  const lines = [
    `**Who:** <@${t.user_id}> (${t.user_id})`, `**Taken care of by:** ${t.staff_id ? `<@${t.staff_id}>` : 'nobody'}`, `**Closed by:** <@${by}>`,
    `**Outcome:** ${t.kind === 'private' ? 'private, see /history' : oneLine(outcome)}`, ...(block ? [`**No new ticket until:** <t:${Math.floor((now + block) / 1000)}:f>`] : [])
  ];
  const title = `Ticket ${t.id} closed: ${KINDS[t.kind].name}`, undo = block ? row(button('Allow tickets again', `ticket:allow:${t.id}`)) : [];
  if (t.kind === 'staff' || block) await staffPost(env, staffChannel(env, t.kind), { embeds: [card(`${FIGURE.scales} ${title}`, lines.join('\n'))], components: undo }, now);
  if (t.kind !== 'staff') await log(env, now, title, lines);
  return 'Closed.';
}

/** Buttons and forms whose id begins with "ticket:". The words come back as an answer only that person sees. */
export function pressed(env: Env, i: Interaction, now: number): { now: Promise<object> } | { later: Promise<string | Out> } {
  const [, what, id] = i.data!.custom_id!.split(':'), me = i.member!.user.id;
  const guard = async (work: () => Promise<string>) => { try { return await work(); } catch (e) { await failed(env, 'ticket', e); return why(e); } };
  if (what === 'new') return { now: form(env, i, now) };
  if (what === 'opened') return { later: guard(() => opened(env, i, now)) };
  if (what === 'close') return { now: (async () => { const t = await ticketOf(env, Number(id)); return !t || t.closed ? say('This ticket is closed already.') : closing(env, i, t); })() };
  return {
    later: guard(async () => {
      const t = await ticketOf(env, Number(id));
      if (!t) return 'That ticket is gone.';
      if (what === 'allow') {
        if (!mayHandle(env, i, t)) return tooLow(t);
        await env.DB.prepare('DELETE FROM ticket_blocks WHERE user_id = ?').bind(t.user_id).run();
        return `<@${t.user_id}> can open tickets again.`;
      }
      if (t.closed) return 'This ticket is closed already.';
      if (what === 'claim') return claim(env, i, t, now);
      if (what === 'done') return t.user_id === me ? close(env, t, me, 'Closed by the person who opened it', 0, now) : 'Only the one who opened it can do that.';
      if (what === 'closed') {
        const outcome = field(i, 'outcome')?.value;
        if (!mayHandle(env, i, t)) return tooLow(t);
        return outcome ? close(env, t, me, outcome, AGAIN[field(i, 'again')?.values?.[0] ?? 'yes']?.[1] ?? 0, now) : "I couldn't read that form.";
      }
      return "I don't know that button.";
    })
  };
}

/** The tickets of a person for /history: only the kinds that this rung sees, and never a complaint about staff. */
export async function ticketLines(env: Env, user: string, rung: number, now: number): Promise<string[]> {
  const { results } = await env.DB.prepare("SELECT * FROM tickets WHERE user_id = ? AND kind <> 'staff' AND closed IS NOT NULL AND at > ? ORDER BY id DESC LIMIT 5").bind(user, now - YEAR).all<Ticket>();
  return results.filter((t) => rung >= KINDS[t.kind].needs).map((t) => `Ticket **${t.id}** (${KINDS[t.kind].name.toLowerCase()}), <t:${Math.floor(t.at / 1000)}:d>: ${(t.outcome ?? '').slice(0, 100)}`);
}

// ---- Every ten minutes ----
/** The channel with the button: made once, when the notice that names tickets is live and the bot has the right. */
export async function desk(env: Env): Promise<void> {
  if (!on(env, 'TICKETS') || !(await noticed(env, NOTICE_WITH_TICKETS)) || await getState(env, 'tickets_desk')) return;
  let channel = await getState(env, 'tickets_channel');
  if (!channel) {
    try { channel = await deskChannel(env); } catch (e) {
      if (e instanceof DiscordError && e.status === 403) return;   // the owner has not given the right yet
      throw e;
    }
    await setState(env, 'tickets_channel', channel);
  }
  const { id } = await post(env, channel, {
    embeds: [card(`${FIGURE.torch} Talk to the staff`, [
      'Press the button, and I open a room that only you and the staff can see.',
      '- **Report someone** who breaks the rules or bothers you',
      '- **Appeal** a warning, timeout or kick',
      '- **Ask something private**',
      '- **Complain about staff:** only the Admins see that',
      '',
      'If you would rather talk, ask for a voice call in your room.',
      `-# The room is deleted a day after it is closed. For help with Pantheon itself, ask in <#${env.CH_HELP}>.`
    ].join('\n'))],
    components: row(button('Talk to staff', 'ticket:new', 1))
  });
  await setState(env, 'tickets_desk', id);
}

/** Compares the server's channels with what the bot knows: rooms that are gone, and rooms it gave up on. */
async function missing(env: Env, now: number): Promise<void> {
  let list: Listed[] | undefined;
  const channels = async () => list ??= await call<Listed[]>(env, 'GET', `/guilds/${env.GUILD_ID}/channels`);
  // The tickets first, then the list of rooms: one opened in between would not be on that list, and be closed as if its room were gone.
  const { results: open } = await env.DB.prepare('SELECT * FROM tickets WHERE closed IS NULL AND room IS NOT NULL').all<Ticket>();
  await sweep(env, channels);
  if (!open.length) return;
  const there = new Set((await channels()).map((c) => c.id));
  for (const t of open.filter((x) => !there.has(x.room!)).slice(0, 5)) await roomGone(env, t, now);
}
/** Tickets that nobody took (told after half an hour, to the Admins after three, then daily), rooms whose day is over, and rows older than a year. Few at a time: the next run goes on. */
export async function care(env: Env, now: number): Promise<void> {
  await missing(env, now);
  const { results: waiting } = await env.DB.prepare(`SELECT * FROM tickets WHERE closed IS NULL AND staff_id IS NULL AND room IS NOT NULL
    AND ((reminded = 0 AND at <= ?1) OR (reminded = 1 AND at <= ?2) OR (reminded > 1 AND at <= ?2 - (reminded - 1) * ?3)) ORDER BY RANDOM() LIMIT 5`).bind(now - REMIND, now - TELL_ADMINS, DAY).all<Ticket>();
  for (const t of waiting) {
    if (enough(env)) return;
    const where = t.reminded ? env.CH_ADMIN : staffChannel(env, t.kind);
    const told = await staffPost(env, where, { content: `${FIGURE.hourglass} Ticket ${t.id} is still waiting for one of the staff. It was opened <t:${Math.floor(t.at / 1000)}:R>: <#${t.room}>`, components: row(button('Claim', `ticket:claim:${t.id}`, 3)) }, now);
    if (!told) continue;
    await env.DB.prepare('UPDATE tickets SET reminded = reminded + 1 WHERE id = ?').bind(t.id).run();
    // The one who waits hears of it at the first reminder and then once a day.
    if (t.reminded !== 1) await post(env, t.room!, { content: `<@${t.user_id}> You are not forgotten: nobody was free to take this yet, and I have just reminded the staff. You can already write down everything that matters.`, users: [t.user_id] }).catch((e) => failed(env, 'telling someone who waits', e));
  }
  // A call's text can be corrected for a day, so its room stays that long.
  const { results: over } = await env.DB.prepare('SELECT id, room FROM tickets t WHERE closed <= ?1 AND room_gone = 0 AND NOT EXISTS (SELECT 1 FROM ticket_calls c WHERE c.ticket_id = t.id AND c.note_at > ?1) ORDER BY RANDOM() LIMIT 5').bind(now - DAY).all<{ id: number, room: string | null }>();
  for (const t of over) {
    if (enough(env)) return;
    try { if (t.room) await drop(env, t.room, `ticket ${t.id} was closed a day ago`); } catch (e) { await failed(env, 'old ticket room', e); continue; }
    await env.DB.prepare('UPDATE tickets SET room_gone = 1 WHERE id = ?').bind(t.id).run();
  }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM tickets WHERE at < ? AND closed IS NOT NULL AND room_gone = 1').bind(now - YEAR),
    env.DB.prepare('DELETE FROM ticket_blocks WHERE until < ?').bind(now)
  ]);
}
