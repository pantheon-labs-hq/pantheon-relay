// Tells the owner, in a direct message, that a new Pantheon player came near the relay's daily limit for messages. The
// relay says when and how much, never who (src/newcomers.ts there), so nothing about a player reaches Discord. Who it is
// stands on the moderation page. Runs every ten minutes; writes to the Admins channel when direct messages are closed.
import type { Env } from './env';
import { call, dm, staffPost } from './discord';
import { on } from './settings';
import { getState, setState } from './state';

export interface Near { t: number; n: number; max: number }
const PAGE = 'https://mod.pantheon-labs-hq.com/#traffic';

export function words(list: Near[]): string {
  const last = list[list.length - 1];
  return `${list.length === 1 ? `**A new Pantheon player has sent ${last.n} of the ${last.max} messages they may send today.**` : `**${list.length} new Pantheon players came near their daily limit for messages.**`}\n`
    + `See how much and when, and allow more if it looks right: ${PAGE}\n-# You can switch this off in /dashboard.`;
}
export async function nearLimit(env: Env, now: number): Promise<void> {
  if (!env.RELAY || !on(env, 'NEAR')) return;
  const list = await env.RELAY.near(Number((await getState(env, 'near')) ?? 0));
  if (!list.length) return;
  const { owner_id: owner } = await call<{ owner_id: string }>(env, 'GET', `/guilds/${env.GUILD_ID}`), content = words(list);
  if (!(await dm(env, owner, content)) && !(await staffPost(env, env.CH_ADMIN, { content: `<@${owner}> ${content}`, users: [owner] }, now))) throw new Error('nobody could be told');
  await setState(env, 'near', String(list[list.length - 1].t));
}
