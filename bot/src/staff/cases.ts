// Difficult cases: /case opens a post in the staff's cases forum with what was done about the person before, so that the
// staff can decide together. A button closes it with the outcome.
import { DAY, MINUTE, type Env, type Interaction } from '../env';
import { call, post, say } from '../discord';
import { card, FIGURE } from '../look';
import { history, log, type Ask } from '../moderation';
import { HELPER, MODERATOR, rank, refusal } from '../roles';
import { exists } from '../tickets/rooms';
import { noticed } from './area';

/** Closing asks for the outcome in a small form. */
const CLOSE = [{ type: 1, components: [{ type: 2, style: 2, label: 'Close this case', custom_id: 'case:close' }] }];
interface Forum { available_tags?: { id: string, name: string }[] }
const tagged = async (env: Env, name: string): Promise<string[]> =>
  ((await call<Forum>(env, 'GET', `/channels/${env.CH_CASES}`)).available_tags ?? []).filter((t) => t.name === name).map((t) => t.id);
export const CASES_A_DAY = 20;

export async function openCase(env: Env, a: Ask): Promise<string> {
  if (!env.CH_CASES) return 'The cases forum is not set up yet.';
  if (!(await noticed(env))) return 'Case posts start once the privacy notice names them.';
  const them = a.target!;
  const no = refusal(env, { id: a.me.id, rank: a.rank }, them);
  if (no) return `${no} For anything about a staff member, write to an Admin.`;
  const now = await env.DB.prepare('SELECT thread_id FROM open_cases WHERE user_id = ? AND closed IS NULL').bind(them.id).first<{ thread_id: string }>();
  if (now?.thread_id) {
    if (await exists(env, now.thread_id)) return `There is an open case about them: <#${now.thread_id}>`;
    await env.DB.prepare('DELETE FROM open_cases WHERE thread_id = ?').bind(now.thread_id).run();   // somebody deleted the post by hand
  }
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM open_cases WHERE staff_id = ? AND at > ?').bind(a.me.id, a.now - DAY).first<{ n: number }>();
  if (n!.n >= CASES_A_DAY) return `You have opened ${CASES_A_DAY} cases in the last 24 hours, which is my limit.`;
  // Written down before the post is made, so that two of the staff at once make one post. A row without a post that is older than a minute was cut off.
  await env.DB.prepare("DELETE FROM open_cases WHERE thread_id = '' AND at < ?").bind(a.now - MINUTE).run();
  const row = await env.DB.prepare("INSERT INTO open_cases (thread_id, user_id, staff_id, at) SELECT '', ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM open_cases WHERE user_id = ?1 AND closed IS NULL) RETURNING id").bind(them.id, a.me.id, a.now).first<{ id: number }>();
  if (!row) return 'Somebody else is opening a case about them right now. Look in the cases forum.';
  const drop = async (e: unknown): Promise<never> => { await env.DB.prepare('DELETE FROM open_cases WHERE id = ?').bind(row.id).run(); throw e; };
  const thread = await (async () => call<{ id: string }>(env, 'POST', `/channels/${env.CH_CASES}/threads`, {
    name: `About ${them.name}`.slice(0, 100), applied_tags: await tagged(env, 'Open'),
    message: {
      embeds: [
        card(`${FIGURE.scales} About ${them.name}`, `**Who:** <@${them.id}> (${them.id})\n**Opened by:** <@${a.me.id}>\n>>> ${a.get<string>('reason')!}`),
        { title: 'What the staff did before', color: 0xC9A24A, description: await history(env, { ...a, rank: HELPER }) }   // the forum is for all of the staff
      ],
      components: CLOSE, allowed_mentions: { parse: [] }
    }
  }))().catch(drop);
  await env.DB.prepare('UPDATE open_cases SET thread_id = ? WHERE id = ?').bind(thread.id, row.id).run();
  return `Opened <#${thread.id}>. Write there what else matters, and decide together.`;
}

interface Row { id: number; staff_id: string; user_id: string }
const here = (env: Env, i: Interaction) => env.DB.prepare('SELECT id, staff_id, user_id FROM open_cases WHERE thread_id = ? AND closed IS NULL').bind(i.channel_id ?? '').first<Row>();
const mayClose = (env: Env, i: Interaction, c: Row) => rank(env, i.member) >= MODERATOR || (c.staff_id === i.member!.user.id);

export async function closing(env: Env, i: Interaction): Promise<object> {
  const c = await here(env, i);
  if (!c) return say('This case is closed already.');
  if (!mayClose(env, i, c)) return say('A Moderator closes this, or the one who opened it.');
  return { type: 9, data: { custom_id: 'case:closed', title: 'Close this case', components: [{ type: 18, label: 'What was decided?', component: { type: 4, custom_id: 'outcome', style: 2, min_length: 3, max_length: 1000, required: true } }] } };
}
export async function closed(env: Env, i: Interaction, now: number): Promise<string> {
  const c = await here(env, i), outcome = i.data!.components?.find((x) => x.component?.custom_id === 'outcome')?.component?.value;
  if (!c || !outcome) return 'This case is closed already.';
  if (!mayClose(env, i, c)) return 'A Moderator closes this, or the one who opened it.';
  const thread = i.channel_id!, by = `<@${i.member!.user.id}>`;
  await post(env, thread, { embeds: [card(`${FIGURE.scales} Closed`, `**By:** ${by}\n>>> ${outcome}`)] });
  await env.DB.prepare('UPDATE open_cases SET closed = ? WHERE id = ?').bind(now, c.id).run();
  await log(env, now, 'Case post closed', [`**Where:** <#${thread}>`, `**By:** ${by}`]);
  await call(env, 'PATCH', `/channels/${thread}`, { applied_tags: await tagged(env, 'Closed'), archived: true, locked: true }, 'case closed');
  return 'Closed.';
}
