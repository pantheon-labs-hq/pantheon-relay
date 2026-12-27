// The voice bot: a program on the owner's PC that listens in voice channels (its code is in a private repository). It
// calls here, never the other way round: its alerts become cards for the staff, with buttons that run the same commands
// as everywhere else; once a minute it says that it is there and gets the owner's settings and the agreed calls back.
// The PC's key opens the paths in this file and nothing else. It is made in the dashboard, and only its SHA-256 is kept.
import { DAY, MINUTE, type Env, type Interaction, type Member, type User } from './env';
import { call, DiscordError, enough, post, say, type Out } from './discord';
import { TIMEOUTS } from './commands';
import { card, FIGURE } from './look';
import { within } from './limits';
import { failed, tally } from './metrics';
import { log, moderate, why, type Ask } from './moderation';
import { HELPER, MODERATOR, rank } from './roles';
import { getState, setState } from './state';
import { newCode, sha } from './signin';
import { keepLibrary, LARGEST_LIBRARY, libraryId, readLibrary } from './library';
import { keepSummary, keepTranscript, openCalls } from './tickets/calls';
import { added } from './staff/nominate';
import * as meetings from './staff/meetings';
import { plain, readMinutes, readSummary } from './notes';

/** Every kind of alert, in words for the dashboard and as the first words of a reason. */
export const KINDS: Record<string, string> = {
  minor: 'sexual talk about a minor', self_harm: 'somebody may want to hurt themselves', threat: 'threat', hate: 'hate speech',
  private_details: 'private details of a person', advertising: 'selling or advertising', insult: 'insult', rude: 'heated talk',
  moderator: 'asked for a moderator', own_word: "a word from the owner's list", noise: 'noise', repeat: 'again and again',
  reaction: 'somebody was shocked by something said'
};
/** How long an alert and what was said in it stay, and how long a silent PC still counts as there. */
export const ALERT_KEPT = 14 * DAY, SILENT = 3 * MINUTE;
const CLAIM_LASTS = 30 * MINUTE, ALERTS_A_DAY = 200;

const reply = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const no = (problem: string, status: number) => reply({ problem }, status);
const text = (v: unknown, most: number) => String(v ?? '').slice(0, most);
const isId = (v: unknown): v is string => typeof v === 'string' && /^\d{1,20}$/.test(v);

/** Public channels are listened to, and alerts taken, only once the privacy notice covers it. "0" in wrangler.jsonc: not yet. */
export async function covered(env: Env): Promise<boolean> {
  const from = Number(env.NOTICE_WITH_VOICE);
  return from > 0 && Number((await getState(env, 'notice')) ?? 0) >= from;
}

