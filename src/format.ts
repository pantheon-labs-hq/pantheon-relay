// The formats the relay checks: device lists (PNDL1), key cards (PNKC1) and envelopes (PNV1), as Pantheon's
// engine makes them (app/js/engine/social-envelope.js). The relay never opens an envelope: it checks the outer
// fields' shape and sizes, and keeps the envelope as canonical JSON.
import { concat, isB64u, b64uLen, lp, num, utf8, fromB64u } from './bytes';
import { edVerify, sha256 } from './crypto';

type Obj = Record<string, unknown>;
const OBJ = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const INT = (v: unknown, min = 0): v is number => Number.isSafeInteger(v) && (v as number) >= min;
const STR = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const bytesOf = (s: string) => fromB64u(s) || new Uint8Array(0);

// ---- device lists ----
export interface Device { k: string, label: string, since: number }
export interface DeviceList { p: 'PNDL1', id: string, seq: number, made: number, devs: Device[], by?: string, sig: string }
export const MAX_DEVICES = 8;

export function checkDeviceList(dl: unknown): dl is DeviceList {
  if (!OBJ(dl) || dl.p !== 'PNDL1' || !isB64u(dl.id, 32) || !INT(dl.seq, 1) || !INT(dl.made) || !Array.isArray(dl.devs)
    || !dl.devs.length || dl.devs.length > MAX_DEVICES || !isB64u(dl.sig, 64)) return false;
  if (dl.by !== undefined && !isB64u(dl.by, 32)) return false;
  if (Object.keys(dl).some(k => !['p', 'id', 'seq', 'made', 'devs', 'by', 'sig'].includes(k))) return false;
  return dl.devs.every(d => OBJ(d) && isB64u(d.k, 32) && STR(d.label, 40) && INT(d.since) && Object.keys(d).every(k => ['k', 'label', 'since'].includes(k)))
    && new Set(dl.devs.map(d => (d as Device).k)).size === dl.devs.length;
}
// Step 1's layout. A list signed by a device (guided linking, step 2) adds LP(by) after it.
export function deviceListBytes(dl: DeviceList): Uint8Array {
  const base = concat(utf8('PNDL1'), lp(bytesOf(dl.id)), lp(num(dl.seq)), lp(num(dl.made)), lp(num(dl.devs.length)),
    ...dl.devs.map(d => concat(lp(bytesOf(d.k)), lp(utf8(d.label)), lp(num(d.since)))));
  return dl.by ? concat(base, lp(bytesOf(dl.by))) : base;
}
// The signature alone: by the recovery key (id), or by the device named in `by`. Whether `by` may sign this
// change is the caller's rule (it must be on the previous list, and the change must only add).
export async function verifyDeviceList(dl: DeviceList): Promise<boolean> {
  return edVerify(dl.by || dl.id, deviceListBytes(dl), dl.sig);
}

// ---- key cards ----
export interface Card { p: 'PNKC1', id: string, dl: DeviceList, dev: string, box: string, boxSince: number, seq: number,
  name: string, routes: unknown[], made: number, sig: string }
const CARD_FIELDS = ['p', 'id', 'dl', 'dev', 'box', 'boxSince', 'seq', 'name', 'routes', 'made', 'sig'];

export function checkCard(card: unknown): card is Card {
  if (!OBJ(card) || card.p !== 'PNKC1' || Object.keys(card).some(k => !CARD_FIELDS.includes(k))) return false;
  return isB64u(card.id, 32) && checkDeviceList(card.dl) && card.dl.id === card.id && isB64u(card.dev, 32) && isB64u(card.box, 32)
    && INT(card.boxSince) && INT(card.seq, 1) && STR(card.name, 40) && Array.isArray(card.routes) && card.routes.length <= 4
    && JSON.stringify(card.routes).length <= 600 && INT(card.made) && isB64u(card.sig, 64);
}
export function cardBytes(card: Card, dlHash: Uint8Array): Uint8Array {
  return concat(utf8('PNKC1'), lp(bytesOf(card.id)), lp(dlHash), lp(bytesOf(card.dev)), lp(bytesOf(card.box)), lp(num(card.boxSince)),
    lp(num(card.seq)), lp(utf8(card.name)), lp(utf8(JSON.stringify(card.routes))), lp(num(card.made)));
}
// The card's own signature (its device list is checked apart, against what the relay holds).
export async function verifyCardSig(card: Card): Promise<boolean> {
  if (!card.dl.devs.some(d => d.k === card.dev)) return false;
  return edVerify(card.dev, cardBytes(card, await sha256(deviceListBytes(card.dl))), card.sig);
}

