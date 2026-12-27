// A voice call inside a ticket. One of the two asks, the other agrees, and a room opens for them alone. When Pantheon's
// voice bot is listening, it writes the call down: both are told so before they ask or agree, and without both yeses there
// is no call. The words are a file in a staff channel, never in the database, and are deleted after 30 days.
import { DAY, MINUTE, YEAR, type Env, type Interaction } from '../env';
import { call, DiscordError, enough, post, say, type Out } from '../discord';
import { card, FIGURE } from '../look';
import { failed } from '../metrics';
import { why } from '../moderation';
import { getState } from '../state';
import { button, mayHandle, row, ticketOf, type Ticket } from './index';
import { drop, undo, voiceRoom } from './rooms';
import { shown, type Summary } from '../notes';
import { summarizes } from '../voice';
import { asFile, numbered, share, shared, shareLate } from './fixes';

export const TRANSCRIPT_KEPT = 30 * DAY;
/** An unanswered question is over after a while, and so is a room nobody is in. */
const ANSWER_BY = 30 * MINUTE, JOIN_BY = 10 * MINUTE;
export const SILENT = 3 * MINUTE;
const LONGEST = 600_000;
export interface Call { id: number; ticket_id: number; asked_by: string; staff_id: string | null; written: number; warned: number; state: string; room: string | null; at: number; opened: number | null; note_channel: string | null; note_id: string | null; note_at: number | null; room_note: string | null; summed: number }

/**
 * The voice bot's accounts, when it is there to write a call down; otherwise none. It reports every minute, and leaves the
 * time in the state "voice_pulse" and its Discord ids in "voice_bots", with a space between them.
 */
export async function listeners(env: Env, now: number): Promise<string[]> {
  const [pulse, bots] = await Promise.all([getState(env, 'voice_pulse'), getState(env, 'voice_bots')]);
  return now - Number(pulse ?? 0) < SILENT ? (bots ?? '').split(' ').filter((id) => /^\d{1,20}$/.test(id)) : [];
}
/** The calls the voice bot should join now: only those where both agreed to it. */
export async function openCalls(env: Env): Promise<{ call: number, channel: string, people: string[], summary?: true }[]> {
  const { results } = await env.DB.prepare("SELECT c.id, c.written, c.room, c.staff_id, t.user_id FROM ticket_calls c JOIN tickets t ON t.id = c.ticket_id WHERE c.state = 'open' AND c.written > 0 AND c.room IS NOT NULL")
    .all<{ id: number, written: number, room: string, staff_id: string, user_id: string }>();
  return results.map((c) => ({ call: c.id, channel: c.room, people: [c.user_id, c.staff_id], ...(c.written === 2 && { summary: true as const }) }));
}

const WRITTEN = "Pantheon's voice bot joins, and writes down what both of you say. The staff get the text; it is deleted after 30 days. No sound is kept.";
const BOTH_SEE = 'You both see it in this room too, and can correct it for 24 hours.';
const IN_SHORT = "An AI model on the voice bot's computer adds a short summary for the staff.";
/** What the voice bot does with this call, in the words both agree to. written: 0 no, 1 the text, 2 a summary too. */
const terms = async (env: Env, written: number): Promise<string> => !written ? NOT_WRITTEN
  : [WRITTEN, ...(written === 2 ? [IN_SHORT] : []), ...(await shared(env) ? [BOTH_SEE] : [])].join(' ');
const NOT_WRITTEN = 'Nobody else joins, and our bots record nothing and write nothing down.';
/** Discord's own feature, which no server can switch off. The setting's name is from Discord's help, article 16861982215703. */
export const CLIPS = 'Our bots keep no sound, but the other person may still record a call with Discord\'s Clips. To keep your voice out of their clips, turn off **Use my voice in others\' Clips** in your Discord settings, under **Data & Privacy**.';

