// What the bots missed: a Moderator nominates a word or phrase for the library, and the owner approves or declines it, or
// whoever holds the role the owner picked for that. Approved ones go to the voice bot, and for written chat into one
// rule of Discord's own word filter, because this bot reads no messages. The nominator is not kept in the database: the
// request in the moderators' channel names them.
import type { Env, Interaction } from '../env';
import { call, DiscordError, dm, finish, post, say, type Out } from '../discord';
import { card, FIGURE } from '../look';
import { count } from '../limits';
import { library } from '../library';
import { failed } from '../metrics';
import { log, oneLine, why, type Ask } from '../moderation';
import { plain } from '../notes';
import { HELPER, OWNER, rank } from '../roles';
import { getState, setState } from '../state';
import { button, row } from '../tickets/index';
import { checked, controls, KINDS } from '../voice';
import { ELSEWHERE, placeOf, staffArea } from './area';

/** What a word can be about. The other kinds of alert are not found by words. */
export const ABOUT = ['minor', 'threat', 'hate', 'private_details', 'advertising', 'insult', 'rude', 'self_harm', 'own_word'];
export const about = (kind: string): string => kind === 'own_word' ? 'something else' : KINDS[kind];
export const PLACES: Record<string, string> = { voice: 'voice', chat: 'written chat', both: 'voice and written chat' };
/** Discord takes 1000 words in one rule. */
export const MOST = 1000;
/** Kept in place of the rule's fingerprint when nobody knows what Discord has. */
const UNSURE = 'unsure';
const EACH = 20, RULE = "Pantheon's library";
interface Row { id: number; word: string; k: string; kind: string; place: string; state: string; at: number }

/** Decided by the owner, or by the staff who hold the role that the owner picked. */
const decides = (env: Env, i: Interaction): boolean =>
  rank(env, i.member) === OWNER || (!!env.ROLE_LIBRARY && rank(env, i.member) >= HELPER && i.member!.roles.includes(env.ROLE_LIBRARY));

/** /nominate */
export async function nominate(env: Env, i: Interaction, a: Ask): Promise<string> {
  if (!staffArea(env, placeOf(i))) return ELSEWHERE;
  const c = checked('own_words', [a.get<string>('words')!]), kind = a.get<string>('kind')!, place = a.get<string>('where')!, reason = oneLine(a.get<string>('reason') ?? '');
  if ('problem' in c) return c.problem;
  const word = (c.v as string[])[0], k = word.toLowerCase();
  if (word.includes('*')) return 'Please write it without a *.';
  if (!ABOUT.includes(kind) || !Object.hasOwn(PLACES, place) || !reason) return 'Something is missing. Please try again.';
  // Somebody who writes about hurting themselves must not be stopped from saying it.
  if (kind === 'self_harm' && place !== 'voice') return 'For somebody who may want to hurt themselves I only take words for voice, where the staff are told. In written chat the filter would block the message, and nobody would see that they need help.';
  if (place === 'voice' && await inLibrary(env, k)) return 'The voice bot listens for that already. If it was missed all the same, it was probably not understood: tell the owner when and where.';
  try {
    if (await count(env, `nominate:${a.me.id}`, a.now) > EACH) return `You have nominated ${EACH} today. Please go on tomorrow.`;
    const made = await env.DB.prepare('INSERT INTO nominations (word, k, kind, place, at) SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM nominations) < ? ON CONFLICT DO NOTHING RETURNING id').bind(word, k, kind, place, a.now, MOST).first<{ id: number }>();
    if (!made) {
      const there = await env.DB.prepare('SELECT state, place FROM nominations WHERE k = ?').bind(k).first<Row>();
      return !there ? `The library holds ${MOST} already.` : there.state === 'yes' ? `That is in the library already, for ${PLACES[there.place]}. To change it, it has to be taken out first.` : 'Somebody nominated that already. It waits for a decision.';
    }
    try {
      const to = await asks(env);
      const { id } = await post(env, env.CH_MODERATORS, { ...to, embeds: [card(`${FIGURE.owl} For the library?`, [
        `**Words:** ${plain(word)}`, `**What it is:** ${about(kind)}`, `**Missed in:** ${PLACES[place]}`, `**Why:** ${plain(reason)}`, `**Nominated by:** <@${a.me.id}>`,
        ...(place === 'voice' ? [] : ['-# Approved, Discord blocks every message with these words in written chat. The staff are left out of that.'])
      ].join('\n'))], components: row(button('Approve', `nom:yes:${made.id}:${a.me.id}`, 3), button('Decline', `nom:no:${made.id}:${a.me.id}`)) });
      await env.DB.prepare('INSERT INTO posts (message_id, channel_id, at) VALUES (?, ?, ?)').bind(id, env.CH_MODERATORS, a.now).run();
    } catch (e) { await env.DB.prepare('DELETE FROM nominations WHERE id = ?').bind(made.id).run(); throw e; }
    return `Nominated. ${env.ROLE_LIBRARY ? `The owner or <@&${env.ROLE_LIBRARY}>` : 'The owner'} decides in <#${env.CH_MODERATORS}>, and I tell you what came of it.`;
  } catch (e) { await failed(env, '/nominate', e); return why(e); }
}
/** Whom the request mentions. */
async function asks(env: Env): Promise<Pick<Out, 'content' | 'users' | 'roles'>> {
  if (env.ROLE_LIBRARY) return { content: `<@&${env.ROLE_LIBRARY}>`, roles: [env.ROLE_LIBRARY] };
  const { owner_id: owner } = await call<{ owner_id?: string }>(env, 'GET', `/guilds/${env.GUILD_ID}`);
  return owner ? { content: `<@${owner}>`, users: [owner] } : {};
}
async function inLibrary(env: Env, k: string): Promise<boolean> {
  const [l, c] = await Promise.all([library(env), controls(env)]);
  return [...c.own_words, ...(l?.kinds ?? []).flatMap((x) => x.lists.flatMap((y) => y.words))].some((w) => w.toLowerCase() === k);
}

