// Opens the server to players when the owner says so: a permanent invite to the welcome channel for Pantheon's website, the
// server's widget (who is online, shown on that page), and a line in welcome that leads to the website. Each waits for a
// "wanted" row in the state table, so a deploy alone opens nothing. Undoing one is done by hand in Discord.
import type { Env } from './env';
import { call, madeAt, post } from './discord';
import { getState, setState } from './state';
import { SITE } from './text';

export async function openDoors(env: Env): Promise<void> {
  if ((await getState(env, 'invite')) === 'wanted' && env.CH_WELCOME) {
    const { code } = await call<{ code: string }>(env, 'POST', `/channels/${env.CH_WELCOME}/invites`, { max_age: 0, max_uses: 0, unique: true }, "for Pantheon's website");
    await setState(env, 'invite', code);
  }
  if ((await getState(env, 'widget')) === 'wanted') {
    // No channel: the widget would make an invite of its own, and the website has one.
    await call(env, 'PATCH', `/guilds/${env.GUILD_ID}/widget`, { enabled: true, channel_id: null }, "for Pantheon's website");
    await setState(env, 'widget', 'on');
  }
  // "wanted <time>": when somebody wrote in welcome after that time, they put the line there by hand.
  const [line, since] = (await getState(env, 'welcome'))?.split(' ') ?? [];
  if (line === 'wanted' && env.CH_WELCOME) {
    const { last_message_id: last } = await call<{ last_message_id?: string | null }>(env, 'GET', `/channels/${env.CH_WELCOME}`);
    const byHand = !!last && madeAt(last) > Number(since);
    await setState(env, 'welcome', byHand ? 'by hand' : (await post(env, env.CH_WELCOME, { content: `🏛️ **Pantheon's website:** ${SITE}` })).id);
  }
}