async function ask(env: Env, i: Interaction, t: Ticket, written: number, now: number): Promise<string> {
  const me = i.member!.user.id, theirs = me === t.user_id;
  // In one step, so that both asking at once makes one question.
  const c = await env.DB.prepare(`INSERT INTO ticket_calls (ticket_id, asked_by, staff_id, written, at) SELECT ?1, ?2, ?3, ?4, ?5
    WHERE NOT EXISTS (SELECT 1 FROM ticket_calls WHERE ticket_id = ?1 AND (state = 'open' OR (state = 'asked' AND at > ?6))) RETURNING id`).bind(t.id, me, theirs ? t.staff_id : me, written, now, now - ANSWER_BY).first<{ id: number }>();
  if (!c) return 'There is a call or a question about one already.';
  const other = theirs ? t.staff_id! : t.user_id;
  try { await post(env, t.room!, {
    content: `<@${other}>`, users: [other],
    embeds: [card(`${FIGURE.hermes} A voice call?`, `<@${me}> would like to talk.\n${await terms(env, written)}\n${CLIPS}`)],
    components: row(button(written ? 'Agree to the call and the text' : 'Agree', `call:yes:${c.id}`, 3), button('Not now', `call:no:${c.id}`))
  }); } catch (e) { await env.DB.prepare('DELETE FROM ticket_calls WHERE id = ?').bind(c.id).run(); throw e; }   // nobody saw the question
  return 'Asked. The room opens when they agree.';
}

async function open(env: Env, i: Interaction, t: Ticket, c: Call, now: number): Promise<string> {
  const me = i.member!.user.id, theirs = me === t.user_id;
  // The member and one of the staff: whoever asked can't agree for the other side.
  const asker = c.asked_by === t.user_id;
  if (asker ? !mayHandle(env, i, t) : !theirs) return asker ? 'One of the staff answers this.' : 'Only the person this ticket belongs to can answer this.';
  const won = await env.DB.prepare("UPDATE ticket_calls SET state = 'open', opened = ?, staff_id = COALESCE(?, staff_id) WHERE id = ? AND state = 'asked' AND at > ? RETURNING staff_id").bind(now, asker ? me : null, c.id, now - ANSWER_BY).first<{ staff_id: string }>();
  if (!won) return 'That question is over. Ask again.';
  let room: string | undefined, bots: string[] = [];
  try {
    if (c.written) bots = await listeners(env, now);   // it may have stopped since the question
    room = await voiceRoom(env, t.id, [t.user_id, won.staff_id, ...bots]);
    await env.DB.prepare('UPDATE ticket_calls SET room = ?, written = ? WHERE id = ?').bind(room, bots.length ? c.written : 0, c.id).run();
  } catch (e) {
    if (room) await undo(env, room, `call-${t.id}`);
    await env.DB.prepare("UPDATE ticket_calls SET state = 'over' WHERE id = ?").bind(c.id).run();
    throw e;
  }
  await post(env, t.room!, {
    content: `<@${t.user_id}> <@${won.staff_id}> Your voice room is open: <#${room}>\n${bots.length ? 'Both of you agreed that it is written down.' : c.written ? `The voice bot is away. ${NOT_WRITTEN}` : NOT_WRITTEN}\n-# It closes by itself when nobody is in it any more.`,
    users: [t.user_id, won.staff_id], components: row(button('End the call', `call:end:${c.id}`, 4))
  });
  return `Join here: <#${room}>`;
}

async function end(env: Env, c: Pick<Call, 'id' | 'room'>): Promise<void> {
  if (c.room) await drop(env, c.room, 'the call is over');
  await env.DB.prepare("UPDATE ticket_calls SET state = 'over' WHERE id = ?").bind(c.id).run();
}
export async function endCalls(env: Env, ticket: number): Promise<void> {
  await env.DB.prepare("UPDATE ticket_calls SET state = 'over' WHERE ticket_id = ? AND state = 'asked'").bind(ticket).run();
  const { results } = await env.DB.prepare("SELECT * FROM ticket_calls WHERE ticket_id = ? AND state = 'open'").bind(ticket).all<Call>();
  for (const c of results) await end(env, c);
}

