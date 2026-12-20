// Made-up players for the tests: keys made here, cards and device lists signed exactly as Pantheon signs them.
import { env } from 'cloudflare:workers';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { b64u, fromB64u, hex, randomBytes } from '../src/bytes';
import { sha256 } from '../src/crypto';
import { cardBytes, deviceListBytes, type Card, type DeviceList, type Envelope } from '../src/format';
import { authBytes } from '../src/auth';
import { route } from '../src/router';
import type { Env } from '../src/env';

export const E = env as unknown as Env & { TEST_ADMIN_PKCS8: string };
export const HOST = 'relay.test';
export const T0 = Date.UTC(2026, 11, 20, 12, 0, 0);   // a fixed "now" for the tests
export const H = 3600 * 1000, DAYMS = 24 * H;

export interface Key { priv: CryptoKey, pub: string }
export async function edKey(): Promise<Key> {
  const k = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']) as CryptoKeyPair;
  return { priv: k.privateKey, pub: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey) as ArrayBuffer)) };
}
export const sign = async (k: Key, data: Uint8Array) => b64u(new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, k.priv, data)));

export interface Player { name: string, rec: Key, devs: Key[], box: string, fp: string, dl: DeviceList, card: Card, token?: string, ip: string }

export async function signList(rec: Key | null, list: Omit<DeviceList, 'sig'>, by?: Key): Promise<DeviceList> {
  const dl = { ...list, sig: '' } as DeviceList;
  if (by) dl.by = by.pub;
  dl.sig = await sign(by || rec!, deviceListBytes(dl));
  return dl;
}
export async function signCard(p: Pick<Player, 'rec' | 'box' | 'name'>, dl: DeviceList, dev: Key, seq: number, now = T0): Promise<Card> {
  const card = { p: 'PNKC1', id: p.rec.pub, dl, dev: dev.pub, box: p.box, boxSince: now, seq, name: p.name, routes: [], made: now, sig: '' } as Card;
  card.sig = await sign(dev, cardBytes(card, await sha256(deviceListBytes(dl))));
  return card;
}
export async function player(name: string, now = T0): Promise<Player> {
  const rec = await edKey(), dev = await edKey();
  const dl = await signList(rec, { p: 'PNDL1', id: rec.pub, seq: 1, made: now, devs: [{ k: dev.pub, label: 'Desk', since: now }] });
  const box = b64u(randomBytes(32));
  const card = await signCard({ rec, box, name }, dl, dev, 1, now);
  const ip = '198.51.' + randomBytes(1)[0] + '.' + randomBytes(1)[0];
  return { name, rec, devs: [dev], box, fp: hex(await sha256(fromB64u(rec.pub)!)), dl, card, ip };
}

// ---- calling the relay ----
export interface CallOpts { body?: unknown, now?: number, dev?: Key | 'none', token?: string | null, headers?: Record<string, string>, host?: string, authNow?: number, as?: Player }
export async function call(method: string, path: string, o: CallOpts = {}): Promise<Response> {
  const now = o.now ?? T0;
  const bodyText = o.body === undefined ? '' : typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
  const headers: Record<string, string> = { 'content-type': 'application/json', 'cf-connecting-ip': o.as?.ip || '203.0.113.7', ...(o.headers || {}) };
  if (o.as && o.dev !== 'none' && !o.token) {
    const dev = (o.dev as Key) || o.as.devs[0];
    headers['x-pnth-auth'] = await authHeader(o.as.fp, dev, method, path, bodyText, o.authNow ?? now, o.host || HOST);
  }
  const token = o.token === undefined ? o.as?.token : o.token;
  if (token) headers.authorization = 'Bearer ' + token;
  const req = new Request('https://' + HOST + path, { method, headers, body: method === 'GET' ? undefined : bodyText });
  const ctx = createExecutionContext();
  const res = await route(E, req, ctx, now);
  await waitOnExecutionContext(ctx);
  return res;
}
export async function authHeader(fpHex: string, dev: Key, method: string, path: string, body: string, ms: number, host = HOST) {
  const nonce = randomBytes(16), fp = Uint8Array.from(fpHex.match(/../g)!.map(x => parseInt(x, 16)));
  const bytes = await authBytes('PNAUTH1', method, path, ms, nonce, new TextEncoder().encode(body), host, [fp, fromB64u(dev.pub)!]);
  return ['1', b64u(fp), dev.pub, String(ms), b64u(nonce), await sign(dev, bytes)].join('.');
}
export async function adminHeader(method: string, path: string, body: string, ms = T0, key?: Key) {
  const k = key || await adminKey();
  const nonce = randomBytes(16);
  const bytes = await authBytes('PNADM1', method, path, ms, nonce, new TextEncoder().encode(body), HOST, [fromB64u(k.pub)!]);
  return ['1', k.pub, String(ms), b64u(nonce), await sign(k, bytes)].join('.');
}
export async function adminKey(): Promise<Key> {
  const priv = await crypto.subtle.importKey('pkcs8', fromB64u(E.TEST_ADMIN_PKCS8)!, { name: 'Ed25519' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', priv) as JsonWebKey;
  return { priv, pub: jwk.x! };
}
export async function admin(action: string, body: unknown, now = T0, key?: Key) {
  const text = JSON.stringify(body), path = '/v1/admin/' + action;
  return call('POST', path, { body: text, now, headers: { 'x-pnth-admin': await adminHeader('POST', path, text, now, key) } });
}

export async function register(p: Player, now = T0) {
  const r = await call('POST', '/v1/card', { as: p, body: { card: p.card }, now });
  if (r.status !== 201 && r.status !== 200) throw new Error('register failed: ' + r.status + ' ' + await r.text());
  return r;
}
export async function signIn(p: Player, now = T0, dev?: Key) {
  const r = await call('POST', '/v1/session', { as: p, dev, body: {}, now, token: null });
  const o = await r.json() as { token: string };
  if (r.status !== 200) throw new Error('session failed: ' + r.status + ' ' + JSON.stringify(o));
  p.token = o.token;
  return o.token;
}
export async function ready(name: string, now = T0) { const p = await player(name, now); await register(p, now); await signIn(p, now); return p; }

// ---- made-up envelopes (random bytes of the right sizes: the relay never looks inside) ----
const r64 = (n: number) => b64u(randomBytes(n));
export function sealTo(from: Player, toBox: string, body = 512, now = T0): Envelope {
  return { p: 'PNV1', id: r64(16), from: from.rec.pub, dev: '', cls: 'seal', to: toBox, fbox: from.box, eph: r64(32), ep: 0, sk: '', slot: '', prev: '',
    t: now, exp: 0, z: '', iv: r64(12), bh: '', ct: r64(body + 16), sig: '' };
}
export function scopeEnv(from: Player, scope: string, slot = '', body = 512, now = T0): Envelope {
  return { p: 'PNV1', id: r64(16), from: from.rec.pub, dev: '', cls: 'scope', to: scope, fbox: '', eph: '', ep: 1, sk: r64(8), slot, prev: '',
    t: now, exp: 0, z: '', iv: r64(12), bh: '', ct: r64(body + 16), sig: r64(64) };
}
export const newId = () => r64(16);
export async function j<T = Record<string, unknown>>(r: Response): Promise<T> { return await r.json() as T; }
