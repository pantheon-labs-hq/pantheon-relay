// The one GitHub workflow that reads players' map tiles (.github/workflows/tiles.yml of the public Pantheon repository) shows
// the identity token GitHub gives each of its runs. So there is no password or key for it anywhere: GitHub signs which
// repository, workflow file and branch a run is of, and this checks that signature and each of those.
// What it refuses: any other repository, workflow, branch or audience; a token out of its time; any signature but RS256 by
// one of GitHub's own published keys. With TILES_READER empty it refuses everything.
// What it asks where: GitHub's public keys, from GitHub's address below and nowhere the token names, kept for an hour.
import { fromB64u } from './bytes';
import type { Env } from './env';
import { fail } from './http';

const ISSUER = 'https://token.actions.githubusercontent.com', AUDIENCE = 'pantheon-relay-tiles', SKEW_S = 60, KEEP_MS = 3600 * 1000, AGAIN_MS = 60 * 1000;
type Jwk = JsonWebKey & { kid?: string };
let keys: { at: number, list: Jwk[] } = { at: 0, list: [] };
export function setGithubKeys(list: Jwk[], at: number) { keys = { at, list }; }   // (the tests' own; {} again to forget them)

async function keyOf(kid: string, now: number): Promise<Jwk | undefined> {
  const have = keys.list.find(k => k.kid === kid), age = Math.abs(now - keys.at);
  // A key not seen before may be a new one of GitHub's: asked for again, once a minute at most.
  if (have ? age < KEEP_MS : age < AGAIN_MS) return have;
  const r = await fetch(ISSUER + '/.well-known/jwks', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) }).catch(() => null);
  const o = r?.ok ? await r.json<{ keys?: Jwk[] }>().catch(() => null) : null;
  if (!o || !Array.isArray(o.keys)) { if (have) return have; fail(503, 'unavailable', 'The relay cannot check this request right now.'); }
  keys = { at: now, list: o!.keys! };
  return keys.list.find(k => k.kid === kid);
}

const part = (s: string): Record<string, unknown> | null => {
  try { const o = JSON.parse(new TextDecoder().decode(fromB64u(s) || undefined)); return o && typeof o === 'object' ? o : null; } catch { return null; }
};

// TILES_READER: "<repository id> <owner>/<repository>/<workflow file>@<ref>". The id stays a repository's own when its name
// is given up and taken by someone else.
export async function tilesReader(env: Env, req: Request, now: number): Promise<void> {
  const [id, workflow] = (env.TILES_READER || '').split(' ');
  const no = (): never => fail(401, 'auth', 'Only the workflow that makes the common map tiles can read this.');
  const m = /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(req.headers.get('authorization') || '');
  if (!id || !workflow || !m || m[0].length > 8192) no();
  const head = part(m![1]), c = part(m![2]), sig = fromB64u(m![3]);
  if (!head || !c || !sig || head.alg !== 'RS256' || typeof head.kid !== 'string') no();
  // What the token says of itself first: a wrong one costs no look at GitHub's keys.
  const s = now / 1000;
  if (c!.iss !== ISSUER || c!.aud !== AUDIENCE || c!.repository_id !== id || c!.workflow_ref !== workflow || c!.ref !== workflow.split('@')[1]) no();
  if (typeof c!.exp !== 'number' || typeof c!.iat !== 'number' || c!.exp < s - SKEW_S || c!.iat > s + SKEW_S) no();
  if (c!.nbf !== undefined && !(typeof c!.nbf === 'number' && c!.nbf <= s + SKEW_S)) no();
  const jwk = await keyOf(head!.kid as string, now);
  if (!jwk || jwk.kty !== 'RSA' || !jwk.n || !jwk.e) no();
  const alg = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk!.n, e: jwk!.e }, alg, false, ['verify']);
  if (!(await crypto.subtle.verify(alg, key, sig!, new TextEncoder().encode(m![1] + '.' + m![2])))) no();
}
