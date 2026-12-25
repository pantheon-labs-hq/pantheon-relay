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

// The network an address is in: the first v4 bits of an IPv4 address (in whole parts: 24 or 32), the first v6 bits of an
// IPv6 one (in whole groups: 48 or 64), with "::" written out first. An IPv4 address inside IPv6 (::ffff:1.2.3.4) counts
// as IPv4. Text that is no address comes back as it is.
export function ipNet(ip: string, v4: number, v6: number): string {
  const inner = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (inner) ip = inner[1];
  if (!ip.includes(':')) return ip.split('.').slice(0, v4 / 8).join('.');
  const [head, tail] = ip.split('::');
  const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const all = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return all.slice(0, v6 / 16).map(g => (parseInt(g, 16) || 0).toString(16)).join(':');
}
// The salt for hashing addresses. Without the IP_SALT secret a random one is made for as long as this Worker instance
// lives: the limits then count less strictly, but a hash can never be undone with a salt that is in public code.
let madeSalt = '';
export function ipSalt(env: { IP_SALT?: string }): string {
  return env.IP_SALT || (madeSalt ||= hex(crypto.getRandomValues(new Uint8Array(32))));
}
