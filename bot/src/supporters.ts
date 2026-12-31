// Thanks those who support Pantheon: a post in a channel of its own for each new supporter, and in every release post the
// names of those who are active at that moment. The website's news pages ask here for the same names.
//
// Ko-fi calls the bot when somebody pays, by card or by PayPal: both go through Ko-fi. A direct PayPal button would show the
// owner's legal name, so the website has none (the owner's choice, 2026-12-31).
//   POST /support/kofi     Ko-fi's webhook. It proves itself with the token from ko-fi.com/manage/webhooks (secret KOFI_TOKEN).
//   GET /supporters/0.1.98 who was active when that version came out.
//   GET /supporters/now    the website's wall: who is active, the founding supporters, and how far the goal is.
//
// Founding supporters are those who paid before the first goal was reached. The bot posts at 25, 50, 75 and 100% of it.
// The role Supporter is made here and handed out by Ko-fi's own Discord integration, not by this bot.
//
// The notice holds far more than is needed (e-mail address, words). None of that is kept or logged. The amount is added to
// the goal's total and forgotten. Ko-fi marks a tip as not public when its message is private: then no name is kept.
import { DAY, type Env, type Interaction } from './env';
import { call, DiscordError, enough, post, say, staffPost } from './discord';
import { card, FIGURE, GOLD } from './look';
import { failed } from './metrics';
import { plain } from './notes';
import { ADMIN, rank } from './roles';
import { on } from './settings';
import { getState, setState } from './state';
import { sha } from './signin';
import { noticed } from './staff/area';
import { openChannel } from './tickets/rooms';
import { BARE_SITE, SITE } from './text';

/** Names are kept and the channel is made only once the privacy notice says so. */
export const NOTICE_WITH_SUPPORTERS = 25;
/** How long a payment makes somebody an active supporter. A month has 31 days at most, and a monthly payment may come a little late. */
export const ONCE = 30 * DAY, MONTHLY = 35 * DAY;
const LARGEST = 20_000, LONGEST = 40, MOST = 40;
/** The goal the tips go to now: the newest one. */
const NOW_GOAL = '(SELECT MAX(id) FROM goals)', MILESTONES = [25, 50, 75, 100];

const done = () => new Response(null, { status: 200 }), no = (status: number) => new Response(null, { status });
interface Row { id: string; name: string | null; monthly: number; founding: number; at: number; until: number; told: number; channel_id: string | null; message_id: string | null }

// ---- Names ----
/** Ko-fi's own words for somebody who gave no name. */
const NOBODY = /^(ko-?fi supporter|anonymous|somebody|someone)$/i;
const LINK = /:\/\/|www\.|@|discord\.|\.(com|net|org|gg|io|me|tv|xyz|ru|link|shop)\b/i;
/** A name as it may be shown to everybody, or null. Anybody can write anything there, so links and hidden characters stay out. */
export function shownName(v: unknown): string | null {
  const s = String(v ?? '').replace(/\p{C}/gu, '').replace(/\s+/g, ' ').trim();
  if (!s || NOBODY.test(s) || LINK.test(s) || !/[\p{L}\p{N}]/u.test(s)) return null;
  return [...s].slice(0, LONGEST).join('').trim();
}
const same = (name: string) => name.toLowerCase();
/** What an Admin made of a name counts for the next monthly payment too. The value is the time, then the new name if there is one. */
const changedKey = async (name: string) => `renamed:${await sha(same(name))}`;
/** The name to show for the one Ko-fi gives. Words the owner approved for the library against written chat hide it as well. */
async function nameFor(env: Env, given: unknown): Promise<string | null> {
  const name = shownName(given);
  if (!name) return null;
  const changed = await getState(env, await changedKey(name));
  if (changed) return /^\d+ (.+)$/.exec(changed)?.[1] ?? null;
  const { results } = await env.DB.prepare("SELECT k FROM nominations WHERE state = 'yes' AND place IN ('chat', 'both')").all<{ k: string }>();
  return results.some((r) => ` ${same(name)} `.includes(` ${r.k} `)) ? null : name;
}

