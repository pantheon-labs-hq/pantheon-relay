// The text of a call in the ticket's room. Both people see all of it, and for a day each can say what was written down
// wrongly. The first words always stay: a correction goes under its line with the name of who made it, and when the two
// disagree both are there. The text itself is only in Discord; the corrections are in the database until it is deleted.
import { DAY, type Env, type Interaction } from '../env';
import { call, DiscordError, post, say } from '../discord';
import { card, FIGURE } from '../look';
import { failed } from '../metrics';
import { oneLine, why } from '../moderation';
import { noticed } from '../staff/area';
import type { Call } from './calls';
import { button, row, ticketOf, type Ticket } from './index';

/** The notice that says that both see the text and can correct it. Until it is live, only the staff get the text. */
export const NOTICE_WITH_FIXES = 14;
export const FIX_FOR = DAY;
const EACH = 20, WORDS = 500, MARK = '      ↳ ';
interface Fix { line: number; name: string; words: string }

export const shared = (env: Env): Promise<boolean> => noticed(env, NOTICE_WITH_FIXES);
/** A number before every line, so that a correction can name one. */
export const numbered = (text: string): string => text.split(/\r?\n/).filter((l) => l.trim()).map((l, n) => `${n + 1}. ${l}`).join('\n');
/** The text with all corrections. It may hold some already: those lines are written anew. */
export function corrected(text: string, fixes: Fix[]): string {
  return text.split('\n').filter((l) => !l.startsWith(MARK)).flatMap((l) => {
    const n = Number(/^(\d+)\. /.exec(l)?.[1]);
    return [l, ...fixes.filter((f) => f.line === n).map((f) => `${MARK}${f.name} says it was: ${f.words}`)];
  }).join('\n');
}

