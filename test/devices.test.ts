// Device lists: guided linking (a device adds a device), cooling-off, the recovery undo, restore, the pairing box.
import { describe, expect, it } from 'vitest';
import { b64u, randomBytes } from '../src/bytes';
import { sha256 } from '../src/crypto';
import { call, edKey, H, j, ready, signIn, signList, T0 } from './helpers';

type Inbox = { items: { notice?: { k: string, d: { added: string[], removed: string[] } } }[] };

describe('linking a second PC', () => {
  it('through the pairing box, then a device-signed list that adds it; cooling-off holds', async () => {
    const a = await ready('Ana');
    // The new PC: a link secret and its device key, shown as a QR.
    const secret = randomBytes(32), id = b64u((await sha256(secret)).slice(0, 16)), lap = await edKey();
    const S = { 'x-pnth-link': b64u(secret) };
    expect((await call('GET', '/v1/link/' + id, { headers: S })).status).toBe(404);   // not opened yet
    expect((await call('POST', '/v1/link', { as: a, body: { id, msg: 'sealed-hello-from-old-pc' } })).status).toBe(200);
    const seen = await j<{ msgs: { from: string, m: string }[] }>(await call('GET', '/v1/link/' + id, { headers: S }));
    expect(seen.msgs[0]).toMatchObject({ from: 'old', m: 'sealed-hello-from-old-pc' });
    expect((await call('GET', '/v1/link/' + id, { headers: { 'x-pnth-link': b64u(randomBytes(32)) } })).status).toBe(404);
    await call('POST', '/v1/link/' + id, { headers: S, body: { msg: 'sealed-reply-from-new-pc' } });
    expect((await j<{ msgs: unknown[] }>(await call('GET', '/v1/link/' + id, { as: a }))).msgs).toHaveLength(2);
    expect((await call('GET', '/v1/link/' + id, { headers: S, now: T0 + 11 * 60 * 1000 })).status).toBe(404);   // 10 minutes

    // Both screens showed the same 6-digit code; the old PC signs a list that only adds the new device.
    const dl2 = await signList(null, { p: 'PNDL1', id: a.rec.pub, seq: 2, made: T0, devs: [...a.dl.devs, { k: lap.pub, label: 'Laptop', since: T0 }] }, a.devs[0]);
    const r = await j<{ coolUntil: number }>(await call('POST', '/v1/devices', { as: a, token: null, body: { dl: dl2 } }));
    expect(r.coolUntil).toBe(T0 + 72 * H);
    const lapTok = await signIn(a, T0, lap);
    const inbox = await j<Inbox>(await call('GET', '/v1/inbox', { token: lapTok }));
    expect(inbox.items.find(x => x.notice?.k === 'device.notice')!.notice!.d.added).toEqual([lap.pub]);

    // During cooling-off a device may not add another, and forget is refused; the recovery key may undo.
    const third = await edKey();
    const dl3 = await signList(null, { p: 'PNDL1', id: a.rec.pub, seq: 3, made: T0, devs: [...dl2.devs, { k: third.pub, label: 'X', since: T0 }] }, lap);
    expect((await j(await call('POST', '/v1/devices', { as: a, dev: lap, token: null, body: { dl: dl3 } }))).error).toBe('cooling_off');
    expect((await j(await call('POST', '/v1/forget', { as: a, token: null, body: {} }))).error).toBe('cooling_off');
    const undo = await signList(a.rec, { p: 'PNDL1', id: a.rec.pub, seq: 3, made: T0, devs: a.dl.devs });
    expect((await call('POST', '/v1/devices', { as: a, token: null, body: { dl: undo } })).status).toBe(200);
    // The removed device's session ends, and it can no longer sign.
    expect((await call('GET', '/v1/me', { token: lapTok })).status).toBe(401);
    expect((await call('POST', '/v1/session', { as: a, dev: lap, token: null, body: {} })).status).toBe(401);
  });
  it('a device-signed list may not remove a device, and needs a signer on the list', async () => {
    const a = await ready('Ana'), lap = await edKey();
    const dl2 = await signList(a.rec, { p: 'PNDL1', id: a.rec.pub, seq: 2, made: T0, devs: [...a.dl.devs, { k: lap.pub, label: 'L', since: T0 }] });
    await call('POST', '/v1/devices', { as: a, token: null, body: { dl: dl2 } });
    const later = T0 + 73 * H;
    const drop = await signList(null, { p: 'PNDL1', id: a.rec.pub, seq: 3, made: later, devs: [dl2.devs[1]] }, lap);
    expect((await j(await call('POST', '/v1/devices', { as: a, dev: lap, token: null, now: later, body: { dl: drop } }))).error).toBe('list_signer');
    const stranger = await edKey();
    const bad = await signList(null, { p: 'PNDL1', id: a.rec.pub, seq: 3, made: later, devs: [...dl2.devs, { k: stranger.pub, label: 'S', since: later }] }, stranger);
    expect((await call('POST', '/v1/devices', { as: a, token: null, now: later, body: { dl: bad } })).status).toBe(403);
    expect((await j(await call('POST', '/v1/devices', { as: a, token: null, now: later, body: { dl: dl2 } }))).result).toBe('same');
    const older = await signList(a.rec, { p: 'PNDL1', id: a.rec.pub, seq: 1, made: T0, devs: a.dl.devs });
    expect((await call('POST', '/v1/devices', { as: a, token: null, now: later, body: { dl: older } })).status).toBe(409);
  });
  it('a PC restored from the kit publishes the new list with its new device key', async () => {
    const a = await ready('Ana'), fresh = await edKey();
    const restored = await signList(a.rec, { p: 'PNDL1', id: a.rec.pub, seq: 2, made: T0, devs: [{ k: fresh.pub, label: 'New PC', since: T0 }] });
    expect((await call('POST', '/v1/devices', { as: a, dev: fresh, token: null, body: { dl: restored } })).status).toBe(200);
    expect((await call('GET', '/v1/me', { as: a })).status).toBe(401);   // the old device's session ended
    await signIn(a, T0, fresh);
    const me = await j<{ coolUntil: number }>(await call('GET', '/v1/me', { as: a }));
    expect(me.coolUntil).toBe(T0 + 72 * H);
  });
});
