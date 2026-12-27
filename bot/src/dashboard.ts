// The owner's dashboard, on the server side: everything the page (assets/dashboard) reads and changes goes through here.
// Every request but signing in needs an open sign-in (src/signin.ts), checked anew each time. A change also has to come
// from the dashboard's own page. What is changed is checked here, whatever the page sent, and written into the change
// log and mod-log. Nothing secret is ever sent to the page.
import { DAY, type Env } from './env';
import { call, DiscordError, madeAt, post, type Picture } from './discord';
import { addKnown, log, oneLine, why } from './moderation';
import { CHANNELS, check, defaultOf, hidden, LIMITS, limit, nameOf, on, ROLES, SWITCHES, withSettings, type Channel, type LimitName, type Role, type SwitchName } from './settings';
import { ANSWERS } from './answers';
import { edits, isLink, isOriginal, LONGEST, merge, MOST, print, readAnswer, saveEdit, type Edit } from './replies';
import * as handbook from './handbook';
import * as templates from './templates';
import { overview } from './tickets/overview';
import * as voice from './voice';
import { library } from './library';
import { decide, nominations } from './staff/nominate';
import { readText } from './verify';
import { NO_COOKIE, open, signedIn, signOut } from './signin';
import { getState } from './state';
import { failed } from './metrics';
import { downloads } from './downloads';
import { card, FIGURE, linkButtons } from './look';

const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer' };
const reply = (body: object, status = 200, more: Record<string, string> = {}) => Response.json(body, { status, headers: { ...HEADERS, ...more } });
const no = (problem: string, status = 400) => reply({ problem }, status);
type Body = Record<string, unknown>;
interface Ask { env: Env; plain: Env; now: number; body: Body; url: URL; me: string }

/** Writes down what was changed, here and in mod-log. "told" is the line for mod-log, when it may say less. */
async function changed({ env, now }: Ask, what: string, old: string | null = null, next: string | null = null, told = what): Promise<void> {
  const short = (s: string | null) => s && (s.length > 300 ? `${s.slice(0, 300)}...` : s);
  await env.DB.prepare('INSERT INTO changes (at, what, old, new) VALUES (?, ?, ?, ?)').bind(now, what, short(old), short(next)).run();
  await log(env, now, 'Changed in the dashboard', [told]);
}

