// What everyone in the server can use: help, the two private forms, status, release news, and reporting to the staff.
import { DAY, type Env, type Interaction, type User } from './env';
import { call, say, staffPost } from './discord';
import { FORMS, HELP } from './text';
import { getState } from './state';
import { HELPER, rank } from './roles';
import { why } from './moderation';

const REPORTS_A_DAY = 10;
const link = (label: string, url: string) => [{ type: 1, components: [{ type: 2, style: 5, label, url }] }];

export const help = (about: string): object => say(HELP[about]?.text ?? 'I have no answer for that yet.');
export const report = (): object => say('This form is private: only the Pantheon team reads it.\nTo report a **person** instead, right-click them or their message, then **Apps > Report to moderators**.', { components: link('Report a problem in Pantheon', FORMS.report) });
export const idea = (): object => say('This form is private. To talk about an idea with others, post it in the ideas channel.', { components: link('Share an idea', FORMS.idea) });

export async function status(env: Env): Promise<object> {
  const [version, relay, known] = await Promise.all([
    getState(env, 'release'), getState(env, 'relay'),
    env.DB.prepare('SELECT id, text FROM known ORDER BY id LIMIT 8').all<{ id: number, text: string }>()
  ]);
  const up = relay === null ? 'not checked yet' : relay === '0' ? 'up' : 'not answering. Friends features may not work; the rest of Pantheon does';
  return say([
    `**Newest version:** ${version ?? 'not checked yet'}`,
    `**Pantheon's server:** ${up}`,
    `**Known problems:**${known.results.length ? '' : ' none written down'}`,
    ...known.results.map((k) => `${k.id}. ${k.text}`)
  ].join('\n'));
}

export async function notify(env: Env, i: Interaction): Promise<string> {
  if (!env.ROLE_NEWS) return 'Release news is not set up yet.';
  const off = i.member!.roles.includes(env.ROLE_NEWS);
  try {
    await call(env, off ? 'DELETE' : 'PUT', `/guilds/${env.GUILD_ID}/members/${i.member!.user.id}/roles/${env.ROLE_NEWS}`, undefined, '/notify');
  } catch (e) { return why(e); }
  return off ? 'Done. You are no longer mentioned for new versions.' : 'Done. You will be mentioned when a new version is out. Use /notify again to stop.';
}

/** Counts one report; false when this person has sent enough for today. */
async function mayReport(env: Env, user: string, now: number): Promise<boolean> {
  const r = await env.DB.prepare('INSERT INTO uses (k, day, n) VALUES (?, ?, 1) ON CONFLICT (k, day) DO UPDATE SET n = n + 1 RETURNING n')
    .bind(`report:${user}`, Math.floor(now / DAY)).first<{ n: number }>();
  return r!.n <= REPORTS_A_DAY;
}
const HANDLED = [{ type: 1, components: [{ type: 2, style: 3, label: 'Mark as handled', custom_id: 'handled' }] }];
async function toStaff(env: Env, now: number, me: User, title: string, lines: string[], words: string): Promise<string> {
  if (!(await mayReport(env, me.id, now))) return `You have sent ${REPORTS_A_DAY} reports today. For anything urgent, write to ${env.CONTACT}.`;
  const sent = await staffPost(env, env.CH_MODERATORS, {
    embeds: [{ title, description: [...lines, `**Reported by:** <@${me.id}> (${me.username})`, `>>> ${[...words].slice(0, 1500).join('')}`].join('\n'), timestamp: new Date(now).toISOString() }], components: HANDLED
  }, now);
  return sent ? 'Thank you. The moderators have it. The person is not told.' : `That didn't work. Please write to ${env.CONTACT}.`;
}

/** A reported message goes to the staff with its words, because its writer could delete it. The database keeps none of it. */
export function reportMessage(env: Env, i: Interaction, now: number): Promise<string> | string {
  const m = i.data!.resolved?.messages?.[i.data!.target_id!];
  if (!m) return "I can't see that message.";
  return toStaff(env, now, i.member!.user, 'Reported message', [
    `**Writer:** <@${m.author.id}> (${m.author.username}, ${m.author.id})`,
    `**Where:** https://discord.com/channels/${env.GUILD_ID}/${m.channel_id}/${m.id}`,
    ...(m.attachments?.length ? [`**Attachments:** ${m.attachments.length}`] : [])
  ], m.content || '(no text)');
}
/** Reporting a person opens a small form that asks what happened. */
export const reportPerson = (i: Interaction): object => ({
  type: 9, data: { custom_id: `person:${i.data!.target_id}`, title: 'Report to moderators', components: [{ type: 18, label: 'What happened?', component: { type: 4, custom_id: 'what', style: 2, min_length: 5, max_length: 1000, required: true } }] }
});
export function personReported(env: Env, i: Interaction, now: number): Promise<string> | string {
  const id = /^person:(\d{1,20})$/.exec(i.data!.custom_id ?? '')?.[1];
  const what = i.data!.components?.find((c) => c.component?.custom_id === 'what')?.component?.value;
  if (!id || !what) return "I couldn't read that form.";
  return toStaff(env, now, i.member!.user, 'Reported person', [`**Who:** <@${id}> (${id})`], what);
}
/** The button under a report. */
export function handled(env: Env, i: Interaction): object {
  if (rank(env, i.member) < HELPER) return say('Only the staff can do that.');
  return { type: 7, data: { content: `Handled by <@${i.member!.user.id}>`, embeds: i.message?.embeds ?? [], components: [], allowed_mentions: { parse: [] } } };
}
