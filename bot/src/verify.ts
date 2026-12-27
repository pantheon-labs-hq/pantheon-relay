// Checks that a request really comes from Discord: an Ed25519 signature over the timestamp and the raw body.
// Discord itself tests this with false signatures and removes the address when one is let through.
import { MINUTE } from './env';

function fromHex(s: string, bytes: number): Uint8Array | null {
  if (s.length !== bytes * 2 || !/^[0-9a-f]+$/i.test(s)) return null;
  return Uint8Array.from(s.match(/../g)!, (b) => parseInt(b, 16));
}
/** The body as text, read piece by piece; undefined, and no more is read, once it passes the most it may have. */
export async function readText(req: Request, most: number): Promise<string | undefined> {
  if (!req.body) return '';
  const reader = req.body.getReader(), decoder = new TextDecoder();
  let text = '';
  for (let size = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > most) { await reader.cancel().catch(() => undefined); return undefined; }
    text += decoder.decode(value, { stream: true });
  }
}
export const LARGEST = 100_000;   // Discord's own requests are a few KB
/** The cheap checks, from the headers alone. */
export function looksSigned(req: Request, now: number): boolean {
  const time = req.headers.get('X-Signature-Timestamp') ?? '';
  return /^[0-9a-f]{128}$/i.test(req.headers.get('X-Signature-Ed25519') ?? '') && /^\d{1,12}$/.test(time)
    // An old request with a good signature is a repeat: a command must not run twice.
    && Math.abs(now - Number(time) * 1000) <= 5 * MINUTE && Number(req.headers.get('Content-Length') ?? 0) <= LARGEST;
}
export async function fromDiscord(publicKey: string, req: Request, body: string, now: number): Promise<boolean> {
  const key = fromHex(publicKey, 32);
  const sig = fromHex(req.headers.get('X-Signature-Ed25519') ?? '', 64);
  const time = req.headers.get('X-Signature-Timestamp') ?? '';
  if (!key || !sig || body.length > LARGEST || !looksSigned(req, now)) return false;
  try {
    const k = await crypto.subtle.importKey('raw', key, { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, k, sig, new TextEncoder().encode(time + body));
  } catch { return false; }
}
