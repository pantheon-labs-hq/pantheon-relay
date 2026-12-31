// Thanks for players who help without paying: a role on the server, and credit by name in the update posts. A Moderator
// says who helped and with what (/thank). The name is the player's own choice (/credit): without one, nobody is named.
import { YEAR, type Env, type Interaction } from './env';
import { call, DiscordError, dm, post, say, show, type Out } from './discord';
import { card, FIGURE } from './look';
import { failed } from './metrics';
import { log, oneLine, why, type Ask } from './moderation';
import { plain } from './notes';
import { hidden, type Channel } from './settings';
import { noticed } from './staff/area';
import { getState, setState } from './state';
import { button, row } from './tickets/index';

/** The first privacy notice that says what is kept about helpers and spotlights. */
export const NOTICE_WITH_HELPERS = 25;
const NOT_YET = 'This starts once the privacy notice that names it is online.';

/** The kinds of help: the role each one gives, and how the credit begins. src/look.ts knows these beginnings too. */
export const HELPED: Record<string, { role: string, credit: string, color: number }> = {
  idea: { role: 'Idea maker', credit: 'Idea by', color: 0x8FB8E8 },
  bug: { role: 'Bug hunter', credit: 'Found by', color: 0x9CCB86 },
  map: { role: 'Map maker', credit: 'Map by', color: 0xC9A0DC }
};
interface Help { id: number; user_id: string; kind: string; what: string; name: string | null }

const PRIVATE_THREAD = 12, THREADS = [10, 11, PRIVATE_THREAD];
/** Whether every member can read this channel or post: not the staff's rooms, tickets or private threads. */
export async function isPublic(env: Env, id: string): Promise<boolean> {
  let c = await call<Channel>(env, 'GET', `/channels/${id}`);
  if (c.type === PRIVATE_THREAD) return false;
  if (THREADS.includes(c.type) && c.parent_id) c = await call<Channel>(env, 'GET', `/channels/${c.parent_id}`);
  return !hidden(env, c);
}

/** Gives the role for this kind of help. The bot makes it when it is missing; it holds no rights. */
async function giveRole(env: Env, user: string, kind: string, by: string): Promise<void> {
  const k = `helper_role:${kind}`, { role: name, color } = HELPED[kind];
  const give = (id: string) => call(env, 'PUT', `/guilds/${env.GUILD_ID}/members/${user}/roles/${id}`, undefined, `/thank by ${by}`);
  const id = await getState(env, k);
  if (id) try { await give(id); return; } catch (e) { if (!(e instanceof DiscordError && e.status === 404)) throw e; }   // somebody deleted the role
  const made = await call<{ id: string }>(env, 'POST', `/guilds/${env.GUILD_ID}/roles`, { name, color, permissions: '0', hoist: false, mentionable: false }, 'for players who help');
  await setState(env, k, made.id);
  await give(made.id);
}

/** /thank */
export async function thank(env: Env, a: Ask): Promise<string> {
  const kind = a.get<string>('kind') ?? '', what = oneLine(a.get<string>('what') ?? ''), them = a.target;
  if (!(await noticed(env, NOTICE_WITH_HELPERS))) return NOT_YET;
  if (!them || !Object.hasOwn(HELPED, kind) || !what) return 'Something is missing. Please try again.';
  if (them.id === a.me.id) return "You can't thank yourself.";
  if (them.id === env.APP_ID) return 'Kind of you, but thank a player instead.';
  if (!them.member) return 'That person is not in the server.';
  const { role } = HELPED[kind];
  try {
    await giveRole(env, them.id, kind, a.me.username);
    const { id } = (await env.DB.prepare('INSERT INTO helpers (user_id, kind, what, at) VALUES (?, ?, ?, ?) RETURNING id').bind(them.id, kind, what, a.now).first<{ id: number }>())!;
    const named = await env.DB.prepare('SELECT name FROM helper_names WHERE user_id = ?').bind(them.id).first<{ name: string }>();
    const text = `Thank you for your help with Pantheon: **${plain(what)}**. You now have the role **${role}**.`;
    const ask = named ? `When it comes in an update, the post names you as **${plain(named.name)}**. /credit changes that.` : 'Would you like to be named when it comes in an update? Nobody is named without choosing a name.';
    // Said where everyone can read it, or by direct message when the command was used in a private place.
    let told = true;
    if (await isPublic(env, a.channel).catch(() => false)) {
      await post(env, a.channel, { content: `<@${them.id}> ${text}\n${ask}`, users: [them.id], components: named ? undefined : row(button('Choose a name', `credit:name:${them.id}`, 1)) });
    } else told = !!(await dm(env, them.id, `${text}\n${named ? ask : `${ask} Use **/credit** on the Pantheon server.`}`));
    await log(env, a.now, 'Thanked a player', [`**Who:** <@${them.id}> (${them.name}, ${them.id})`, `**Role:** ${role}`, `**For:** ${plain(what)}`, `**By:** <@${a.me.id}>`]);
    return `Done: <@${them.id}> is thanked as ${role} (number ${id}).${told ? '' : " They don't take direct messages, so please tell them about /credit."}`;
  } catch (e) { await failed(env, '/thank', e); return why(e); }
}

