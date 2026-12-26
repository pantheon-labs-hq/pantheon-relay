// Passkeys (WebAuthn) for the moderation page: checking what a browser answers when a passkey is made and when it is
// used. The private key stays in the moderator's device (Windows Hello, a phone, a security key); the relay holds only
// the public half. A passkey answers only for the page's own address, so a look-alike page gets nothing it could use.
// No attestation is asked for: which make of device it is doesn't matter here.
import { b64u, concat, fromB64u, isB64u, utf8 } from '../bytes';
import { sha256 } from '../crypto';
import { fail } from '../http';

export interface Passkey { id: string, alg: number, pub: string, count: number }
export const ALGS = [-7, -257, -8];
const PRESENT = 1, VERIFIED = 4, ATTESTED = 64;
const bad = (): never => fail(400, 'passkey', 'The passkey\'s answer does not check. Try again.');
const bytesOf = (v: unknown, max: number): Uint8Array => (typeof v === 'string' && v.length <= max && isB64u(v) ? fromB64u(v)! : bad());

// The page a passkey belongs to: its origin, and the host name passkeys are made for.
export interface Site { origin: string, rp: string }
export const siteOf = (origin: string): Site => ({ origin, rp: new URL(origin).hostname });

async function clientData(site: Site, raw: Uint8Array, type: string): Promise<string> {
  let o: { type?: unknown, challenge?: unknown, origin?: unknown, crossOrigin?: unknown } = {};
  try { o = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) || {}; } catch { bad(); }
  if (o.type !== type || o.origin !== site.origin || o.crossOrigin === true || typeof o.challenge !== 'string') bad();
  return o.challenge as string;
}
// The authenticator's own data: made for this page, with the person there and checked (PIN, face or finger).
async function authData(site: Site, d: Uint8Array): Promise<{ flags: number, count: number }> {
  if (d.length < 37 || b64u(d.slice(0, 32)) !== b64u(await sha256(site.rp))) bad();
  const flags = d[32];
  if (!(flags & PRESENT) || !(flags & VERIFIED)) fail(400, 'passkey', 'The device did not check that it is you (PIN, face or fingerprint). Use one that does.');
  return { flags, count: new DataView(d.buffer, d.byteOffset, d.byteLength).getUint32(33) };
}

const params = (alg: number) => (alg === -7 ? { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' } : alg === -257 ? { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } : { name: 'Ed25519' });
const load = (alg: number, spki: Uint8Array) => crypto.subtle.importKey('spki', spki, params(alg), false, ['verify']);

// An ECDSA signature as passkeys send it (DER: two whole numbers) in the form WebCrypto takes (two times 32 bytes).
export function fromDer(sig: Uint8Array): Uint8Array | null {
  const out = new Uint8Array(64);
  if (sig[0] !== 0x30 || sig[1] !== sig.length - 2) return null;
  let at = 2;
  for (let i = 0; i < 2; i++) {
    const n = sig[at + 1];
    if (sig[at] !== 2 || !n || at + 2 + n > sig.length) return null;
    let v = sig.slice(at + 2, at + 2 + n);
    while (v.length > 1 && v[0] === 0) v = v.slice(1);
    if (v.length > 32) return null;
    out.set(v, 32 * (i + 1) - v.length);
    at += 2 + n;
  }
  return at === sig.length ? out : null;
}

// A new passkey, as navigator.credentials.create answered. o: { id, alg, pub (SPKI), auth, client }, all b64u but alg.
export async function readNew(site: Site, o: Record<string, unknown>, challenge: string): Promise<Passkey> {
  const id = bytesOf(o.id, 1400), pub = bytesOf(o.pub, 2000), auth = bytesOf(o.auth, 8000);
  if (await clientData(site, bytesOf(o.client, 4000), 'webauthn.create') !== challenge) bad();
  const { flags, count } = await authData(site, auth);
  // The id inside the authenticator's data (after 16 bytes naming the device's make) is the one sent beside it.
  if (!(flags & ATTESTED) || auth.length < 55 || ((auth[53] << 8) | auth[54]) !== id.length || b64u(auth.slice(55, 55 + id.length)) !== o.id) bad();
  if (typeof o.alg !== 'number' || !ALGS.includes(o.alg)) fail(400, 'passkey', 'This device makes a kind of passkey the relay does not take.');
  try { await load(o.alg as number, pub); } catch { bad(); }
  return { id: o.id as string, alg: o.alg as number, pub: o.pub as string, count };
}

export interface Answer { id: string, auth: Uint8Array, client: Uint8Array, sig: Uint8Array, challenge: string }
// What navigator.credentials.get answered: { id, auth, client, sig }. Read here; checked by checkAnswer.
export async function readAnswer(site: Site, o: Record<string, unknown>): Promise<Answer> {
  const client = bytesOf(o.client, 4000);
  bytesOf(o.id, 1400);
  return { id: o.id as string, auth: bytesOf(o.auth, 4000), client, sig: bytesOf(o.sig, 1400), challenge: await clientData(site, client, 'webauthn.get') };
}
// Whether this passkey made the answer; its new count. The caller checks the challenge.
export async function checkAnswer(site: Site, k: Passkey, a: Answer): Promise<number> {
  const { count } = await authData(site, a.auth);
  const sig = k.alg === -7 ? fromDer(a.sig) : a.sig;
  if (!sig || !(await crypto.subtle.verify(params(k.alg), await load(k.alg, fromB64u(k.pub)!), sig, concat(a.auth, await sha256(a.client))))) bad();
  // A device that counts its uses never goes back: a lower count is a copy of the key.
  if ((count || k.count) && count <= k.count) fail(400, 'passkey_copy', 'This passkey may have been copied. Take it off the list, and add the device again.');
  return count;
}
export const challengeOf = async (text: string) => b64u(await sha256(utf8(text)));
