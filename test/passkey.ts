// A made-up device with a passkey, for the tests: it answers as a browser would (WebAuthn), with a real key.
import { b64u, concat, randomBytes, utf8 } from '../src/bytes';
import { sha256 } from '../src/crypto';

export interface Device { id: string, alg: number, pair: CryptoKeyPair, count: number, rp: string, origin: string }
const KIND: Record<number, { make: object, sign: object }> = {
  [-7]: { make: { name: 'ECDSA', namedCurve: 'P-256' }, sign: { name: 'ECDSA', hash: 'SHA-256' } },
  [-257]: { make: { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, sign: { name: 'RSASSA-PKCS1-v1_5' } },
  [-8]: { make: { name: 'Ed25519' }, sign: { name: 'Ed25519' } }
};
export async function device(alg = -7, origin = 'https://mod.test'): Promise<Device> {
  return { id: b64u(randomBytes(16)), alg, pair: await crypto.subtle.generateKey(KIND[alg].make as never, true, ['sign', 'verify']) as CryptoKeyPair, count: 0, rp: new URL(origin).hostname, origin };
}
const u32 = (n: number) => new Uint8Array([n >>> 24, n >>> 16, n >>> 8, n].map(x => x & 255));
const auth = async (d: Device, flags: number, more: Uint8Array = new Uint8Array(0)) => concat(await sha256(d.rp), new Uint8Array([flags]), u32(d.count), more);
const client = (d: Device, type: string, challenge: string, more = {}) => utf8(JSON.stringify({ type, challenge, origin: d.origin, crossOrigin: false, ...more }));
// The two numbers of an ECDSA signature as DER, as devices send them.
const toDer = (raw: Uint8Array) => {
  const one = (v: Uint8Array) => { let i = 0; while (i < v.length - 1 && !v[i]) i++; v = v.slice(i); return concat(new Uint8Array([2, v.length + (v[0] > 127 ? 1 : 0), ...(v[0] > 127 ? [0] : [])]), v); };
  const body = concat(one(raw.slice(0, 32)), one(raw.slice(32)));
  return concat(new Uint8Array([0x30, body.length]), body);
};
export async function make(d: Device, challenge: string, flags = 0x45, more = {}) {
  const id = Uint8Array.from(atob(d.id.replace(/-/g, '+').replace(/_/g, '/')), x => x.charCodeAt(0));
  const pub = new Uint8Array(await crypto.subtle.exportKey('spki', d.pair.publicKey) as ArrayBuffer);
  return { id: d.id, alg: d.alg, pub: b64u(pub), auth: b64u(await auth(d, flags, concat(new Uint8Array(16), new Uint8Array([0, id.length]), id))), client: b64u(client(d, 'webauthn.create', challenge, more)) };
}
export async function use(d: Device, challenge: string, flags = 5, more = {}) {
  d.count++;
  const a = await auth(d, flags), c = client(d, 'webauthn.get', challenge, more);
  const raw = new Uint8Array(await crypto.subtle.sign(KIND[d.alg].sign as never, d.pair.privateKey, concat(a, await sha256(c))));
  return { id: d.id, auth: b64u(a), client: b64u(c), sig: b64u(d.alg === -7 ? toDer(raw) : raw) };
}
