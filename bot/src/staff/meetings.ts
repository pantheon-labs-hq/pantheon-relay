// Staff meetings that Pantheon's voice bot writes down. One of the staff starts one with /meeting; only those who agree are
// written down. Afterwards the text and a summary come to the channel where it was started, so whoever can see that
// channel can read them: a meeting for the Admins alone is started in the admin room.
// The notes are written around who led it: the highest role of those who agreed, unless somebody else is chosen, which can
// be done before, during and after the meeting. When the words say that somebody else ran it, the notes suggest that person.
import { DAY, HOUR, MINUTE, type Env, type Interaction } from '../env';
import { call, DiscordError, post, say, shape, type Out } from '../discord';
import { card, FIGURE, GOLD } from '../look';
import { failed } from '../metrics';
import { why, type Ask } from '../moderation';
import { minutes, type Minutes } from '../notes';
import { HELPER, MODERATOR, rank } from '../roles';
import { button, row } from '../tickets/index';
import { CLIPS, listeners, TRANSCRIPT_KEPT } from '../tickets/calls';
import { NOTICE_WITH_FIXES } from '../tickets/fixes';
import { summarizes } from '../voice';
import { ELSEWHERE, noticed, placeOf, staffArea } from './area';

const LONGEST = 6 * HOUR, SUMMARY_BY = 3 * HOUR, SETTLED = 5 * MINUTE, VIEW_AND_CONNECT = String((1n << 10n) | (1n << 20n));
interface Meeting {
  id: number; channel: string; message_id: string | null; by: string; state: string; at: number; warned: number;
  leader: string | null; note_id: string | null; note_at: number | null; summary: string | null;
}
interface Person { user_id: string; name: string; rank: number; gone: number }

/** Everyone who agreed at some time, the first one first. */
const peopleOf = async (env: Env, id: number) => (await env.DB.prepare('SELECT user_id, name, rank, gone FROM meeting_people WHERE meeting_id = ? ORDER BY rowid').bind(id).all<Person>()).results;
const names = (people: Person[]) => people.length ? people.slice(0, 15).map((p) => `<@${p.user_id}>`).join(', ') + (people.length > 15 ? ` and ${people.length - 15} more` : '') : 'nobody yet';
/** The one chosen, or else the highest role; between equals the one who started it, then who agreed first. */
function leaderOf(m: Pick<Meeting, 'by' | 'leader'>, people: Person[]): string {
  if (m.leader) return m.leader;
  const there = people.some((p) => !p.gone) ? people.filter((p) => !p.gone) : people;
  const top = Math.max(...there.map((p) => p.rank)), equal = there.filter((p) => p.rank === top);
  return (equal.find((p) => p.user_id === m.by) ?? equal[0])?.user_id ?? m.by;
}

/** The message that asks for each person's yes. */
const invitation = (env: Env, m: Pick<Meeting, 'id' | 'by' | 'leader'>, people: Person[], open = true): Out => ({
  embeds: [card(`${FIGURE.hermes} Staff meeting${open ? '' : ', over'}`, open ? [
    `<@${m.by}> started a meeting in <#${env.CH_STAFF_VOICE}>. Pantheon's voice bot writes it down for those who agree.`,
    '- **Press Agree** to be written down. Without it, nothing you say is. You can stop it at any time; what was written until then stays.',
    '- **Afterwards** the text and a summary come to this channel. Everyone who can see it can read them.',
    '- **The text is deleted** after 30 days, the summary after a year. No sound is kept.',
    `- ${CLIPS}`,
    `**Led by:** <@${leaderOf(m, people)}>`,
    `**Agreed:** ${names(people.filter((p) => !p.gone))}`
  ].join('\n') : `**Written down:** ${names(people)}\nThe text comes to this channel in a moment.`)],
  components: open ? row(button('Agree', `meeting:yes:${m.id}`, 3), button("Don't write me down", `meeting:no:${m.id}`), button('Change leader', `meeting:lead:${m.id}`), button('End the meeting', `meeting:end:${m.id}`, 4)) : []
});