// ---- Reading ----
const DAYS = [7, 30, 90];
const spanOf = (url: URL) => { const days = Number(url.searchParams.get('days')); return DAYS.includes(days) ? days : 30; };
/** The bot's own numbers and settings, all from its database. */
async function numbers({ env, plain, now, url }: Ask): Promise<Response> {
  const span = spanOf(url);
  const today = Math.floor(now / DAY), first = today - span + 1;
  const all = <T>(sql: string, ...v: (string | number)[]) => env.DB.prepare(sql).bind(...v).all<T>().then((r) => r.results);
  const [counts, answers, errors, sizes, cases, bans, known, changes, state, used, news, signins] = await Promise.all([
    all("SELECT day, k, n FROM counts WHERE day >= ? AND k NOT LIKE 'answer:%' AND k NOT LIKE 'error:%' AND k NOT LIKE 'dl:%' ORDER BY day", first),
    all("SELECT substr(k, 8) AS id, SUM(n) AS n FROM counts WHERE day >= ? AND k LIKE 'answer:%' GROUP BY k ORDER BY n DESC LIMIT 10", first),
    all("SELECT substr(k, 7) AS what, SUM(n) AS n, MAX(day) AS day FROM counts WHERE day >= ? AND k LIKE 'error:%' GROUP BY k ORDER BY day DESC, n DESC LIMIT 20", first),
    // SQLite takes the other columns from the row that holds the MAX: the last size of each day. Online is the day's highest.
    span === 7 ? all('SELECT hour, members, online, boosts FROM sizes WHERE hour >= ? ORDER BY hour', first * 24)
      : all('SELECT s.hour, s.members, d.online, s.boosts FROM (SELECT MAX(hour) AS hour, MAX(online) AS online FROM sizes WHERE hour >= ? GROUP BY hour / 24) d JOIN sizes s ON s.hour = d.hour ORDER BY s.hour', first * 24),
    all('SELECT at / 86400000 AS day, kind, COUNT(*) AS n FROM cases WHERE at >= ? AND void = 0 GROUP BY 1, 2 ORDER BY 1', first * DAY),
    all('SELECT COUNT(*) AS n FROM bans'),
    all('SELECT id, text, at FROM known ORDER BY id'),
    all('SELECT at, what, old, new FROM changes ORDER BY id DESC LIMIT 100'),
    all<{ k: string, v: string }>("SELECT k, v FROM state WHERE k IN ('release', 'relay', 'notice', 'ran')"),
    all<{ k: string, n: number }>("SELECT k, n FROM uses WHERE day = ? AND k IN ('players', 'staff', 'reports', 'ask')", today),
    all('SELECT once, title, text, figure, picture, at, message_id IS NOT NULL AS sent FROM news ORDER BY at DESC LIMIT 10'),
    all("SELECT COUNT(*) AS n FROM signins WHERE kind = 'open' AND until > ?", now)
  ]);
  const setting = (k: string, x: { name: string, about: string }, v: unknown) => ({ k, name: x.name, about: x.about, v });
  return reply({
    now, days: span, first, counts, answers, errors, sizes, cases, known, changes, news,
    titles: Object.fromEntries(merge(await edits(env)).map((a) => [a.id, a.title])),
    bans: (bans[0] as { n: number }).n, signins: (signins[0] as { n: number }).n,
    state: Object.fromEntries(state.map((s) => [s.k, s.v])), used: Object.fromEntries(used.map((u) => [u.k, u.n])),
    limits: Object.entries(LIMITS).map(([k, l]) => ({ ...setting(k, l, limit(env, k as LimitName)), def: l.def, min: l.min, max: l.max })),
    switches: Object.entries(SWITCHES).map(([k, s]) => setting(k, s, on(env, k as SwitchName))),
    channels: Object.entries(CHANNELS).map(([k, c]) => ({ ...setting(k, c, env[k as keyof typeof CHANNELS]), def: plain[k as keyof typeof CHANNELS] })),
    roles: Object.entries(ROLES).map(([k, r]) => ({ ...setting(k, r, env[k as keyof typeof ROLES]), def: plain[k as keyof typeof ROLES], none: 'none' in r ? r.none : undefined }))
  });
}

/** When something with this id was made: Discord ids hold their own time. */
interface Thread { id: string; parent_id: string; message_count?: number; applied_tags?: string[]; last_message_id?: string | null; thread_metadata?: { locked?: boolean, archived?: boolean } }
/** The server as Discord describes it now. Shown and forgotten: nothing here is stored, and no post's title or words are passed on. */
async function server({ env }: Ask): Promise<Response> {
  const g = `/guilds/${env.GUILD_ID}`;
  const [guild, channels, roles, held, active] = await Promise.all([
    call<{ name: string, approximate_member_count?: number, approximate_presence_count?: number, premium_tier: number, premium_subscription_count?: number }>(env, 'GET', `${g}?with_counts=true`),
    call<(Channel & { available_tags?: { id: string, name: string }[] })[]>(env, 'GET', `${g}/channels`),
    call<Role[]>(env, 'GET', `${g}/roles`),
    call<Record<string, number>>(env, 'GET', `${g}/roles/member-counts`).catch(() => ({} as Record<string, number>)),
    call<{ threads: Thread[] }>(env, 'GET', `${g}/threads/active`)
  ]);
  // The staff's own forum of cases stays out: its posts are about people.
  const forums = channels.filter((c) => c.type === 15 && !hidden(env, c)).map((c) => {
    const open = active.threads.filter((t) => t.parent_id === c.id && !t.thread_metadata?.locked);
    const tags = new Map((c.available_tags ?? []).map((t) => [t.id, t.name]));
    const marks: Record<string, number> = {};
    for (const t of open) for (const id of t.applied_tags ?? []) if (tags.has(id)) marks[tags.get(id)!] = (marks[tags.get(id)!] ?? 0) + 1;
    return {
      id: c.id, name: c.name, open: open.length, marks,
      waiting: open.filter((t) => !t.message_count).map((t) => ({ id: t.id, at: madeAt(t.id) })).sort((a, b) => a.at - b.at).slice(0, 10)
    };
  });
  return reply({
    id: env.GUILD_ID, name: guild.name, members: guild.approximate_member_count, online: guild.approximate_presence_count, tier: guild.premium_tier, boosts: guild.premium_subscription_count ?? 0, forums,
    // Channels people write in: 0 text, 2 voice, 5 news, 15 forum.
    channels: channels.filter((c) => [0, 2, 5, 15].includes(c.type)).sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      .map((c) => ({ id: c.id, name: c.name, type: c.type, hidden: hidden(env, c), last: c.last_message_id ? madeAt(c.last_message_id) : null })),
    roles: roles.filter((r) => r.id !== env.GUILD_ID).sort((a, b) => b.position - a.position).map((r) => ({ id: r.id, name: r.name, managed: !!r.managed, held: held[r.id] ?? null }))
  });
}

