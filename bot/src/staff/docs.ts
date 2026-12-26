// The staff's handbook (/sop), what each role may do (/rights) and the made-up training cases (/training).
// The handbook and the cases are internal: they are in the bot's database, never in this public repository.
import { KINDS } from '../tickets/rooms';
import type { Env, Interaction } from '../env';
import { say, show, type Out } from '../discord';
import { card, FIGURE } from '../look';
import { COMMANDS } from '../commands';
import { ADMIN, HELPER, MODERATOR, NEEDS, OWNER, RANK_NAMES, rank } from '../roles';
import { find } from '../search';
import type { Answer } from '../answers';
import { ELSEWHERE, placeOf, staffArea } from './area';

interface Doc { id: string; title: string; covers: string; text: string; choices: string }
interface Choice { label: string; right: boolean; why: string }
/** Only what this rung may read: a section for a higher one is not even named. */
const docs = async (env: Env, kind: 'sop' | 'training', mine: number): Promise<Doc[]> =>
  (await env.DB.prepare('SELECT id, title, covers, text, choices FROM staff_docs WHERE kind = ? AND level <= ? ORDER BY position, id LIMIT 25').bind(kind, mine).all<Doc>()).results;

const section = (d: Doc): object => card(`${FIGURE.scales} ${d.title}`, `${d.text}\n-# From the staff's handbook. Please keep it among the staff.`);
const menu = (list: Doc[]): object[] => [{ type: 1, components: [{ type: 3, custom_id: 'sop', placeholder: 'Open a section', options: list.map((d) => ({ label: d.title.slice(0, 100), value: d.id, description: d.covers.slice(0, 100) || undefined })) }] }];

/** Answers from the handbook with the bot's own word search: no question of the staff's leaves the bot. */
export async function sop(env: Env, question: string, mine: number): Promise<string | Out> {
  const list = await docs(env, 'sop', mine);
  if (!list.length) return 'The handbook is not in here yet.';
  if (!question) return { embeds: [card(`${FIGURE.scales} The staff's handbook`, 'Pick a section, or ask with **/sop question**.')], components: menu(list) };
  const as = (d: Doc): Answer => ({ id: d.id, covers: d.covers, title: d.title, also: d.covers, text: d.text, source: { name: '', url: '' } });
  const { answer, maybe } = find(question, list.map(as));
  const best = list.find((d) => d.id === answer?.id);
  if (best) return { embeds: [section(best)] };
  const near = list.filter((d) => maybe.some((m) => m.id === d.id));
  return { embeds: [card(`${FIGURE.scales} ${near.length ? 'Is it one of these?' : 'I found no section for that'}`, near.length ? 'Pick one below.' : 'All sections are below. If none helps, ask an Admin.')], components: menu(near.length ? near : list) };
}
export async function sopPicked(env: Env, i: Interaction): Promise<object> {
  const list = await docs(env, 'sop', rank(env, i.member)), d = list.find((x) => x.id === i.data!.values?.[0]);
  // The menu stays, to read on.
  return d ? { type: 7, data: { embeds: [section(d)], components: menu(list), allowed_mentions: { parse: [] } } } : say('That section is gone. Use /sop again.');
}

/** The button under the handbook in staff news: opens the sections the presser may read, for them alone. */
export const GUIDE = 'guide';
export async function guideOpened(env: Env, i: Interaction): Promise<object> {
  const m = await sop(env, '', rank(env, i.member));
  return typeof m === 'string' ? say(m) : show(m.embeds![0], m.components);
}

/** What each role may do, from the same list the bot checks (src/roles.ts), so that the two can't drift apart. */
export function rights(mine: number): object {
  const about = (name: string) => (COMMANDS as { name: string, description?: string }[]).find((c) => c.name === name)?.description ?? '';
  const kinds = (r: number) => Object.values(KINDS).filter((k) => k.needs === r).map((k) => k.name.toLowerCase()).join(', ');
  const rung = (r: number) => [...Object.keys(NEEDS).filter((n) => NEEDS[n] === r).map((n) => `- **/${n}:** ${about(n)}`), ...(kinds(r) ? [`- **Tickets:** ${kinds(r)}`] : [])].join('\n');
  return show(card(`${FIGURE.scales} What the staff may do`, [
    `You are ${mine === OWNER ? 'the Owner' : `${mine === ADMIN ? 'an' : 'a'} ${RANK_NAMES[mine]}`}. Each role can also do everything above its own part of this list.`,
    ...[HELPER, MODERATOR, ADMIN, OWNER].map((r) => `### ${RANK_NAMES[r]}\n${rung(r)}`),
    '-# Nobody can act on someone with their own role or a higher one. Every action needs a reason and is written in mod-log.'
  ].join('\n')));
}

/** One made-up case with its choices. Nothing about who answered what is kept. */
export async function lesson(env: Env, i: Interaction, id?: string): Promise<object> {
  if (!staffArea(env, placeOf(i))) return say(ELSEWHERE);
  const list = await docs(env, 'training', rank(env, i.member));
  const at = id ? list.findIndex((d) => d.id === id) : 0, d = list[at];
  if (!d) return say('There are no training cases in here yet.');
  const buttons = (JSON.parse(d.choices) as Choice[]).slice(0, 5).map((c, n) => ({ type: 2, style: 2, label: c.label.slice(0, 80), custom_id: `train:${d.id}:${n}` }));
  const data = { embeds: [card(`${FIGURE.scales} Case ${at + 1} of ${list.length}: ${d.title}`, `${d.text}\n### What do you do?\n-# Made up. Your answers are not kept.`)], components: [{ type: 1, components: buttons }], allowed_mentions: { parse: [] } };
  return id ? { type: 7, data } : { type: 4, data: { ...data, flags: 64 } };
}
/** A press under a training case: "train:<case>:<choice>", or "train:<case>" to open one. */
export async function trained(env: Env, i: Interaction): Promise<object> {
  const [, id, n] = i.data!.custom_id!.split(':');
  if (n === undefined) return lesson(env, i, id);
  const list = await docs(env, 'training', rank(env, i.member)), at = list.findIndex((d) => d.id === id), d = list[at];
  const c = d && (JSON.parse(d.choices) as Choice[])[Number(n)];
  if (!c) return say('That case is gone. Use /training again.');
  const next = c.right ? list[at + 1] : d;
  const button = next && [{ type: 1, components: [{ type: 2, style: 1, label: c.right ? 'Next case' : 'Try again', custom_id: `train:${next.id}` }] }];
  return { type: 7, data: { embeds: [card(`${FIGURE.scales} ${c.right ? 'Right' : 'Not quite'}: ${c.label}`, `${c.why}${c.right && !next ? '\nThat was the last case. Practise the commands in the training channel: there they touch nobody.' : ''}`)], components: button || [], allowed_mentions: { parse: [] } } };
}

