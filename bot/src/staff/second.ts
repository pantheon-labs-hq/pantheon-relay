// A ban for good takes two: the bot times the person out for a day and asks the moderators' channel, where a second
// Moderator or Admin agrees or not. In an emergency the ban comes first and the second look after it. The owner needs nobody.
import { failed } from '../metrics';
import { DAY, HOUR, type Env, type Interaction, type Member, type User } from '../env';
import { call, DiscordError, finish, post, say, staffPost } from '../discord';
import { card, FIGURE } from '../look';
import { banOf, check, ends, log, moderate, why, type Ask } from '../moderation';
import { MODERATOR, OWNER, rank } from '../roles';
import { noticed } from './area';

/** A request nobody answered is told again after half a day and gone after three. */
const REMIND = 12 * HOUR, OVER = 3 * DAY;
const row = (...b: [label: string, id: string, style: number][]) => [{ type: 1, components: b.map(([label, custom_id, style]) => ({ type: 2, style, label, custom_id })) }];
const insert = (env: Env, kind: 'ask' | 'review', a: Ask, until: number | null) =>
  env.DB.prepare('INSERT INTO ban_asks (kind, user_id, staff_id, reason, drop_seconds, until, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id')
    .bind(kind, a.target!.id, a.me.id, a.get<string>('reason')!, a.get<number>('delete') ?? 0, until, a.now).first<{ id: number }>();
const about = (a: Ask) => `**Who:** <@${a.target!.id}> (${a.target!.name}, ${a.target!.id})\n**Asked by:** <@${a.me.id}>\n**Reason:** ${a.get<string>('reason')!.replace(/\s+/g, ' ').trim()}`;

/** Whether this ban goes through a second person at all. */
export const needsSecond = async (env: Env, name: string, a: Ask): Promise<boolean> =>
  name === 'ban' && a.get<number>('length') === 0 && a.rank < OWNER && env.CH_MODERATORS !== '' && await noticed(env);

export async function askSecond(env: Env, a: Ask): Promise<string> {
  try {
    const no = await check(env, 'ban', a);
    if (no) return no;
    if (await banOf(env, a.target!.id) && !(await ends(env, a.target!.id))) return 'They are already banned.';
    if (a.get<boolean>('emergency')) {
      const text = await moderate(env, 'ban', a);
      // Asked of Discord, not read from the words: only a ban that is there needs a second look.
      const mine = await env.DB.prepare("SELECT 1 FROM cases WHERE user_id = ? AND staff_id = ? AND kind = 'ban' AND at = ?").bind(a.target!.id, a.me.id, a.now).first();
      if (!mine || !(await banOf(env, a.target!.id))) return text;
      const { id } = (await insert(env, 'review', a, null))!;
      const sent = await staffPost(env, env.CH_MODERATORS, { embeds: [card(`${FIGURE.scales} Emergency ban: please take a second look`, `${about(a)}\n-# The ban stands. If it was wrong, lift it with **/unban**.`)], components: row(['It was right', `ban:seen:${id}`, 3]) }, a.now);
      return `${text}${sent ? ' I asked the others to look at it.' : " I couldn't ask in the moderators' channel: please tell another Moderator."}`;
    }
    const ask = await insert(env, 'ask', a, null);
    if (!ask) return 'Someone asked for this ban already. A second Moderator or Admin can agree in the moderators\' channel.';
    const sent = await staffPost(env, env.CH_MODERATORS, {
      embeds: [card(`${FIGURE.scales} Ban for good? A second person decides`, `${about(a)}\n-# Another Moderator or an Admin, not the one who asked. After three days without an answer the request is gone.`)],
      components: row(['Approve the ban', `ban:yes:${ask.id}`, 4], ['Decline', `ban:no:${ask.id}`, 2])
    }, a.now);
    if (!sent) { await env.DB.prepare('DELETE FROM ban_asks WHERE id = ?').bind(ask.id).run(); return "I can't write in the moderators' channel, so nobody could agree. Check my permissions there, or use the emergency option."; }
    let held = '';
    if (a.target!.member) {
      const until = a.now + DAY;
      const get = ((name: string) => name === 'length' ? DAY / 60_000 : a.get(name)) as Ask['get'];
      held = await moderate(env, 'timeout', { ...a, get });
      if (held.startsWith('Timed out')) await env.DB.prepare('UPDATE ban_asks SET until = ? WHERE id = ?').bind(until, ask.id).run();
      held = `\nMeanwhile: ${held}`;
    }
    return `A ban for good needs a second Moderator or an Admin. I asked in <#${env.CH_MODERATORS}>.${held}`;
  } catch (e) { await failed(env, 'second opinion', e); return why(e); }
}

interface Row { id: number; kind: string; user_id: string; staff_id: string; reason: string; drop_seconds: number; until: number | null; at: number; state: string }
type Fetched = Member & { user: User, communication_disabled_until?: string | null };
const memberNow = async (env: Env, id: string): Promise<Fetched | undefined> => {
  try { return await call<Fetched>(env, 'GET', `/guilds/${env.GUILD_ID}/members/${id}`); } catch (e) {
    if (e instanceof DiscordError && e.status === 404) return undefined;
    throw e;
  }
};

