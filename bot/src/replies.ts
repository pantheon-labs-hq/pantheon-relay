// The written answers with the owner's changes over them. answers.ts stays the original: an answer changed in the
// dashboard is kept beside it, so it can be put back, and the dashboard says when the original has changed since.
import type { Env } from './env';
import { ANSWERS, type Answer } from './answers';
import { getState, setState } from './state';

/** The topic list goes to the AI model with every question, so its length decides what a question uses of the free allowance. */
export const MOST = 100, LONGEST = { title: 80, covers: 160, also: 500, text: 1800, source: 60 };
/** "was": the original as it stood when the owner changed it. */
export interface Edit { answer?: Omit<Answer, 'id'>; hidden?: boolean; was?: string }

export function print(a: Omit<Answer, 'id'>): string {
  const s = JSON.stringify([a.title, a.covers, a.also, a.text, a.source.name, a.source.url]);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0;
  return `${s.length}-${h}`;   // only tells two versions of our own text apart
}
export async function edits(env: Env): Promise<Map<string, Edit>> {
  const { results } = await env.DB.prepare('SELECT id, v FROM answers ORDER BY id').all<{ id: string, v: string }>();
  return new Map(results.map((r) => [r.id, JSON.parse(r.v) as Edit]));
}
export const isOriginal = (id: string): boolean => ANSWERS.some((a) => a.id === id);
export function merge(changed: Map<string, Edit>): Answer[] {
  const list = ANSWERS.filter((a) => !changed.get(a.id)?.hidden).map((a) => ({ ...a, ...changed.get(a.id)?.answer }));
  // An edit whose original is gone from answers.ts counts as nothing. The owner's own answers start with "own-".
  for (const [id, e] of changed) if (id.startsWith('own-') && e.answer && !e.hidden) list.push({ id, ...e.answer });
  return list.slice(0, MOST);
}

// Read again only when the owner saved something: building the search costs computing time.
let seen = '', list = ANSWERS;
export async function answersNow(env: Env): Promise<Answer[]> {
  const version = await getState(env, 'answers') ?? '';
  if (version !== seen) { list = version ? merge(await edits(env)) : ANSWERS; seen = version; }
  return list;
}

const text = (v: unknown, min: number, max: number): string | null => {
  const s = typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '';
  return s.length >= min && s.length <= max ? s : null;
};
/** An answer from the dashboard's form, or what is wrong with it. */
export function readAnswer(v: Record<string, unknown>): Omit<Answer, 'id'> | string {
  const title = text(v.title, 3, LONGEST.title), covers = text(v.covers, 3, LONGEST.covers), also = text(v.also ?? '', 0, LONGEST.also), body = text(v.text, 3, LONGEST.text);
  const name = text(v.sourceName, 2, LONGEST.source), url = text(v.sourceUrl, 10, 300);
  if (!title) return `The title needs 3 to ${LONGEST.title} characters.`;
  if (!covers) return `"What it covers" needs 3 to ${LONGEST.covers} characters.`;
  if (also === null) return `"Other ways to ask" can have ${LONGEST.also} characters.`;
  if (!body) return `The answer needs 3 to ${LONGEST.text} characters.`;
  if (!name || !url || !isLink(url)) return 'The source needs a name and an address that starts with https://.';
  // These stand on one line each, the first two in the model's list as well.
  return { title: title.replace(/\s+/g, ' '), covers: covers.replace(/\s+/g, ' '), also: also.replace(/\s+/g, ' '), text: body, source: { name, url } };
}
export function isLink(s: string): boolean {
  return /^https:\/\/[^\s<>()"]+$/.test(s) && URL.canParse(s);
}

export async function saveEdit(env: Env, id: string, e: Edit | null): Promise<void> {
  await (e ? env.DB.prepare('INSERT INTO answers (id, v) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET v = excluded.v').bind(id, JSON.stringify(e))
    : env.DB.prepare('DELETE FROM answers WHERE id = ?').bind(id)).run();
  await setState(env, 'answers', crypto.randomUUID());
}
