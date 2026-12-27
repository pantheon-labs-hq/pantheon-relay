// Pantheon relay: the friends features' small server (social step 2). It holds only sealed envelopes, key cards,
// device lists, names and hashes; it cannot read what players share. Design: 20-relay.md in the owner's notes.
import type { Env } from './env';
import { route } from './router';
import { scheduled } from './cron';
export { Hub } from './hub';
export { Office } from './newcomers';

export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return route(env, req, ctx);
  },
  async scheduled(ev: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(scheduled(env, ev.scheduledTime, ev.cron));
  }
} satisfies ExportedHandler<Env>;
