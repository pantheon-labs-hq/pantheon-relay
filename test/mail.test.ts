// Mail: send, the inbox with cursors and 304s, acks across devices, R2 bodies, refusing, request limits.
import { describe, expect, it } from 'vitest';
import { admin, call, DAYMS, j, ready, sealTo, T0, E } from './helpers';

type Inbox = { items: { id: string, from: string, env?: { id: string }, blob?: string, req?: boolean, filtered?: boolean, notice?: { k: string } }[], next: string | null };
const send = (from: Awaited<ReturnType<typeof ready>>, envs: unknown[], now = T0) => call('POST', '/v1/send', { as: from, body: { envs }, now });

describe('mail', () => {
  it('reaches the recipient by box key, with the sender known from the session, and a send-log entry', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const e = sealTo(a, b.box);
    const r = await j<{ results: { ok: boolean, hash: string }[] }>(await send(a, [{ env: e }]));
    expect(r.results[0].ok).toBe(true);
    const inbox = await j<Inbox>(await call('GET', '/v1/inbox', { as: b }));
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0].from).toBe(a.fp);
    expect(inbox.items[0].env!.id).toBe(e.id);
    const log = await E.DB.prepare('SELECT fp FROM sendlog WHERE env_hash = ?').bind(r.results[0].hash).first<{ fp: string }>();
    expect(log!.fp).toBe(a.fp);
    // Sending the same envelope again changes nothing.
    await send(a, [{ env: e }]);
    expect((await j<Inbox>(await call('GET', '/v1/inbox', { as: b }))).items).toHaveLength(1);
  });
  it('refuses envelopes that are not sealed, claim another sender, or are broken', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    expect((await send(a, [{ env: { ...sealTo(a, b.box), cls: 'open' } }])).status).toBe(400);
    expect((await send(a, [{ env: sealTo(b, b.box) }])).status).toBe(400);
    expect((await send(a, [{ env: { ...sealTo(a, b.box), ct: 'AAAA' } }])).status).toBe(400);
    expect((await j<{ results: { error: string }[] }>(await send(a, [{ env: sealTo(a, 'A'.repeat(43)) }]))).results[0].error).toBe('unknown_recipient');
  });
  it('answers 304 when nothing is new, and a new tag when mail comes', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const first = await call('GET', '/v1/inbox', { as: b });
    const tag = first.headers.get('etag')!;
    expect((await call('GET', '/v1/inbox', { as: b, headers: { 'if-none-match': tag } })).status).toBe(304);
    await send(a, [{ env: sealTo(a, b.box) }]);
    const after = await call('GET', '/v1/inbox', { as: b, headers: { 'if-none-match': tag } });
    expect(after.status).toBe(200);
    expect(after.headers.get('etag')).not.toBe(tag);
    expect(after.headers.get('x-pnth-load')).not.toBeNull();
  });
  it('pages with cursors, 50 at a time', async () => {
    const a = await ready('Ana'), b = await ready('Bo'), c = await ready('Cy');
    for (const [i, p] of [a, c].entries()) await send(p, Array.from({ length: 30 }, () => ({ env: sealTo(p, b.box) })), T0 + i);
    const p1 = await j<Inbox>(await call('GET', '/v1/inbox', { as: b, now: T0 + 5 }));
    expect(p1.items).toHaveLength(50);
    const p2 = await j<Inbox>(await call('GET', '/v1/inbox?after=' + p1.next, { as: b, now: T0 + 5 }));
    expect(p2.items).toHaveLength(10);
    expect(p2.next).toBeNull();
    expect(new Set([...p1.items, ...p2.items].map(x => x.id)).size).toBe(60);
  });
  it('keeps large bodies in R2 under their hash, readable only by the recipient', async () => {
    const a = await ready('Ana'), b = await ready('Bo'), c = await ready('Cy');
    const e = sealTo(a, b.box, 32768);
    const r = await j<{ results: { hash: string }[] }>(await send(a, [{ env: e }]));
    const inbox = await j<Inbox>(await call('GET', '/v1/inbox', { as: b }));
    expect(inbox.items[0].blob).toBe(r.results[0].hash);
    const blob = await call('GET', '/v1/blob/' + r.results[0].hash, { as: b });
    expect(blob.status).toBe(200);
    expect(((await blob.json()) as { id: string }).id).toBe(e.id);
    expect(blob.headers.get('etag')).toBe('"' + r.results[0].hash + '"');
    expect((await call('GET', '/v1/blob/' + r.results[0].hash, { as: b, headers: { 'if-none-match': '"' + r.results[0].hash + '"' } })).status).toBe(304);
    expect((await call('GET', '/v1/blob/' + r.results[0].hash, { as: c })).status).toBe(404);
    // Acked: gone from D1 and R2.
    await call('POST', '/v1/ack', { as: b, body: { ids: [e.id] } });
    expect(await E.BLOBS.get('b/' + r.results[0].hash.slice(0, 2) + '/' + r.results[0].hash)).toBeNull();
  });
  it('limits sends; a new key gets 75; requests 3 a day for new keys', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    for (let i = 0; i < 3; i++) expect((await send(a, [{ env: sealTo(a, b.box), req: true }])).status).toBe(200);
    expect((await send(a, [{ env: sealTo(a, b.box), req: true }])).status).toBe(429);
    // 75 envelopes a day for a new key: 3 sent, 72 more fit, 73 do not.
    expect((await send(a, Array.from({ length: 23 }, () => ({ env: sealTo(a, b.box) })))).status).toBe(200);
    expect((await send(a, Array.from({ length: 50 }, () => ({ env: sealTo(a, b.box) })))).status).toBe(429);
    expect((await send(a, Array.from({ length: 49 }, () => ({ env: sealTo(a, b.box) })))).status).toBe(200);
    // After 7 days a key has the full limits.
    const later = T0 + 8 * DAYMS;
    const { signIn } = await import('./helpers');
    await signIn(a, later);
    const big = await send(a, Array.from({ length: 50 }, () => ({ env: sealTo(a, b.box, 512, later) })), later);
    expect(big.status, await big.clone().text()).toBe(200);
    // The admin can change the limits without a deploy.
    await admin('limits', { limits: { send: 60 } }, later);
    expect((await send(a, Array.from({ length: 11 }, () => ({ env: sealTo(a, b.box, 512, later) })), later)).status).toBe(429);
    await admin('limits', { limits: {} }, later);
  });
});