// ---- The owner's settings ----
export const STRICTNESS = ['calm', 'normal', 'strict'];
export const MOST_WORDS = 200, LONGEST_WORD = 60;
export interface Controls { strictness: string; speak: boolean; reminders: boolean; quiet_hours: string | null; own_words: string[] }
export async function controls(env: Env): Promise<Controls> {
  const { results } = await env.DB.prepare("SELECT k, v FROM voice_settings WHERE k NOT IN ('key', 'channels')").all<{ k: string, v: string }>();
  const own = Object.fromEntries(results.map((r) => [r.k, JSON.parse(r.v)])) as Partial<Controls>;
  return { strictness: 'normal', speak: true, reminders: true, quiet_hours: null, own_words: [], ...own };
}
/** The public voice channels the owner picked. None to begin with, so nothing is listened to until then. */
export const channels = async (env: Env): Promise<string[]> => JSON.parse((await env.DB.prepare("SELECT v FROM voice_settings WHERE k = 'channels'").first<string>('v')) ?? '[]') as string[];
/** Why a value can't be saved, or the value as it is kept. */
export function checked(k: string, v: unknown): { problem: string } | { v: unknown } {
  if (k === 'strictness') return STRICTNESS.includes(v as string) ? { v } : { problem: 'Pick calm, normal or strict.' };
  if (k === 'speak' || k === 'reminders') return typeof v === 'boolean' ? { v } : { problem: 'On or off.' };
  if (k === 'quiet_hours') {
    const at = '([01]\\d|2[0-3]):[0-5]\\d', m = v === null || (typeof v === 'string' && new RegExp(`^${at}-${at}$`).test(v) && v.slice(0, 5) !== v.slice(6));
    return m ? { v } : { problem: 'Set two different times, or switch quiet hours off.' };
  }
  if (k !== 'own_words') return { problem: 'There is no such setting.' };
  if (!Array.isArray(v)) return { problem: 'Write one word or phrase a line.' };
  const words = [...new Set(v.map((w) => String(w).replace(/\s+/g, ' ').trim()).filter(Boolean))];
  if (words.length > MOST_WORDS) return { problem: `The list can hold ${MOST_WORDS} words or phrases.` };
  const wrong = words.find((w) => w.length > LONGEST_WORD || (w.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 2);
  return wrong === undefined ? { v: words } : { problem: `"${wrong.slice(0, 40)}" is ${wrong.length > LONGEST_WORD ? 'too long' : 'too short'}: 2 to ${LONGEST_WORD} characters.` };
}
export const save = (env: Env, k: string, v: string) =>
  env.DB.prepare('INSERT INTO voice_settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v').bind(k, v).run();
/** A new key for the PC. The one before stops working. */
export async function newKey(env: Env): Promise<string> { const key = newCode(); await save(env, 'key', await sha(key)); return key; }
export const dropKey = (env: Env) => env.DB.prepare("DELETE FROM voice_settings WHERE k = 'key'").run();
export const hasKey = async (env: Env) => !!(await env.DB.prepare("SELECT 1 FROM voice_settings WHERE k = 'key'").first());

// ---- What the PC sends ----
export interface Status { at: number; here: boolean; ready: boolean; off?: boolean; sums?: boolean; rooms: { channel: string, call: boolean, people: number }[] }
export const status = async (env: Env): Promise<Status | null> => JSON.parse((await getState(env, 'voice')) ?? 'null') as Status | null;

/** Whether the voice bot can write summaries now. An older version of it can't, and people are told of one only when it can. */
export const summarizes = async (env: Env, now: number): Promise<boolean> => { const s = await status(env); return !!s && s.here && s.ready && s.sums === true && now - s.at < SILENT; };

/** The voice bot's accounts, which calls and meetings let in. Discord says whether each is a bot; asked only when one is new. */
async function keepBots(env: Env, ids: string[]): Promise<void> {
  const known = (await getState(env, 'voice_bots') ?? '').split(' ').filter(Boolean), kept: string[] = [];
  for (const id of ids) {
    try { if (known.includes(id) || (await call<User>(env, 'GET', `/users/${id}`)).bot === true) kept.push(id); } catch (e) { await failed(env, 'voice accounts', e); }
  }
  if (kept.join(' ') !== known.join(' ')) await setState(env, 'voice_bots', kept.join(' '));
}

type Body = Record<string, unknown>;
async function pulse(env: Env, b: Body, here: boolean, now: number): Promise<Response> {
  const rooms = (Array.isArray(b.rooms) ? b.rooms : []).slice(0, 4).filter((r) => isId(r?.channel)).map((r) => ({ channel: r.channel as string, call: r.call === true, people: Number(r.people) || 0 }));
  const ready = b.ready === true && b.off !== true;
  await setState(env, 'voice', JSON.stringify({ at: now, here, ready, off: b.off === true, sums: b.sums === true, rooms } satisfies Status));
  // Tickets offer a written-down call only while these two say that somebody can write (src/tickets/calls.ts).
  if (here) {
    await setState(env, 'voice_pulse', String(ready ? now : 0));
    await keepBots(env, (Array.isArray(b.bots) ? b.bots : []).filter(isId).slice(0, 2));
  }
  const library = await libraryId(env);
  if (!here) return reply({ controls: await controls(env), calls: [], public: true, library });   // there the PC's own list counts
  const open = await covered(env);
  return reply({ controls: await controls(env), calls: [...await openCalls(env), ...await meetings.openMeetings(env)], public: open, channels: open ? await channels(env) : [], library, ...await added(env, b.added) });
}

interface Alert { id: string; kind: string; urgent: boolean; checked: boolean; title: string; note: string; user: string; lines: { name: string, text: string, flagged: boolean }[]; room?: string }
function readAlert(v: unknown): Alert | null {
  const a = v as Body | undefined;
  if (!a || !/^[0-9a-f]{16}$/.test(String(a.id)) || !Object.hasOwn(KINDS, String(a.kind)) || !(isId(a.user_id) || (a.kind === 'reaction' && a.user_id === ''))) return null;
  const lines = (Array.isArray(a.lines) ? a.lines : []).slice(-60).map((l: Body) => ({ name: text(l?.name, 40), text: text(l?.text, 600), flagged: l?.flagged === true }));
  // A reaction ("what did you call me?") is about nobody: the PC can't know whom it was meant for, and who reacted did nothing wrong.
  const nobody = a.kind === 'reaction';
  return { id: String(a.id), kind: String(a.kind), urgent: a.urgent === true && !nobody, checked: a.checked === true, title: text(a.title, 120), note: text(a.note, 300), user: nobody ? '' : String(a.user_id), lines, room: isId(a.room) ? a.room : undefined };
}
/** How many other hate alerts about the same person came in the two weeks before this one. Dismissed ones no longer name anybody. */
const hateBefore = async (env: Env, a: Alert, at: number): Promise<number> => a.kind !== 'hate' ? 0
  : (await env.DB.prepare("SELECT COUNT(*) AS n FROM voice_alerts WHERE kind = 'hate' AND user_id = ? AND id <> ? AND test = 0 AND at <= ? AND at > ?").bind(a.user, a.id, at, at - ALERT_KEPT).first<number>('n'))!;
function alertCard(a: Alert, now: number, hate: number, claimed?: string): object {
  let words = a.lines.map((l) => `${l.flagged ? '**\u25b6** ' : ''}**${plain(l.name)}:** ${plain(l.text)}`).join('\n');
  if (words.length > 3000) words = `\u2026${words.slice(-3000)}`;
  return card(`${FIGURE.owl} ${a.title}`, [a.note, words].filter(Boolean).join('\n\n') || 'No words are shown.', {
    fields: [...(a.user ? [{ name: 'Who', value: `<@${a.user}>`, inline: true }] : []), ...(a.room ? [{ name: 'Where', value: `<#${a.room}>`, inline: true }] : []), ...(claimed ? [{ name: 'Taken by', value: `<@${claimed}>`, inline: true }] : []),
      ...(hate ? [{ name: 'Not the first time', value: `${hate} other hate speech ${hate === 1 ? 'alert' : 'alerts'} about them in the last 14 days` }] : [])],
    footer: { text: `${a.checked ? 'Speech to text makes mistakes. Listen for yourself before you act.' : 'The local AI could not check this one, so it may well be nothing.'} Deleted after 14 days.` },
    timestamp: new Date(now).toISOString()
  });
}
const button = (label: string, custom_id: string, style: number) => ({ type: 2, style, label, custom_id });
const buttons = (id: string, claimed: boolean, someone: boolean) => [{ type: 1, components: [
  ...(claimed ? [] : [button("I'll take it", `voice:claim:${id}`, 1)]), ...(someone ? [button('Warn', `voice:warn:${id}`, 2), button('Time out', `voice:timeout:${id}`, 2)] : []), button('Dismiss', `voice:dismiss:${id}`, 2)
] }];

async function alert(env: Env, a: Alert, now: number, test = false): Promise<Response> {
  if (await env.DB.prepare('SELECT 1 FROM voice_alerts WHERE id = ?').bind(a.id).first()) return reply({ ok: true });   // sent twice after a lost answer
  // A program gone wrong must not flood the staff. The PC then tells the owner alone.
  if (!(await within(env, 'voice', ALERTS_A_DAY, now)).ok) return no('Too many alerts today.', 409);
  const ping = a.urgent && !test && env.ROLE_MODERATOR ? [env.ROLE_MODERATOR] : [];
  const { id } = await post(env, env.CH_MODERATORS, { content: test ? '**A practice alert.** Nobody said this, and the buttons do nothing to anybody.' : ping.map((r) => `<@&${r}>`).join('') || undefined, roles: ping, embeds: [alertCard(a, now, await hateBefore(env, a, now))], components: buttons(a.id, false, !!a.user) });
  await env.DB.prepare('INSERT INTO voice_alerts (id, message_id, channel_id, user_id, kind, test, at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(a.id, id, env.CH_MODERATORS, a.user, a.kind, test ? 1 : 0, now).run();
  if (!test) await tally(env, `voice:alert:${a.kind}`, now);
  return reply({ ok: true });
}
/** The same alert with what was said next. One that somebody has dealt with stays as it is. */
async function more(env: Env, a: Alert): Promise<Response> {
  const r = await rowOf(env, a.id);
  if (r?.state === 'open') await call(env, 'PATCH', `/channels/${r.channel_id}/messages/${r.message_id}`, { embeds: [alertCard(a, r.at, await hateBefore(env, a, r.at), r.claimed_by ?? undefined)] });
  return reply({ ok: true });
}
/** For the owner, to see an alert and its buttons without anybody having said anything. */
export const practiceAlert = (env: Env, me: string, now: number): Promise<Response> => alert(env, {
  id: Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join(''), kind: 'insult', urgent: false, checked: true, title: 'Have a look: a possible insult', note: '', user: me,
  lines: [{ name: 'Example One', text: 'I think we should wait for the others.', flagged: false }, { name: 'Example Two', text: '(an insult would stand here)', flagged: true }, { name: 'Example One', text: 'Let us just play.', flagged: false }]
}, now, true);

const LARGEST: Record<string, number> = { pulse: 4_000, alert: 80_000, more: 80_000, transcript: 2_500_000, summary: 40_000, library: LARGEST_LIBRARY };
/** POST /voice/<path>, from the voice bot only. */
export async function voice(req: Request, env: Env, path: string, now: number): Promise<Response> {
  const most = Object.hasOwn(LARGEST, path) ? LARGEST[path] : 0;
  if (!most || req.method !== 'POST') return no('Not found', 404);
  try {
    const key = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.get('Authorization') ?? '')?.[1];
    if (!key || !(await env.DB.prepare("SELECT 1 FROM voice_settings WHERE k = 'key' AND v = ?").bind(await sha(key)).first())) return no('Not signed in.', 401);   // before the body is read
    const size = Number(req.headers.get('Content-Length') ?? 0);
    if (!size || size > most) return no('Too large.', 413);
    const b = await req.json<Body>().catch(() => null);
    if (!b || typeof b !== 'object') return no('Not understood.', 400);
    // On another server, where the owner tries the voice bot, it gets its settings here, but nothing said there comes in.
    const here = b.guild === env.GUILD_ID;
    if (path === 'pulse') return await pulse(env, b, here, now);
    if (path === 'library') {   // the same program and the same lists, whatever server it is on
      const l = readLibrary(b.library, Object.keys(KINDS), now);
      if (!l) return no('Not understood.', 400);
      await keepLibrary(env, l);
      return reply({ ok: true });
    }
    if (!here) return no('That is another server.', 409);
    if (path === 'transcript' || path === 'summary') {
      const [, meeting, digits] = /^(m?)(\d{1,12})$/.exec(String(b.call)) ?? [], id = Number(digits);
      if (!digits) return no('Not understood.', 400);
      const words = String(b.text ?? '');
      const kept = path === 'transcript' ? (meeting ? meetings.keepNotes(env, id, words, now) : keepTranscript(env, id, words, now))
        : meeting ? meetings.keepSummary(env, id, readMinutes(b.summary)) : keepSummary(env, id, readSummary(b.summary));
      return await kept ? reply({ ok: true }) : no('There is no such call.', 409);
    }
    const a = readAlert(b.alert);
    if (!a) return no('Not understood.', 400);
    if (!env.CH_MODERATORS || !(await covered(env))) return no('Voice alerts have not started here.', 409);
    return path === 'alert' ? await alert(env, a, now) : await more(env, a);
  } catch (e) { await failed(env, `voice ${path}`, e); return no('Something went wrong.', 502); }
}

// ---- The staff's buttons ----
interface Row { id: string; message_id: string; channel_id: string; user_id: string; kind: string; test: number; state: string; claimed_by: string | null; claimed_at: number | null; at: number }
const rowOf = (env: Env, id: string) => env.DB.prepare('SELECT * FROM voice_alerts WHERE id = ?').bind(id).first<Row>();
interface Embed { title?: string; description?: string; fields?: { name: string, value: string, inline?: boolean }[] }
const change = (embeds: object[], components: object[]) => ({ type: 7, data: { embeds, components, allowed_mentions: { parse: [] } } });
const withField = (i: Interaction, name: string, value: string): Embed[] => {
  const e = (i.message?.embeds?.[0] ?? {}) as Embed;
  return [{ ...e, fields: [...(e.fields ?? []).filter((f) => f.name !== name), { name, value, inline: true }] }];
};
/** Why this person can't act on this alert now, or null. */
function stop(env: Env, i: Interaction, r: Row | null, now: number): string | null {
  const me = i.member!.user.id;
  if (rank(env, i.member) < HELPER) return 'Only the staff can do that.';
  if (!r || r.state !== 'open') return 'Somebody has dealt with this already.';
  if (r.user_id === me && !r.test) return "This is about you, so somebody else has to look at it.";
  // Half an hour later, or for a Moderator, it is free again: nobody's silence may leave it lying.
  if (r.claimed_by && r.claimed_by !== me && now - r.claimed_at! < CLAIM_LASTS && rank(env, i.member) < MODERATOR) return `<@${r.claimed_by}> has taken this one. A Moderator can step in.`;
  return null;
}
const settle = (env: Env, id: string) => env.DB.prepare("UPDATE voice_alerts SET state = 'done' WHERE id = ? AND state = 'open' RETURNING id").bind(id).first();
const NOBODY = 'This alert is about nobody in particular. Use `/warn` or `/timeout` once you know who it was.';
const about = (r: Row) => [`**About:** ${KINDS[r.kind]}`];

/** Buttons whose id begins with "voice:". */
export async function pressed(env: Env, ctx: ExecutionContext, i: Interaction, now: number): Promise<object> {
  const [, what, id] = i.data!.custom_id!.split(':'), me = i.member!.user.id, r = await rowOf(env, id);
  const problem = stop(env, i, r, now);
  if (problem) return say(problem);
  if (what === 'claim') {
    await env.DB.prepare('UPDATE voice_alerts SET claimed_by = ?, claimed_at = ? WHERE id = ?').bind(me, now, id).run();
    if (!r!.test) ctx.waitUntil(log(env, now, 'Voice alert taken', [...about(r!), `**By:** <@${me}>`]));   // Discord waits three seconds for the answer
    return change(withField(i, 'Taken by', `<@${me}>`), buttons(id, true, !!r!.user_id));
  }
  if (what === 'dismiss') {
    if (!(await settle(env, id))) return say('Somebody has dealt with this already.');
    if (!r!.test) { await tally(env, `voice:dismissed:${r!.kind}`, now); ctx.waitUntil(log(env, now, 'Voice alert dismissed', [...about(r!), `**By:** <@${me}>`])); }
    // It was nothing: neither the words nor who it was about stay. The bare row keeps the same alert from coming twice.
    await env.DB.prepare("UPDATE voice_alerts SET user_id = '' WHERE id = ?").bind(id).run();
    return change([card(`${FIGURE.owl} Dismissed`, `It was nothing, says <@${me}>. The words are gone.`)], []);
  }
  if (!r!.user_id) return say(NOBODY);
  const reason = { type: 18, label: 'Why?', description: 'They see this.', component: { type: 4, custom_id: 'reason', style: 1, min_length: 3, max_length: 400, required: true, value: `Voice chat: ${KINDS[r!.kind]}` } };
  const length = { type: 18, label: 'For how long?', component: { type: 3, custom_id: 'length', options: Object.entries(TIMEOUTS).map(([label, n]) => ({ label, value: String(n), default: n === 10 })) } };
  if (what === 'warn') return { type: 9, data: { custom_id: `voice:warned:${id}`, title: 'Warn them', components: [reason] } };
  if (what === 'timeout') return { type: 9, data: { custom_id: `voice:timed:${id}`, title: 'Time them out, voice included', components: [length, reason] } };
  return say("I don't know that button.");
}

type Fetched = Member & { user: User, communication_disabled_until?: string | null };
/** The form of "Warn" or "Time out": the same command as /warn and /timeout, with its ladder, case, message and log line. */
export async function acted(env: Env, i: Interaction, now: number): Promise<string | Out> {
  const [, what, id] = i.data!.custom_id!.split(':'), r = await rowOf(env, id), problem = stop(env, i, r, now);
  if (problem) return problem;
  if (!r!.user_id) return NOBODY;
  if (r!.test) return 'This was practice: nobody was warned or timed out. On a real alert, this makes a case and a line in mod-log.';
  const of = (k: string) => i.data!.components?.find((c) => c.component?.custom_id === k)?.component;
  const values: Record<string, string | number | undefined> = { reason: of('reason')?.value, length: Number(of('length')?.values?.[0] ?? 0) };
  if (!values.reason || (what === 'timed' && !Object.values(TIMEOUTS).includes(values.length as number))) return 'Something is missing in the form. Please try again.';
  const member = await call<Fetched>(env, 'GET', `/guilds/${env.GUILD_ID}/members/${r!.user_id}`).catch((e) => { if (e instanceof DiscordError && e.status === 404) return undefined; throw e; });
  if (!(await env.DB.prepare("UPDATE voice_alerts SET state = 'busy' WHERE id = ? AND state = 'open' RETURNING id").bind(id).first())) return 'Somebody is dealing with this right now.';
  const before = await lastCase(env, r!.user_id);
  const said = await moderate(env, what === 'timed' ? 'timeout' : 'warn', {
    me: i.member!.user, rank: rank(env, i.member), now, channel: i.channel_id ?? '', get: ((k: string) => values[k]) as Ask['get'],
    target: { id: r!.user_id, name: member?.user.username ?? 'unknown', member }
  });
  // The words alone don't say whether it happened; a new case does. If nothing did, the alert is free again.
  const made = await lastCase(env, r!.user_id), happened = made !== before;
  await env.DB.prepare('UPDATE voice_alerts SET state = ? WHERE id = ?').bind(happened ? 'done' : 'open', id).run();
  if (happened) {
    const embeds = withField(i, 'Done', `${what === 'timed' ? 'Timed out' : 'Warned'} by <@${i.member!.user.id}>, case ${made}`);
    await call(env, 'PATCH', `/channels/${r!.channel_id}/messages/${r!.message_id}`, { embeds, components: [], allowed_mentions: { parse: [] } }).catch((e) => failed(env, 'voice alert', e));
  }
  return said;
}
const lastCase = async (env: Env, user: string) => (await env.DB.prepare('SELECT MAX(id) AS id FROM cases WHERE user_id = ?').bind(user).first<{ id: number | null }>())!.id;

// ---- Every ten minutes ----
/** When the PC went silent without a word, takes back the line that says somebody listens, and deletes old alerts. */
export async function voiceCare(env: Env, now: number): Promise<void> {
  const s = await status(env);
  if (s?.here && s.rooms.length && now - s.at > SILENT) {
    for (const r of s.rooms.filter((x) => !x.call)) {
      try { await call(env, 'PUT', `/channels/${r.channel}/voice-status`, { status: 'No bot is listening' }); } catch (e) { await failed(env, 'voice sign', e); }
    }
    await setState(env, 'voice', JSON.stringify({ ...s, ready: false, rooms: [] } satisfies Status));
  }
  await env.DB.exec("UPDATE voice_alerts SET state = 'open' WHERE state = 'busy'");   // one that was cut off halfway
  const { results } = await env.DB.prepare('SELECT * FROM voice_alerts WHERE at < ? ORDER BY RANDOM() LIMIT 10').bind(now - ALERT_KEPT).all<Row>();
  for (const r of results) {
    if (enough(env)) return;
    try { await call(env, 'DELETE', `/channels/${r.channel_id}/messages/${r.message_id}`); } catch (e) {
      if (!(e instanceof DiscordError && e.status === 404)) { await failed(env, 'old voice alert', e); continue; }
    }
    await env.DB.prepare('DELETE FROM voice_alerts WHERE id = ?').bind(r.id).run();
  }
}

// ---- For the dashboard ----
export async function overview(env: Env, now: number): Promise<object> {
  const [set, s, key, start, picked] = await Promise.all([controls(env), status(env), hasKey(env), covered(env), channels(env)]);
  return { now, key, covered: start, channels: picked, controls: set, status: s && { ...s, there: now - s.at < SILENT }, kinds: KINDS, strictness: STRICTNESS, most: MOST_WORDS, longest: LONGEST_WORD, kept: ALERT_KEPT / DAY };
}
