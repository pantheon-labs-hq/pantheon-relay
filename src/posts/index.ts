// The posts page's server side: everything on the page's own address (POSTS_ORIGIN). The page itself is plain files
// (web/posts/). It has nothing of the players' API, and the players' address has nothing of this one.
//   POST /v1/posts/<step>, JSON, from the page itself only:
//     join { code, pub, mac }   the link from Pantheon, and this browser's own key: it waits to be let in
//     enter { cancel? } { waiting }, or signs it in once the player has let it in
//     me                the sealed box for this browser, and whose it is
//     feeds { have }    which friends' posts changed, and the first page of each that did
//     more { of, after } the next page of one feed
//     blob { of, hash } a part over 4 KB
//     public { before?, tag? }          a page of public posts
//     hide { post } or { all: true }    leaves out a public post's writer; shows everyone hidden here again
//     report { post, reason, note }     a public post, to the moderators
//     signout
// hide and report are all that a browser can write.
//   GET /v1/posts/live  a WebSocket that says whose feed has something new, and never what
import { json, errorResponse, fail, pageFile, pageHeaders, parseJson, readBody } from '../http';
import type { Env } from '../env';
import type { Ctx } from '../router';
import { feedAfter, feedBlob, postsFeeds } from '../routes/feed';
import { hidePublic, publicOpen, publicPost, readPublic } from '../routes/public';
import { fileReport } from '../routes/reports';
import { getKey, standingOf } from '../store';
import { hubFor } from '../hub';
import { again, cookie, endBrowsers, enter, join, postsOpen, whoReads } from './browsers';

const MAX_BODY = 64 * 1024;
// The game's own pictures in posts with a build or an item (web/posts/view.js, icon). Nothing else may come from elsewhere.
const PICTURES = 'https://content.warframe.com/PublicExport/Lotus/';
export const isPostsHost = (env: Env, url: URL) => !!env.POSTS_ORIGIN && url.host === new URL(env.POSTS_ORIGIN).host;

export async function postsSite(env: Env, req: Request, url: URL, ctx: ExecutionContext, now: number): Promise<Response> {
  let res: Response;
  try { res = await answer(env, req, url, ctx, now); } catch (e) { res = errorResponse(e); }
  if (res.status === 101) return res;
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(pageHeaders(env.POSTS_ORIGIN, { pictures: PICTURES }))) out.headers.set(k, v);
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
  if (step === 'join') return join(c);
  if (step === 'enter') return enter(c);
  const me = await whoReads(c);
  if (step === 'signout') { await endBrowsers(env, me.fp, [me.id]); return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) }); }
  if (step === 'me') return json({ id: me.id, fp: me.fp, box: me.box, now, public: publicOpen(env) }, 200, { 'set-cookie': again(c) });
  if (step === 'feeds') return json({ feeds: await postsFeeds(c, me.fp, me.parts, c.json().have) });
  if (step === 'more') return json(await feedAfter(c, me.fp, me.parts, c.json().of, c.json().after));
  if (step === 'blob') return feedBlob(c, me.fp, me.parts, c.json().of, c.json().hash);
  if (step === 'hide' || step === 'report' || step === 'public') {
    if (!publicOpen(env)) fail(403, 'closed', 'Public posts are not open.');
    const key = await getKey(env, me.fp);
    if (!key || standingOf(key, now) === 'banned') fail(403, 'banned', 'Public posts are closed to this identity: it is banned. The reasons are in Pantheon, on the You tab.');
    if (step === 'public') return json(await readPublic(c, me.fp));
    if (step === 'hide') return hidePublic(c, me.fp);
    const { post: id, reason, note } = c.json(), post = await publicPost(env, id, now);
    if (!post) fail(404, 'not_found', 'That post is gone.');
    return fileReport(c, me, { target: post!.fp, reason, note: 'About a public post. ' + (typeof note === 'string' ? note : '') }, post!);
  }
  if (live) {
    if (req.headers.get('upgrade') !== 'websocket') fail(426, 'upgrade', 'This is a WebSocket.');
    return hubFor(env, me.fp).fetch(new Request('https://hub/live', { headers: { upgrade: 'websocket', 'x-pnth-fp': me.fp, 'x-pnth-browser': me.id } }));
  }
  return fail(404, 'not_found', 'No such step.');
}