// ---- envelopes ----
export const ENV_FIELDS = ['p', 'id', 'from', 'dev', 'cls', 'to', 'fbox', 'eph', 'ep', 'sk', 'slot', 'prev', 't', 'exp', 'z', 'iv', 'bh', 'ct', 'sig'] as const;
const NUMERIC = new Set(['ep', 't', 'exp']), TEXT = new Set(['p', 'cls', 'z']);
const STEPS = [512, 2048, 8192, 32768, 131072, 458752];
const SIZES: Record<string, Record<string, number>> = {
  seal: { dev: 0, to: 32, fbox: 32, eph: 32, sk: 0, iv: 12, bh: 0, sig: 0 },
  scope: { dev: 0, to: 16, fbox: 0, eph: 0, sk: 8, iv: 12, bh: 0, sig: 64 },
  open: { dev: 32, to: 0, fbox: 0, eph: 0, sk: 0, iv: 0, bh: 32, sig: 64 }
};
export const AHEAD_MS = 10 * 60 * 1000;

export interface Envelope {
  p: string, id: string, from: string, dev: string, cls: string, to: string, fbox: string, eph: string, ep: number, sk: string,
  slot: string, prev: string, t: number, exp: number, z: string, iv: string, bh: string, ct: string, sig: string
}
// The shape check of Pantheon's checkShape, on the JSON (sizes worked out from the text, nothing decoded).
// { ok, env, text } with text the canonical JSON (fields in order, as Pantheon's toJson writes them).
export function checkEnvelope(json: unknown, now: number): { ok: true, env: Envelope, text: string } | { ok: false, error: string } {
  if (!OBJ(json)) return { ok: false, error: 'not an envelope' };
  for (const k of Object.keys(json)) if (!(ENV_FIELDS as readonly string[]).includes(k)) return { ok: false, error: 'unknown field ' + k.slice(0, 20) };
  if (json.p !== 'PNV1') return { ok: false, error: 'not a PNV1 envelope' };
  const cls = json.cls as string;
  if (!SIZES[cls]) return { ok: false, error: 'unknown class' };
  const env: Obj = {};
  for (const k of ENV_FIELDS) {
    const v = json[k];
    if (NUMERIC.has(k)) {
      const n = v == null ? 0 : v;
      if (!INT(n)) return { ok: false, error: 'bad ' + k };
      env[k] = n;
    } else if (TEXT.has(k)) {
      const s = v == null ? '' : v;
      if (typeof s !== 'string') return { ok: false, error: 'bad ' + k };
      if (k === 'z' && s !== '' && s !== 'dr') return { ok: false, error: 'bad z' };
      env[k] = s;
    } else {
      const s = v == null ? '' : v;
      if (!isB64u(s)) return { ok: false, error: 'bad ' + k };
      env[k] = s;
    }
  }
  const e = env as unknown as Envelope;
  const len = (k: keyof Envelope) => b64uLen(e[k] as string);
  for (const [k, n] of Object.entries(SIZES[cls])) if (len(k as keyof Envelope) !== n) return { ok: false, error: k + ' has the wrong size for a ' + cls + ' envelope' };
  if (len('id') !== 16 || len('from') !== 32) return { ok: false, error: 'id or from has the wrong size' };
  if ((len('slot') !== 0 && len('slot') !== 16) || (len('prev') !== 0 && len('prev') !== 16)) return { ok: false, error: 'slot or prev has the wrong size' };
  if (cls !== 'open' && len('prev')) return { ok: false, error: 'prev is for open envelopes' };
  if (cls === 'scope' ? e.ep < 1 : e.ep !== 0) return { ok: false, error: 'bad epoch' };
  const body = len('ct') - (cls === 'open' ? 0 : 16);
  if (!STEPS.includes(body)) return { ok: false, error: 'the body is not a padding step' };
  if (e.t > now + AHEAD_MS) return { ok: false, error: 'made in the future' };
  return { ok: true, env: e, text: canonicalJson(e) };
}
export function canonicalJson(e: Envelope): string {
  const o: Obj = {};
  for (const k of ENV_FIELDS) o[k] = e[k];
  return JSON.stringify(o);
}

// ---- names ----
// The directory's form of a name: NFKC, lower case, spaces and the platform symbols (private-use characters)
// removed, digits kept.
export function nameKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/[\s\p{Co}\p{Cf}]+/gu, '');
}