/** Approve, Decline, and later "Take it out again". */
export function pressed(env: Env, ctx: ExecutionContext, i: Interaction, now: number): object {
  const [, what, id, by] = i.data!.custom_id!.split(':'), me = i.member!.user.id;
  if (!decides(env, i)) return say(env.ROLE_LIBRARY ? `The owner or <@&${env.ROLE_LIBRARY}> decides this.` : 'The owner decides this.');
  if (what === 'yes' && by === me && rank(env, i.member) < OWNER) return say('You nominated this one, so somebody else has to approve it.');
  ctx.waitUntil((async () => {
    const embeds = i.message?.embeds ?? [];
    let r: Row | null;
    try { r = await decide(env, Number(id), what); } catch (e) {
      await failed(env, 'library', e);
      return finish(env, i.token, { content: `${why(e)} Nothing has changed.`, embeds });   // the buttons stay
    }
    if (!r) return finish(env, i.token, { content: 'This has been decided already.', embeds, components: [] });
    const [title, text] = what === 'yes' ? ['approved', `**Approved** by <@${me}>. It counts for ${PLACES[r.place]}.`] : what === 'no' ? ['declined', `**Declined** by <@${me}>.`] : ['taken out', `**Taken out again** by <@${me}>.`];
    const components = what === 'yes' ? row(button('Take it out again', `nom:out:${r.id}:${by}`)) : [];
    await log(env, now, `Library: ${title}`, [`**Words:** ${plain(r.word)}`, `**What it is:** ${about(r.kind)}`, `**For:** ${PLACES[r.place]}`, `**Nominated by:** <@${by}>`, `**Decided by:** <@${me}>`]);
    await finish(env, i.token, { content: text, embeds, components });
    if (what !== 'out' && by !== me) await tell(env, by, `Your nomination **${plain(r.word)}** for the library was ${title}.`);
  })().catch((e) => failed(env, 'answer', e)));
  return { type: 6 };
}
/** Approves (yes), declines (no) or takes out again (out). Null when that was done already: only one press can win. */
export async function decide(env: Env, id: number, what: string): Promise<Row | null> {
  const r = await (what === 'yes' ? env.DB.prepare("UPDATE nominations SET state = 'yes' WHERE id = ? AND state = 'open' RETURNING *").bind(id)
    : env.DB.prepare('DELETE FROM nominations WHERE id = ? AND state = ? RETURNING *').bind(id, what === 'no' ? 'open' : 'yes')).first<Row>();
  if (!r || what === 'no') return r;
  try { await spread(env); } catch (e) {
    await setState(env, 'library_filter', UNSURE);   // Discord may have taken the change all the same
    // As it was before. The filter itself is put right again within ten minutes (libraryCare).
    await env.DB.prepare('INSERT INTO nominations (id, word, k, kind, place, state, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET state = excluded.state')
      .bind(r.id, r.word, r.k, r.kind, r.place, what === 'yes' ? 'open' : 'yes', r.at).run();
    throw e;
  }
  return r;
}
/** By direct message, or in the moderators' channel for somebody who takes none. */
async function tell(env: Env, who: string, text: string): Promise<void> {
  if (!(await dm(env, who, text))) await post(env, env.CH_MODERATORS, { content: `<@${who}> ${text}`, users: [who] });
}

