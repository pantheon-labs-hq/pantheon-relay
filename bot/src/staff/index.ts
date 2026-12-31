// Everything the bot does to help the staff, in one place for src/index.ts: which command and which button leads where.
import { failed } from '../metrics';
import type { Env, Interaction } from '../env';
import { say, type Out } from '../discord';
import { moderate, why, type Ask } from '../moderation';
import { HELPER, rank } from '../roles';
import { ELSEWHERE, keptWhole, placeOf, staffArea, training } from './area';
import { lesson, rights, sop, sopPicked, trained, GUIDE, guideOpened } from './docs';
import { closed, closing, openCase } from './cases';
import { askSecond, decided, needsSecond } from './second';
import { start } from './meetings';
import { nominate } from './nominate';
import { credits, thank } from '../thanks';
import { vote } from '../votes';
import { AS_USUAL, practice } from './practice';

/** Commands that answer at once, from words alone; undefined for the others. The rung is checked before (src/index.ts). */
export function quick(env: Env, i: Interaction, name: string, a: Ask): object | Promise<object> | undefined {
  if (name === 'rights') return rights(a.rank);
  if (name === 'training') return lesson(env, i);
  if (training(env, placeOf(i)) && !AS_USUAL.has(name)) return say(practice(env, name, a));
  return undefined;
}
/** The commands that take a moment. */
export async function staff(env: Env, i: Interaction, name: string, a: Ask): Promise<string | Out> {
  if (name === 'sop') return staffArea(env, placeOf(i)) ? sop(env, a.get<string>('question') ?? '', a.rank) : ELSEWHERE;
  if (name === 'clear' && keptWhole(env, placeOf(i))) return "I don't delete messages here: what stands in this channel is kept.";
  if (name === 'meeting') return start(env, i, a);
  if (name === 'nominate') return nominate(env, i, a);
  if (name === 'thank') return thank(env, a);
  if (name === 'credits') return credits(env, a);
  if (name === 'vote') return vote(env, a);
  if (name === 'case') { try { return await openCase(env, a); } catch (e) { await failed(env, '/case', e); return why(e); } }
  return await needsSecond(env, name, a) ? askSecond(env, a) : moderate(env, name, a);
}
/** Whether a button, menu or form is one of the staff's. */
export const isStaffs = (id = ''): boolean => /^(sop$|guide$|train:|case:|ban:)/.test(id);
export function pressed(env: Env, ctx: ExecutionContext, i: Interaction, now: number): Promise<object> | object {
  const id = i.data!.custom_id!;
  if (rank(env, i.member) < HELPER) return say('Only the staff can do that.');
  if (id === 'sop') return sopPicked(env, i);
  if (id === GUIDE) return guideOpened(env, i);
  if (id.startsWith('train:')) return trained(env, i);
  if (id === 'case:close') return closing(env, i);
  return decided(env, ctx, i, now);
}
export const outcome = (env: Env, i: Interaction, now: number): Promise<string> => closed(env, i, now).catch(async (e) => { await failed(env, 'closing a case', e); return why(e); });