/** "Ask for a voice call" in a ticket: says what a call means, and asks for the first yes. */
export async function offer(env: Env, i: Interaction, now: number): Promise<object> {
  const t = await ticketOf(env, Number(i.data!.custom_id!.split(':')[2])), me = i.member!.user.id;
  if (!t || t.closed) return say('This ticket is closed already.');
  if (me !== t.user_id && !mayHandle(env, i, t)) return say("You can't do that in this ticket.");
  if (!t.staff_id) return say('One of the staff has to take care of this ticket first.');
  const written = !(await listeners(env, now)).length ? 0 : await shared(env) && await summarizes(env, now) ? 2 : 1;
  return { type: 4, data: { flags: 64, content: `A voice room opens for the two of you, once ${me === t.user_id ? 'the staff member agrees' : 'they agree'}.\n${await terms(env, written)}\n${CLIPS}`, components: row(button(written ? 'Ask, and agree to the text' : 'Ask', `call:ask:${t.id}:${written}`, 1)) } };
}

/** Buttons whose id begins with "call:". */
export async function pressed(env: Env, i: Interaction, now: number): Promise<string | Out> {
  const [, what, id, written] = i.data!.custom_id!.split(':'), me = i.member!.user.id;
  try {
    const c = what === 'ask' ? null : await env.DB.prepare('SELECT * FROM ticket_calls WHERE id = ?').bind(Number(id)).first<Call>();
    const t = await ticketOf(env, c ? c.ticket_id : Number(id));
    if (!t || t.closed || (what !== 'ask' && !c)) return 'This ticket is closed already.';
    if (me !== t.user_id && !mayHandle(env, i, t)) return "You can't do that in this ticket.";
    if (what === 'ask') return t.staff_id ? await ask(env, i, t, written === '2' ? 2 : written === '1' ? 1 : 0, now) : 'One of the staff has to take care of this ticket first.';
    if (what === 'yes') return await open(env, i, t, c!, now);
    if (what === 'no') {
      if (!(await env.DB.prepare("UPDATE ticket_calls SET state = 'over' WHERE id = ? AND state = 'asked' RETURNING id").bind(c!.id).first())) return 'That question is over.';
      await post(env, t.room!, { content: `No call for now, says <@${me}>. You can go on writing here.` });
      return 'Said no.';
    }
    if (what === 'end') { if (c!.state === 'open') await end(env, c!); return 'The call is over.'; }
    return "I don't know that button.";
  } catch (e) { await failed(env, 'call', e); return why(e); }
}

/** The staff's message above the text. */
const note = (t: Ticket, c: Call, at: number, summary?: Summary): object => card(`${FIGURE.hermes} The call in ticket ${t.id}`,
  `**With:** <@${t.user_id}> and <@${c.staff_id}>\n**When:** <t:${Math.floor(c.opened! / 1000)}:f>${summary ? `\n${shown(summary)}` : ''}\n-# Written down by a program, so words can be wrong. Deleted <t:${Math.floor((at + TRANSCRIPT_KEPT) / 1000)}:R>.`);
/** The summary comes some minutes after the text, or never. Only for a call where both agreed to one. */
export async function keepSummary(env: Env, id: number, s: Summary | null): Promise<boolean> {
  const c = await env.DB.prepare('SELECT * FROM ticket_calls WHERE id = ? AND written = 2 AND note_id IS NOT NULL AND summed = 0').bind(id).first<Call>();
  const t = c && await ticketOf(env, c.ticket_id);
  if (!c || !t) return false;
  if (s) await call(env, 'PATCH', `/channels/${c.note_channel}/messages/${c.note_id}`, { embeds: [note(t, c, c.note_at!, s)] });
  await env.DB.prepare('UPDATE ticket_calls SET summed = 1 WHERE id = ?').bind(c.id).run();
  return true;
}

/**
 * The words of a call, from the voice bot (src/voice.ts checks that it is really the voice bot). False when there is no such
 * call, when they didn't agree to it, or when its text is there already.
 */
