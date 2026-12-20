import { hex } from './bytes';
const keys = new Map<string, CryptoKey>();
export async function hmacHex(secret: string, text: string): Promise<string> {
  let k = keys.get(secret);
  if (!k) {
    k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    keys.set(secret, k);
  }
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(text))));
}