// ---- What Ko-fi sends ----
async function keep(env: Env, r: Pick<Row, 'name' | 'monthly' | 'at'> & { key: string, first: boolean, amount: unknown, currency: unknown }): Promise<void> {
  // The goal is in US dollars, like the Ko-fi page. Another currency still counts as support, but not towards the goal.
  const cents = r.currency === 'USD' ? Math.round(Number(r.amount) * 100) : 0;
  await env.DB.batch([
    // Ko-fi sends a notice again when the answer was lost.
    env.DB.prepare(`INSERT INTO supporters (id, name, monthly, at, until, told, founding)
      VALUES (?, ?, ?, ?, ?, ?, EXISTS (SELECT 1 FROM goals WHERE id = 1 AND raised < target)) ON CONFLICT DO NOTHING`)
      .bind(await sha(`kofi:${r.key}`), r.name, r.monthly, r.at, r.at + (r.monthly ? MONTHLY : ONCE), r.first ? 0 : 1),
    // Only when the row above is new.
    env.DB.prepare(`UPDATE goals SET raised = raised + ? WHERE id = ${NOW_GOAL} AND changes() > 0`).bind(cents > 0 ? cents : 0)
  ]);
}

async function kofi(env: Env, body: string, now: number): Promise<Response> {
  let d: Record<string, unknown> | null = null;
  try { d = JSON.parse(new URLSearchParams(body).get('data') ?? 'null'); } catch { /* not Ko-fi */ }
  if (!d || typeof d !== 'object' || typeof d.verification_token !== 'string') return no(400);
  // Compared as hashes, so the time it takes says nothing about the token.
  if (await sha(d.verification_token) !== await sha(env.KOFI_TOKEN!)) return no(401);
  if (typeof d.message_id !== 'string' || !d.message_id) return no(400);
  if (d.type !== 'Donation' && d.type !== 'Subscription') return done();   // a shop order is no tip
  const name = d.is_public === true && await noticed(env, NOTICE_WITH_SUPPORTERS) ? await nameFor(env, d.from_name) : null;
  const monthly = d.is_subscription_payment === true;
  await keep(env, { key: d.message_id, name, monthly: monthly ? 1 : 0, at: now, amount: d.amount, currency: d.currency, first: !monthly || d.is_first_subscription_payment === true });
  return done();
}

/** POST /support/kofi */
export async function paid(req: Request, env: Env, now: number): Promise<Response> {
  if (req.method !== 'POST' || !env.KOFI_TOKEN) return new Response('Not found', { status: 404 });
  const size = Number(req.headers.get('Content-Length') ?? 0);
  if (!size || size > LARGEST) return no(413);
  try { return await kofi(env, await req.text(), now); } catch (e) { await failed(env, 'support kofi', e); return no(503); }   // Ko-fi sends it again
}