const agree = (env: Env, id: number, i: Interaction) => env.DB.prepare(`INSERT INTO meeting_people (meeting_id, user_id, name, rank) VALUES (?, ?, ?, ?)
  ON CONFLICT DO UPDATE SET gone = 0, rank = excluded.rank`).bind(id, i.member!.user.id, i.member!.user.username, rank(env, i.member)).run();
const forget = (env: Env, id: number) => env.DB.batch([env.DB.prepare('DELETE FROM meeting_people WHERE meeting_id = ?').bind(id), env.DB.prepare('DELETE FROM meetings WHERE id = ?').bind(id)]);

/** /meeting */
export async function start(env: Env, i: Interaction, a: Ask): Promise<string> {
  if (!staffArea(env, placeOf(i))) return ELSEWHERE;
  if (!env.CH_STAFF_VOICE || !(await noticed(env, NOTICE_WITH_FIXES))) return 'Meetings start once the privacy notice that names them is online.';
  const leader = a.get<string>('leader') ?? null;
  if (leader && rank(env, i.data!.resolved?.members?.[leader]) < HELPER) return 'Only one of the staff can lead a staff meeting.';
  const bots = await summarizes(env, a.now) ? await listeners(env, a.now) : [];
  if (!bots.length) return 'The voice bot is away, so nobody can write a meeting down right now.';
  let id: number | undefined;
  try {
    for (const b of bots) await call(env, 'PUT', `/channels/${env.CH_STAFF_VOICE}/permissions/${b}`, { type: 1, allow: VIEW_AND_CONNECT, deny: '0' }, 'to write staff meetings down');
    id = (await env.DB.prepare('INSERT INTO meetings (channel, by, at, leader) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id').bind(a.channel, a.me.id, a.now, leader).first<{ id: number }>())?.id;
    if (!id) return 'A meeting is running already.';
    await agree(env, id, i);
    const { id: message } = await post(env, a.channel, invitation(env, { id, by: a.me.id, leader }, await peopleOf(env, id)));
    await env.DB.batch([
      env.DB.prepare('UPDATE meetings SET message_id = ? WHERE id = ?').bind(message, id),
      env.DB.prepare('INSERT INTO posts (message_id, channel_id, at) VALUES (?, ?, ?)').bind(message, a.channel, a.now)
    ]);
  } catch (e) {
    if (id) await forget(env, id);
    await failed(env, 'starting a meeting', e);
    return why(e);
  }
  return `Started. Join <#${env.CH_STAFF_VOICE}>. By starting it you agreed to be written down.`;
}

/** For the voice bot: the meeting to join, and whom it may hear there. */
export async function openMeetings(env: Env): Promise<{ call: string, channel: string, people: string[], summary: true, meeting: true }[]> {
  const m = await env.DB.prepare("SELECT id FROM meetings WHERE state = 'open' AND message_id IS NOT NULL").first<{ id: number }>();
  const people = m ? (await peopleOf(env, m.id)).filter((p) => !p.gone).map((p) => p.user_id) : [];
  return m && people.length ? [{ call: `m${m.id}`, channel: env.CH_STAFF_VOICE, people, summary: true, meeting: true }] : [];
}