/** /credits: what is still to be named in an update post, in the words to put there. */
export async function credits(env: Env, a: Ask): Promise<string> {
  const used = (a.get<string>('used') ?? '').match(/\d{1,9}/g)?.slice(0, 25) ?? [];
  if (used.length) await env.DB.prepare(`UPDATE helpers SET used = 1 WHERE id IN (${used.map(() => '?').join(', ')})`).bind(...used.map(Number)).run();
  const { results } = await env.DB.prepare('SELECT h.id, h.user_id, h.kind, h.what, n.name FROM helpers h LEFT JOIN helper_names n ON n.user_id = h.user_id WHERE h.used = 0 ORDER BY h.id LIMIT 21').all<Help>();
  if (!results.length) return 'Nothing waits to be credited.';
  let left = 1700;
  const lines = results.slice(0, 20).map((h) => `**${h.id}** ${plain(h.what.length > 100 ? `${h.what.slice(0, 100)}...` : h.what)}: ${h.name ? `${HELPED[h.kind].credit} ${plain(h.name)}.` : `<@${h.user_id}> chose no name, so please name nobody`}`).filter((l) => (left -= l.length + 1) >= 0);
  return `Not named in an update post yet:\n${lines.join('\n')}${results.length > lines.length ? '\nThere are more.' : ''}\n-# When a post is out: /credits used: 1 2`;
}

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} _'-]{0,30}[\p{L}\p{N}_]$/u;
const mine = (env: Env, user: string) => env.DB.prepare('SELECT kind, what FROM helpers WHERE user_id = ? ORDER BY id DESC LIMIT 10').bind(user).all<Help>().then((r) => r.results);
const nameForm = (): object => ({
  type: 9, data: { custom_id: 'credit:named', title: 'Credit in update posts', components: [
    { type: 18, label: 'The name to thank you by', description: 'Everyone can read it, on Discord, Ko-fi and the website.', component: { type: 4, custom_id: 'name', style: 1, min_length: 2, max_length: 32, required: true } }] }
});

/** /credit: what a player is thanked for, and under which name. Only they see it. */
export async function credit(env: Env, i: Interaction): Promise<string | Out> {
  const user = i.member!.user.id, list = await mine(env, user);
  if (!list.length) return 'When an idea, a bug report or a map of yours makes Pantheon better, the staff thank you with a role, and you can choose a name for the update post here. Share ideas with **/idea** or in the ideas channel, and problems with **/report**.';
  const named = await env.DB.prepare('SELECT name FROM helper_names WHERE user_id = ?').bind(user).first<{ name: string }>();
  return {
    embeds: [card(`${FIGURE.torch} Your part in Pantheon`, [
      ...list.map((h) => `- **${HELPED[h.kind].role}:** ${plain(h.what)}`),
      named ? `### Update posts name you as ${plain(named.name)}` : '### Update posts don\'t name you', '-# A post that is already out keeps the name. To have it taken out there, ask the staff.'
    ].join('\n').slice(0, 4000))],
    components: row(button(named ? 'Change the name' : 'Choose a name', `credit:name:${user}`, 1), ...(named ? [button("Don't name me", 'credit:none')] : []))
  };
}
/** The buttons under it and under a thank-you, and the form for the name. */
export async function pressed(env: Env, i: Interaction, now: number): Promise<object> {
  const [, what, whose] = i.data!.custom_id!.split(':'), user = i.member!.user.id;
  if (what === 'none') {
    await env.DB.prepare('DELETE FROM helper_names WHERE user_id = ?').bind(user).run();
    return say('Done. Coming update posts don\'t name you.');
  }
  if (what === 'name' && whose !== user) return say('This is for the person who was thanked.');
  if (!(await noticed(env, NOTICE_WITH_HELPERS))) return say(NOT_YET);
  if (what === 'name') return nameForm();
  const name = oneLine(i.data!.components?.find((c) => c.component?.custom_id === 'name')?.component?.value ?? '');
  if (!NAME.test(name)) return say('Please use 2 to 32 letters, numbers, spaces, _, - or \'.');
  if (!(await mine(env, user)).length) return say('There is nothing to credit yet.');
  await env.DB.prepare('INSERT INTO helper_names (user_id, name, at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET name = excluded.name, at = excluded.at').bind(user, name, now).run();
  return show(card(`${FIGURE.torch} Thank you`, `Coming update posts name you as **${plain(name)}** beside what you helped with. **/credit** changes it or takes it out.`));
}

/** After a year what somebody helped with is forgotten, and with the last of it the name. The role stays. */
export async function forgetHelpers(env: Env, now: number): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM helpers WHERE at < ?').bind(now - YEAR),
    env.DB.prepare('DELETE FROM helper_names WHERE user_id NOT IN (SELECT user_id FROM helpers)')
  ]);
}
