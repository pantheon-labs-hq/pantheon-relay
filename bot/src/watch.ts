// What the bot does by itself, every 10 minutes: tells Discord its commands, picture and description when they changed,
// posts a new public release and whether the relay is up, tells the owner of new players near the relay's limit (src/newcomers.ts), lifts timed bans, puts up the art a boost level unlocks
// (src/boost.ts), writes down how big the server is and how often Pantheon was downloaded (src/downloads.ts), deletes what is old, and copies the database once a week (src/backup.ts).
import { DAY, HOUR, YEAR, type Env } from './env';
import { call, DiscordError, enough, post, spend } from './discord';
import { COMMANDS } from './commands';
import { card, FIGURE, linkButtons, releasePost, GOLD } from './look';
import { getState, setState } from './state';
import { endBans } from './moderation';
import { boostArt } from './boost';
import { SITE } from './text';
import { on, withSettings } from './settings';
import { failed, KEPT, measure, tally } from './metrics';
import { readDownloads } from './downloads';
import { forget, reminders } from './staff/reminders';
import { waiting } from './staff/second';
import { guides } from './staff/news';
import { openDoors } from './doors';
import { writeEverywhere } from './rights';
import { weeklyCopy } from './backup';
import { serverPosts } from './posts';
import { libraryCare } from './staff/nominate';
import { meetingCare } from './staff/meetings';
import { care, desk } from './tickets/index';
import { voiceCare } from './voice';
import { callsOver } from './tickets/calls';
import { nearLimit } from './newcomers';
import { forgetHelpers } from './thanks';
import { activeAt, forgetSupporters, kofiAboveSupporter, releasedAt, supporterRole, supportersChannel, thanksCard } from './supporters';