describe('acks and devices', () => {
  it('mail goes only when every current device has taken it', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const { edKey, signList, signIn } = await import('./helpers');
    const lap = await edKey();
    const dl = await signList(b.rec, { p: 'PNDL1', id: b.rec.pub, seq: 2, made: T0, devs: [...b.dl.devs, { k: lap.pub, label: 'Laptop', since: T0 }] });
    expect((await call('POST', '/v1/devices', { as: b, token: null, body: { dl } })).status).toBe(200);
    const desk = b.token!;
    const lapTok = await signIn(b, T0, lap);
    const e = sealTo(a, b.box);
    await send(a, [{ env: e }]);
    const has = async (token: string) => (await j<Inbox>(await call('GET', '/v1/inbox', { token }))).items.some(x => x.id === e.id);
    expect(await has(desk)).toBe(true);
    await call('POST', '/v1/ack', { token: desk, body: { ids: [e.id] } });
    expect(await has(desk)).toBe(false);
    expect(await has(lapTok)).toBe(true);
    const r = await j<{ deleted: number }>(await call('POST', '/v1/ack', { token: lapTok, body: { ids: [e.id] } }));
    expect(r.deleted).toBe(1);
  });
});

describe('refusing keys', () => {
  it('a refused sender is not told; "Nobody" refuses requests', async () => {
    const a = await ready('Ana'), b = await ready('Bo'), c = await ready('Cy');
    await call('POST', '/v1/refuse', { as: b, body: { add: [a.fp] } });
    const r = await j<{ results: { ok: boolean }[] }>(await send(a, [{ env: sealTo(a, b.box) }]));
    expect(r.results[0].ok).toBe(true);
    expect((await j<Inbox>(await call('GET', '/v1/inbox', { as: b }))).items).toHaveLength(0);
    await call('POST', '/v1/refuse', { as: b, body: { requests: 'none' } });
    await send(c, [{ env: sealTo(c, b.box), req: true }, { env: sealTo(c, b.box) }]);
    const inbox = await j<Inbox>(await call('GET', '/v1/inbox', { as: b }));
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0].req).toBeUndefined();
    await call('POST', '/v1/refuse', { as: b, body: { remove: [a.fp], requests: 'any' } });
    await send(a, [{ env: sealTo(a, b.box) }]);
    expect((await j<Inbox>(await call('GET', '/v1/inbox', { as: b }))).items).toHaveLength(2);
  });
});
