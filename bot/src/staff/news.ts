// Keeps the staff's handbook in the staff news channel: one card for each section of staff_docs, posted once, changed in
// place when its words change, and taken away with its section. The handbook has no words here: they are in the database.
import type { Env } from '../env';
import { call, DiscordError, post } from '../discord';
import { card, FIGURE } from '../look';
import { getState, setState } from '../state';

/** Discord slows down a bot that writes much at once, so the rest waits for the next run. */
const AT_ONCE = 8;
interface Section { id: string; title: string; text: string }
const print = async (d: Section) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${d.title}\n${d.text}`))).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');

export async function staffNews(env: Env): Promise<void> {
  if (!env.CH_STAFF_NEWS) return;
  const { results } = await env.DB.prepare("SELECT id, title, text FROM staff_docs WHERE kind = 'sop' ORDER BY position, id").all<Section>();
  let left = AT_ONCE;
  const path = (message: string) => `/channels/${env.CH_STAFF_NEWS}/messages/${message}`;
  for (const d of results) {
    const key = `handbook:${d.id}`, now = await print(d), [was, message] = (await getState(env, key))?.split(' ') ?? [];
    if (was === now) continue;
    if (!left--) return;
    const embeds = [card(`${FIGURE.scales} ${d.title}`, d.text)];
    let id = message;
    if (id) try { await call(env, 'PATCH', path(id), { embeds }); } catch (e) {
      // A card somebody deleted by hand comes back when its words change.
      if (!(e instanceof DiscordError && e.status === 404)) throw e;
      id = '';
    }
    id ||= (await post(env, env.CH_STAFF_NEWS, { embeds })).id;
    await setState(env, key, `${now} ${id}`);
  }
  const old = await env.DB.prepare("SELECT k, v FROM state WHERE k LIKE 'handbook:%'").all<{ k: string, v: string }>();
  for (const { k, v } of old.results) if (!results.some((d) => k === `handbook:${d.id}`)) {
    if (!left--) return;
    try { await call(env, 'DELETE', path(v.split(' ')[1])); } catch (e) { if (!(e instanceof DiscordError && e.status === 404)) throw e; }
    await env.DB.prepare('DELETE FROM state WHERE k = ?').bind(k).run();
  }
}