/** Buttons and the menu whose id begins with "meeting:". Mostly the answer is the message itself, changed. */
export async function pressed(env: Env, i: Interaction): Promise<object> {
  const [, what, id] = i.data!.custom_id!.split(':'), me = i.member!.user.id;
  if (rank(env, i.member) < HELPER) return say('Only the staff can do that.');
  const m = await env.DB.prepare('SELECT * FROM meetings WHERE id = ?').bind(Number(id)).first<Meeting>();
  if (!m) return say('These notes can no longer be changed.');
  if (what === 'lead' || what === 'leads') return lead(env, i, m, what === 'leads');
  if (m.state !== 'open') return say('This meeting is over.');
  if (what === 'end') {
    if (me !== m.by && rank(env, i.member) < MODERATOR) return say('The one who started it can end it, or a Moderator.');
    await env.DB.prepare("UPDATE meetings SET state = 'over' WHERE id = ?").bind(m.id).run();
  } else if (what === 'yes') await agree(env, m.id, i);
  else await env.DB.prepare('UPDATE meeting_people SET gone = 1 WHERE meeting_id = ? AND user_id = ?').bind(m.id, me).run();
  return { type: 7, data: shape(invitation(env, m, await peopleOf(env, m.id), what !== 'end')) };
}
/** "Change leader": first a menu of those who agreed, then the choice from it. */
async function lead(env: Env, i: Interaction, m: Meeting, chosen: boolean): Promise<object> {
  const people = await peopleOf(env, m.id), now = leaderOf(m, people), me = i.member!.user.id, suggested = i.data!.custom_id!.split(':')[3];
  if (me !== m.by && me !== now && rank(env, i.member) < MODERATOR) return say('The leader, the one who started it, or a Moderator can change that.');
  if (!chosen) {
    const options = people.slice(0, 25).map((p) => ({ label: p.name.slice(0, 100), value: p.user_id, default: p.user_id === now }));
    return { type: 4, data: { flags: 64, content: 'Who leads this meeting?', components: row({ type: 3, custom_id: `meeting:leads:${m.id}`, placeholder: 'Pick one', options }) } };
  }
  const leader = people.find((p) => p.user_id === (i.data!.values?.[0] ?? suggested))?.user_id;
  if (!leader) return say('That person did not agree to be written down.');
  await env.DB.prepare('UPDATE meetings SET leader = ? WHERE id = ?').bind(leader, m.id).run();
  try { await rewrite(env, { ...m, leader }, people); } catch (e) { await failed(env, 'changing the leader', e); return say(why(e)); }
  // The suggestion's button is under the notes themselves, which are written anew already.
  if (suggested) return say(`<@${leader}> leads this meeting now.`);
  return { type: 7, data: shape({ content: `<@${leader}> leads this meeting now.`, components: [] }) };
}

async function end(env: Env, m: Meeting): Promise<void> {
  await env.DB.prepare("UPDATE meetings SET state = 'over' WHERE id = ?").bind(m.id).run();
  if (m.message_id) await call(env, 'PATCH', `/channels/${m.channel}/messages/${m.message_id}`, shape(invitation(env, m, await peopleOf(env, m.id), false))).catch((e) => failed(env, 'end of a meeting', e));
}

/** The message with the notes. While its rows are here, the leader can still be changed under it. */
function notes(m: Meeting, people: Person[], at: number): Out {
  const leader = leaderOf(m, people), found = m.summary ? JSON.parse(m.summary) as Minutes : null;
  const [first, second] = found ? minutes(found, leader) : [m.summary === null ? 'The summary is being written.' : 'There is no summary this time.', ''];
  const led = !m.leader && found?.led !== leader ? people.find((p) => p.user_id === found?.led) : undefined;
  return {
    embeds: [
      card(`${FIGURE.owl} Notes of the staff meeting`, [`**Led by:** <@${leader}>${led ? `, by role. From what was said, <@${led.user_id}> seems to have led this one.` : ''}`, `**When:** <t:${Math.floor(m.at / 1000)}:f>`, `**Written down:** ${names(people)}`, first].join('\n')),
      { color: GOLD, description: `${second}\n-# Programs wrote the text and the summary, so both can be wrong. The file is deleted <t:${Math.floor((at + TRANSCRIPT_KEPT) / 1000)}:D>.`.trim() }
    ],
    components: row(...(led ? [button(`${led.name.slice(0, 60)} led it`, `meeting:leads:${m.id}:${led.user_id}`, 1)] : []), button('Change leader', `meeting:lead:${m.id}`))
  };
}
/** Whichever message stands for the meeting now, written anew. */
async function rewrite(env: Env, m: Meeting, people: Person[]): Promise<void> {
  if (m.note_id) await call(env, 'PATCH', `/channels/${m.channel}/messages/${m.note_id}`, shape(notes(m, people, m.note_at!)));
  else if (m.message_id && m.state === 'open') await call(env, 'PATCH', `/channels/${m.channel}/messages/${m.message_id}`, shape(invitation(env, m, people)));
}