export async function keepTranscript(env: Env, id: number, text: string, now: number): Promise<boolean> {
  const c = await env.DB.prepare('SELECT * FROM ticket_calls WHERE id = ? AND written > 0 AND note_id IS NULL AND opened > ?').bind(id, now - DAY).first<Call>();
  const t = c && await ticketOf(env, c.ticket_id);
  if (!c || !t) return false;
  // What was told in private goes to the Admins, like a complaint about staff.
  const where = t.kind === 'staff' || t.kind === 'private' ? env.CH_ADMIN : env.CH_MODERATORS;
  const lines = numbered(text.slice(0, LONGEST));
  const m = await post(env, where, { embeds: [note(t, c, now)] }, asFile(t.id, lines));
  await env.DB.prepare('UPDATE ticket_calls SET note_channel = ?, note_id = ?, note_at = ? WHERE id = ?').bind(where, m.id, now, c.id).run();
  if (c.state === 'open') await end(env, c);
  await share(env, { ...c, note_channel: where, note_id: m.id, note_at: now }, t, now, lines);
  return true;
}

/** Whether someone is in this voice room now. */
async function inside(env: Env, room: string, user: string): Promise<boolean> {
  try { return (await call<{ channel_id: string | null }>(env, 'GET', `/guilds/${env.GUILD_ID}/voice-states/${user}`)).channel_id === room; } catch (e) {
    if (e instanceof DiscordError && e.status === 404) return false;   // in no voice channel at all
    throw e;
  }
}
/** Every ten minutes: empty voice rooms, old transcripts, old rows. */
export async function callsOver(env: Env, now: number): Promise<void> {
  const { results } = await env.DB.prepare("SELECT c.*, t.user_id, t.room AS ticket_room FROM ticket_calls c JOIN tickets t ON t.id = c.ticket_id WHERE c.state = 'open' AND c.opened <= ? ORDER BY RANDOM() LIMIT 5").bind(now - JOIN_BY).all<Call & { user_id: string, ticket_room: string }>();
  const away = results.some((c) => c.written) && !(await listeners(env, now)).length;
  for (const c of results) {
    if (enough(env)) return;
    try {
      if (!c.room || !(await inside(env, c.room, c.user_id) || await inside(env, c.room, c.staff_id!))) await end(env, c);
      else if (c.written && !c.warned && away) {
        await post(env, c.ticket_room, { content: 'The voice bot has stopped, so your call is not being written down any more. What it had so far may be lost.' });
        await env.DB.prepare('UPDATE ticket_calls SET warned = 1 WHERE id = ?').bind(c.id).run();
      }
    } catch (e) { await failed(env, 'empty voice room', e); }
  }
  await shareLate(env, now);
  const { results: old } = await env.DB.prepare('SELECT c.*, t.room AS ticket_room FROM ticket_calls c LEFT JOIN tickets t ON t.id = c.ticket_id WHERE c.note_id IS NOT NULL AND c.note_at <= ? ORDER BY RANDOM() LIMIT 5').bind(now - TRANSCRIPT_KEPT).all<Call & { ticket_room: string | null }>();
  for (const n of old) {
    if (enough(env)) return;
    const remove = async (channel: string | null, id: string | null) => {
      if (channel && id) try { await call(env, 'DELETE', `/channels/${channel}/messages/${id}`); } catch (e) { if (!(e instanceof DiscordError && e.status === 404)) throw e; }
    };
    // A ticket may be open for longer than 30 days, and then its room still holds the text.
    try { await remove(n.note_channel, n.note_id); await remove(n.ticket_room, n.room_note); } catch (e) { await failed(env, 'old transcript', e); continue; }
    await env.DB.batch([env.DB.prepare('DELETE FROM call_fixes WHERE call_id = ?').bind(n.id), env.DB.prepare('DELETE FROM ticket_calls WHERE id = ?').bind(n.id)]);
  }
  await env.DB.batch([
    env.DB.prepare("UPDATE ticket_calls SET state = 'over' WHERE state = 'asked' AND at <= ?").bind(now - ANSWER_BY),
    env.DB.prepare('DELETE FROM ticket_calls WHERE at < ? AND note_id IS NULL').bind(now - YEAR)
  ]);
}
