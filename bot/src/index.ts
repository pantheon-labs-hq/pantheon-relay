// Pantheon's Discord bot: keeps order on the Pantheon server and helps its players. A Cloudflare Worker that Discord
// calls when someone uses a command or a button. It has no connection of its own to the server, so it sees no
// messages, except one that somebody reports or suggests for the spotlight. It never links a Discord account to a Pantheon identity.
import type { Env, Interaction, Option } from './env';
import { fromDiscord, LARGEST, looksSigned, readText } from './verify';
import { tooMany } from './limits';
import { finish, say, type Out } from './discord';
import { NEEDS, RANK_NAMES, rank } from './roles';
import { COMMANDS, REPORT, SUGGEST } from './commands';
import type { Ask } from './moderation';
import * as staff from './staff/index';
import * as meetings from './staff/meetings';
import * as nominate from './staff/nominate';
import * as players from './players';
import * as tickets from './tickets/index';
import * as calls from './tickets/calls';
import * as fixes from './tickets/fixes';
import * as voice from './voice';
import * as thanks from './thanks';
import * as spotlight from './spotlight';
import * as answers from './ask';
import { everyTenMinutes } from './watch';
import * as minute from './minute';
import * as support from './supporters';
import { on, withSettings, type SwitchName } from './settings';
import { failed, tally } from './metrics';
import { link } from './signin';
import { dashboard } from './dashboard';

// Player commands the owner can switch off. The two private reports to the moderators always work.
const SWITCHED: Record<string, SwitchName> = { ask: 'ASK', idea: 'IDEA', notify: 'NOTIFY' };
const THINKING = { type: 5, data: { flags: 64 } };

