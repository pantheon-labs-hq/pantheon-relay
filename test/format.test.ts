// The relay reads Pantheon's formats exactly: step 1's vectors, codes, envelope shapes.
import { describe, expect, it } from 'vitest';
import vectors from './fixtures/pantheon-vectors.json';
import { friendCode, fromHex, hex, isB64u, readCode } from '../src/bytes';
import { sha256 } from '../src/crypto';
import { cardBytes, checkCard, checkDeviceList, checkEnvelope, deviceListBytes, nameKey, verifyCardSig, verifyDeviceList, type Card } from '../src/format';
import { player, sealTo, scopeEnv, T0 } from './helpers';

describe('Pantheon step 1 vectors', () => {
  it('device list bytes and signature match', async () => {
    const dl = vectors.dlist1.json as Card['dl'];
    expect(checkDeviceList(dl)).toBe(true);
    expect(hex(deviceListBytes(dl))).toBe(vectors.dlist1.bytes);
    expect(await verifyDeviceList(dl)).toBe(true);
  });
  it('card bytes and signature match', async () => {
    const card = vectors.card1.json as unknown as Card;
    expect(checkCard(card)).toBe(true);
    expect(hex(cardBytes(card, await sha256(deviceListBytes(card.dl))))).toBe(vectors.card1.bytes);
    expect(await verifyCardSig(card)).toBe(true);
    expect(await verifyCardSig({ ...card, name: 'Kai#124' })).toBe(false);
  });
  it('friend codes from fingerprints, and read back', () => {
    for (const v of vectors.codes) {
      expect(friendCode(fromHex(v.fingerprint)!)).toBe(v.code);
      expect(readCode(v.code)).toBe(v.code.replace(/^PNTH-/, '').replace(/-/g, '').slice(0, 15));
      expect(readCode(v.code.toLowerCase().replace(/0/g, 'o'))).toBe(readCode(v.code));
    }
    const c = vectors.codes[0].code;
    expect(readCode(c.slice(0, -1) + (c.endsWith('W') ? 'X' : 'W'))).toBeNull();   // a wrong check character
  });
});

describe('base64url and envelopes', () => {
  it('refuses non-canonical base64url', () => {
    expect(isB64u('AA')).toBe(true);
    expect(isB64u('AB')).toBe(false);   // stray bits
    expect(isB64u('A')).toBe(false);
    expect(isB64u('AA==')).toBe(false);
  });
  it('checks shapes as Pantheon does', async () => {
    const a = await player('Ana'), b = await player('Bo');
    const seal = sealTo(a, b.box);
    const r = checkEnvelope(seal, T0);
    expect(r.ok).toBe(true);
    if (r.ok) expect(Object.keys(JSON.parse(r.text))[0]).toBe('p');
    expect(checkEnvelope({ ...seal, ct: seal.ct.slice(0, -4) }, T0).ok).toBe(false);   // not a padding step
    expect(checkEnvelope({ ...seal, to: seal.to.slice(0, 20) }, T0).ok).toBe(false);
    expect(checkEnvelope({ ...seal, t: T0 + 11 * 60 * 1000 }, T0).ok).toBe(false);
    expect(checkEnvelope({ ...seal, extra: 1 }, T0).ok).toBe(false);
    expect(checkEnvelope({ ...scopeEnv(a, 'AAAAAAAAAAAAAAAAAAAAAA'), ep: 0 }, T0).ok).toBe(false);
  });
  it('normalises names for the directory', () => {
    expect(nameKey('Kai 123')).toBe(nameKey('kai123'));
    expect(nameKey('Kai')).toBe('kai');
  });
});
