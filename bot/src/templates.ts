// Ready-made news messages for the dashboard's News page, and what the owner makes of them. The ones here are the
// originals: a changed one is kept beside it (table news_kept), so it can be put back. The owner's own and the drafts of
// posts are in the same table.
//
// Blanks stand in braces, and assets/dashboard/blanks.js fills them in on the page:
//   {what's new}      has to be filled in; the bot refuses to post a message that still has one
//   {also new?}       may stay empty, and then its whole line goes
//   {time: it starts} a date and time, which Discord shows to everyone in their own time zone
//   {#help}           the server's channel of that name, found by the page
import type { Env } from './env';
import { FIGURE } from './look';
import { SITE } from './text';

export const GROUPS = { updates: 'Updates', notices: 'Notices', warnings: 'Warnings', thanks: 'Thanks', community: 'Community' };
type Group = keyof typeof GROUPS;
export type Figure = keyof typeof FIGURE;
export interface Words { figure: Figure; title: string; text: string; label: string; link: string; mention: boolean }
export interface Template extends Words { name: string; group: Group; about: string; everyone?: true }

const REPO = 'https://github.com/pantheon-labs-hq/pantheon';
const t = (group: Group, name: string, figure: Figure, about: string, title: string, text: string, more: Partial<Template> = {}): Template =>
  ({ group, name, figure, about, title, text, label: '', link: '', mention: false, ...more });

export const TEMPLATES: Record<string, Template> = {
  // ---- Updates ----
  version: t('updates', 'New version', 'hermes', 'The bot already announces each release by itself. Use this one to say more about it, or switch "Post new releases" off under Settings.',
    'Pantheon {version number} is here', `Fresh from the forge.

- **New:** {what's new}
- **Also new:** {something else new?}
- **Better:** {what works better?}
- **Fixed:** {what's fixed?}

To update, open **Settings > Update** in Pantheon.`, { label: 'Download', link: `${SITE}/download`, mention: true }),
  quickfix: t('updates', 'Quick fix', 'anvil', 'A small version that repairs one thing.',
    'Quick fix: Pantheon {version number}', `One dent, hammered out.

- **The problem:** {what went wrong}
- **Who should update:** {who it affects}
- **Everyone else:** {what others should know?}

To update, open **Settings > Update** in Pantheon.`, { label: 'Download', link: `${SITE}/download`, mention: true }),
  peek: t('updates', 'Sneak peek', 'anvil', 'Add a picture below the words. Promise no date you are not sure of.',
    'On the anvil: {what is coming}', `Still glowing, so don't touch it yet.

{one line about it}

-# Not finished, and it may still change. Thoughts? Tell us in {#ideas}.`),
  // ---- Notices ----
  downtime: t('notices', 'Planned downtime', 'hourglass', 'Best posted a day ahead.',
    "Planned maintenance: Pantheon's server", `- **From:** {time: it starts}
- **Until about:** {time: it ends}
- **Won't work:** {what won't work}
- **Keeps working:** {what keeps working}
- **Why:** {the reason?}

You don't need to do anything. We'll post here when it's done.`),
  broken: t('notices', "Something's broken", 'hourglass', 'Add it to Known problems below too, so that /status says it. The bot itself posts when the server stops answering for 30 minutes.',
    '{What is broken} is not working', `- **What happens:** {what people see}
- **Who is affected:** {who it affects}
- **Until it's fixed:** {what to do meanwhile?}
- **Next news here:** {time: next news}

We know about it and are working on it. No need to report it again.`, { everyone: true }),
  fixed: t('notices', 'Fixed again', 'torch', 'Remove it from Known problems below too.',
    '{What was broken} works again', `- **What happened:** {what happened}
- **What you need to do:** {nothing, or what to do}
- **So it doesn't happen again:** {what we changed?}

Thanks for your patience, and to everyone who reported it.`),
  warframe: t('notices', 'After a Warframe update', 'owl', 'For the day a Warframe update comes out.',
    'Pantheon after {name of the Warframe update}', `- **Works:** {what works}
- **Doesn't work yet:** {what doesn't work?}
- **Still being checked:** {what is still being checked?}

The owl is still reading the patch notes. Found something odd? Tell us in {#help}.`),
  // ---- Warnings ----
  scam: t('warnings', 'Scam or fake download', 'owl', 'Describe the fake, but never link to it.',
    'Warning: {what the fake is}', `**Stay away from it**
- {how to recognize it}
- {where it turns up?}

**The real Pantheon is only here**
- ${SITE}
- ${REPO}

Pantheon is free, and nobody from Pantheon will ever ask for your password.

**If you already opened it**
1. Delete the file, and don't run it again.
2. Scan your PC with Windows Security.
3. Change your Warframe password, and any other you typed there.

Seen it on this server? Use **/report**.`),
  security: t('warnings', 'Security', 'owl', 'For something people must act on now.',
    'Security: {what to do, in a few words}', `**What happened:** {what happened}
**Who is affected:** {who it affects}

**Do this now**
1. {first step}
2. {second step?}
3. {third step?}

**Not affected:** {what is safe?}
**Next news here:** {time: next news}

Questions go to {#help}. Anything private goes to **/report**.`, { everyone: true }),
  rule: t('warnings', 'Rule reminder', 'scales', 'Name nobody, and point at no single message.',
    'A reminder: {the rule, in a few words}', `**The rule:** {the rule}
**Why we have it:** {the reason}
**What to do instead:** {a better way?}

If you see it happen, use **/report**. Please don't argue it out in the channel.`),
  // ---- Thanks ----
  credit: t('thanks', 'Player credit', 'torch', 'Ask them first whether they want to be named, and how.',
    'Thank you, {name they chose}', `{What they suggested or reported} is now in Pantheon, and it began with a post from {name they chose}.

- **What it does:** {what it does}
- **Where to find it:** {where it is}

The temple remembers. Have an idea of your own? Put it in {#ideas}.`),
  milestone: t('thanks', 'Milestone', 'torch', 'A member count, an anniversary, a hundredth fix.',
    '{the milestone}', `Another torch on the wall.

{one or two lines about it}

- **What we did together:** {something to be proud of?}
- **What comes next:** {what comes next?}

Thank you for being here.`),
  // ---- Community ----
  opinion: t('community', 'Your opinion wanted', 'well', 'One question works better than three.',
    '{your question}', `{why you ask}

- **One way:** {first choice?}
- **Another way:** {second choice?}

Tell us in {#ideas} until {time: when you stop asking}. Even "leave it as it is" helps.`),
  staff: t('community', 'Staff wanted', 'scales', 'Say how to apply without asking for private details in public.',
    'The temple is looking for a {Helper or Moderator}', `- **What you'd do:** {the tasks}
- **Time it takes:** {hours a week}
- **What matters:** {what you look for}

**To apply:** {how to apply}, until {time: the last day}.

New keepers get a handbook and practice cases. Nobody is thrown in alone.`),
  event: t('community', 'Event', 'torch', 'Players see the start in their own time zone.',
    '{name of the event}', `{what happens, in one line}

- **Starts:** {time: it starts}
- **Where:** {where it is}
- **To join:** {how to join}
- **Prize:** {the prize?}

Bring a friend. The fire is big enough.`)
};
/** Only these may offer to notify everyone on the server. */
export const canPingAll = (id: unknown): boolean => typeof id === 'string' && Object.hasOwn(TEMPLATES, id) && !!TEMPLATES[id].everyone;

