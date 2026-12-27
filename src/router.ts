// The routes, and what every answer carries (the load header). Friends only: no public routes (step 5, on hold), apart
// from the terms and privacy pages.
import type { Env } from './env';
import { errorResponse, json, parseJson, readBody } from './http';
import { countRequest, load, pollMinutes } from './limits';
import { getCard, getExport, getMe, getName, postCard, postDevices, postForget, postName, postSession } from './routes/identity';
import { getInbox, MAX_SEND_BODY, postAck, postRefuse, postSend } from './routes/mail';
import { getBlob, getFeed, postAcl, postDelete, postFeeds, postPublish } from './routes/feed';
import { getLink, postLink, postLinkMsg } from './routes/link';
import { postAdmin, postReport } from './routes/reports';
import { getTilesReviewed, getTilesSamples, MAX_TILES_BODY, postAdminTiles, postAdminTilesets, postTiles, postTilesForget } from './routes/tiles';
import { MAX_ERRORS_BODY, postAdminErrors, postErrors } from './routes/errors';
import { isModHost, modSite } from './mod';
import { isPostsHost, postsSite } from './posts';
import { getPublic, postPublic } from './routes/public';
import { BOX_MAX, getBrowsers, postBrowsers } from './posts/browsers';
import { getInfo, getLog, getLogHead, getLive, getPrivacy, getTerms } from './routes/info';

export interface Ctx {
  env: Env, req: Request, url: URL, now: number, body: Uint8Array, ctx: ExecutionContext,
  json(): Record<string, unknown>
}

type Handler = (c: Ctx, ...params: string[]) => Promise<Response>;
const FP = '([0-9a-f]{64})', ID = '([A-Za-z0-9_-]{22})';
const SMALL = 64 * 1024;
// [method, pattern, handler, body cap]
const ROUTES: [string, RegExp, Handler, number][] = [
  ['GET', /^\/v1\/info$/, getInfo, 0],
  ['GET', /^\/terms$/, getTerms, 0],
  ['GET', /^\/privacy$/, getPrivacy, 0],
  ['POST', /^\/v1\/session$/, postSession, SMALL],
  ['POST', /^\/v1\/devices$/, postDevices, SMALL],
  ['POST', /^\/v1\/link$/, postLink, SMALL],
  ['GET', new RegExp('^/v1/link/' + ID + '$'), getLink, 0],
  ['POST', new RegExp('^/v1/link/' + ID + '$'), postLinkMsg, SMALL],
  ['POST', /^\/v1\/card$/, postCard, SMALL],
  ['GET', /^\/v1\/card\/([A-Za-z0-9%*~$=_.-]{15,80})$/, getCard, 0],
  ['POST', /^\/v1\/name$/, postName, SMALL],
  ['GET', /^\/v1\/name$/, getName, 0],
  ['POST', /^\/v1\/send$/, postSend, MAX_SEND_BODY],
  ['GET', /^\/v1\/inbox$/, getInbox, 0],
  ['POST', /^\/v1\/ack$/, postAck, SMALL],
  ['POST', /^\/v1\/publish$/, postPublish, MAX_SEND_BODY],
  ['GET', new RegExp('^/v1/blob/' + FP + '$'), getBlob, 0],
  ['POST', /^\/v1\/acl$/, postAcl, 256 * 1024],
  ['GET', new RegExp('^/v1/feed/' + FP + '$'), getFeed, 0],
  ['POST', /^\/v1\/feeds$/, postFeeds, 64 * 1024],
  ['GET', /^\/v1\/live$/, getLive, 0],
  ['POST', /^\/v1\/report$/, postReport, 128 * 1024],
  ['POST', /^\/v1\/refuse$/, postRefuse, 256 * 1024],
  ['POST', /^\/v1\/delete$/, postDelete, SMALL],
  ['GET', /^\/v1\/log\/head$/, getLogHead, 0],
  ['GET', /^\/v1\/log$/, getLog, 0],
  ['POST', /^\/v1\/tiles$/, postTiles, MAX_TILES_BODY],
  ['GET', /^\/v1\/tiles\/samples$/, getTilesSamples, 0],
  ['GET', /^\/v1\/tiles\/reviewed$/, getTilesReviewed, 0],
  ['POST', /^\/v1\/tiles\/forget$/, postTilesForget, SMALL],
  ['POST', /^\/v1\/errors$/, postErrors, MAX_ERRORS_BODY],
  ['POST', /^\/v1\/admin\/errors$/, postAdminErrors, SMALL],
  ['POST', /^\/v1\/admin\/tilesets$/, postAdminTilesets, SMALL],
  ['POST', /^\/v1\/admin\/tiles$/, postAdminTiles, SMALL],
  ['POST', /^\/v1\/admin\/([a-z]{3,12})$/, postAdmin, SMALL],
  ['GET', /^\/v1\/public$/, getPublic, 0],
  ['POST', /^\/v1\/public$/, postPublic, SMALL],
  ['GET', /^\/v1\/browsers$/, getBrowsers, 0],
  ['POST', /^\/v1\/browsers$/, postBrowsers, BOX_MAX + 4096],
  ['GET', /^\/v1\/me$/, getMe, 0],
  ['GET', /^\/v1\/export$/, getExport, 0],
  ['POST', /^\/v1\/forget$/, postForget, SMALL]
];

export async function route(env: Env, req: Request, ctx: ExecutionContext, now = Date.now()): Promise<Response> {
  const url = new URL(req.url);
  countRequest(env, ctx, now);
  // The moderation page and the posts page each have an address of their own, with their own routes and none of these.
  if (isModHost(env, url)) return modSite(env, req, url, ctx, now);
  if (isPostsHost(env, url)) return postsSite(env, req, url, ctx, now);
  // A relay that has moved answers 308 to its new address (for 90 days), except /v1/info, which says where.
  if (env.MOVED_TO && url.pathname !== '/v1/info') {
    return new Response(null, { status: 308, headers: { location: env.MOVED_TO.replace(/\/$/, '') + url.pathname + url.search } });
  }
  let res: Response | null = null;
  try {
    let pathMatched = false;
    for (const [method, re, handler, cap] of ROUTES) {
      const m = re.exec(url.pathname);
      if (!m) continue;
      pathMatched = true;
      if (req.method !== method) continue;
      const body = method === 'POST' ? await readBody(req, cap) : new Uint8Array(0);
      let parsed: Record<string, unknown> | null = null;
      const c: Ctx = { env, req, url, now, body, ctx, json: () => (parsed ??= parseJson(body)) };
      res = await handler(c, ...m.slice(1));
      break;
    }
    if (!res) res = pathMatched ? json({ error: 'method', message: 'That method is not allowed here.' }, 405) : json({ error: 'not_found', message: 'No such route.' }, 404);
  } catch (e) {
    res = errorResponse(e);
  }
  if (res.status === 101) return res;
  const l = await load(env, now).catch(() => 0);
  const out = new Response(res.body, res);
  out.headers.set('x-pnth-load', String(l));
  out.headers.set('x-pnth-poll', String(pollMinutes(l)));
  return out;
}
