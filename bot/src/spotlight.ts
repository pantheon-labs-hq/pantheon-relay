// The monthly spotlight: one player's build, look or find in the news channel. Anyone suggests a message (right-click >
// Apps), an Admin picks one, and it is shown only after its writer has said yes. The card travels from message to message,
// so the database keeps nothing of it but the month of the last one.
import type { Env, Interaction, Message } from './env';
import { call, DiscordError, finish, post, say, spend, type Out, type Picture } from './discord';
import { count, within } from './limits';
import { card, FIGURE, linkButtons } from './look';
import { failed } from './metrics';
import { why } from './moderation';
import { plain } from './notes';
import { ADMIN, rank } from './roles';
import { noticed } from './staff/area';
import { getState } from './state';
import { isPublic, NOTICE_WITH_HELPERS } from './thanks';
import { button, row } from './tickets/index';

const EACH = 3, ALL = 30, LARGEST = 5_000_000, WORDS = 1000;
const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const month = (now: number) => new Date(now).toISOString().slice(0, 7);
const TAKEN = 'This month already has its spotlight. Pick the next one after the 1st.';

/** A picture from Discord's own store, to send along again: its address there works only for a day. */
async function picture(env: Env, url: string | undefined): Promise<Picture | undefined> {
  if (!url || !/^https:\/\/(cdn\.discordapp\.com|media\.discordapp\.net)\//.test(url)) return undefined;
  spend(env);
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const ending = TYPES[r.headers.get('Content-Type')?.split(';')[0] ?? ''];
  if (!r.ok) throw new Error(`the picture didn't come (${r.status})`);
  if (!ending || Number(r.headers.get('Content-Length') ?? 0) > LARGEST) return undefined;
  const file = await r.blob();
  return file.size > LARGEST ? undefined : { name: `spotlight.${ending}`, about: 'The picture from the message', file };
}
interface Shown { title?: string; description?: string; image?: { url: string } }
const showing = (title: string, description: string, p?: Picture) => card(title, description, p ? { image: { url: `attachment://${p.name}` } } : {});
const linkOf = (env: Env, channel: string, message: string) => `https://discord.com/channels/${env.GUILD_ID}/${channel}/${message}`;

/** Right-click a message > Apps > Suggest for the spotlight. */
export async function suggest(env: Env, i: Interaction, now: number): Promise<string> {
  const m: Message | undefined = i.data!.resolved?.messages?.[i.data!.target_id!], me = i.member!.user;
  if (!m) return "I can't see that message.";
  if (!(await noticed(env, NOTICE_WITH_HELPERS))) return 'The spotlight starts once the privacy notice that names it is online.';
  if (m.author.bot) return 'The spotlight is for players.';
  try {
    if (!(await isPublic(env, m.channel_id))) return 'I only take messages from channels that everyone can read.';
    const image = (m.attachments as { url?: string, content_type?: string, size?: number }[] | undefined)?.find((x) => x.content_type && Object.hasOwn(TYPES, x.content_type.split(';')[0]) && (x.size ?? 0) <= LARGEST);
    if (!m.content && !image) return 'There is neither text nor a picture in it that I could show.';
    if (await count(env, `spot:${me.id}`, now) > EACH) return `You have suggested ${EACH} today. Please go on tomorrow.`;
    if (await count(env, `spot:m${m.id}`, now) > 1) return 'Somebody suggested that one already. Thank you!';
    if (!(await within(env, 'spotlight', ALL, now)).ok) return 'Many suggestions came in today. Please try again tomorrow.';
    const p = await picture(env, image?.url);
    const words = [...m.content].slice(0, WORDS).join('') + ([...m.content].length > WORDS ? '...' : '');
    const { id } = await post(env, env.CH_MODERATORS, {
      content: `**For the spotlight?** <@${me.id}> suggests this message by <@${m.author.id}>: ${linkOf(env, m.channel_id, m.id)}\n-# An Admin picks one a month. I ask the writer before anything is shown.`,
      embeds: [showing(`${FIGURE.torch} Spotlight`, `${plain(words)}\n\nBy <@${m.author.id}>`, p)],
      components: row(button('Pick it and ask the writer', `spot:ask:${m.channel_id}:${m.id}:${m.author.id}`, 3), button('Not this one', 'spot:drop'))
    }, p);
    await env.DB.prepare('INSERT INTO posts (message_id, channel_id, at) VALUES (?, ?, ?)').bind(id, env.CH_MODERATORS, now).run();
    return 'Thank you. The staff have it, and ask the writer first if they pick it.';
  } catch (e) { await failed(env, 'spotlight', e); return why(e); }
}

/** The buttons: an Admin's under a suggestion, and the writer's under the question. */
export function pressed(env: Env, ctx: ExecutionContext, i: Interaction, now: number): object {
  const [, what, ...ids] = i.data!.custom_id!.split(':'), me = i.member!.user.id;
  const admins = what === 'ask' || what === 'drop';
  if (admins && rank(env, i.member) < ADMIN) return say('An Admin picks the spotlight.');
  if (!admins && ids.at(-1) !== me) return say('Only the writer of the message can answer this.');
  const work = async (): Promise<Out> => {
    if (what === 'drop') return { content: `Not picked, says <@${me}>.`, components: [] };
    if (what === 'no') return { content: 'All right, it is not shown. Thank you for answering.', components: [] };
    const seen = (i.message?.embeds as Shown[] | undefined)?.[0];
    if (!seen?.description) return { content: 'The card is gone from this message. Please suggest it again.', components: [] };
    if (what === 'ask') {
      if (await getState(env, 'spotlight') === month(now)) return { content: TAKEN };   // the buttons stay for the next month
      const [channel, message, writer] = ids, p = await picture(env, seen.image?.url);
      await post(env, channel, {
        content: `<@${writer}> The staff would like to show this in <#${env.CH_NEWS}> as the spotlight of the month, just as below. Is that all right?`, users: [writer],
        embeds: [showing(seen.title!, seen.description, p)], components: row(button('Yes, show it', `spot:yes:${channel}:${message}:${writer}`, 3), button('No, thanks', `spot:no:${writer}`))
      }, p);
      return { content: `Picked by <@${me}>. I asked <@${writer}> in <#${channel}>, and it is shown after a yes.`, components: [] };
    }
    // One a month, even when two writers say yes at the same moment.
    const before = await getState(env, 'spotlight');
    const first = await env.DB.prepare("INSERT INTO state (k, v) VALUES ('spotlight', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v WHERE v <> excluded.v RETURNING v").bind(month(now)).first();
    if (!first) return { content: 'Thank you! Another one was faster this month. This stays open: press again after the 1st.' };
    try {
      const p = await picture(env, seen.image?.url), [channel, message] = ids;
      const name = new Date(now).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
      await post(env, env.CH_NEWS, {
        embeds: [showing(`${FIGURE.torch} Spotlight of ${name}`, `${seen.description}\n-# Seen something worth showing? Right-click it, then Apps > Suggest for the spotlight.`, p)],
        components: linkButtons(['See the message', linkOf(env, channel, message)])
      }, p);
    } catch (e) {
      // Only a clear no means that nothing was posted. Otherwise the month stays taken, so that it can't stand there twice.
      if (e instanceof DiscordError && e.status < 500) await env.DB.prepare("UPDATE state SET v = ? WHERE k = 'spotlight'").bind(before ?? '').run();
      throw e;
    }
    return { content: `Thank you! It is in <#${env.CH_NEWS}> now.`, components: [] };
  };
  ctx.waitUntil((async () => {
    let m: Out;
    try { m = await work(); } catch (e) { await failed(env, 'spotlight', e); m = { content: why(e) }; }   // the buttons stay
    await finish(env, i.token, m);   // the card is left out, so Discord keeps it as it is
  })().catch((e) => failed(env, 'answer', e)));
  return { type: 6 };
}