export const LONGEST = { name: 40, title: 200, text: 3500, label: 80, link: 300 }, MOST = { template: 30, draft: 20 };
/** A blank that was not filled in. */
export const blankIn = (...s: string[]): string | undefined => s.map((x) => /\{[^{}\n]{1,80}\}/.exec(x)?.[0]).find(Boolean);
export const figureOf = (v: unknown): Figure => (typeof v === 'string' && Object.hasOwn(FIGURE, v) ? v as Figure : 'hermes');

type Saved = Words & { name: string; group: Group; was?: string };
type Body = Record<string, unknown>;
const cut = (v: unknown, k: keyof typeof LONGEST): string | null => {
  const s = typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '';
  return s.length > LONGEST[k] ? null : k === 'text' ? s : s.replace(/\s+/g, ' ');
};
function readWords(b: Body): Words | string {
  const [title, text, label, link] = [cut(b.title, 'title'), cut(b.text, 'text'), cut(b.label, 'label'), cut(b.link, 'link')];
  if (title === null || text === null || label === null || link === null) return `Too long. A title can have ${LONGEST.title} characters, the words 3,500, a button ${LONGEST.label}, its address ${LONGEST.link}.`;
  return { figure: figureOf(b.figure), title, text, label, link, mention: b.mention === true };
}
/** Tells whether an original was changed in a later version of the bot than the one the owner's copy was made from. */
const print = ({ title, text, label, link, figure, mention }: Words): string => JSON.stringify([title, text, label, link, figure, mention]);

async function kept(env: Env, kind: string): Promise<{ id: string, at: number, v: Body }[]> {
  const { results } = await env.DB.prepare('SELECT id, v, at FROM news_kept WHERE kind = ? ORDER BY at DESC').bind(kind).all<{ id: string, v: string, at: number }>();
  return results.map((r) => ({ id: r.id, at: r.at, v: JSON.parse(r.v) as Body }));
}

