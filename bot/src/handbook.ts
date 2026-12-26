// The staff's handbook and training cases, as the owner edits them in the dashboard. src/staff shows them in Discord.
// Their words are internal: they are only in the database (table staff_docs), never in this public repository.
import type { Env } from './env';
import { ADMIN, HELPER, MODERATOR } from './roles';

export const KINDS = { sop: 'Handbook section', training: 'Training case' };
type Kind = keyof typeof KINDS;
/** As much of each kind as Discord's menu holds, and as src/staff/docs.ts reads. */
export const MOST = 25, LONGEST = { title: 100, covers: 160, text: 3500, label: 80, why: 500 };
export interface Choice { label: string; right: boolean; why: string }
interface Row { id: string; kind: Kind; title: string; covers: string; text: string; choices: string; position: number; level: number }

export async function pages(env: Env): Promise<(Omit<Row, 'choices' | 'position'> & { choices: Choice[] })[]> {
  const { results } = await env.DB.prepare('SELECT id, kind, title, covers, text, choices, level FROM staff_docs ORDER BY kind, position, id').all<Row>();
  return results.map((r) => ({ ...r, choices: JSON.parse(r.choices) as Choice[] }));
}

const text = (v: unknown, min: number, max: number): string | null => {
  const s = typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '';
  return s.length >= min && s.length <= max ? s : null;
};
function readChoices(v: unknown): Choice[] | string {
  if (!Array.isArray(v) || v.length < 2 || v.length > 5) return 'A training case needs 2 to 5 choices.';
  const list: Choice[] = [];
  for (const c of v as Record<string, unknown>[]) {
    const label = text(c?.label, 1, LONGEST.label), why = text(c?.why, 3, LONGEST.why);
    if (!label) return `Each choice needs 1 to ${LONGEST.label} characters.`;
    if (!why) return `Each choice needs a reason of 3 to ${LONGEST.why} characters.`;
    list.push({ label: label.replace(/\s+/g, ' '), right: c.right === true, why });
  }
  return list.some((c) => c.right) ? list : 'Mark at least one choice as right: without it nobody can go on.';
}

interface Done { problem?: string; what?: string; old?: string | null; next?: string | null; id?: string }
/** Saves, moves or deletes one page. Gives back what is wrong, or what to write in the change log. */
export async function change(env: Env, b: Record<string, unknown>): Promise<Done> {
  const row = b.id === null ? null : await env.DB.prepare('SELECT * FROM staff_docs WHERE id = ?').bind(String(b.id)).first<Row>();
  if (b.id !== null && !row) return { problem: 'That page is gone. Reload the dashboard.' };
  if (b.do === 'delete' && row) {
    await env.DB.prepare('DELETE FROM staff_docs WHERE id = ?').bind(row.id).run();
    return { what: `${KINDS[row.kind]} deleted: ${row.title}`, old: row.text };
  }
  if (b.do === 'up' && row) {
    const { results } = await env.DB.prepare('SELECT id FROM staff_docs WHERE kind = ? ORDER BY position, id').bind(row.kind).all<{ id: string }>();
    const ids = results.map((r) => r.id), at = ids.indexOf(row.id);
    if (at < 1) return {};
    [ids[at - 1], ids[at]] = [ids[at], ids[at - 1]];
    await env.DB.batch(ids.map((id, n) => env.DB.prepare('UPDATE staff_docs SET position = ? WHERE id = ?').bind(n, id)));
    return { what: `${KINDS[row.kind]} moved up: ${row.title}` };
  }
  if (b.do !== 'save') return { problem: 'Unknown step.' };
  const kind = row?.kind ?? b.kind;
  if (kind !== 'sop' && kind !== 'training') return { problem: 'Unknown kind of page.' };
  const title = text(b.title, 3, LONGEST.title)?.replace(/\s+/g, ' '), covers = text(b.covers ?? '', 0, LONGEST.covers)?.replace(/\s+/g, ' '), words = text(b.text, 3, LONGEST.text);
  if (!title) return { problem: `The title needs 3 to ${LONGEST.title} characters.` };
  if (covers === undefined) return { problem: `"What it covers" can have ${LONGEST.covers} characters.` };
  if (!words) return { problem: `The text needs 3 to ${LONGEST.text.toLocaleString('en-US')} characters.` };
  // Asked for each time: a page must not fall to a lower level by a default nobody saw.
  const level = b.level;
  if (level !== HELPER && level !== MODERATOR && level !== ADMIN) return { problem: 'Pick who may read it.' };
  const choices = kind === 'training' ? readChoices(b.choices) : [];
  if (typeof choices === 'string') return { problem: choices };
  if (row) {
    await env.DB.prepare('UPDATE staff_docs SET title = ?, covers = ?, text = ?, choices = ?, level = ? WHERE id = ?').bind(title, covers, words, JSON.stringify(choices), level, row.id).run();
    return { what: `${KINDS[kind]} changed: ${title}`, old: row.text, next: words, id: row.id };
  }
  const id = `d-${crypto.randomUUID().slice(0, 8)}`;   // no colon: button ids are split at them (src/staff/docs.ts)
  const added = await env.DB.prepare(`INSERT INTO staff_docs (id, kind, title, covers, text, choices, level, position)
    SELECT ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM staff_docs WHERE kind = ?) WHERE (SELECT COUNT(*) FROM staff_docs WHERE kind = ?) < ?`)
    .bind(id, kind, title, covers, words, JSON.stringify(choices), level, kind, kind, MOST).run();
  return added.meta.changes ? { what: `${KINDS[kind]} added: ${title}`, next: words, id } : { problem: `There is room for ${MOST} of these. Delete one first.` };
}
