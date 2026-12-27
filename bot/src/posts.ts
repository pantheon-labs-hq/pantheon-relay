// Keeps the server's own posts: the banner and words of each channel, and "Read me first" in the forums. Their words are in
// the database (server_posts), so a change there reaches the server within ten minutes, in place, from nobody's account.
import type { Env } from './env';
import { call, clearNo, DiscordError, enough, madeAt, type Picture, sendMessage, shape } from './discord';
import { failed } from './metrics';
import { setState } from './state';

interface Row { id: string; channel: string; title: string | null; picture: string | null; text: string; message_id: string | null; was: string | null; pinned: number }
/** Few at a time: each brings a picture along, and the free plan gives a run little computing time. */
const AT_ONCE = 4;
const QUIET = 1 << 12, PINNED = 1 << 1, THREAD = 11;   // a message without a sound, a forum post on top, a forum post
const FULL = 30047, ARCHIVED = 50083;                  // Discord's codes: another post is pinned, the post is put away
const code = (e: unknown) => (e instanceof DiscordError ? e.code : undefined);
const gone = (e: unknown) => e instanceof DiscordError && e.status === 404;

const print = async (r: Row) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([r.title, r.picture, r.text])))).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');

/** Something about the post itself is wrong. */
class Unfit extends Error {}

async function picture(env: Env, name: string): Promise<Picture> {
  const r = await env.ASSETS.fetch(new URL(name, 'https://assets/posts/'));
  if (!r.ok) throw new Unfit(`no file posts/${name}`);
  return { name, about: '', file: await r.blob() };
}
/** A request with the message, and its picture as a file beside it. "wrap" is for a forum post, which holds the message. */
async function body(env: Env, r: Row, content: string, wrap: (message: object) => object = (m) => m): Promise<object> {
  const p = r.picture ? await picture(env, r.picture) : undefined;
  const all = wrap({ ...shape({ content }), attachments: p ? [{ id: 0, filename: p.name }] : [] });
  if (!p) return all;
  const form = new FormData();
  form.set('payload_json', JSON.stringify(all)); form.set('files[0]', p.file, p.name);
  return form;
}

/** Changes a post where it stands; false when somebody deleted it by hand. */
async function edit(env: Env, r: Row, content: string): Promise<boolean> {
  const at = r.title ? r.message_id! : r.channel;   // a forum post's first message has the post's own id
  const go = async () => call(env, 'PATCH', `/channels/${at}/messages/${r.message_id}`, await body(env, r, content));
  try {
    if (r.title) await call(env, 'PATCH', `/channels/${at}`, { archived: false, name: r.title });
    await go();
    return true;
  } catch (e) {
    if (gone(e)) return false;
    if (code(e) !== ARCHIVED) throw e;
    await go();
    return true;
  }
}

export async function serverPosts(env: Env): Promise<void> {
  await takeAway(env);
  await list(env);
  const { results } = await env.DB.prepare('SELECT * FROM server_posts ORDER BY position').all<Row>();
  let left = AT_ONCE, emoji: { id: string, name: string, animated?: boolean }[] | undefined;
  for (const r of results) {
    if (enough(env)) return;
    try { if (!(await keep(r))) return; } catch (e) {
      // One post that Discord doesn't take, or that names an emoji the server lacks, must not stop the ones below it.
      if (!(e instanceof Unfit) && !(clearNo(e) && e.status !== 429)) throw e;
      await failed(env, "one of the server's posts", e);
    }
  }
  /** False when this run has done enough. */
  async function keep(r: Row): Promise<boolean> {
    const now = await print(r);
    if (r.was !== now) {
      if (left <= 0) return false;
      emoji ??= await call(env, 'GET', `/guilds/${env.GUILD_ID}/emojis`);
      // {emoji:owl} stands for the server's own emoji of that name.
      const content = r.text.replace(/\{emoji:(\w+)\}/g, (_, name: string) => {
        const e = emoji!.find((x) => x.name === name);
        if (!e) throw new Unfit(`no emoji called ${name}`);
        return `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`;
      });
      if (!(r.message_id && await edit(env, r, content))) {
        const made = r.title
          ? await call<{ id: string }>(env, 'POST', `/channels/${r.channel}/threads`, await body(env, r, content, (message) => ({ name: r.title, message: { ...message, flags: QUIET } })))
          : await sendMessage(env, r.channel, await body(env, r, content, (message) => ({ ...message, flags: QUIET })));
        r.message_id = made.id; r.pinned = 0;
      }
      left--;
      await env.DB.prepare('UPDATE server_posts SET message_id = ?, was = ?, pinned = ? WHERE id = ?').bind(r.message_id, now, r.pinned, r.id).run();
    }
    // A forum holds one pinned post. While another has the place, this one is tried again at each run.
    if (r.title && !r.pinned) {
      await call(env, 'PATCH', `/channels/${r.message_id}`, { locked: true });
      try { await call(env, 'PATCH', `/channels/${r.message_id}`, { flags: PINNED }); } catch (e) { if (code(e) === FULL) return true; throw e; }
      await env.DB.prepare('UPDATE server_posts SET pinned = 1 WHERE id = ?').bind(r.id).run();
    }
    return true;
  }
}

/**
 * Lists the owner's own messages in a channel, for finding an old post to take away: ids, kinds and times, no words, and
 * nothing of anybody else's. Asked for with "list:<channel>" = "wanted" in the state table, where the answer lands too.
 */
async function list(env: Env): Promise<void> {
  const { results } = await env.DB.prepare("SELECT k FROM state WHERE k LIKE 'list:%' AND v = 'wanted' LIMIT 5").all<{ k: string }>();
  if (!results.length) return;
  const { owner_id: owner } = await call<{ owner_id: string }>(env, 'GET', `/guilds/${env.GUILD_ID}`);
  for (const { k } of results) {
    const all = await call<{ id: string, type: number, author: { id: string }, attachments?: object[] }[]>(env, 'GET', `/channels/${k.slice(5)}/messages?limit=100`);
    await setState(env, k, JSON.stringify(all.filter((m) => m.author.id === owner)
      .map((m) => ({ id: m.id, type: m.type, at: new Date(madeAt(m.id)).toISOString(), files: m.attachments?.length }))));
  }
}

/**
 * Deletes single posts the owner wants gone, each named in the state table: "remove:<channel>/<message>", or
 * "remove:<forum post>", with "wanted". No command or button writes these rows.
 */
async function takeAway(env: Env): Promise<void> {
  const { results } = await env.DB.prepare("SELECT k FROM state WHERE k LIKE 'remove:%' AND v = 'wanted' LIMIT 10").all<{ k: string }>();
  for (const { k } of results) {
    const [, channel, message] = /^remove:(\d+)(?:\/(\d+))?$/.exec(k) ?? [];
    if (!channel) continue;
    try {
      if (message) await call(env, 'DELETE', `/channels/${channel}/messages/${message}`, undefined, 'An old post, replaced by a new one');
      // The same request deletes a whole channel, so it has to be a forum post.
      else if ((await call<{ type: number }>(env, 'GET', `/channels/${channel}`)).type === THREAD) await call(env, 'DELETE', `/channels/${channel}`, undefined, 'An old post, replaced by a new one');
      else throw new Error('not a forum post');
    } catch (e) {
      // One that can't go is not tried again, and doesn't hold up the others.
      if (!gone(e)) { await failed(env, 'old post', e); await setState(env, k, 'failed'); continue; }
    }
    await env.DB.prepare('DELETE FROM state WHERE k = ?').bind(k).run();
  }
}