async function replies({ env }: Ask): Promise<Response> {
  const changes = await edits(env);
  const row = (id: string, a: Omit<(typeof ANSWERS)[number], 'id'>, more: object) => ({ id, title: a.title, covers: a.covers, also: a.also, text: a.text, sourceName: a.source.name, sourceUrl: a.source.url, ...more });
  return reply({
    most: MOST, longest: LONGEST,
    list: [
      ...ANSWERS.map((a) => { const e = changes.get(a.id); return row(a.id, e?.answer ?? a, { hidden: !!e?.hidden, changed: !!e?.answer, stale: !!e?.answer && e.was !== print(a) }); }),
      ...[...changes].filter(([id, e]) => id.startsWith('own-') && e.answer).map(([id, e]) => row(id, e.answer!, { own: true, hidden: !!e.hidden }))
    ]
  });
}

// ---- Changing ----
async function setSetting(a: Ask): Promise<Response> {
  const { env, plain, body } = a, k = String(body.k), name = nameOf(k);
  if (!name) return no('There is no such setting.');
  const row = await env.DB.prepare('SELECT v FROM settings WHERE k = ?').bind(k).first<{ v: string }>();
  const def = defaultOf(plain, k), old = row?.v ?? def;
  const c = body.v === null ? { v: def } : await check(env, k, body.v);
  if ('problem' in c) return no(c.problem);
  if (c.v === old) return reply({ ok: true });
  // The default is not stored: when a later version of the bot has a better one, it counts.
  await (c.v === def ? env.DB.prepare('DELETE FROM settings WHERE k = ?').bind(k)
    : env.DB.prepare('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v').bind(k, c.v)).run();
  const say = (v: string) => (k in SWITCHES ? (v === '1' ? 'on' : 'off') : k in CHANNELS ? `<#${v}>` : k in ROLES ? (v ? `<@&${v}>` : 'only the owner') : v);
  await changed(a, `${name}: ${say(old)} to ${say(c.v)}`, old, c.v);
  return reply({ ok: true });
}

async function setKnown(a: Ask): Promise<Response> {
  const { env, body, now } = a, id = Number(body.id), text = oneLine(String(body.text ?? ''));
  if (body.do === 'remove') {
    const r = await env.DB.prepare('DELETE FROM known WHERE id = ? RETURNING text').bind(id).first<{ text: string }>();
    if (r) await changed(a, 'Known problem removed', r.text);
    return reply({ ok: true });
  }
  if (text.length < 5 || text.length > 200) return no('Write 5 to 200 characters.');
  if (body.do === 'edit') {
    const old = await env.DB.prepare('SELECT text FROM known WHERE id = ?').bind(id).first<{ text: string }>();
    if (!old) return no('That one is gone. Reload the page.');
    await env.DB.prepare('UPDATE known SET text = ? WHERE id = ?').bind(text, id).run();
    await changed(a, 'Known problem changed', old.text, text);
    return reply({ ok: true });
  }
  if (body.do !== 'add') return no('Unknown step.');
  if (!(await addKnown(env, text, now))) return no('/status shows at most 8. Remove one first.');
  await changed(a, 'Known problem added', null, text);
  return reply({ ok: true });
}

