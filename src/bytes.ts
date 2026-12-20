// Bytes, base64url, hex, Crockford base32 and the length-prefixed layout Pantheon signs (LP).
// The same rules as Pantheon's engine (app/js/engine/social-codes.js and social-envelope.js), so a signature made
// there checks here.

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CHECK = B32 + '*~$=U';
const enc = new TextEncoder();

export const utf8 = (s: string): Uint8Array => enc.encode(s);

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const u32 = (n: number) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
export const lp = (b: Uint8Array): Uint8Array => concat(u32(b.length), b);
export const num = (n: number): Uint8Array => utf8(String(Math.trunc(Number(n) || 0)));

export function b64u(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '') + (i + 2 < bytes.length ? B64[n & 63] : '');
  }
  return out;
}

// Strict base64url (no padding, canonical trailing bits) without decoding it: fast for large ciphertexts.
export function isB64u(text: unknown, bytes?: number): text is string {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return false;
  const r = text.length % 4;
  if (r) {
    const last = B64.indexOf(text[text.length - 1]);
    if (last & (r === 2 ? 15 : 3)) return false;
  }
  return bytes === undefined || b64uLen(text) === bytes;
}
export const b64uLen = (text: string): number => Math.floor(text.length * 3 / 4);

export function fromB64u(text: string): Uint8Array | null {
  if (!isB64u(text)) return null;
  const out = new Uint8Array(b64uLen(text));
  let bits = 0, acc = 0, j = 0;
  for (let i = 0; i < text.length; i++) {
    acc = ((acc << 6) | B64.indexOf(text[i])) & 0xffffff; bits += 6;
    if (bits >= 8) { bits -= 8; out[j++] = (acc >> bits) & 255; }
  }
  return out;
}

export const hex = (b: Uint8Array): string => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
export function fromHex(h: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})*$/.test(h)) return null;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

// The first nChars * 5 bits of bytes as Crockford base32.
export function crockford(bytes: Uint8Array, nChars: number): string {
  let out = '';
  for (let c = 0; c < nChars; c++) {
    let v = 0;
    for (let k = 0; k < 5; k++) { const bit = c * 5 + k, byte = bytes[bit >> 3] || 0; v = (v << 1) | ((byte >> (7 - (bit & 7))) & 1); }
    out += B32[v];
  }
  return out;
}
export function checkSymbol(text: string): string {
  let r = 0;
  for (const ch of text) { const v = B32.indexOf(ch); if (v < 0) return ''; r = (r * 32 + v) % 37; }
  return CHECK[r];
}
// A typed friend code read the way Pantheon reads it: the 15 code characters, or null.
// Accepts "PNTH-XXXX-XXXX-XXXX-XXXX" (with its check character) or the 15 characters alone.
export function readCode(text: string): string | null {
  let t = text.toUpperCase().replace(/[\s\-.]+/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (t.startsWith('PNTH')) t = t.slice(4);
  if (t.length === 16) {
    const body = t.slice(0, 15), check = t[15];
    if (!/^[0-9A-HJKMNP-TV-Z]{15}$/.test(body) || checkSymbol(body) !== check) return null;
    return body;
  }
  return /^[0-9A-HJKMNP-TV-Z]{15}$/.test(t) ? t : null;
}
export const codePrefix = (fp: Uint8Array): string => crockford(fp, 15);
export const friendCode = (fp: Uint8Array): string => {
  const body = crockford(fp, 15);
  return 'PNTH-' + (body + checkSymbol(body)).match(/.{1,4}/g)!.join('-');
};

export function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}
