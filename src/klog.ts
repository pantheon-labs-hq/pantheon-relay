// The transparency log: an append-only hash chain of every key card, device list and name change, holding only
// hashes (of the fingerprint, of the card or list, of the normalised name). The relay signs its head with the log
// key every 10 minutes; anyone can check that new heads extend old ones.
//   entry hash = SHA-256("PNLOG1" + LP(n) + LP(prev hash) + LP(kind) + LP(entry JSON) + LP(rt))
//   head signature over "PNHEAD1" + LP(n) + LP(hash) + LP(rt), by the log key (its public half is in /v1/info)
import type { Env } from './env';
import { concat, fromHex, lp, num, utf8 } from './bytes';
import { edSign, loadLogKey, sha256Hex } from './crypto';

export type LogKind = 'card' | 'dlist' | 'name' | 'unname' | 'forget';
const ZERO = '0'.repeat(64);

export async function entryHash(n: number, prev: string, kind: string, entry: string, rt: number): Promise<string> {
  return sha256Hex(concat(utf8('PNLOG1'), lp(num(n)), lp(fromHex(prev)!), lp(utf8(kind)), lp(utf8(entry)), lp(num(rt))));
}
export function headBytes(n: number, hash: string, rt: number): Uint8Array {
  return concat(utf8('PNHEAD1'), lp(num(n)), lp(fromHex(hash)!), lp(num(rt)));
}

// fp: the identity (hex); item: the hash (hex) of what changed (card, list or normalised name).
export async function appendLog(env: Env, kind: LogKind, fp: string, item: string, rt: number): Promise<number> {
  const entry = JSON.stringify({ f: await sha256Hex(fromHex(fp)!), h: item });
  // Another change logged between the read and the write takes the number: read again, up to 20 times.
  for (let tries = 0; tries < 20; tries++) {
    const last = await env.DB.prepare('SELECT n, hash FROM klog ORDER BY n DESC LIMIT 1').first<{ n: number, hash: string }>();
    const n = (last?.n || 0) + 1, prev = last?.hash || ZERO;
    const hash = await entryHash(n, prev, kind, entry, rt);
    const r = await env.DB.prepare('INSERT OR IGNORE INTO klog (n, prev, kind, entry, rt, hash) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(n, prev, kind, entry, rt, hash).run();
    if (r.meta.changes) return n;
  }
  throw new Error('the log could not be appended to');
}

// Signs the newest position when it has moved since the last head. Returns the head, or null (nothing new, no key).
export async function signHead(env: Env, now: number): Promise<{ n: number, hash: string, sig: string, rt: number } | null> {
  const key = await loadLogKey(env.LOG_KEY);
  if (!key) return null;
  const last = await env.DB.prepare('SELECT n, hash FROM klog ORDER BY n DESC LIMIT 1').first<{ n: number, hash: string }>();
  if (!last) return null;
  const head = await env.DB.prepare('SELECT n FROM heads ORDER BY n DESC LIMIT 1').first<{ n: number }>();
  if (head && head.n >= last.n) return null;
  const sig = await edSign(key.priv, headBytes(last.n, last.hash, now));
  await env.DB.prepare('INSERT OR IGNORE INTO heads (n, hash, sig, rt) VALUES (?, ?, ?, ?)').bind(last.n, last.hash, sig, now).run();
  return { n: last.n, hash: last.hash, sig, rt: now };
}