// ---- Who is active ----
export interface Active { names: string[]; others: boolean }
const once = (rows: { name: string | null }[]): string[] => {
  const names = new Map<string, string>();
  for (const { name } of rows) if (name && !names.has(same(name))) names.set(same(name), name);
  return [...names.values()];
};
/** Each name once, the longest-standing first. "others": somebody supports Pantheon without a name. */
export async function activeAt(env: Env, at: number): Promise<Active> {
  const { results } = await env.DB.prepare('SELECT name FROM supporters WHERE at <= ?1 AND until > ?1 ORDER BY at').bind(at).all<{ name: string | null }>();
  return { names: once(results), others: results.some((r) => !r.name) };
}
const founders = async (env: Env): Promise<string[]> => once((await env.DB.prepare('SELECT name FROM supporters WHERE founding = 1 AND name IS NOT NULL ORDER BY at').all<{ name: string }>()).results);
interface Goal { id: number; title: string; target: number; raised: number; said: number }
const goal = (env: Env) => env.DB.prepare(`SELECT * FROM goals WHERE id = ${NOW_GOAL}`).first<Goal>();
/** Rounded down, so that 100 means reached. */
const percent = (g: Goal) => Math.min(100, Math.floor(g.raised * 100 / g.target));
/** For the website: rounded, as on Ko-fi's own page, but 100 only when the goal is reached. */
const shownPercent = (g: Goal) => percent(g) === 100 ? 100 : Math.min(99, Math.round(g.raised * 100 / g.target));
/** "**Ada**, **Ben** and 3 more", in a length that fits any card. */
function listed(names: string[], others = ''): string {
  const more = names.length - MOST, who = names.slice(0, MOST).map((n) => `**${plain(n)}**`);
  if (more > 0) who.push(`${more} more`);
  if (others) who.push(others);
  return who.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)}` : who[0] ?? '';
}
/** The card under a release's own, or null when nobody is active. */
export function thanksCard({ names, others }: Active): object | null {
  if (!names.length && !others) return null;
  const list = listed(names, others ? `${names.length ? 'others' : 'supporters'} who would rather not be named` : '');
  return { title: `${FIGURE.torch} They keep the fire lit`, color: GOLD, description: `Thank you to those who support Pantheon right now: ${list}.\n-# [Support Pantheon](${SITE}/support)` };
}
/** Remembers when a version came out and which message says so, for the website and for a name that changes later. */
export const releasedAt = (env: Env, version: string, at: number, message?: string): Promise<void> =>
  setState(env, `thanked:${version}`, JSON.stringify({ at, ...(message && { channel: env.CH_NEWS, message }) }));

