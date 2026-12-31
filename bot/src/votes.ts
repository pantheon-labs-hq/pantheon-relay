// Votes on a small next feature: Discord's own poll in the news channel, one at a time. Discord counts and holds everyone to
// one vote, so the bot keeps nobody's vote. It remembers only which poll runs.
import { DAY, HOUR, type Env } from './env';
import { call, DiscordError, sendMessage, shape } from './discord';
import { failed } from './metrics';
import { log, oneLine, why, type Ask } from './moderation';
import { plain } from './notes';
import { getState, setState } from './state';

/** Discord's limits: 300 characters for the question, 55 for an answer. */
export const CHOICES = ['first', 'second', 'third', 'fourth', 'fifth'];
const DAYS = 7;
interface Running { id: string; until: number }

export async function vote(env: Env, a: Ask): Promise<string> {
  const question = oneLine(a.get<string>('question') ?? ''), choices = CHOICES.map((c) => oneLine(a.get<string>(c) ?? '')).filter(Boolean), days = a.get<number>('days') ?? DAYS;
  if (!question || choices.length < 2) return 'A vote needs a question and at least two choices.';
  if (new Set(choices.map((c) => c.toLowerCase())).size < choices.length) return 'Two of the choices are the same.';
  if (!env.CH_NEWS) return 'The news channel is not set up yet.';
  try {
    const last = JSON.parse((await getState(env, 'vote')) ?? 'null') as Running | null;
    // One that somebody deleted, to put it right, is over.
    if (last && last.until > a.now && await call(env, 'GET', `/channels/${env.CH_NEWS}/messages/${last.id}`).then(() => true, (e) => { if (e instanceof DiscordError && e.status === 404) return false; throw e; })) {
      return `A vote is running until <t:${Math.floor(last.until / 1000)}:f>. Delete its message in <#${env.CH_NEWS}> to start another one.`;
    }
    const { id } = await sendMessage(env, env.CH_NEWS, {
      ...shape({ content: '## Help pick what comes next\nEveryone has one vote, and each counts the same. The winner goes to the top of the list of small features.\n-# Discord shows who voted for what.' }),
      poll: { question: { text: question }, answers: choices.map((text) => ({ poll_media: { text } })), duration: days * DAY / HOUR, allow_multiselect: false }
    });
    const until = a.now + days * DAY;
    await setState(env, 'vote', JSON.stringify({ id, until } satisfies Running));
    await log(env, a.now, 'Vote started', [`**Question:** ${plain(question)}`, ...choices.map((c) => `- ${plain(c)}`), `**By:** <@${a.me.id}>`]);
    return `The vote is in <#${env.CH_NEWS}> until <t:${Math.floor(until / 1000)}:f>. Discord counts, and the result stays on the message.`;
  } catch (e) { await failed(env, '/vote', e); return e instanceof DiscordError && e.status === 403 ? "Discord doesn't let me post a poll there. My role needs **Create Polls**." : why(e); }
}