/** A press on "Approve the ban", "Decline" or "It was right". */
export async function decided(env: Env, ctx: ExecutionContext, i: Interaction, now: number): Promise<object> {
  const [, what, id] = i.data!.custom_id!.split(':');
  const me = i.member!.user, mine = rank(env, i.member);
  if (mine < MODERATOR) return say('This takes a Moderator or an Admin.');
  const r = await env.DB.prepare('SELECT * FROM ban_asks WHERE id = ?').bind(Number(id)).first<Row>();
  if (!r || r.state !== 'open') return say('This has been decided already.');
  // Taking back your own request is fine; agreeing with yourself is not.
  if (r.staff_id === me.id && what !== 'no') return say('You asked for this one, so somebody else has to agree.');
  if (r.user_id === me.id) return say("This is about you, so you can't decide it.");
  // Only one press can win.
  if (!(await env.DB.prepare("UPDATE ban_asks SET state = 'busy' WHERE id = ? AND state = 'open' RETURNING id").bind(r.id).first())) return say('Somebody else is deciding this right now.');
  const settle = (state: string) => env.DB.prepare('UPDATE ban_asks SET state = ? WHERE id = ?').bind(state, r.id).run();
  const work = async (): Promise<string> => {
    if (what === 'seen') { await settle('done'); return `**Looked at by <@${me.id}>:** it was right.`; }
    const member = await memberNow(env, r.user_id);
    if (what === 'no') {
      // The timeout was only there for the waiting. One that somebody changed since is not this one, and stays.
      const running = Date.parse(member?.communication_disabled_until ?? '') || 0;
      if (r.until && Math.abs(running - r.until) < 60_000) await call(env, 'PATCH', `/guilds/${env.GUILD_ID}/members/${r.user_id}`, { communication_disabled_until: null }, `no ban, by ${me.username}`);
      await settle('done');
      await log(env, now, 'Ban turned down', [`**Who:** <@${r.user_id}> (${r.user_id})`, `**Asked by:** <@${r.staff_id}>`, `**Turned down by:** <@${me.id}>`]);
      return `**No ban**, decided by <@${me.id}>.`;
    }
    const [user, asker] = await Promise.all([member?.user ?? call<User>(env, 'GET', `/users/${r.user_id}`), memberNow(env, r.staff_id)]);
    const values: Record<string, string | number> = { length: 0, reason: r.reason, delete: r.drop_seconds };
    const text = await moderate(env, 'ban', {
      me: { id: r.staff_id, username: asker?.user.username ?? 'former staff' }, rank: mine, now, channel: i.channel_id ?? '', agreed: me.id,
      get: ((name: string) => values[name]) as Ask['get'], target: { id: r.user_id, name: user.username, member }
    });
    const there = !!(await banOf(env, r.user_id)) && !(await ends(env, r.user_id));
    await settle(there ? 'done' : 'open');
    return there ? `**Banned for good**, agreed by <@${me.id}>. ${text}` : text;
  };
  ctx.waitUntil((async () => {
    let text: string;
    try { text = await work(); } catch (e) { await failed(env, 'deciding a ban', e); await settle('open').catch(() => undefined); text = why(e); }
    const over = (await env.DB.prepare('SELECT state FROM ban_asks WHERE id = ?').bind(r.id).first<{ state: string }>())?.state === 'done';
    // The buttons stay while the request is still open.
    await finish(env, i.token, { content: text, embeds: i.message?.embeds ?? [], ...(over ? { components: [] } : {}) });
  })().catch((e) => failed(env, 'answer', e)));
  return { type: 6 };
}

/** Every ten minutes: requests that wait too long. */
export async function waiting(env: Env, now: number): Promise<void> {
  // One that was being decided when the bot stopped is open again.
  await env.DB.prepare("UPDATE ban_asks SET state = 'open' WHERE state = 'busy'").run();
  const { results } = await env.DB.prepare("SELECT * FROM ban_asks WHERE kind = 'ask' AND state = 'open' AND at <= ? ORDER BY RANDOM() LIMIT 5").bind(now - REMIND).all<Row>();
  for (const r of results) {
    if (r.at <= now - OVER) {
      const told = await staffPost(env, env.CH_MODERATORS, { content: `Nobody answered the request to ban <@${r.user_id}> (${r.user_id}) in three days, so it is gone. Use **/ban** again if it is still needed.` }, now);
      if (told || !env.CH_MODERATORS) await env.DB.prepare("UPDATE ban_asks SET state = 'done' WHERE id = ? AND state = 'open'").bind(r.id).run();
    } else if (r.drop_seconds >= 0 && !(await env.DB.prepare('SELECT 1 FROM state WHERE k = ?').bind(`ban_ask:${r.id}`).first())) {
      const told = await staffPost(env, env.CH_MODERATORS, { content: `Still waiting for a second person: the ban of <@${r.user_id}> (${r.user_id}), asked for <t:${Math.floor(r.at / 1000)}:R>. The buttons are on the request above.` }, now);
      if (told) await env.DB.prepare('INSERT OR REPLACE INTO state (k, v) VALUES (?, ?)').bind(`ban_ask:${r.id}`, String(now)).run();
    }
  }
}
