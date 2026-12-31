// What can't wait ten minutes. Every minute: whether many people join at once, whether the voice bot went away, and thanks
// to new supporters (src/supporters.ts).
// Who joins is hidden from the bot (that needs a privileged right it doesn't have), so it compares the server's size, which
// Discord gives as a number. A join and a leave in the same minutes cancel each other out there.
import { HOUR, MINUTE, type Env, type Interaction } from './env';
import { call, finish, post, say, staffPost, type Out } from './discord';
import { card, FIGURE, RED } from './look';
import { failed } from './metrics';
import { log, why } from './moderation';
import { MODERATOR, rank } from './roles';
import { limit, on, withSettings } from './settings';
import { getState, setState } from './state';
import { status } from './voice';
import { thank } from './supporters';

const WINDOW = 10 * MINUTE, QUIET = HOUR, PAUSE = HOUR;
/** How long the voice bot may be silent before the staff hear of it: a restart takes less. */
const AWAY = 5 * MINUTE;
const at = (ms: number, style = 't') => `<t:${Math.floor(ms / 1000)}:${style}>`;

interface Incidents { invites_disabled_until?: string | null; dms_disabled_until?: string | null; raid_detected_at?: string | null }
interface Guild { owner_id?: string; approximate_member_count?: number; incidents_data?: Incidents | null }
const button = (label: string, custom_id: string, style: number) => ({ type: 2, style, label, custom_id });
const row = (...components: object[]) => [{ type: 1, components }];

/** Tells the staff, and the owner by name, when many joined in ten minutes or Discord itself saw a raid. Once an hour at most. */
export async function raid(env: Env, now: number): Promise<void> {
  if (!on(env, 'RAID')) return;
  const g = await call<Guild>(env, 'GET', `/guilds/${env.GUILD_ID}?with_counts=true`), size = g.approximate_member_count;
  if (size === undefined) return;
  const before = (JSON.parse((await getState(env, 'joins')) ?? '[]') as [number, number][]).filter(([t]) => now - t <= WINDOW && t < now);
  await setState(env, 'joins', JSON.stringify([...before, [now, size]]));
  const more = before.length ? size - Math.min(...before.map(([, n]) => n)) : 0;
  const told = Number((await getState(env, 'raid_told')) ?? 0), seen = Date.parse(g.incidents_data?.raid_detected_at ?? '') || 0;
  const many = more >= limit(env, 'RAID_JOINS'), discords = seen > told && now - seen < HOUR;
  if (now - told < QUIET || !(many || discords)) return;
  const paused = Date.parse(g.incidents_data?.invites_disabled_until ?? '') || 0;
  const sent = await staffPost(env, env.CH_MODERATORS, {
    content: g.owner_id ? `<@${g.owner_id}>` : undefined, users: g.owner_id ? [g.owner_id] : [],
    embeds: [card(`${FIGURE.scales} Many people are joining`, [
      many ? `The server grew by **${more}** in the last ten minutes, to ${size}.` : 'Discord thinks that this is a raid.',
      paused > now ? `Joining is paused already, until ${at(paused)}.` : 'If this looks like a raid, pause joining: no invite works for an hour, the one on the website included. Nobody who is here is removed.',
      '-# It may also be good news, such as a link somebody shared. Look at who joined before you press.'
    ].join('\n'), { color: RED })],
    components: paused > now ? row(button('Let people in again', 'raid:open', 2)) : row(button('Pause joining for an hour', 'raid:pause', 4))
  }, now);
  if (sent) await setState(env, 'raid_told', String(now));
}

