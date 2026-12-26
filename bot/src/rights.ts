// Lets the bot write in every channel, as the owner wants, new ones too: where its role is kept out, it adds an allow for
// that role alone. Discord lets it do so only where it can see the channel, and only with rights it already has on the
// server. Channels it can't open to itself are named once in the admin room. Nobody can hold the bot's role, and no command
// takes a channel to write in, so this gives players nothing.
import type { Env } from './env';
import { call, DiscordError, staffPost } from './discord';
import type { Channel, Role } from './settings';
import { card, FIGURE } from './look';
import { getState, setState } from './state';

const VIEW = 1n << 10n, SEND = 1n << 11n, EMBED = 1n << 14n, ATTACH = 1n << 15n, HISTORY = 1n << 16n, IN_THREADS = 1n << 38n;
const WANTED = VIEW | SEND | EMBED | ATTACH | HISTORY | IN_THREADS, ADMINISTRATOR = 1n << 3n;
/** Discord slows down a bot that changes much at once, so the rest waits for the next run. */
const AT_ONCE = 8;
/** Text, voice, category, news, stage, forum and media channels: all that hold messages, or pass their rights on to those. */
const CATEGORY = 4, KINDS = [0, 2, CATEGORY, 5, 13, 15, 16];

/** What someone with these roles may do in a channel, in Discord's order: @everyone, then roles, then the member alone. */
function may(base: bigint, c: Channel, server: string, roles: string[], me: string): bigint {
  if (base & ADMINISTRATOR) return ~0n;
  const over = c.permission_overwrites ?? [], sum = (list: typeof over, k: 'allow' | 'deny') => list.reduce((n, o) => n | BigInt(o[k] ?? 0), 0n);
  let can = base;
  for (const list of [over.filter((o) => o.id === server), over.filter((o) => roles.includes(o.id)), over.filter((o) => o.id === me)]) can = (can & ~sum(list, 'deny')) | sum(list, 'allow');
  return can;
}

export async function writeEverywhere(env: Env, now: number): Promise<void> {
  const g = `/guilds/${env.GUILD_ID}`;
  const [channels, roles, me] = await Promise.all([
    call<Channel[]>(env, 'GET', `${g}/channels`), call<Role[]>(env, 'GET', `${g}/roles`), call<{ roles: string[] }>(env, 'GET', `${g}/members/${env.APP_ID}`)
  ]);
  const own = roles.find((r) => r.tags?.bot_id === env.APP_ID);
  if (!own) throw new Error("the bot's own role is missing");
  const base = roles.filter((r) => r.id === env.GUILD_ID || me.roles.includes(r.id)).reduce((n, r) => n | BigInt(r.permissions), 0n);
  const lacking = channels.filter((c) => KINDS.includes(c.type)).map((c) => {
    const can = may(base, c, env.GUILD_ID, me.roles, env.APP_ID);
    return { c, can, lacks: WANTED & ~can };
  }).filter((x) => x.lacks);
  const closed: Channel[] = [];
  let left = AT_ONCE;
  // A category hands its change on to the channels that follow it. Changing such a channel first would cut it loose, so the
  // channels of a changed category wait for the next run.
  const changed = new Set<string>();
  for (const { c, can, lacks } of lacking.sort((a, b) => Number(b.c.type === CATEGORY) - Number(a.c.type === CATEGORY))) {
    if (c.parent_id && changed.has(c.parent_id)) continue;
    const give = lacks & base;
    if (!(can & VIEW) || !give) { closed.push(c); continue; }
    if (!left--) return;
    const had = c.permission_overwrites?.find((o) => o.id === own.id);
    try {
      await call(env, 'PUT', `/channels/${c.id}/permissions/${own.id}`, {
        type: 0, allow: String(BigInt(had?.allow ?? 0) | give), deny: String(BigInt(had?.deny ?? 0) & ~give)
      }, 'so that the bot can write here');
      changed.add(c.id);
      await setState(env, `opened:${c.id}`, `${c.name} ${give}`);   // what was missing, for whoever asks later
      if (lacks & ~base) closed.push(c);
    } catch (e) {
      if (!(e instanceof DiscordError && e.status === 403)) throw e;
      closed.push(c);
    }
  }
  // Said when the list changes, not every ten minutes. Categories are kept in the list for whoever reads the state, but hold no messages.
  const list = closed.map((c) => c.id).sort().join(' ');
  if (list === ((await getState(env, 'closed')) ?? '')) return;
  const named = closed.filter((c) => c.type !== CATEGORY);
  if (named.length) {
    const told = await staffPost(env, env.CH_ADMIN, { embeds: [card(`${FIGURE.scales} Channels I can't fully use`, [
      ...named.slice(0, 20).map((c) => `- <#${c.id}>`), ...(named.length > 20 ? [`- and ${named.length - 20} more`] : []),
      `To let me in: **Edit Channel > Permissions**, add the role <@&${own.id}>, and allow **View Channel**, **Send Messages**, **Embed Links**, **Attach Files** and **Read Message History**.`
    ].join('\n'))] }, now);
    if (!told) return;   // tried again at the next run
  }
  await setState(env, 'closed', list);
}