export async function registerCommands(env: Env): Promise<void> {
  const body = JSON.stringify(COMMANDS);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${env.APP_ID} ${env.GUILD_ID} ${body}`));
  const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  if ((await getState(env, 'commands')) === hash) return;
  await call(env, 'PUT', `/applications/${env.APP_ID}/guilds/${env.GUILD_ID}/commands`, COMMANDS);
  await setState(env, 'commands', hash);
}

/** Gives the bot its picture (bot/assets/avatar.png), once: raise FACE after changing the file. */
const FACE = '1';
export async function setPicture(env: Env): Promise<void> {
  if ((await getState(env, 'picture')) === FACE) return;
  const file = new Uint8Array(await (await env.ASSETS.fetch('https://assets/avatar.png')).arrayBuffer());
  const image = `data:image/png;base64,${btoa(Array.from(file, (b) => String.fromCharCode(b)).join(''))}`;
  await call(env, 'PATCH', '/users/@me', { avatar: image });
  await call(env, 'PATCH', '/applications/@me', { icon: image });
  await setState(env, 'picture', FACE);
}

/** What members read under "About me" on the bot's profile: Discord takes the application's description, 400 characters at most. */
export const ABOUT = `Keeper of the Pantheon server.
- **/ask** about the Pantheon app
- **/status**: newest version, known problems
- **/notify**: hear about new versions
- **/ticket**: a private room with the staff

It helps the moderators keep order. It doesn't read messages, except one that somebody reports or suggests for the spotlight.
${SITE}`;
export async function setAbout(env: Env): Promise<void> {
  if ((await getState(env, 'about')) === ABOUT) return;
  await call(env, 'PATCH', '/applications/@me', { description: ABOUT });
  await setState(env, 'about', ABOUT);
}

interface Release { body: string | null; published_at: string; assets?: { name: string, browser_download_url: string }[] }
/** Whether version tag a (v0.1.94) is newer than b. */
function newer(a: string, b: string): boolean {
  const n = (t: string) => t.replace(/^v/, '').split('.').map(Number);
  const [x, y] = [n(a), n(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
/**
 * The newest version comes from where GitHub's "latest release" page leads. Its API is asked only for the notes of a new
 * one: the API's hourly limit counts by address, and this bot shares its address with many others.
 */
export async function newRelease(env: Env, now: number): Promise<void> {
  const page = `https://github.com/${env.RELEASES_REPO}/releases`, headers = { 'User-Agent': 'pantheon-bot' };
  spend(env);
  const r = await fetch(`${page}/latest`, { headers, redirect: 'manual', signal: AbortSignal.timeout(8000) });
  const tag = /\/releases\/tag\/(v?\d+(?:\.\d+)*)$/.exec(r.headers.get('Location') ?? '')?.[1];
  if (!tag) throw new Error(`no newest release (GitHub answered ${r.status})`);
  const seen = await getState(env, 'release_tag');
  if (seen !== null && !newer(tag, seen)) return;
  const name = `Pantheon ${tag.replace(/^v/, '')}`;
  let message: string | undefined;
  // The first run only learns which release is the newest: it is old news.
  if (seen !== null && env.CH_NEWS && on(env, 'RELEASES')) {
    spend(env);
    const api = await fetch(`https://api.github.com/repos/${env.RELEASES_REPO}/releases/tags/${tag}`, { headers: { ...headers, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
    const tries = Number((await getState(env, 'release_tries')) ?? 0);
    // Without the notes the post waits for the next run, half an hour at most; then it goes out with the link alone.
    if (!api.ok && tries < 3) { await setState(env, 'release_tries', String(tries + 1)); throw new Error(`no release notes (GitHub answered ${api.status})`); }
    const rel: Partial<Release> = api.ok ? await api.json<Release>() : {};
    const url = `${page}/tag/${tag}`;
    const notes = releasePost(rel.body ?? ''), zip = rel.assets?.find((a) => a.name.endsWith('.zip'))?.browser_download_url;
    const thanks = on(env, 'SUPPORT') ? thanksCard(await activeAt(env, now)) : null;
    const { id } = await post(env, env.CH_NEWS, {
      // A clip plays only as a plain link in the message itself.
      content: [env.ROLE_NEWS ? `<@&${env.ROLE_NEWS}>` : '', notes.clip ?? ''].filter(Boolean).join('\n') || undefined, roles: env.ROLE_NEWS ? [env.ROLE_NEWS] : [],
      embeds: [card(`${FIGURE.hermes} ${name} is out`, `## What's new\n${notes.text}\n-# Hermes ran all the way. To update: Settings > Update in Pantheon.`, {
        url, timestamp: rel.published_at, ...(notes.image ? { image: { url: notes.image } } : {})
      }), ...(thanks ? [thanks] : [])],
      components: linkButtons(...(zip ? [['Download', zip] as [string, string]] : []), ['Full notes', url], ['News', `${SITE}/news`])
    });
    message = id;
  }
  if (seen !== null) await releasedAt(env, tag.replace(/^v/, ''), now, message);
  await setState(env, 'release', name);
  await setState(env, 'release_tag', tag);
  await setState(env, 'release_tries', '0');
}

/** "relay" holds how many checks in a row failed. Players are told at the third, about 30 minutes in, and when it is back. */
export async function relayUp(env: Env): Promise<void> {
  spend(env);
  const info = await fetch(env.RELAY_INFO, { headers: { 'User-Agent': 'pantheon-bot' }, signal: AbortSignal.timeout(8000) }).catch(() => undefined);
  const ok = !!info?.ok;
  // Which privacy notice is live: /ask uses the AI model only once the notice says so (src/ask.ts).
  const notice = ok ? (await info.json<{ termsVersion?: number | null }>().catch(() => undefined))?.termsVersion : undefined;
  if (notice !== undefined) await setState(env, 'notice', String(notice ?? 0));
  const misses = Number((await getState(env, 'relay')) ?? 0);
  await tally(env, ok ? 'relay:up' : 'relay:down');
  const tell = env.CH_NEWS && on(env, 'RELAY');
  if (tell && ok && misses >= 3) await post(env, env.CH_NEWS, { embeds: [{ title: "Pantheon's server is back", description: 'Friends features work again.', color: GOLD }] });
  if (tell && !ok && misses === 2) await post(env, env.CH_NEWS, { embeds: [{ title: "Pantheon's server isn't answering", description: '- **Affected:** friends features (Mitra)\n- **Not affected:** the rest of Pantheon\n-# A message comes here when it is back.', color: GOLD }] });
  await setState(env, 'relay', String(ok ? 0 : misses + 1));
}

export async function cleanUp(env: Env, now: number): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM cases WHERE at < ?').bind(now - YEAR),
    ...forgetSupporters(env, now - YEAR),
    env.DB.prepare('DELETE FROM uses WHERE day < ?').bind(Math.floor(now / DAY) - 1),
    // The dashboard's own: old counts and sizes, ended sign-ins, old lines of its change log.
    env.DB.prepare('DELETE FROM counts WHERE day < ?').bind(Math.floor((now - KEPT) / DAY)),
    env.DB.prepare('DELETE FROM sizes WHERE hour < ?').bind(Math.floor((now - KEPT) / HOUR)),
    env.DB.prepare('DELETE FROM signins WHERE until < ?').bind(now),
    env.DB.prepare('DELETE FROM changes WHERE at < ?').bind(now - YEAR),
    env.DB.prepare('DELETE FROM news WHERE at < ?').bind(now - YEAR),
    env.DB.prepare("DELETE FROM news_kept WHERE kind = 'draft' AND at < ?").bind(now - YEAR)
  ]);
  const { results } = await env.DB.prepare('SELECT message_id, channel_id FROM posts WHERE at < ? ORDER BY RANDOM() LIMIT 10').bind(now - YEAR).all<{ message_id: string, channel_id: string }>();
  for (const p of results) {
    if (enough(env)) return;
    try { await call(env, 'DELETE', `/channels/${p.channel_id}/messages/${p.message_id}`); } catch (e) {
      if (!(e instanceof DiscordError && e.status === 404)) { await failed(env, 'old staff message', e); continue; }
    }
    await env.DB.prepare('DELETE FROM posts WHERE message_id = ?').bind(p.message_id).run();
  }
}

