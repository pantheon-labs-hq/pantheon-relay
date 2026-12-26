// What everyone in the server can use: help, the two private forms, status, release news, and reporting to the staff.
import { type Env, type Interaction, type User } from './env';
import { call, say, show, staffPost } from './discord';
import { card, FIGURE, GOLD, linkButtons } from './look';
import { FORMS, HELP, SITE } from './text';
import { getState } from './state';
import { HELPER, rank } from './roles';
import { count, within } from './limits';
import { limit } from './settings';
import { tally } from './metrics';
import { why } from './moderation';

export function help(about: string): object {
  const h = HELP[about];
  if (!h) return say('I have no answer for that yet.');
  return show(card(`${FIGURE.torch} ${h.name}`, h.text), linkButtons(...(h.button ? [h.button] : []), ['Website', SITE]));
}
export const report = (): object => show(card(`${FIGURE.anvil} Report a problem in Pantheon`, 'This form is private: only the Pantheon team reads it.\n-# To report a person instead, right-click them or their message, then **Apps > Report to moderators**.'), linkButtons(['Open the form', FORMS.report]));
export const idea = (): object => show(card(`${FIGURE.owl} Share an idea for Pantheon`, 'This form is private: the owl carries it straight to the team.\n-# To talk about an idea with others, post it in the ideas channel.'), linkButtons(['Open the form', FORMS.idea]));

export async function status(env: Env): Promise<object> {
  const [version, relay, known] = await Promise.all([
    getState(env, 'release'), getState(env, 'relay'),
    env.DB.prepare('SELECT id, text FROM known ORDER BY id LIMIT 8').all<{ id: number, text: string }>()
  ]);
  const up = relay === null ? 'not checked yet' : relay === '0' ? 'up' : 'not answering. Friends features may not work; the rest of Pantheon does';
  return show(card(`${FIGURE.hourglass} Pantheon's status`, [
    `- **Newest version:** ${version ?? 'not checked yet'}`,
    `- **Pantheon's server:** ${up}`,
    '### Known problems',
    // The number is written out: as a Markdown list Discord would count from 1 by itself, and /known needs the real one.
    ...(known.results.length ? known.results.map((k) => `- **No. ${k.id}:** ${k.text}`) : ['None written down.']),
    '-# I turn the hourglass every 10 minutes.'
  ].join('\n')));
}

export async function notify(env: Env, i: Interaction): Promise<string> {
  if (!env.ROLE_NEWS) return 'Release news is not set up yet.';
  const off = i.member!.roles.includes(env.ROLE_NEWS);
  try {
    await call(env, off ? 'DELETE' : 'PUT', `/guilds/${env.GUILD_ID}/members/${i.member!.user.id}/roles/${env.ROLE_NEWS}`, undefined, '/notify');
  } catch (e) { return why(e); }
  return off ? 'Done. You are no longer mentioned for new versions.' : 'Done. You will be mentioned when a new version is out. Use /notify again to stop.';
}

const HANDLED = [{ type: 1, components: [{ type: 2, style: 3, label: 'Mark as handled', custom_id: 'handled' }] }];
async function toStaff(env: Env, now: number, me: User, title: string, lines: string[], words: string): Promise<string> {
  const each = limit(env, 'REPORTS_EACH'), most = limit(env, 'REPORTS_ALL');
  if (await count(env, `report:${me.id}`, now) > each) return `You have sent ${each} reports today. For anything urgent, write to ${env.CONTACT}.`;
  const all = await within(env, 'reports', most, now);
  if (all.last) await staffPost(env, env.CH_MODERATORS, { embeds: [{ title: 'Too many reports today', color: GOLD, description: `${most} reports came in. New ones are turned away until midnight UTC, and people are told to write to ${env.CONTACT}.` }] }, now);
  if (!all.ok) return `Too many reports came in today. Please write to ${env.CONTACT}, or tell a moderator who is online.`;
  const sent = await staffPost(env, env.CH_MODERATORS, {
    embeds: [{ title, color: GOLD, description: [...lines, `**Reported by:** <@${me.id}> (${me.username})`, `>>> ${[...words].slice(0, 1500).join('')}`].join('\n'), timestamp: new Date(now).toISOString() }], components: HANDLED
  }, now);
  if (sent) await tally(env, 'reported', now);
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