/** The text of a meeting, from the voice bot. False when there is no such meeting, or its text is there already. */
export async function keepNotes(env: Env, id: number, text: string, now: number): Promise<boolean> {
  const m = await env.DB.prepare('SELECT * FROM meetings WHERE id = ? AND note_id IS NULL AND at > ?').bind(id, now - DAY).first<Meeting>();
  if (!m) return false;
  const { id: note } = await post(env, m.channel, notes(m, await peopleOf(env, m.id), now),
    { name: `meeting-${new Date(m.at).toISOString().slice(0, 10)}.txt`, about: '', file: new Blob([text.slice(0, 600_000)], { type: 'text/plain' }) });
  await env.DB.batch([
    env.DB.prepare('UPDATE meetings SET note_id = ?, note_at = ? WHERE id = ?').bind(note, now, m.id),
    env.DB.prepare('INSERT INTO posts (message_id, channel_id, at) VALUES (?, ?, ?)').bind(note, m.channel, now)   // deleted after a year
  ]);
  if (m.state === 'open') await end(env, m);
  return true;
}
/** Its summary, some minutes later. Kept as it came, so that another leader needs nothing from the voice bot. */
export async function keepSummary(env: Env, id: number, s: Minutes | null): Promise<boolean> {
  const m = await env.DB.prepare('UPDATE meetings SET summary = ? WHERE id = ? AND note_id IS NOT NULL AND summary IS NULL RETURNING *').bind(s ? JSON.stringify(s) : '', id).first<Meeting>();
  if (!m) return false;
  try { await rewrite(env, m, await peopleOf(env, m.id)); } catch (e) {
    await env.DB.prepare('UPDATE meetings SET summary = NULL WHERE id = ?').bind(id).run();   // so that it can be sent again
    throw e;
  }
  return true;
}

/** Every ten minutes: a meeting nobody ended, a voice bot that stopped, a summary that never came, and old texts. */
export async function meetingCare(env: Env, now: number): Promise<void> {
  const m = await env.DB.prepare("SELECT * FROM meetings WHERE state = 'open'").first<Meeting>();
  if (m && m.at <= now - LONGEST) await end(env, m);
  else if (m && !m.warned && m.at <= now - SETTLED && !(await listeners(env, now)).length) {
    await post(env, m.channel, { content: 'The voice bot has stopped, so the meeting is not being written down any more. What it had so far may be lost.' });
    await env.DB.prepare('UPDATE meetings SET warned = 1 WHERE id = ?').bind(m.id).run();
  }
  const { results: silent } = await env.DB.prepare('SELECT id FROM meetings WHERE note_at <= ? AND summary IS NULL ORDER BY RANDOM() LIMIT 3').bind(now - SUMMARY_BY).all<{ id: number }>();
  for (const s of silent) await keepSummary(env, s.id, null).catch((e) => failed(env, 'meeting notes', e));
  const { results: old } = await env.DB.prepare('SELECT * FROM meetings WHERE note_at <= ?1 OR (note_at IS NULL AND at <= ?1) ORDER BY RANDOM() LIMIT 3').bind(now - TRANSCRIPT_KEPT).all<Meeting>();
  for (const o of old) {
    // Only the file goes: the summary above it stays for its year, and its leader is fixed from now on.
    try { if (o.note_id) await call(env, 'PATCH', `/channels/${o.channel}/messages/${o.note_id}`, { attachments: [], components: [] }); } catch (e) {
      if (!(e instanceof DiscordError && e.status === 404)) { await failed(env, 'old meeting text', e); continue; }
    }
    await forget(env, o.id);
  }
}