/** Answers at once that the bot is working, then fills in the text: Discord waits only 3 seconds. */
function later(env: Env, ctx: ExecutionContext, i: Interaction, work: Promise<string | Out> | string): object {
  ctx.waitUntil((async () => {
    const text = await Promise.resolve<string | Out>(work).catch(async (e) => { await failed(env, `/${i.data?.name ?? 'button'}`, e); return 'Something went wrong. Check mod-log before trying again.'; });
    await finish(env, i.token, text).catch((e) => failed(env, 'answer', e));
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

function command(env: Env, ctx: ExecutionContext, i: Interaction, now: number, origin: string): object | Promise<object> {
  const name = i.data!.name ?? '';
  // Only names from the bot's own list are counted.
  if (COMMANDS.some((c) => c.name === name)) ctx.waitUntil(tally(env, `use:${name}`, now));
  if (name === REPORT) return i.data!.type === 3 ? later(env, ctx, i, players.reportMessage(env, i, now)) : players.reportPerson(i);
  // Like the reports, tickets work while the other commands for players rest.
  if (name === 'ticket') return tickets.form(env, i, now);
  const needs = NEEDS[name];
  if (needs !== undefined) {
    const a = ask(env, i, now);
    if (a.rank < needs) return say(`This is for the staff (${RANK_NAMES[needs]} and up).`);
    if (name === 'dashboard') return later(env, ctx, i, link(env, a.me.id, origin, now));
    return staff.quick(env, i, name, a) ?? later(env, ctx, i, staff.staff(env, i, name, a));
  }
  if (!on(env, 'PLAYERS')) return say(`I am resting for a while. To report someone, right-click them or their message, then **Apps > ${REPORT}**. For anything urgent, write to ${env.CONTACT}.`);
  if (SWITCHED[name] && !on(env, SWITCHED[name])) return say('That command is switched off for now.');
  switch (name) {
    case 'ask': return later(env, ctx, i, answers.ask(env, i, now));
    case 'help': return players.help(String(i.data!.options?.[0]?.value ?? ''));
    case 'report': return players.report();
    case 'idea': return players.idea();
    case 'status': return players.status(env);
    case 'notify': return later(env, ctx, i, players.notify(env, i));
    case 'credit': return later(env, ctx, i, thanks.credit(env, i));
    case SUGGEST: return later(env, ctx, i, spotlight.suggest(env, i, now));
    default: return say("I don't know that command.");
  }
}

async function answer(plain: Env, ctx: ExecutionContext, i: Interaction, now: number, origin: string): Promise<object> {
  if (i.type === 1) return { type: 1 };   // Discord's ping
  // Only the Pantheon server: added anywhere else, the bot does nothing.
  if (i.guild_id !== plain.GUILD_ID || i.application_id !== plain.APP_ID || !i.member || !i.data) return say('I only work on the Pantheon server.');
  const env = await withSettings(plain);
  const no = await tooMany(env, i, now);
  if (no) return say(no);
  if (i.type === 2) return command(env, ctx, i, now, origin);
  if (i.type === 3 && i.data.custom_id?.startsWith('raid:')) return minute.pressed(env, ctx, i, now);
  if (i.data.custom_id?.startsWith('supporter:')) return support.pressed(env, ctx, i, now);
  if (i.type === 3 && i.data.custom_id === 'handled') return players.handled(env, i);
  if (i.type === 3 && i.data.custom_id?.startsWith('answer:')) return answers.chosen(env, i);
  if (i.type === 3 && staff.isStaffs(i.data.custom_id)) return staff.pressed(env, ctx, i, now);
  if (i.type === 3 && i.data.custom_id?.startsWith('nom:')) return nominate.pressed(env, ctx, i, now);
  if (i.type === 3 && i.data.custom_id?.startsWith('meeting:')) return meetings.pressed(env, i);
  if (i.type === 3 && i.data.custom_id?.startsWith('ticket:call:')) return calls.offer(env, i, now);
  if (i.type === 3 && i.data.custom_id?.startsWith('call:fix:')) return fixes.form(env, i, now);
  if (i.type === 5 && i.data.custom_id?.startsWith('call:fixed:')) return later(env, ctx, i, fixes.fix(env, i, now));
  if (i.type === 3 && i.data.custom_id?.startsWith('call:')) return later(env, ctx, i, calls.pressed(env, i, now));
  if (i.data.custom_id?.startsWith('ticket:')) { const p = tickets.pressed(env, i, now); return 'now' in p ? p.now : later(env, ctx, i, p.later); }
  if (i.type === 3 && i.data.custom_id?.startsWith('voice:')) return voice.pressed(env, ctx, i, now);
  if (i.type === 5 && i.data.custom_id?.startsWith('voice:')) return later(env, ctx, i, voice.acted(env, i, now));
  if (i.type === 5 && i.data.custom_id === 'case:closed') return later(env, ctx, i, staff.outcome(env, i, now));
  if (i.data.custom_id?.startsWith('credit:')) return thanks.pressed(env, i, now);
  if (i.type === 3 && i.data.custom_id?.startsWith('spot:')) return spotlight.pressed(env, ctx, i, now);
  if (i.type === 5) return later(env, ctx, i, players.personReported(env, i, now));
  return say("I don't know that button.");
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname, origin } = new URL(req.url);
    if (pathname.startsWith('/dashboard/api/')) return dashboard(req, env, pathname.slice('/dashboard/api/'.length), origin);
    if (pathname.startsWith('/voice/')) return voice.voice(req, await withSettings(env), pathname.slice('/voice/'.length), Date.now());
    if (pathname === '/support/kofi') return support.paid(req, env, Date.now());
    if (pathname.startsWith('/supporters/')) return support.supporters(req, env, pathname.slice('/supporters/'.length), Date.now());
    if (req.method !== 'POST' || pathname !== '/discord') return new Response('Not found', { status: 404 });
    // Anything Discord didn't send is turned away before its body is read.
    const now = Date.now();
    if (!looksSigned(req, now)) return new Response('Bad signature', { status: 401 });
    const body = await readText(req, LARGEST);
    if (body === undefined || !(await fromDiscord(env.PUBLIC_KEY, req, body, now))) return new Response('Bad signature', { status: 401 });
    // Whatever goes wrong, the person gets words, not Discord's "This interaction failed".
    return Response.json(await answer(env, ctx, JSON.parse(body) as Interaction, now, origin).catch(async (e) => { await failed(env, 'answer', e); return say('Something went wrong. Please try again in a moment.'); }));
  },
  async scheduled(ev: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(ev.cron === '* * * * *' ? minute.everyMinute(env, ev.scheduledTime) : everyTenMinutes(env, ev.scheduledTime));
  }
} satisfies ExportedHandler<Env>;
