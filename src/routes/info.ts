// /v1/info, the transparency log's head and entries, and the push socket (/v1/live).
import { VERSION } from '../env';
import { loadLogKey } from '../crypto';
import { fail, json } from '../http';
import { getLimits, load, pollMinutes } from '../limits';
import { sessionAuth } from '../auth';
import { hubFor } from '../hub';
import type { Ctx } from '../router';

const keys = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean);

export async function getInfo(c: Ctx) {
  const head = await c.env.DB.prepare('SELECT n, hash, sig, rt FROM heads ORDER BY n DESC LIMIT 1').first();
  const l = await load(c.env, c.now);
  return json({
    name: c.env.RELAY_NAME, relay: VERSION, api: 1, speaks: ['PNV1'], host: c.env.RELAY_HOST,
    load: l, pollMinutes: pollMinutes(l), limits: await getLimits(c.env, c.now),
    admins: keys(c.env.ADMIN_KEYS || ''), moderators: keys(c.env.MOD_KEYS || ''), reportKey: c.env.REPORT_KEY || null,
    logKey: (await loadLogKey(c.env.LOG_KEY))?.pub || null, logHead: head || null,
    terms: c.env.TERMS_URL || null, contact: c.env.CONTACT || null, moved: c.env.MOVED_TO || null,
    public: false
  }, 200, { 'cache-control': 'public, max-age=600' });
}

export async function getLogHead(c: Ctx) {
  const head = await c.env.DB.prepare('SELECT n, hash, sig, rt FROM heads ORDER BY n DESC LIMIT 1').first();
  return json({ head: head || null, logKey: (await loadLogKey(c.env.LOG_KEY))?.pub || null }, 200, { 'cache-control': 'public, max-age=60' });
}
export async function getLog(c: Ctx) {
  const after = Math.max(0, Math.trunc(Number(c.url.searchParams.get('after') || '0')) || 0);
  const rows = (await c.env.DB.prepare('SELECT n, prev, kind, entry, rt, hash FROM klog WHERE n > ? ORDER BY n LIMIT 501').bind(after).all<{ n: number }>()).results;
  return json({ entries: rows.slice(0, 500), more: rows.length > 500 }, 200, { 'cache-control': 'public, max-age=60' });
}

// GET /v1/live with Upgrade: websocket and the session: handed to the player's hub, which says "something new".
export async function getLive(c: Ctx) {
  if (c.req.headers.get('upgrade') !== 'websocket') fail(426, 'upgrade', 'This is a WebSocket.');
  const caller = await sessionAuth(c.env, c.req, c.now);
  const fwd = new Request('https://hub/live', { headers: { upgrade: 'websocket', 'x-pnth-fp': caller.fp, 'x-pnth-dev': caller.dev } });
  return hubFor(c.env, caller.fp).fetch(fwd);
}