export const asFile = (ticket: number, text: string) => ({ name: `call-${ticket}.txt`, about: '', file: new Blob([text], { type: 'text/plain' }) });
/** The text as it stands in the staff's message. */
async function read(env: Env, c: Call): Promise<string> {
  const m = await call<{ attachments?: { url: string }[] }>(env, 'GET', `/channels/${c.note_channel}/messages/${c.note_id}`);
  const r = await fetch(m.attachments![0].url, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new DiscordError(r.status, 0);
  return await r.text();
}

/** Puts the text into the ticket's room. The every-ten-minutes job tries again when this fails. */
export async function share(env: Env, c: Call, t: Ticket, now: number, text?: string): Promise<void> {
  if (!t.room || !(await shared(env))) return;
  const until = Math.floor((c.note_at! + FIX_FOR) / 1000);
  let id = '';
  try {
    text ??= await read(env, c);
    ({ id } = await post(env, t.room, {
      content: `<@${t.user_id}> <@${c.staff_id}>`, users: [t.user_id, c.staff_id!],
      embeds: [card(`${FIGURE.hermes} Your call as text`, [
        'A program wrote this down, so words can be wrong.',
        `- **Something is wrong?** Press the button until <t:${until}:f>, name the line, and write what was really said.`,
        '- **The first words stay.** Your correction goes under them with your name. When you two disagree, both are kept.',
        '- **The staff** have the same text and see the corrections.'
      ].join('\n'))],
      components: row(button("Something's wrong", `call:fix:${c.id}`))
    }, asFile(t.id, text)));
  } catch (e) {
    await failed(env, "a call's text in its room", e);
    if (!(e instanceof DiscordError && e.status === 404)) return;   // 404: the room is gone, so there is nowhere to try again
  }
  await env.DB.prepare('UPDATE ticket_calls SET room_note = ? WHERE id = ?').bind(id, c.id).run();
}
export async function shareLate(env: Env, now: number): Promise<void> {
  const { results } = await env.DB.prepare('SELECT * FROM ticket_calls WHERE note_id IS NOT NULL AND room_note IS NULL AND note_at > ? LIMIT 3').bind(now - FIX_FOR).all<Call>();
  for (const c of results) { const t = await ticketOf(env, c.ticket_id); if (t) await share(env, c, t, now); }
}

const callOf = (env: Env, i: Interaction) => env.DB.prepare('SELECT * FROM ticket_calls WHERE id = ?').bind(Number(i.data!.custom_id!.split(':')[2])).first<Call>();
/** Why this person can't correct this call, or null. A closed ticket is no reason: its room is still there. */
async function refused(env: Env, i: Interaction, c: Call | null, t: Ticket | null, now: number): Promise<string | null> {
  const me = i.member!.user.id;
  if (!c?.note_id || !t) return 'That text is gone.';
  if (me !== t.user_id && me !== c.staff_id) return 'Only the two who were in the call can correct it.';
  if (now - c.note_at! >= FIX_FOR) return 'The day for corrections is over. Tell the staff if something important is wrong.';
  const { n } = (await env.DB.prepare('SELECT COUNT(*) AS n FROM call_fixes WHERE call_id = ? AND user_id = ?').bind(c.id, me).first<{ n: number }>())!;
  return n >= EACH ? `You have made ${EACH} corrections. Write anything else in the room.` : null;
}

/** The button: a small form. */
export async function form(env: Env, i: Interaction, now: number): Promise<object> {
  const c = await callOf(env, i), no = await refused(env, i, c, c && await ticketOf(env, c.ticket_id), now);
  if (no) return say(no);
  return {
    type: 9, data: {
      custom_id: `call:fixed:${c!.id}`, title: "Something's wrong", components: [
        { type: 18, label: 'Which line?', description: 'The number at its beginning.', component: { type: 4, custom_id: 'line', style: 1, min_length: 1, max_length: 5, required: true } },
        { type: 18, label: 'What was really said?', component: { type: 4, custom_id: 'words', style: 2, min_length: 1, max_length: WORDS, required: true } }
      ]
    }
  };
}

/** The filled-in form. */
export async function fix(env: Env, i: Interaction, now: number): Promise<string> {
  const value = (id: string) => i.data!.components?.find((x) => x.component?.custom_id === id)?.component?.value ?? '';
  try {
    const c = await callOf(env, i), t = c && await ticketOf(env, c.ticket_id), no = await refused(env, i, c, t, now);
    if (no) return no;
    const line = Number(value('line').trim().replace(/\.$/, '')), words = value('words').replace(/\s+/g, ' ').trim().slice(0, WORDS);
    if (!words) return 'Please write what was said.';
    const text = await read(env, c!);
    if (!Number.isInteger(line) || !text.split('\n').some((l) => l.startsWith(`${line}. `))) return 'There is no line with that number. It stands at the beginning of each line.';
    const me = i.member!.user;
    await env.DB.prepare('INSERT INTO call_fixes (call_id, line, user_id, name, words, at) VALUES (?, ?, ?, ?, ?, ?)').bind(c!.id, line, me.id, oneLine(me.username), words, now).run();
    await write(env, c!, t!, text);
    return `Added under line ${line}.`;
  } catch (e) { await failed(env, 'correcting a call', e); return why(e); }
}

/** Both messages with all corrections so far. When another one comes in meanwhile, once more, so that none is missing. */
async function write(env: Env, c: Call, t: Ticket, text: string): Promise<void> {
  const all = async () => (await env.DB.prepare('SELECT line, name, words FROM call_fixes WHERE call_id = ? ORDER BY id').bind(c.id).all<Fix>()).results;
  for (let fixes = await all(), more = fixes, n = 0; n === 0 || (more.length > fixes.length && n < 4); n++) {
    fixes = more;
    const file = asFile(t.id, corrected(text, fixes));
    for (const [channel, id] of [[c.note_channel, c.note_id], [t.room, c.room_note]]) {
      if (!channel || !id) continue;
      const body = new FormData();
      body.set('payload_json', JSON.stringify({ content: `**Corrections: ${fixes.length}.** They stand under their lines, after ↳.`, attachments: [{ id: 0, filename: file.name }], allowed_mentions: { parse: [] } }));
      body.set('files[0]', file.file, file.name);
      await call(env, 'PATCH', `/channels/${channel}/messages/${id}`, body);
    }
    more = await all();
  }
}