/** GET /supporters/<version> for the website's news pages, and GET /supporters/now for its wall. */
export async function supporters(req: Request, env: Env, version: string, now: number): Promise<Response> {
  const kept = req.method === 'GET' && /^\d{1,4}(\.\d{1,4}){1,3}$/.test(version) ? await getState(env, `thanked:${version}`) : null;
  // The address without www led to the website itself until 2026-12-31. It is still let in, for the time around a deploy.
  const from = req.headers.get('Origin') === BARE_SITE ? BARE_SITE : SITE;
  const headers = { 'Access-Control-Allow-Origin': from, Vary: 'Origin', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' };
  if (req.method === 'GET' && version === 'now') {
    const [active, first, g] = await Promise.all([activeAt(env, now), founders(env), goal(env)]);
    return Response.json({ ...active, founders: first, goal: g && { title: g.title, dollars: g.target / 100, percent: shownPercent(g) } }, { headers });
  }
  return Response.json(kept ? await activeAt(env, (JSON.parse(kept) as { at: number }).at) : { names: [], others: false }, { headers });
}

// ---- The thank-you ----
const thankYou = (r: Pick<Row, 'name' | 'monthly' | 'founding'>): object => card(`${FIGURE.torch} Another log on the fire`,
  `${r.name ? `**${plain(r.name)}**` : 'Somebody'} now supports Pantheon${r.monthly ? ' every month' : ''}${r.founding ? ', as one of its founding supporters' : ''}. Thank you!\n-# Tips keep Pantheon going and free for everyone. They unlock nothing in it. [Support Pantheon](${SITE}/support)`);
const staffCard = (r: Pick<Row, 'id' | 'name' | 'monthly'>) => ({
  embeds: [card(`${FIGURE.torch} New supporter`, [
    `**Shown as:** ${r.name ? plain(r.name) : 'no name'}`, `**Paid:** ${r.monthly ? 'monthly' : 'once'}`,
    `-# Change the name when they ask for it, or when it doesn't belong on the server. Leave it empty to show none.`
  ].join('\n'))],
  components: [{ type: 1, components: [{ type: 2, style: 2, label: 'Change the name', custom_id: `supporter:name:${r.id}` }] }]
});

/** Every ten minutes: the channel, made once. Everyone sees it, only the bot writes there. */
const INTRO = [
  'Pantheon is free, and stays free. Some of you help to keep it going, and this is where I thank you.',
  `- **Want to help?** [The Support page](${SITE}/support) shows how. A tip unlocks nothing in Pantheon.`,
  '- **Your name:** I show the name you give on Ko-fi. To stay unnamed here, leave it blank, or write a message there and tick "Private message".'
];
export async function supportersChannel(env: Env): Promise<void> {
  if (!on(env, 'SUPPORT') || !(await noticed(env, NOTICE_WITH_SUPPORTERS))) return;
  const embeds = [card(`${FIGURE.torch} They keep the fire lit`, [...INTRO, `- **Change or remove it:** write to ${env.CONTACT} or talk to the staff.`].join('\n'))];
  const words = await sha(JSON.stringify(embeds)), intro = await getState(env, 'supporters_intro');
  let channel = await getState(env, 'supporters_channel');
  if (intro && channel) {
    if (await getState(env, 'supporters_words') === words) return;
    // The words changed with a new version of the bot: the same post gets them. If somebody deleted it, that stands.
    try { await call(env, 'PATCH', `/channels/${channel}/messages/${intro}`, { embeds }); } catch (e) { if (!(e instanceof DiscordError && e.status === 404)) throw e; }
    await setState(env, 'supporters_words', words);
    return;
  }
  if (!channel) {
    try { channel = await openChannel(env, '🔥・supporters', 'Those who keep the fire lit', 'where supporters are thanked'); } catch (e) {
      if (e instanceof DiscordError && e.status === 403) return;   // the right Manage Channels is missing
      throw e;
    }
    await setState(env, 'supporters_channel', channel);
  }
  const { id } = await post(env, channel, { embeds });
  await setState(env, 'supporters_intro', id);
  await setState(env, 'supporters_words', words);
}

/** The role for supporters, made once: no rights, a color of its own. Who gets it is Ko-fi's work: the owner picks it there. */
export async function supporterRole(env: Env): Promise<void> {
  if (!on(env, 'SUPPORT') || !(await noticed(env, NOTICE_WITH_SUPPORTERS)) || await getState(env, 'supporters_role')) return;
  try {
    const { id } = await call<{ id: string }>(env, 'POST', `/guilds/${env.GUILD_ID}/roles`, { name: 'Supporter', permissions: '0', color: 0xE8743B, hoist: false, mentionable: false }, 'for those who support Pantheon');
    await setState(env, 'supporters_role', id);
  } catch (e) { if (!(e instanceof DiscordError && e.status === 403)) throw e; }
}

/**
 * Ko-fi can only hand out a role that stands below its own, so its role goes directly above Supporter. Done once.
 * It stays below the staff's roles, or Ko-fi could hand those out too.
 */
export async function kofiAboveSupporter(env: Env): Promise<void> {
  const supporter = await getState(env, 'supporters_role');
  if (!on(env, 'SUPPORT') || !supporter || await getState(env, 'supporters_order')) return;
  const g = `/guilds/${env.GUILD_ID}/roles`;
  // From the bottom up. Discord may give two roles the same place; then the older one counts as the higher.
  const older = (a: string, b: string) => a.length - b.length || (a < b ? -1 : 1);
  const roles = (await call<PlacedRole[]>(env, 'GET', g)).filter((r) => r.id !== env.GUILD_ID).sort((a, b) => a.position - b.position || older(b.id, a.id));
  const at = (test: (r: PlacedRole) => boolean) => roles.findIndex(test);
  const own = at((r) => r.tags?.bot_id === env.APP_ID), helper = at((r) => r.id === env.ROLE_HELPER);
  const low = at((r) => r.id === supporter), high = at((r) => !!r.tags?.bot_id && /^ko-?fi\b/i.test(r.name));
  // Ko-fi isn't on the server, or it stands above this bot, which then can't move it, or Supporter stands above the staff.
  if (high < 0 || low < 0 || high > own || helper < 0 || low > Math.min(own, helper)) return;
  const kofiRole = roles[high], under = roles[low];
  let now = roles;
  if (kofiRole.position <= under.position || kofiRole.position >= roles[helper].position) {
    const below = roles.slice(0, own).filter((r) => r !== kofiRole);
    below.splice(below.indexOf(under) + 1, 0, kofiRole);
    // Every role gets a place of its own, if there is room for that below this bot's role.
    const places = below.length < roles[own].position ? below.map((r, i) => ({ id: r.id, position: i + 1 })) : [{ id: kofiRole.id, position: under.position + 1 }];
    now = await call<PlacedRole[]>(env, 'PATCH', g, places, 'so that Ko-fi can hand out the role Supporter');
  }
  const placeOf = (id: string) => now.find((r) => r.id === id)?.position;
  await setState(env, 'supporters_order', `Ko-fi ${placeOf(kofiRole.id)}, Supporter ${placeOf(supporter)}, Helper ${placeOf(env.ROLE_HELPER)}`);
}
interface PlacedRole { id: string; name: string; position: number; tags?: { bot_id?: string } }

/** After the thank-yous: the goal's milestones. When one tip passes several, only the highest is posted. */
async function milestones(env: Env, channel: string, now: number): Promise<void> {
  const g = await goal(env);
  if (!g) return;
  const at = percent(g), mark = MILESTONES.filter((m) => m <= at).at(-1) ?? 0;
  if (mark <= g.said) return;
  const { results } = await env.DB.prepare('SELECT name FROM supporters ORDER BY at').all<{ name: string | null }>();
  const who = g.id === 1 ? listed(await founders(env), 'everyone who gave without a name') : listed(once(results), 'everyone who gave without a name');
  const { id } = await post(env, channel, { embeds: [card(`${FIGURE.torch} ${mark === 100 ? 'We did it: the goal is reached' : `${mark}% of the way there`}`, [
    `**${plain(g.title)}** ($${g.target / 100})`, `Thank you to ${who}: you got it there.`,
    ...(mark === 100 && g.id === 1 ? ['The founding supporters are complete. Their names keep their place on [the wall](' + SITE + '/support).'] : [`-# [See the goal](${SITE}/support)`])
  ].join('\n'))] });
  await env.DB.batch([
    env.DB.prepare('UPDATE goals SET said = ? WHERE id = ?').bind(mark, g.id),
    env.DB.prepare('INSERT INTO posts (message_id, channel_id, at) VALUES (?, ?, ?)').bind(id, channel, now)   // it holds names, so it goes after a year
  ]);
}

/** Every minute: thanks for what came in, a few at a time. Those that come while the switch is off are not posted later. */
export async function thank(env: Env, now: number): Promise<void> {
  const { results } = await env.DB.prepare('SELECT * FROM supporters WHERE told = 0 ORDER BY at LIMIT 5').all<Row>();
  const tell = (r: Row, channel: string | null, message: string | null) => env.DB.prepare('UPDATE supporters SET told = 1, channel_id = ?, message_id = ? WHERE id = ?').bind(channel, message, r.id).run();
  if (!on(env, 'SUPPORT')) { for (const r of results) await tell(r, null, null); return; }
  const channel = await getState(env, 'supporters_channel');
  if (!channel || !(await getState(env, 'supporters_intro'))) return;   // made within ten minutes, or once the privacy notice allows it
  for (const r of results) {
    if (enough(env)) return;
    let id: string;
    try { ({ id } = await post(env, channel, { embeds: [thankYou(r)] })); } catch (e) {
      // Somebody deleted the channel: the next run of supportersChannel makes a new one.
      if (e instanceof DiscordError && e.status === 404) await env.DB.prepare("DELETE FROM state WHERE k IN ('supporters_channel', 'supporters_intro')").run();
      throw e;
    }
    await env.DB.batch([
      env.DB.prepare('UPDATE supporters SET told = 1, channel_id = ?, message_id = ? WHERE id = ?').bind(channel, id, r.id),
      env.DB.prepare('INSERT INTO posts (message_id, channel_id, at) VALUES (?, ?, ?)').bind(id, channel, now)   // deleted after a year
    ]);
    await staffPost(env, env.CH_ADMIN, staffCard(r), now);
  }
  if (results.length < 5) await milestones(env, channel, now);   // the thanks for the tip come first
}

// ---- Changing a name ----
/** Writes the names anew in the thank-yous and in the release posts they stand in. */
async function rewrite(env: Env, rows: Row[]): Promise<void> {
  const edit = async (work: () => Promise<unknown>) => { try { await work(); } catch (e) { if (!(e instanceof DiscordError && e.status === 404)) await failed(env, 'a changed name', e); } };
  for (const r of rows) if (r.message_id) await edit(() => call(env, 'PATCH', `/channels/${r.channel_id}/messages/${r.message_id}`, { embeds: [thankYou(r)] }));
  const { results } = await env.DB.prepare("SELECT v FROM state WHERE k LIKE 'thanked:%'").all<{ v: string }>();
  for (const { v } of results) {
    const p = JSON.parse(v) as { at: number, channel?: string, message?: string };
    if (!p.message || !rows.some((r) => r.at <= p.at && r.until > p.at)) continue;
    await edit(async () => {
      const m = await call<{ embeds: object[] }>(env, 'GET', `/channels/${p.channel}/messages/${p.message}`), thanks = thanksCard(await activeAt(env, p.at));
      await call(env, 'PATCH', `/channels/${p.channel}/messages/${p.message}`, { embeds: [m.embeds[0], ...(thanks ? [thanks] : [])] });
    });
  }
}
/** The button in the Admins' channel, and its form. */
export async function pressed(env: Env, ctx: ExecutionContext, i: Interaction, now: number): Promise<object> {
  if (rank(env, i.member) < ADMIN) return say('This takes an Admin.');
  const [, what, id] = i.data!.custom_id!.split(':');
  const r = await env.DB.prepare('SELECT * FROM supporters WHERE id = ?').bind(id).first<Row>();
  if (!r) return say('That is more than a year ago, so I have forgotten it.');
  if (what === 'name') {
    return { type: 9, data: { custom_id: `supporter:named:${id}`, title: 'The name everyone sees', components: [
      { type: 18, label: 'Name', description: 'Only one they agreed to. Empty: no name.', component: { type: 4, custom_id: 'name', style: 1, max_length: LONGEST, required: false, ...(r.name && { value: r.name }) } }
    ] } };
  }
  const typed = i.data!.components?.find((c) => c.component?.custom_id === 'name')?.component?.value ?? '', name = shownName(typed);
  if (typed.trim() && !name) return say("That can't be shown as a name: links and addresses are left out.");
  // A monthly supporter has a row for each payment: all rows with the old name change together.
  const { results: rows } = await env.DB.prepare('SELECT * FROM supporters WHERE id = ?1 OR (?2 IS NOT NULL AND name = ?2)').bind(id, r.name).all<Row>();
  await env.DB.prepare('UPDATE supporters SET name = ?3 WHERE id = ?1 OR (?2 IS NOT NULL AND name = ?2)').bind(id, r.name, name).run();
  if (name) await env.DB.prepare('DELETE FROM state WHERE k = ?').bind(await changedKey(name)).run();
  if (r.name && r.name !== name) await setState(env, await changedKey(r.name), `${now} ${name ?? ''}`.trim());
  ctx.waitUntil(rewrite(env, rows.map((x) => ({ ...x, name }))));
  return { type: 7, data: { ...staffCard({ ...r, name }), allowed_mentions: { parse: [] } } };
}

/** Rows older than a year go, like everything else the bot keeps, but for the names of founding supporters. */
export const forgetSupporters = (env: Env, before: number): D1PreparedStatement[] => [
  env.DB.prepare('DELETE FROM supporters WHERE at < ? AND NOT (founding = 1 AND name IS NOT NULL)').bind(before),
  env.DB.prepare("DELETE FROM state WHERE k LIKE 'renamed:%' AND CAST(v AS INTEGER) < ?").bind(before)
];