// Their names as the dashboard shows them: a function's own name does not survive the build.
const JOBS = new Map<(env: Env, now: number) => Promise<void>, string>([
  [registerCommands, 'commands list'], [setPicture, 'own picture'], [setAbout, 'own description'], [writeEverywhere, 'rights in channels'], [serverPosts, "server's posts"], [endBans, 'timed bans'], [newRelease, 'new release'],
  [relayUp, 'relay check'], [nearLimit, 'new players near the limit'], [boostArt, 'boost art'], [waiting, 'ban requests'], [desk, 'talk-to-staff'], [callsOver, 'voice rooms'], [supportersChannel, "supporters' channel"], [supporterRole, 'supporter role'], [kofiAboveSupporter, "Ko-fi's role"], [care, 'tickets'], [meetingCare, 'staff meetings'], [libraryCare, 'word library'], [voiceCare, 'voice alerts'], [reminders, 'case reminders'], [guides, 'staff handbook'], [openDoors, 'invite and widget'], [forget, 'old cases'], [forgetHelpers, 'old thanks'], [measure, 'server size'], [readDownloads, 'downloads'], [cleanUp, 'clean-up'], [weeklyCopy, 'weekly copy']
]);
/** No further job begins after so many outside requests: one of them may need a dozen. */
const FULL = 30;
export async function everyTenMinutes(plain: Env, now: number): Promise<void> {
  if (!plain.APP_ID || !plain.GUILD_ID || !plain.DISCORD_TOKEN) return;   // not set up yet
  const env = await withSettings(plain);
  await setState(env, 'ran', String(now));   // the dashboard shows when the bot last woke up
  const stopped = await getState(env, 'stopped_at');
  // On a busy day a run may not get to all of them: the next one goes on where it stopped (enough, in src/discord.ts).
  const all = [...JOBS], from = Math.max(0, all.findIndex(([, name]) => name === stopped));
  for (const [job, name] of [...all.slice(from), ...all.slice(0, from)]) {
    if (enough(env, FULL)) { await setState(env, 'stopped_at', name); return; }
    if (job === boostArt && !on(env, 'BOOST')) continue;
    // One that fails must not stop the others.
    try { await job(env, now); } catch (e) { await failed(env, name, e); }
  }
  if (stopped) await setState(env, 'stopped_at', '');
}