/** The buttons under that message, for Moderators and up. */
export function pressed(env: Env, ctx: ExecutionContext, i: Interaction, now: number): object {
  if (rank(env, i.member) < MODERATOR) return say('This takes a Moderator or an Admin.');
  const stop = i.data!.custom_id === 'raid:pause', me = i.member!.user, until = now + PAUSE;
  const work = async (): Promise<Out> => {
    // Discord takes both pauses together: the one for direct messages stays as somebody set it.
    const dms = Date.parse((await call<Guild>(env, 'GET', `/guilds/${env.GUILD_ID}`)).incidents_data?.dms_disabled_until ?? '') || 0;
    await call(env, 'PUT', `/guilds/${env.GUILD_ID}/incident-actions`, {
      invites_disabled_until: stop ? new Date(until).toISOString() : null, dms_disabled_until: dms > now ? new Date(dms).toISOString() : null
    }, `${stop ? 'joining paused' : 'joining opened'} by ${me.username}`);
    await log(env, now, stop ? 'Joining paused' : 'Joining opened again', [`**By:** <@${me.id}>`, ...(stop ? [`**Until:** ${at(until, 'f')}`] : [])]);
    return stop ? { content: `**Joining is paused** until ${at(until)}, by <@${me.id}>. It opens again by itself.`, components: row(button('Let people in again', 'raid:open', 2), button('Pause for an hour from now', 'raid:pause', 4)) }
      : { content: `**People can join again**, says <@${me.id}>.`, components: row(button('Pause joining for an hour', 'raid:pause', 4)) };
  };
  ctx.waitUntil((async () => {
    let m: Out;
    try { m = await work(); } catch (e) { await failed(env, 'pausing joins', e); m = { content: why(e) }; }   // the buttons stay
    await finish(env, i.token, { embeds: i.message?.embeds ?? [], ...m });
  })().catch((e) => failed(env, 'answer', e)));
  return { type: 6 };
}

/** "last": when the voice bot was last there and ready. The message is kept, to say later how long it was away. */
interface Duty { last: number; away?: { channel: string, id: string } }
/** Tells the staff once when the voice bot goes away, and changes that message when it is back. */
export async function duty(env: Env, now: number): Promise<void> {
  if (!on(env, 'DUTY') || !env.CH_MODERATORS) return;
  const s = await status(env);
  if (!s) return;   // it has never been here
  const d = JSON.parse((await getState(env, 'voice_duty')) ?? 'null') as Duty | null;
  if (s.here && s.ready && now - s.at < AWAY) {
    if (d?.away) {
      await call(env, 'PATCH', `/channels/${d.away.channel}/messages/${d.away.id}`, { embeds: [card(`${FIGURE.hourglass} The voice bot is back`, `It was away from ${at(d.last, 'f')} to ${at(now, 'f')}. Nobody listened in voice chat in that time.`)] })
        .catch((e) => failed(env, 'voice bot is back', e));   // somebody may have deleted it
    }
    if (d?.last !== s.at) await setState(env, 'voice_duty', JSON.stringify({ last: s.at } satisfies Duty));
    return;
  }
  if (!d || d.away || now - d.last < AWAY) return;
  const { id } = await post(env, env.CH_MODERATORS, {
    embeds: [card(`${FIGURE.hourglass} The voice bot is off duty`, [
      `Nobody listens in voice chat since ${at(d.last, 'f')}, and calls in tickets are not written down.`,
      s.off ? 'It was switched off.'
        : s.here && s.ready ? 'It went silent without a word: its window or the PC was closed, or the connection was lost.'
          : s.here ? 'It is running, but it stopped listening: a part of it failed, or somebody took it out of its channel.' : 'It works on another server right now.',
      '-# It runs on the owner\'s PC. This message changes when it is back.'
    ].join('\n'))]
  });
  await env.DB.prepare('INSERT INTO posts (message_id, channel_id, at) VALUES (?, ?, ?)').bind(id, env.CH_MODERATORS, now).run();
  await setState(env, 'voice_duty', JSON.stringify({ last: d.last, away: { channel: env.CH_MODERATORS, id } } satisfies Duty));
}

export async function everyMinute(plain: Env, now: number): Promise<void> {
  if (!plain.APP_ID || !plain.GUILD_ID || !plain.DISCORD_TOKEN) return;
  const env = await withSettings(plain);
  for (const [job, name] of [[raid, 'raid alert'], [duty, 'voice bot on duty'], [thank, 'thanks to supporters']] as const) {
    try { await job(env, now); } catch (e) { await failed(env, name, e); }
  }
}