async function approved(env: Env): Promise<{ chat: string[], voice: string }> {
  const { results } = await env.DB.prepare("SELECT word, kind, place FROM nominations WHERE state = 'yes' ORDER BY id").all<Row>();
  return { chat: results.filter((r) => r.place !== 'voice').map((r) => r.word), voice: JSON.stringify(results.filter((r) => r.place !== 'chat').map((r) => ({ text: r.word, kind: r.kind }))) };
}
/** Puts the approved words where they work: the list for the voice bot, and the rule in Discord's filter. */
async function spread(env: Env): Promise<void> {
  const { chat, voice } = await approved(env);
  await filter(env, chat);
  await setState(env, 'library_added', voice);
  await setState(env, 'library_added_id', await print(voice));   // last: a cut in between means that it is sent again
}
const print = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
const ruleOf = (env: Env, words: string[]) => ({
  name: RULE, event_type: 1, trigger_type: 1, trigger_metadata: { keyword_filter: words }, enabled: true,
  actions: [{ type: 1, metadata: { custom_message: 'This has words that are not welcome here. If that is a mistake, ask in talk-to-staff.' } }],
  exempt_roles: [env.ROLE_ADMIN, env.ROLE_MODERATOR, env.ROLE_HELPER].filter(Boolean)
});
/** One rule of the bot's own. The server's other rules are left alone. Without words there is no rule. */
async function filter(env: Env, words: string[]): Promise<void> {
  const gone = (e: unknown) => { if (!(e instanceof DiscordError && e.status === 404)) throw e; };
  const path = `/guilds/${env.GUILD_ID}/auto-moderation/rules`, body = ruleOf(env, words);
  let id = await getState(env, 'library_rule') || undefined;
  // Looked for on the server when that is needed: Discord may have made it although its answer was lost, or two were made at the same moment.
  if (!id || await getState(env, 'library_filter') === UNSURE) {
    const all = (await call<{ id: string, name: string }[]>(env, 'GET', path)).filter((r) => r.name === RULE);
    id = (all.find((r) => r.id === id) ?? all[0])?.id;
    for (const r of all) if (r.id !== id) await call(env, 'DELETE', `${path}/${r.id}`, undefined, 'library').catch(gone);
  }
  if (!words.length) {
    if (id) { await call(env, 'DELETE', `${path}/${id}`, undefined, 'library').catch(gone); await setState(env, 'library_rule', ''); }
  } else if (id && await call(env, 'PATCH', `${path}/${id}`, body, 'library').then(() => true, gone)) {
    await setState(env, 'library_rule', id);
  } else {
    await setState(env, 'library_rule', (await call<{ id: string }>(env, 'POST', path, body, 'library')).id);
    return setState(env, 'library_filter', UNSURE);   // the next run looks whether it is the only one
  }
  await setState(env, 'library_filter', await print(JSON.stringify(body)));
}
/** Every ten minutes: a press that was cut off halfway, two at the same moment, or other staff roles. */
export async function libraryCare(env: Env): Promise<void> {
  const [{ chat, voice }, sent, added] = await Promise.all([approved(env), getState(env, 'library_filter'), getState(env, 'library_added_id')]);
  if (sent === null && !chat.length && voice === '[]') return;   // nothing was ever approved
  if (sent !== await print(JSON.stringify(ruleOf(env, chat))) || added !== await print(voice)) await spread(env);
}

/** For the voice bot: the approved words when it has other ones, or nothing. An older version of it doesn't ask. */
export async function added(env: Env, has: unknown): Promise<{ added?: { id: string, words: unknown } }> {
  const id = typeof has === 'string' ? await getState(env, 'library_added_id') : null;
  return id && id !== has ? { added: { id, words: JSON.parse((await getState(env, 'library_added')) ?? '[]') } } : {};
}
/** For the dashboard's page Voice. */
export const nominations = async (env: Env): Promise<object[]> =>
  (await env.DB.prepare("SELECT id, word, kind, place, state, at FROM nominations ORDER BY id DESC").all<Row>()).results.map((r) => ({ id: r.id, word: r.word, about: about(r.kind), place: PLACES[r.place], state: r.state, at: r.at }));
