// Opens the server to players when the owner says so: a permanent invite to the welcome channel for Pantheon's website, and
// the server's widget (who is online, shown on that page). Each waits for a "wanted" row in the state table, so a deploy
// alone opens nothing. Switching one off again is done in Server Settings.
import type { Env } from './env';
import { call } from './discord';
import { getState, setState } from './state';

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
}
