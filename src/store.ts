// Shared pieces over D1 and R2: a key's row, its standing, notices from the relay, envelope bodies.
import type { Env } from './env';
import { DAY } from './env';
import { b64u, randomBytes } from './bytes';
import { notifyAll } from './hub';

export interface KeyRow {
  fp: string, code_prefix: string, rec_pub: string, box_pub: string | null, card: string | null, seq: number, devlist: string,
  dl_seq: number, made: number, seen: number | null, state: string, moved_to: string | null, standing: string,
  standing_until: number | null, cool_until: number | null, listed: number, req_policy: string, log_n: number | null
}
export const getKey = (env: Env, fp: string) => env.DB.prepare('SELECT * FROM keys WHERE fp = ?').bind(fp).first<KeyRow>();

// good | warned | limited | banned, with a lapsed one read as good.
export function standingOf(k: Pick<KeyRow, 'standing' | 'standing_until' | 'state'>, now: number): string {
  if (k.state === 'banned' && (!k.standing_until || k.standing_until > now)) return 'banned';
  if (k.standing !== 'good' && k.standing !== 'banned' && (!k.standing_until || k.standing_until > now)) return k.standing;
  return 'good';
}
// The standing a key's kept moderation actions give now (newest first; an unban ends what came before), for a key
// made again after "forget": forgetting deletes the key's row, not its actions, so it must not lift a ban or limit.
export async function standingFromActions(env: Env, fp: string, now: number): Promise<{ state: string, standing: string, until: number | null }> {
  const rows = (await env.DB.prepare('SELECT what, until FROM actions WHERE fp = ? ORDER BY since DESC, id DESC LIMIT 50').bind(fp).all<{ what: string, until: number | null }>()).results;
  for (const a of rows) {
    if (a.what === 'unban') break;
    if (a.until !== null && a.until <= now) continue;
    if (a.what === 'ban') return { state: 'banned', standing: 'banned', until: a.until };
    if (a.what === 'limit') return { state: 'ok', standing: 'limited', until: a.until };
    if (a.what === 'warn') return { state: 'ok', standing: 'warned', until: a.until };
  }
  return { state: 'ok', standing: 'good', until: null };
}
export const isNewKey = (k: KeyRow, now: number, days: number) => now - k.made < days * DAY;
export const coolingOff = (k: KeyRow, now: number) => !!k.cool_until && k.cool_until > now;

export const INLINE_MAX = 4096;
export const MAIL_MS = 30 * DAY;
export const FEED_MS = 180 * DAY;
export const r2Key = (hash: string) => 'b/' + hash.slice(0, 2) + '/' + hash;

// An envelope's canonical JSON kept inline (4 KB or less) or in R2 under its hash.
export async function putBody(env: Env, text: string, hash: string): Promise<{ body: string | null, r2: string | null }> {
  if (text.length <= INLINE_MAX) return { body: text, r2: null };
  const key = r2Key(hash);
  await env.BLOBS.put(key, text, { httpMetadata: { contentType: 'application/json' }, sha256: hash });
  return { body: null, r2: key };
}

// A notice from the relay itself into a player's mailbox (device.notice, mod.notice). Plain JSON, not an envelope:
// the relay has nothing to hide from the player it writes to.
export async function sysMail(env: Env, fp: string, kind: string, data: Record<string, unknown>, now: number): Promise<void> {
  const id = b64u(randomBytes(16));
  const body = JSON.stringify({ k: kind, d: data, rt: now });
  await env.DB.prepare('INSERT INTO mail (to_fp, id, from_fp, rt, exp, size, body, r2, hash, is_req, filtered, sys) VALUES (?, ?, NULL, ?, ?, ?, ?, NULL, NULL, 0, 0, 1)')
    .bind(fp, id, now, now + MAIL_MS, body.length, body).run();
  await notifyAll(env, [{ fp, note: { t: 'notice' } }]);
}

// Cursor "rt.id" for lists ordered by (rt, id).
export function readCursor(after: string | null): { rt: number, id: string } {
  if (!after) return { rt: -1, id: '' };
  const m = /^(\d{1,16})\.([A-Za-z0-9_-]{0,32})$/.exec(after);
  return m ? { rt: Number(m[1]), id: m[2] } : { rt: -1, id: '' };
}
export const PAGE = 50;
