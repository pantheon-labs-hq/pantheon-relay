// Keeps the staff's handbook on the server: one card for each section of staff_docs, in the channel for its level, changed
// in place when its words change, and taken away with its section. The words are only in the database, never here.
import type { Env } from '../env';
import { call, DiscordError, post } from '../discord';
import { card, FIGURE } from '../look';
import { ADMIN, HELPER, MODERATOR } from '../roles';
import { getState, setState } from '../state';

/** Where each level reads its part. Each channel must be hidden from the levels below; an empty one leaves its part to /sop. */
const channelFor = (env: Env, level: number): string => ({ [HELPER]: env.CH_GUIDE_HELPER, [MODERATOR]: env.CH_GUIDE_MODERATOR, [ADMIN]: env.CH_GUIDE_ADMIN })[level] ?? '';
/** Discord slows down a bot that writes much at once, so the rest waits for the next run. */
const AT_ONCE = 8;
interface Section { id: string; title: string; text: string; level: number }
const print = async (d: Section) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${d.title}\n${d.text}`))).slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
/** Runs a call on a card; false when somebody deleted the card by hand. */
const there = async (work: Promise<unknown>): Promise<boolean> => work.then(() => true, (e) => { if (e instanceof DiscordError && e.status === 404) return false; throw e; });

export async function guides(env: Env): Promise<void> {
  const { results } = await env.DB.prepare("SELECT id, title, text, level FROM staff_docs WHERE kind = 'sop' ORDER BY position, id").all<Section>();
  let left = AT_ONCE;
  const path = (channel: string, message: string) => `/channels/${channel}/messages/${message}`;
  // First what has to go: a section that is gone, or that moved to another level.
  const cards = await env.DB.prepare("SELECT k, v FROM state WHERE k LIKE 'handbook:%'").all<{ k: string, v: string }>();
  for (const { k, v } of cards.results) {
    const d = results.find((x) => k === `handbook:${x.id}`), [, channel, message] = v.split(' ');
    if (d && channelFor(env, d.level) === channel) continue;
    if (!left--) return;
    await there(call(env, 'DELETE', path(channel, message)));
    await env.DB.prepare('DELETE FROM state WHERE k = ?').bind(k).run();
  }
  for (const d of results) {
    const channel = channelFor(env, d.level);
    if (!channel) continue;
    const key = `handbook:${d.id}`, now = await print(d), [was, , message] = (await getState(env, key))?.split(' ') ?? [];
    if (was === now) continue;
    if (!left--) return;
    const embeds = [card(`${FIGURE.scales} ${d.title}`, d.text)];
    // A card somebody deleted by hand comes back when its words change.
    const kept = message && await there(call(env, 'PATCH', path(channel, message), { embeds }));
    await setState(env, key, `${now} ${channel} ${kept ? message : (await post(env, channel, { embeds })).id}`);
  }
}
