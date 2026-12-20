// Feeds: publish, ACL, slots replacing, 304s, deleting.
import { describe, expect, it } from 'vitest';
import { call, j, newId, ready, scopeEnv, T0 } from './helpers';

type Feed = { items: { id: string, deleted?: boolean, env?: { id: string }, blob?: string, slot?: string }[], next: string | null };

describe('feeds', () => {
  it('only readers named in a scope\'s ACL see it', async () => {
    const a = await ready('Ana'), b = await ready('Bo'), c = await ready('Cy');
    const arsenal = newId(), mods = newId();
    await call('POST', '/v1/acl', { as: a, body: { scopes: [{ scope: arsenal, readers: [b.fp, c.fp] }, { scope: mods, readers: [b.fp] }] } });
    const r = await call('POST', '/v1/publish', { as: a, body: { envs: [{ env: scopeEnv(a, arsenal) }, { env: scopeEnv(a, mods) }] } });
    expect(r.status).toBe(200);
    expect((await j<Feed>(await call('GET', '/v1/feed/' + a.fp, { as: b }))).items).toHaveLength(2);
    expect((await j<Feed>(await call('GET', '/v1/feed/' + a.fp, { as: c }))).items).toHaveLength(1);
    const d = await ready('Di');
    expect((await j<Feed>(await call('GET', '/v1/feed/' + a.fp, { as: d }))).items).toHaveLength(0);
    expect((await j<Feed>(await call('GET', '/v1/feed/' + a.fp, { as: a }))).items).toHaveLength(2);
    // Taking C off the ACL stops C reading.
    await call('POST', '/v1/acl', { as: a, body: { scopes: [{ scope: arsenal, readers: [b.fp] }] } });
    expect((await j<Feed>(await call('GET', '/v1/feed/' + a.fp, { as: c }))).items).toHaveLength(0);
  });
  it('a slot replaces the older envelope in it; 304 when unchanged', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const scope = newId(), slot = newId();
    await call('POST', '/v1/acl', { as: a, body: { scopes: [{ scope, readers: [b.fp] }] } });
    await call('POST', '/v1/publish', { as: a, body: { envs: [{ env: scopeEnv(a, scope, slot) }] } });
    const first = await call('GET', '/v1/feed/' + a.fp, { as: b });
    const tag = first.headers.get('etag')!;
    expect((await call('GET', '/v1/feed/' + a.fp, { as: b, headers: { 'if-none-match': tag } })).status).toBe(304);
    const e2 = scopeEnv(a, scope, slot, 32768);
    await call('POST', '/v1/publish', { as: a, now: T0 + 1, body: { envs: [{ env: e2 }] } });
    const f = await j<Feed>(await call('GET', '/v1/feed/' + a.fp, { as: b, now: T0 + 1, headers: { 'if-none-match': tag } }));
    expect(f.items).toHaveLength(1);
    expect(f.items[0].id).toBe(e2.id);
    expect(f.items[0].blob).toBeTruthy();
    expect((await call('GET', '/v1/blob/' + f.items[0].blob, { as: b, now: T0 + 1 })).status).toBe(200);
  });
  it('only scope envelopes from oneself; deleting leaves a tombstone', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const scope = newId();
    expect((await call('POST', '/v1/publish', { as: a, body: { envs: [{ env: scopeEnv(b, scope) }] } })).status).toBe(400);
    expect((await call('POST', '/v1/publish', { as: a, body: { envs: [{ env: { ...scopeEnv(a, scope), cls: 'open' } }] } })).status).toBe(400);
    await call('POST', '/v1/acl', { as: a, body: { scopes: [{ scope, readers: [b.fp] }] } });
    const e = scopeEnv(a, scope);
    await call('POST', '/v1/publish', { as: a, body: { envs: [{ env: e }] } });
    expect((await j(await call('POST', '/v1/delete', { as: a, now: T0 + 1, body: { ids: [e.id] } }))).deleted).toBe(1);
    const f = await j<Feed>(await call('GET', '/v1/feed/' + a.fp, { as: b, now: T0 + 1 }));
    expect(f.items).toEqual([{ id: e.id, rt: T0 + 1, deleted: true }]);
  });
});