async function setAnswer(a: Ask): Promise<Response> {
  const { env, body } = a, all = await edits(env);
  const adding = body.id === null, id = adding ? `own-${crypto.randomUUID().slice(0, 8)}` : String(body.id);
  const original = ANSWERS.find((x) => x.id === id), before = all.get(id);
  if (!adding && !original && !before) return no('That answer is gone. Reload the page.');
  const title = before?.answer?.title ?? original?.title ?? '';
  const inUse = merge(all).length;
  if (body.do === 'reset') {   // back to the original; one of the owner's own is deleted
    if (before) { await saveEdit(env, id, null); await changed(a, `Answer ${isOriginal(id) ? 'put back to the original' : 'deleted'}: ${title}`, before.answer?.text ?? null, original?.text ?? null); }
    return reply({ ok: true });
  }
  if (body.do === 'hide' || body.do === 'show') {
    const hide = body.do === 'hide';
    if (!!before?.hidden === hide) return reply({ ok: true });
    if (hide && inUse <= 1) return no('The last answer has to stay. Switch /ask off instead.');
    if (!hide && inUse >= MOST) return no(`/ask can hold ${MOST} answers. Hide or delete one first.`);
    const e: Edit = { ...before, hidden: hide };
    await saveEdit(env, id, e.hidden || e.answer ? e : null);
    await changed(a, `Answer ${hide ? 'hidden' : 'shown again'}: ${title}`);
    return reply({ ok: true });
  }
  if (body.do !== 'save') return no('Unknown step.');
  const answer = readAnswer(body);
  if (typeof answer === 'string') return no(answer);
  if (adding && inUse >= MOST) return no(`/ask can hold ${MOST} answers. Hide or delete one first.`);
  await saveEdit(env, id, { ...before, answer, was: original && print(original) });
  await changed(a, `Answer ${adding ? 'added' : 'changed'}: ${answer.title}`, before?.answer?.text ?? original?.text ?? null, answer.text);
  return reply({ ok: true, id });
}

/** Discord shows a post's picture from the file that came with it, also after the words are changed. */
const newsCard = (figure: unknown, title: string, text: string, picture?: string | null) =>
  card(`${FIGURE[templates.figureOf(figure)]} ${title}`, text, picture ? { image: { url: `attachment://${picture}` } } : {});