export async function all(env: Env): Promise<object> {
  const [saved, drafts] = await Promise.all([kept(env, 'template'), kept(env, 'draft')]), changed = new Map(saved.map((s) => [s.id, s.v as unknown as Saved]));
  return {
    groups: GROUPS, figures: Object.keys(FIGURE), longest: LONGEST,
    list: [
      ...Object.entries(TEMPLATES).map(([id, x]) => { const { was, ...e } = changed.get(id) ?? {} as Partial<Saved>; return { id, ...x, ...e, changed: changed.has(id), stale: !!was && was !== print(x) }; }),
      ...saved.filter((s) => s.id.startsWith('own-')).reverse().map((s) => ({ id: s.id, about: '', own: true, ...s.v }))
    ],
    drafts: drafts.map((d) => ({ id: d.id, at: d.at, ...d.v }))
  };
}

interface Done { problem?: string; what?: string; old?: string | null; next?: string | null; id?: string }
/** Writes a row. A new one only while there is room, checked in the same step. */
async function keep(env: Env, kind: keyof typeof MOST, id: string, v: object, now: number): Promise<boolean> {
  const r = await env.DB.prepare(`INSERT INTO news_kept (id, kind, v, at) SELECT ?1, ?2, ?3, ?4
    WHERE EXISTS (SELECT 1 FROM news_kept WHERE id = ?1) OR (SELECT COUNT(*) FROM news_kept WHERE kind = ?2) < ?5
    ON CONFLICT (id) DO UPDATE SET v = excluded.v, at = excluded.at`).bind(id, kind, JSON.stringify(v), now, MOST[kind]).run();
  return r.meta.changes > 0;
}

export async function changeTemplate(env: Env, b: Body, now: number): Promise<Done> {
  const adding = b.id === null, id = adding ? `own-${crypto.randomUUID().slice(0, 8)}` : String(b.id);
  const original = Object.hasOwn(TEMPLATES, id) ? TEMPLATES[id] : undefined;
  const row = adding ? null : await env.DB.prepare("SELECT v FROM news_kept WHERE id = ? AND kind = 'template'").bind(id).first<{ v: string }>();
  const before = row ? JSON.parse(row.v) as Saved : null;
  if (!adding && !original && !before) return { problem: 'That template is gone. Reload the page.' };
  if (b.do === 'reset') {   // back to the original; one of the owner's own is deleted
    if (!before) return {};
    await env.DB.prepare('DELETE FROM news_kept WHERE id = ?').bind(id).run();
    return { what: `News template ${original ? 'put back to the original' : 'deleted'}: ${before.name}`, old: before.text, next: original?.text ?? null };
  }
  if (b.do !== 'save') return { problem: 'Unknown step.' };
  const words = readWords(b);
  if (typeof words === 'string') return { problem: words };
  if (words.title.length < 3 || words.text.length < 3) return { problem: 'A template needs a title and words.' };
  // An original keeps its name and place, so that it is found where it always was.
  const name = original?.name ?? cut(b.name ?? before?.name, 'name'), group = original?.group ?? b.group ?? before?.group;
  if (!name || name.length < 3) return { problem: `The name needs 3 to ${LONGEST.name} characters.` };
  if (typeof group !== 'string' || !Object.hasOwn(GROUPS, group)) return { problem: 'Pick a group.' };
  const v: Saved = { ...words, name, group: group as Group, ...(original && { was: print(original) }) };
  if (!(await keep(env, 'template', id, v, now))) return { problem: `There is room for ${MOST.template} templates you changed or added. Delete one first.` };
  return { what: `News template ${adding ? 'added' : 'changed'}: ${name}`, old: before?.text ?? original?.text ?? null, next: words.text, id };
}

export const dropDraft = (env: Env, id: unknown) => env.DB.prepare("DELETE FROM news_kept WHERE id = ? AND kind = 'draft'").bind(String(id)).run();
/** Drafts are the owner's own notes: they are not written into the change log, whose lines also go to mod-log. */
export async function changeDraft(env: Env, b: Body, now: number): Promise<Done> {
  if (b.do === 'delete') { await dropDraft(env, b.id); return {}; }
  if (b.do !== 'save') return { problem: 'Unknown step.' };
  const id = b.id === null ? `draft-${crypto.randomUUID().slice(0, 8)}` : String(b.id);
  if (!/^draft-[0-9a-f]{8}$/.test(id)) return { problem: 'Unknown draft.' };
  const words = readWords(b);
  if (typeof words === 'string') return { problem: words };
  if (!words.title && !words.text) return { problem: 'There is nothing to keep yet.' };
  const fill = Object.entries(b.fill && typeof b.fill === 'object' ? b.fill : {}).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1]);
  if (fill.length > 40 || JSON.stringify(fill).length > 8000) return { problem: 'Too much in the blanks.' };
  if (!(await keep(env, 'draft', id, { ...words, template: String(b.template ?? '').slice(0, 40), fill: Object.fromEntries(fill) }, now))) return { problem: `There is room for ${MOST.draft} drafts. Delete one first.` };
  return { id };
}
