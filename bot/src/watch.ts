// What the bot does by itself, every 10 minutes: tells Discord its commands and picture when they changed, posts a new public
// release and whether the relay is up, lifts timed bans, and deletes what is a year old.
import { DAY, YEAR, type Env } from './env';
import { call, DiscordError, post } from './discord';
import { COMMANDS } from './commands';
import { card, linkButtons, releasePost, GOLD } from './look';
import { getState, setState } from './state';
import { endBans } from './moderation';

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

interface Release { name: string | null; tag_name: string; body: string | null; html_url: string; published_at: string; assets?: { name: string, browser_download_url: string }[] }
export async function newRelease(env: Env): Promise<void> {
  const r = await fetch(`https://api.github.com/repos/${env.RELEASES_REPO}/releases/latest`, { headers: { 'User-Agent': 'pantheon-bot', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return;   // GitHub's hourly limit is shared with others here; the next run asks again
  const rel = await r.json<Release>();
  const name = rel.name || rel.tag_name, seen = await getState(env, 'release_at');
  if (seen !== null && rel.published_at <= seen) return;
  // The first run only learns which release is the newest: it is old news.
  if (seen !== null && env.CH_NEWS) {
    const notes = releasePost(rel.body ?? ''), zip = rel.assets?.find((a) => a.name.endsWith('.zip'))?.browser_download_url;
    await post(env, env.CH_NEWS, {
      // A clip plays only as a plain link in the message itself.
      content: [env.ROLE_NEWS ? `<@&${env.ROLE_NEWS}>` : '', notes.clip ?? ''].filter(Boolean).join('\n') || undefined, roles: env.ROLE_NEWS ? [env.ROLE_NEWS] : [],
      embeds: [card(`${name} is out`.slice(0, 256), `## What's new\n${notes.text}\n-# To update: Settings > Update in Pantheon.`, {
        url: rel.html_url, timestamp: rel.published_at, ...(notes.image ? { image: { url: notes.image } } : {})
      })],
      components: linkButtons(...(zip ? [['Download', zip] as [string, string]] : []), ['Full notes', rel.html_url])
    });
  }
  await setState(env, 'release', name);
  await setState(env, 'release_at', rel.published_at);
}

/** "relay" holds how many checks in a row failed. Players are told at the third, about 30 minutes in, and when it is back. */
export async function relayUp(env: Env): Promise<void> {
  const ok = await fetch(env.RELAY_INFO, { headers: { 'User-Agent': 'pantheon-bot' }, signal: AbortSignal.timeout(8000) }).then((r) => r.ok, () => false);
  const failed = Number((await getState(env, 'relay')) ?? 0);
  if (env.CH_NEWS && ok && failed >= 3) await post(env, env.CH_NEWS, { embeds: [{ title: "Pantheon's server is back", description: 'Friends features work again.', color: GOLD }] });
  if (env.CH_NEWS && !ok && failed === 2) await post(env, env.CH_NEWS, { embeds: [{ title: "Pantheon's server isn't answering", description: '- **Affected:** friends features (Mitra)\n- **Not affected:** the rest of Pantheon\n-# A message comes here when it is back.', color: GOLD }] });
  await setState(env, 'relay', String(ok ? 0 : failed + 1));
}

export async function cleanUp(env: Env, now: number): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM cases WHERE at < ?').bind(now - YEAR),
    env.DB.prepare('DELETE FROM uses WHERE day < ?').bind(Math.floor(now / DAY) - 1)
  ]);
  const { results } = await env.DB.prepare('SELECT message_id, channel_id FROM posts WHERE at < ? ORDER BY at LIMIT 10').bind(now - YEAR).all<{ message_id: string, channel_id: string }>();
  for (const p of results) {
    try { await call(env, 'DELETE', `/channels/${p.channel_id}/messages/${p.message_id}`); } catch (e) {
      if (!(e instanceof DiscordError && e.status === 404)) { console.error('old staff message:', String(e)); continue; }
    }
    await env.DB.prepare('DELETE FROM posts WHERE message_id = ?').bind(p.message_id).run();
  }
}

export async function everyTenMinutes(env: Env, now: number): Promise<void> {
  if (!env.APP_ID || !env.GUILD_ID || !env.DISCORD_TOKEN) return;   // not set up yet
  // One that fails must not stop the others.
  for (const job of [registerCommands, setPicture, endBans, newRelease, relayUp, cleanUp]) {
    try { await job(env, now); } catch (e) { console.error(`${job.name}:`, String(e)); }
  }
}