const LARGEST_PICTURE = 8_000_000;
/** The picture sent along, known by its first bytes and not by what it calls itself. */
async function readPicture(v: unknown, about: unknown): Promise<Picture | string | undefined> {
  if (v === undefined) return undefined;
  if (!(v instanceof Blob) || v.size > LARGEST_PICTURE) return 'The picture can have 8 MB.';
  const start = String.fromCharCode(...new Uint8Array(await v.slice(0, 12).arrayBuffer()));
  const [end, type] = start.startsWith('\x89PNG\r\n') ? ['png', 'image/png'] : start.startsWith('\xff\xd8\xff') ? ['jpg', 'image/jpeg'] : /^GIF8[79]a/.test(start) ? ['gif', 'image/gif'] : /^RIFF[^]{4}WEBP/.test(start) ? ['webp', 'image/webp'] : [];
  if (!end) return 'The picture has to be a PNG, JPG, GIF or WebP file.';
  return { name: `picture.${end}`, about: oneLine(String(about ?? '')).slice(0, 300), file: new Blob([v], { type }) };
}
async function setNews(a: Ask): Promise<Response> {
  const { env, body, now } = a, once = String(body.once ?? '');
  if (!/^[0-9a-f-]{36}$/.test(once)) return no('Reload the page and try again.');
  const title = oneLine(String(body.title ?? '')), text = String(body.text ?? '').replace(/\r\n/g, '\n').trim();
  const row = await env.DB.prepare('SELECT message_id, channel_id, title, text, figure, picture FROM news WHERE once = ?').bind(once).first<{ message_id: string | null, channel_id: string, title: string, text: string, figure: string, picture: string | null }>();
  const at = row && `/channels/${row.channel_id}/messages/${row.message_id}`;
  if (body.do === 'delete') {
    if (!row) return no('That post is gone. Reload the page.');
    if (row.message_id) await call(env, 'DELETE', at!).catch((e) => { if (!(e instanceof DiscordError && e.status === 404)) throw e; });
    await env.DB.prepare('DELETE FROM news WHERE once = ?').bind(once).run();
    await changed(a, `News post deleted: ${row.title}`, row.text);
    return reply({ ok: true });
  }
  if (title.length < 3 || title.length > 200) return no('The title needs 3 to 200 characters.');
  if (text.length < 3 || text.length > 3500) return no('The post needs 3 to 3,500 characters.');
  const blank = templates.blankIn(title, text, String(body.label ?? ''), String(body.link ?? ''));
  if (blank) return no(`Fill in ${blank} first, or take it out of the words.`);
  if (body.do === 'edit') {
    if (!row?.message_id) return no('That post is gone. Reload the page.');
    // Its button, if it has one, stays: a part that is not sent is left as it is.
    await call(env, 'PATCH', at!, { embeds: [newsCard(body.figure ?? row.figure, title, text, row.picture)] });
    await env.DB.prepare('UPDATE news SET title = ?, text = ?, figure = ? WHERE once = ?').bind(title, text, templates.figureOf(body.figure ?? row.figure), once).run();
    await changed(a, `News post changed: ${title}`, row.text, text);
    return reply({ ok: true });
  }
  if (body.do !== 'send') return no('Unknown step.');
  if (!env.CH_NEWS) return no('Pick a news channel first, under Settings.');
  const label = oneLine(String(body.label ?? '')), link = String(body.link ?? '').trim();
  if ((label || link) && (!label || label.length > 80 || !isLink(link))) return no('A button needs words (up to 80 characters) and an address that starts with https://.');
  const everyone = body.everyone === true, figure = templates.figureOf(body.figure);
  if (everyone && !templates.canPingAll(body.template)) return no('Only a security message or an outage can notify everyone.');
  const picture = await readPicture(body.picture, body.pictureAbout);
  if (typeof picture === 'string') return no(picture);
  // Written down before it is sent: pressing the button twice, or a repeat after a lost answer, posts nothing twice.
  const mine = await env.DB.prepare('INSERT OR IGNORE INTO news (once, channel_id, title, text, at, figure, picture) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(once, env.CH_NEWS, title, text, now, figure, picture?.name ?? null).run();
  if (!mine.meta.changes) return no('This post was already sent. Look in the news channel.');
  const mention = !everyone && body.mention === true && env.ROLE_NEWS ? env.ROLE_NEWS : null;
  try {
    const m = await post(env, env.CH_NEWS, {
      content: everyone ? '@everyone' : mention ? `<@&${mention}>` : undefined, everyone, roles: mention ? [mention] : [],
      embeds: [newsCard(figure, title, text, picture?.name)], components: label ? linkButtons([label, link]) : undefined
    }, picture);
    await env.DB.prepare('UPDATE news SET message_id = ? WHERE once = ?').bind(m.id, once).run();
  } catch (e) {
    // Only a clear no from Discord means that nothing was posted.
    if (e instanceof DiscordError) await env.DB.prepare('DELETE FROM news WHERE once = ?').bind(once).run();
    throw e;
  }
  if (body.draft) await templates.dropDraft(env, body.draft);
  await changed(a, `News post sent${everyone ? ', notifying everyone' : ''}: ${title}`, null, text);
  return reply({ ok: true });
}

const showHandbook = async ({ env }: Ask): Promise<Response> => reply({ most: handbook.MOST, longest: handbook.LONGEST, list: await handbook.pages(env) });
async function setHandbook(a: Ask): Promise<Response> {
  const r = await handbook.change(a.env, a.body);
  if (r.problem) return no(r.problem);
  if (r.what) await changed(a, r.what, r.old, r.next, r.what.split(':')[0]);   // a title may be for a higher level than mod-log's readers
  return reply({ ok: true, id: r.id });
}

const showTemplates = async ({ env }: Ask): Promise<Response> => reply(await templates.all(env));
async function setTemplate(a: Ask): Promise<Response> {
  const r = await templates.changeTemplate(a.env, a.body, a.now);
  if (r.problem) return no(r.problem);
  if (r.what) await changed(a, r.what, r.old, r.next);
  return reply({ ok: true, id: r.id });
}
async function setDraft({ env, body, now }: Ask): Promise<Response> {
  const r = await templates.changeDraft(env, body, now);
  return r.problem ? no(r.problem) : reply({ ok: true, id: r.id });
}

const showDownloads = async ({ env, now, url }: Ask): Promise<Response> => reply(await downloads(env, Math.floor(now / DAY) - spanOf(url) + 1));

const showTickets = async ({ env, now }: Ask): Promise<Response> => reply(await overview(env, now));
async function setTickets(a: Ask): Promise<Response> {
  if (a.body.do !== 'allow') return no('Unknown step.');
  const r = await a.env.DB.prepare('DELETE FROM ticket_blocks WHERE user_id = ? RETURNING user_id').bind(String(a.body.id)).first();
  // Without the person: a block can come from a complaint about staff, which the readers of mod-log must not learn of.
  if (r) await changed(a, 'Somebody may open tickets again');
  return reply({ ok: true });
}

const showVoice = async ({ env, now }: Ask): Promise<Response> => reply({ ...await voice.overview(env, now), library: await library(env), nominated: await nominations(env) });
const MOST_ROOMS = 10;
const VOICE: Record<string, string> = { strictness: 'strictness', speak: 'speaks aloud', reminders: 'reminders', quiet_hours: 'quiet hours', own_words: 'own words' };
async function setVoice(a: Ask): Promise<Response> {
  const { env, body: b } = a, todo = String(b.do ?? '');
  if (todo === 'key') { const key = await voice.newKey(env); await changed(a, 'Voice: a new key for the PC'); return reply({ ok: true, key }); }
  if (todo === 'nokey') { await voice.dropKey(env); await changed(a, 'Voice: the PC was signed out'); return reply({ ok: true }); }
  if (todo === 'practice') return voice.practiceAlert(env, a.me, a.now);
  if (todo === 'takeout') {
    if (!(await decide(env, Number(b.id), 'out'))) return no('That is not in the library any more.');
    await changed(a, 'Library: nominated words taken out');
    return reply({ ok: true });
  }
  if (todo === 'channel') {
    const id = String(b.id), on = b.on === true, picked = await voice.channels(env);
    // One that is gone, or that the staff have closed since, can always be taken off the list.
    const c = on ? (await call<Channel[]>(env, 'GET', `/guilds/${env.GUILD_ID}/channels`)).find((x) => x.id === id) : undefined;
    if (on && (c?.type !== 2 || hidden(env, c))) return no('Pick a voice channel that players can see.');
    if (on && picked.length >= MOST_ROOMS) return no(`At most ${MOST_ROOMS} channels.`);
    await voice.save(env, 'channels', JSON.stringify([...picked.filter((x) => x !== id), ...(on ? [id] : [])]));
    if (on !== picked.includes(id)) await changed(a, `Voice: ${on ? 'may listen in' : 'no longer listens in'} ${/^\d+$/.test(id) ? `<#${id}>` : 'a channel'}`);
    return reply({ ok: true });
  }
  const k = String(b.k), c = voice.checked(k, b.v);
  if ('problem' in c) return no(c.problem);
  const before = (await voice.controls(env))[k as keyof voice.Controls], say = (v: unknown) => (v === null ? 'off' : typeof v === 'boolean' ? (v ? 'on' : 'off') : String(v));
  await voice.save(env, k, JSON.stringify(c.v));
  // The words themselves are nobody's business but the owner's: not even the change log has them.
  if (k === 'own_words') await changed(a, 'Voice: own words changed');
  else await changed(a, `Voice, ${VOICE[k]}: ${say(before)} to ${say(c.v)}`, say(before), say(c.v));
  return reply({ ok: true });
}

const READ: Record<string, (a: Ask) => Promise<Response>> = { numbers, downloads: showDownloads, server, answers: replies, handbook: showHandbook, templates: showTemplates, tickets: showTickets, voice: showVoice };
const CHANGE: Record<string, (a: Ask) => Promise<Response>> = { setting: setSetting, known: setKnown, answer: setAnswer, news: setNews, handbook: setHandbook, template: setTemplate, draft: setDraft, tickets: setTickets, voice: setVoice };
const LARGEST = 20_000;

function parse(text: string): Body | undefined {
  if (text.length > LARGEST) return undefined;
  try { const b: unknown = JSON.parse(text); return b && typeof b === 'object' && !Array.isArray(b) ? b as Body : undefined; } catch { return undefined; }
}
/** The body of a request the dashboard's own page sent, or undefined. Another site can neither set this type nor hide its origin. */
async function read(req: Request, origin: string, path: string): Promise<Body | undefined> {
  if (req.headers.get('Origin') !== origin) return undefined;
  // A news post with a picture: the picture as a file, the rest as JSON beside it. Its size has to be said beforehand.
  if (path === 'news' && req.headers.get('Content-Type')?.startsWith('multipart/form-data;')) {
    const size = Number(req.headers.get('Content-Length') ?? 0);
    if (!size || size > LARGEST_PICTURE + LARGEST) return undefined;
    const form = await req.formData().catch(() => undefined), b = parse(String(form?.get('post') ?? ''));
    return b && { ...b, picture: form!.get('picture') ?? undefined };
  }
  if (req.headers.get('Content-Type') !== 'application/json' || Number(req.headers.get('Content-Length') ?? 0) > LARGEST) return undefined;
  const text = await readText(req, LARGEST);
  return text === undefined ? undefined : parse(text);
}

export async function dashboard(req: Request, plain: Env, path: string, origin: string): Promise<Response> {
  const now = Date.now(), get = req.method === 'GET';
  if (!get && req.method !== 'POST') return no('Not found', 404);
  try {
    const me = path === 'signin' ? undefined : await signedIn(plain, req, now);
    if (path !== 'signin' && !me) return no('Not signed in.', 401);   // before anything large is read
    const body = get ? {} : await read(req, origin, path);
    if (!body) return no('Not from the dashboard.', 403);
    if (!me) {
      if (get) return no('Not found', 404);
      const cookie = await open(plain, body.code, now);
      if (!cookie) return no('This link has been used or is too old. Use /dashboard in Discord for a new one.', 401);
      const env = await withSettings(plain);
      await changed({ env, plain, now, body, url: new URL(req.url), me: '' }, 'Signed in to the dashboard');
      return reply({ ok: true }, 200, { 'Set-Cookie': cookie });
    }
    if (path === 'signout' && !get) { await signOut(plain, me.hash, body.all === true); return reply({ ok: true }, 200, { 'Set-Cookie': NO_COOKIE }); }
    const run = Object.hasOwn(get ? READ : CHANGE, path) ? (get ? READ : CHANGE)[path] : undefined;
    if (!run) return no('Not found', 404);
    return await run({ env: await withSettings(plain), plain, now, body, url: new URL(req.url), me: me.user });
  } catch (e) {
    await failed(plain, 'dashboard', e);
    return no(e instanceof DiscordError ? why(e) : 'Something went wrong. Reload the page and check before trying again.', 502);
  }
}
