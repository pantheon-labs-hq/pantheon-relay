// The only code of the website that runs for a visit, and only for a clip (run_worker_first in wrangler.jsonc). Cloudflare
// hands out files whole, whatever part a player asks for. Discord and Safari ask for parts, and don't play a clip without them.
// Every other address is answered from the files directly, without this.

/** The part a Range header asks for as [first, last]; null for one that can't be met, undefined for "send it all". */
export function part(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return undefined;   // none, several parts at once, or not understood: the whole file is a right answer
  const first = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const last = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (m[1] && m[2] && Number(m[2]) < first) return undefined;
  return first >= size || (!m[1] && Number(m[2]) === 0) ? null : [first, last];
}

export default {
  async fetch(request, env) {
    const asked = new Headers(request.headers);
    const range = asked.get('Range'), same = asked.get('If-Range');
    asked.delete('Range'); asked.delete('If-Range');
    const file = await env.ASSETS.fetch(new Request(request, { headers: asked }));
    if (file.status !== 200 || (request.method !== 'GET' && request.method !== 'HEAD')) return file;
    const headers = new Headers(file.headers);
    headers.set('Accept-Ranges', 'bytes');
    if (request.method === 'HEAD' || !range || (same && same !== headers.get('ETag'))) return new Response(file.body, { status: 200, headers });
    const all = await file.arrayBuffer();   // a clip is under 8 MB (README)
    const want = part(range, all.byteLength);
    if (want === undefined) return new Response(all, { status: 200, headers });
    if (want === null) { headers.set('Content-Range', `bytes */${all.byteLength}`); return new Response(null, { status: 416, headers }); }
    headers.set('Content-Range', `bytes ${want[0]}-${want[1]}/${all.byteLength}`);
    headers.set('Content-Length', String(want[1] - want[0] + 1));
    return new Response(all.slice(want[0], want[1] + 1), { status: 206, headers });
  }
};
