// /v1/info, the transparency log's head and entries, and the push socket (/v1/live).
import { VERSION } from '../env';
import { loadLogKey } from '../crypto';
import { fail, json } from '../http';
import { getLimits, load, pollMinutes } from '../limits';
import { sessionAuth } from '../auth';
import { hubFor } from '../hub';
import type { Ctx } from '../router';
import { pagesPublished, pageResponse, pageUrl } from '../pages/render';
import { tilesOpen } from './tiles';
import { errorsOpen } from './errors';
import { TERMS_VERSION } from '../pages/text';
import { publicOpen } from './public';
import { postsOpen } from '../posts/browsers';

const keys = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean);

export async function getInfo(c: Ctx) {
  const head = await c.env.DB.prepare('SELECT n, hash, sig, rt FROM heads ORDER BY n DESC LIMIT 1').first();
  const l = await load(c.env, c.now);
  return json({
    name: c.env.RELAY_NAME, relay: VERSION, api: 1, speaks: ['PNV1'], host: c.env.RELAY_HOST,
    load: l, pollMinutes: pollMinutes(l), limits: await getLimits(c.env, c.now),
    admins: keys(c.env.ADMIN_KEYS || ''), moderators: keys(c.env.MOD_KEYS || ''), reportKey: c.env.REPORT_KEY || null,
    logKey: (await loadLogKey(c.env.LOG_KEY))?.pub || null, logHead: head || null,
    // The terms and privacy pages once published (TERMS_DATE set); TERMS_URL, when set, points elsewhere instead.
    terms: c.env.TERMS_URL || (pagesPublished(c.env) ? pageUrl(c.env, 'terms') : null),
    privacy: pagesPublished(c.env) ? pageUrl(c.env, 'privacy') : null,
    termsVersion: pagesPublished(c.env) ? TERMS_VERSION : null, termsDate: pagesPublished(c.env) ? c.env.TERMS_DATE : null,
    tiles: await tilesOpen(c.env, c.now),   // whether map tiles are taken: Pantheon sends none without it
    errors: await errorsOpen(c.env, c.now),   // whether error reports are taken: Pantheon sends none without it
    publicPosts: publicOpen(c.env),   // players may write public posts
    postsPage: postsOpen(c.env) ? c.env.POSTS_ORIGIN : null,   // the posts page's address: Pantheon offers it only then
    contact: c.env.CONTACT || null, moved: c.env.MOVED_TO || null,
    public: false
  }, 200, { 'cache-control': 'public, max-age=600' });
}

// GET /terms, GET /privacy: the pages, for people (404 until published).
export async function getTerms(c: Ctx) { return pageResponse(c.env, 'terms'); }
export async function getPrivacy(c: Ctx) { return pageResponse(c.env, 'privacy'); }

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
