// Pantheon's Discord bot: keeps order on the Pantheon server and helps its players. A Cloudflare Worker that Discord
// calls when someone uses a command or a button. It has no connection of its own to the server, so it sees no
// messages, except one that somebody reports. It never links a Discord account to a Pantheon identity.
import type { Env, Interaction, Option } from './env';
import { fromDiscord, looksSigned } from './verify';
import { tooMany } from './limits';
import { finish, say, type Out } from './discord';
import { NEEDS, RANK_NAMES, rank } from './roles';
import { REPORT } from './commands';
import type { Ask } from './moderation';
import * as staff from './staff/index';
import * as players from './players';
import * as answers from './ask';
import { everyTenMinutes } from './watch';

const THINKING = { type: 5, data: { flags: 64 } };

/** Answers at once that the bot is working, then fills in the text: Discord waits only 3 seconds. */
function later(env: Env, ctx: ExecutionContext, i: Interaction, work: Promise<string | Out> | string): object {
  ctx.waitUntil((async () => {
    const text = await Promise.resolve<string | Out>(work).catch((e) => { console.error('command:', String(e)); return 'Something went wrong. Check mod-log before trying again.'; });
    await finish(env, i.token, text).catch((e) => console.error('answer:', String(e)));
  })());
  return THINKING;
}

function ask(env: Env, i: Interaction, now: number): Ask {
  const top = i.data!.options ?? [];
  const sub = top.find((o) => o.type === 1);
  const options: Option[] = sub?.options ?? top;
  const get = <T extends string | number | boolean>(name: string) => options.find((o) => o.name === name)?.value as T | undefined;
  const id = get<string>('user');
  const { users, members } = i.data!.resolved ?? {};
  return {
    me: i.member!.user, rank: rank(env, i.member), now, channel: i.channel_id ?? '', sub: sub?.name, get,
    target: id ? { id, name: users?.[id]?.username ?? 'unknown', member: members?.[id] } : undefined
  };
}

function command(env: Env, ctx: ExecutionContext, i: Interaction, now: number): object | Promise<object> {
  const name = i.data!.name ?? '';
  if (name === REPORT) return i.data!.type === 3 ? later(env, ctx, i, players.reportMessage(env, i, now)) : players.reportPerson(i);
  const needs = NEEDS[name];
  if (needs !== undefined) {
    const a = ask(env, i, now);
    if (a.rank < needs) return say(`This is for the staff (${RANK_NAMES[needs]} and up).`);
    return staff.quick(env, i, name, a) ?? later(env, ctx, i, staff.staff(env, i, name, a));
  }
  switch (name) {
    case 'ask': return later(env, ctx, i, answers.ask(env, i, now));
    case 'help': return players.help(String(i.data!.options?.[0]?.value ?? ''));
    case 'report': return players.report();
    case 'idea': return players.idea();
    case 'status': return players.status(env);
    case 'notify': return later(env, ctx, i, players.notify(env, i));
    default: return say("I don't know that command.");
  }
}

async function answer(env: Env, ctx: ExecutionContext, i: Interaction, now: number): Promise<object> {
  if (i.type === 1) return { type: 1 };   // Discord's ping
  // Only the Pantheon server: added anywhere else, the bot does nothing.
  if (i.guild_id !== env.GUILD_ID || i.application_id !== env.APP_ID || !i.member || !i.data) return say('I only work on the Pantheon server.');
  const no = await tooMany(env, i, now);
  if (no) return say(no);
  if (i.type === 2) return command(env, ctx, i, now);
  if (i.type === 3 && i.data.custom_id === 'handled') return players.handled(env, i);
  if (i.type === 3 && i.data.custom_id?.startsWith('answer:')) return answers.chosen(env, i);
  if (i.type === 3 && staff.isStaffs(i.data.custom_id)) return staff.pressed(env, ctx, i, now);
  if (i.type === 5 && i.data.custom_id === 'case:closed') return later(env, ctx, i, staff.outcome(env, i, now));
  if (i.type === 5) return later(env, ctx, i, players.personReported(env, i, now));
  return say("I don't know that button.");
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (req.method !== 'POST' || new URL(req.url).pathname !== '/discord') return new Response('Not found', { status: 404 });
    // Anything Discord didn't send is turned away before its body is read.
    const now = Date.now();
    if (!looksSigned(req, now)) return new Response('Bad signature', { status: 401 });
    const body = await req.text();
    if (!(await fromDiscord(env.PUBLIC_KEY, req, body, now))) return new Response('Bad signature', { status: 401 });
    return Response.json(await answer(env, ctx, JSON.parse(body) as Interaction, now));
  },
  async scheduled(ev: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(everyTenMinutes(env, ev.scheduledTime));
  }
} satisfies ExportedHandler<Env>;
