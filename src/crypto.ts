// The few WebCrypto calls the relay makes: SHA-256, Ed25519 verify, and signing log heads with the log key.
import { b64u, fromB64u, hex } from './bytes';

export async function sha256(data: Uint8Array | string): Promise<Uint8Array> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}
export const sha256Hex = async (data: Uint8Array | string): Promise<string> => hex(await sha256(data));

const pubCache = new Map<string, CryptoKey>();
async function edPub(pubB64u: string): Promise<CryptoKey | null> {
  const hit = pubCache.get(pubB64u);
  if (hit) return hit;
  const raw = fromB64u(pubB64u);
  if (!raw || raw.length !== 32) return null;
  try {
    const k = await crypto.subtle.importKey('raw', raw, { name: 'Ed25519' }, false, ['verify']);
    if (pubCache.size > 2000) pubCache.clear();
    pubCache.set(pubB64u, k);
    return k;
  } catch { return null; }
}
export async function edVerify(pubB64u: string, data: Uint8Array, sigB64u: string): Promise<boolean> {
  const key = await edPub(pubB64u);
  const sig = fromB64u(sigB64u);
  if (!key || !sig || sig.length !== 64) return false;
  try { return await crypto.subtle.verify({ name: 'Ed25519' }, key, sig, data); } catch { return false; }
}

// The log key: an Ed25519 private key in PKCS#8 (base64url), from the LOG_KEY secret. Its public half is worked
// out from the key itself (through JWK), so only the secret is ever set.
let logKey: { secret: string, priv: CryptoKey, pub: string } | null = null;
export async function loadLogKey(secret: string | undefined): Promise<{ priv: CryptoKey, pub: string } | null> {
  if (!secret) return null;
  if (logKey && logKey.secret === secret) return logKey;
  const der = fromB64u(secret);
  if (!der) return null;
  try {
    const ext = await crypto.subtle.importKey('pkcs8', der, { name: 'Ed25519' }, true, ['sign']);
    const jwk = await crypto.subtle.exportKey('jwk', ext) as JsonWebKey;
    const priv = await crypto.subtle.importKey('pkcs8', der, { name: 'Ed25519' }, false, ['sign']);
    logKey = { secret, priv, pub: jwk.x! };
    return logKey;
  } catch { return null; }
}
export async function edSign(priv: CryptoKey, data: Uint8Array): Promise<string> {
  return b64u(new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, priv, data)));
}
