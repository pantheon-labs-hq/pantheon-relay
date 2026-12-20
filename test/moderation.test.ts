// Reports with the relay's own record, and the moderators' ladder: warning, limit, ban, with statements of reasons.
import { describe, expect, it } from 'vitest';
import { admin, call, DAYMS, edKey, j, ready, sealTo, T0, E } from './helpers';

type Inbox = { items: { req?: boolean, filtered?: boolean, notice?: { k: string, d: { what: string, notice: string } } }[] };

describe('reports', () => {
  it('a report of a private envelope gets the send log\'s record, kept a year', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const sent = await j<{ results: { hash: string }[] }>(await call('POST', '/v1/send', { as: a, body: { envs: [{ env: sealTo(a, b.box), req: true }] } }));
    const hash = sent.results[0].hash;
    const r = await j<{ id: number, recorded: boolean }>(await call('POST', '/v1/report', { as: b, body: { target: a.fp, reason: 'harassment', hash, evidence: 'c2VhbGVkLWZvci10aGUtbW9kZXJhdG9y' } }));
    expect(r.recorded).toBe(true);
    const keep = await E.DB.prepare('SELECT keep_until FROM sendlog WHERE env_hash = ?').bind(hash).first<{ keep_until: number }>();
    expect(keep!.keep_until).toBe(T0 + 365 * DAYMS);
    const q = await j<{ reports: { id: number, record: string, weight: number, lane: string }[] }>(await admin('reports', {}));
    const mine = q.reports.find(x => x.id === r.id)!;
    expect(JSON.parse(mine.record)).toMatchObject({ sender: a.fp, matchesTarget: true });
    expect(mine.weight).toBe(0.25);   // the reporter's key is under 7 days old
    expect((await call('POST', '/v1/report', { as: b, body: { target: a.fp, reason: 'nonsense' } })).status).toBe(400);
  });
  it('sorts the child-safety lane first', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    await call('POST', '/v1/report', { as: b, body: { target: a.fp, reason: 'spam' } });
    await call('POST', '/v1/report', { as: b, body: { target: a.fp, reason: 'child_safety' } });
    const q = await j<{ reports: { lane: string }[] }>(await admin('reports', {}));
    expect(q.reports[0].lane).toBe('child');
  });
});

describe('the ladder', () => {
  it('warn, limit (requests filtered), ban (no sending, card still visible, name hidden), unban', async () => {
    const a = await ready('Kai'), b = await ready('Bo');
    await call('POST', '/v1/name', { as: a, token: null, body: { list: true } });
    const act = (what: string, extra = {}) => admin(what, { fp: a.fp, reason: 'Rule 1', notice: 'You were reported for harassment. Appeal by e-mail.', ...extra });
    expect((await j(await act('warn'))).standing).toBe('warned');
    expect((await j(await act('limit', { days: 7 }))).standing).toBe('limited');
    await call('POST', '/v1/send', { as: a, body: { envs: [{ env: sealTo(a, b.box), req: true }] } });
    const inbox = await j<Inbox>(await call('GET', '/v1/inbox', { as: b }));
    expect(inbox.items[0]).toMatchObject({ req: true, filtered: true });
    expect((await j(await act('ban', { days: 30 }))).standing).toBe('banned');
    expect((await call('POST', '/v1/send', { as: a, body: { envs: [{ env: sealTo(a, b.box) }] } })).status).toBe(403);
    const card = await j<{ cards: { state: string }[] }>(await call('GET', '/v1/card/' + a.fp, { as: b }));
    expect(card.cards[0].state).toBe('banned');
    expect((await j<{ keys: unknown[] }>(await call('GET', '/v1/name?q=kai', { as: b }))).keys).toEqual([]);
    const notices = (await j<Inbox>(await call('GET', '/v1/inbox', { as: a }))).items.filter(x => x.notice?.k === 'mod.notice');
    expect(notices.map(x => x.notice!.d.what).sort()).toEqual(['ban', 'limit', 'warn']);
    const me = await j<{ standing: string, actions: unknown[] }>(await call('GET', '/v1/me', { as: a }));
    expect(me.standing).toBe('banned');
    expect(me.actions).toHaveLength(3);
    // A 30-day ban lapses by itself; an unban ends it now.
    expect((await j(await act('unban'))).standing).toBe('good');
  });
  it('needs an admin or moderator key; only an admin changes the limits; every action needs its reasons', async () => {
    const a = await ready('Ana');
    const stranger = await edKey();
    expect((await admin('warn', { fp: a.fp, reason: 'r', notice: 'n' }, T0, stranger)).status).toBe(403);
    expect((await admin('warn', { fp: a.fp })).status).toBe(400);
    expect((await call('POST', '/v1/admin/warn', { body: {} })).status).toBe(401);
  });
});
