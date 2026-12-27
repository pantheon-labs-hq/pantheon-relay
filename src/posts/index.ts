// The posts page's server side: everything on the page's own address (POSTS_ORIGIN). The page itself is plain files
// (web/posts/). It has nothing of the players' API, and the players' address has nothing of this one.
//   POST /v1/posts/<step>, JSON, from the page itself only:
//     join { code }     the link from Pantheon: signs this browser in
//     me                the sealed box for this browser, and whose it is; { number } until the player has let it in
//     feeds { have }    which friends' feeds changed, as POST /v1/feeds
//     more { of, after } the next page of one feed
//     blob { hash }     a part over 4 KB
//     signout
//   GET /v1/posts/live  a WebSocket that says whose feed has something new, and never what
import { json, errorResponse, fail, pageFile, pageHeaders, parseJson, readBody } from '../http';
import type { Env } from '../env';
import type { Ctx } from '../router';
import { feedAfter, feedBlob, feedsFor } from '../routes/feed';
import { hubFor } from '../hub';
import { again, cookie, endBrowsers, join, postsOpen, whoReads } from './browsers';

const MAX_BODY = 64 * 1024;
export const isPostsHost = (env: Env, url: URL) => !!env.POSTS_ORIGIN && url.host === new URL(env.POSTS_ORIGIN).host;

export async function postsSite(env: Env, req: Request, url: URL, ctx: ExecutionContext, now: number): Promise<Response> {
  let res: Response;
  try { res = await answer(env, req, url, ctx, now); } catch (e) { res = errorResponse(e); }
  if (res.status === 101) return res;
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(pageHeaders(env.POSTS_ORIGIN))) out.headers.set(k, v);
  return out;
}

async function answer(env: Env, req: Request, url: URL, ctx: ExecutionContext, now: number): Promise<Response> {
  if (!postsOpen(env)) fail(404, 'not_found', 'There is no page here.');
  const step = /^\/v1\/posts\/([a-z]{2,12})$/.exec(url.pathname)?.[1];
  if (!step) {
    if (url.pathname.startsWith('/v1/')) fail(404, 'not_found', 'No such route.');
    return pageFile(env, req, url, 'posts');
  }
  // Another site can't hide where it comes from, for a WebSocket either.
  if (req.headers.get('origin') !== env.POSTS_ORIGIN) fail(403, 'origin', 'Only the posts page itself can ask this.');
  const live = step === 'live';
  if (live ? req.method !== 'GET' : req.method !== 'POST' || req.headers.get('content-type') !== 'application/json') fail(403, 'origin', 'Only the posts page itself can ask this.');
  const body = live ? new Uint8Array(0) : await readBody(req, MAX_BODY);
  let parsed: Record<string, unknown> | null = null;
  const c: Ctx = { env, req, url, now, body, ctx, json: () => (parsed ??= parseJson(body)) };
  if (step === 'join') return json({ ok: true }, 200, { 'set-cookie': await join(c) });
  const me = await whoReads(c);
  if (step === 'signout') { await endBrowsers(env, me.fp, [me.id]); return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) }); }
  if (step === 'me' && !me.box) return json({ number: me.number });
  if (!live && !me.box) fail(403, 'waiting', 'Let this browser in from Pantheon first.');
  if (step === 'me') return json({ id: me.id, fp: me.fp, box: me.box, now }, 200, { 'set-cookie': again(c) });
  if (step === 'feeds') return json({ feeds: await feedsFor(c, me.fp, c.json().have) });
  if (step === 'more') return json(await feedAfter(c, me.fp, c.json().of, c.json().after));
  if (step === 'blob') return feedBlob(c, me.fp, c.json().hash);
  if (live) {
    if (req.headers.get('upgrade') !== 'websocket') fail(426, 'upgrade', 'This is a WebSocket.');
    return hubFor(env, me.fp).fetch(new Request('https://hub/live', { headers: { upgrade: 'websocket', 'x-pnth-fp': me.fp, 'x-pnth-browser': me.id, ...(me.box ? {} : { 'x-pnth-waits': '1' }) } }));
  }
  return fail(404, 'not_found', 'No such step.');
}
