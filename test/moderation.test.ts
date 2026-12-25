// Reports with the relay's own record, and the moderators' ladder: warning, limit, ban, with statements of reasons.
import { describe, expect, it } from 'vitest';
import { expire } from '../src/cron';
import { admin, adminHeader, call, DAYMS, edKey, j, ready, register, sealTo, signIn, T0, E } from './helpers';
import { adminAuth, SKEW_MS } from '../src/auth';
import { HttpError } from '../src/http';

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

describe('keeping reports', () => {
  it('an open report stays; a closed one goes a year after it was closed, in the daily tidying', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const open = await j<{ id: number }>(await call('POST', '/v1/report', { as: b, body: { target: a.fp, reason: 'spam' } }));
    const shut = await j<{ id: number }>(await call('POST', '/v1/report', { as: b, body: { target: a.fp, reason: 'other' } }));
    expect((await admin('resolve', { report: shut.id, state: 'dismissed' }, T0 + DAYMS)).status).toBe(200);
    const has = async (id: number) => !!(await E.DB.prepare('SELECT 1 FROM reports WHERE id = ?').bind(id).first());
    expect((await E.DB.prepare('SELECT closed FROM reports WHERE id = ?').bind(shut.id).first<{ closed: number }>())!.closed).toBe(T0 + DAYMS);
    await expire(E, T0 + 365 * DAYMS, false);
    expect(await has(shut.id)).toBe(true);    // the hourly run leaves reports alone
    await expire(E, T0 + 365 * DAYMS);
    expect(await has(shut.id)).toBe(true);    // a day short of the year
    await expire(E, T0 + 366 * DAYMS);
    expect(await has(shut.id)).toBe(false);
    expect(await has(open.id)).toBe(true);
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
  it('forgetting does not lift a ban or a limit: the key made again takes back what its actions give', async () => {
    const a = await ready('Kai'), b = await ready('Bo'), c = await ready('Cy');
    const act = (who: typeof a, what: string, extra = {}) => admin(what, { fp: who.fp, reason: 'Rule 2', notice: 'Banned for good. Appeal by e-mail.', ...extra });
    expect((await j(await act(a, 'ban', { days: 0 }))).standing).toBe('banned');
    expect((await j(await call('POST', '/v1/forget', { as: a, token: null, body: {} }))).forgotten).toBe(true);
    expect(await E.DB.prepare('SELECT 1 FROM keys WHERE fp = ?').bind(a.fp).first()).toBeNull();
    await register(a); await signIn(a);
    expect((await j<{ standing: string }>(await call('GET', '/v1/me', { as: a }))).standing).toBe('banned');
    expect((await call('POST', '/v1/send', { as: a, body: { envs: [{ env: sealTo(a, b.box) }] } })).status).toBe(403);
    expect((await j<{ cards: { state: string }[] }>(await call('GET', '/v1/card/' + a.fp, { as: b }))).cards[0].state).toBe('banned');
    // A limit comes back with its end; a lapsed ban, and anything before an unban, give good standing.
    await act(b, 'limit', { days: 7 });
    await call('POST', '/v1/forget', { as: b, token: null, body: {} });
    await register(b); await signIn(b);
    const mb = await j<{ standing: string, standingUntil: number }>(await call('GET', '/v1/me', { as: b }));
    expect(mb).toMatchObject({ standing: 'limited', standingUntil: T0 + 7 * DAYMS });
    await act(c, 'ban', { days: 7 }); await act(c, 'unban');
    await call('POST', '/v1/forget', { as: c, token: null, body: {} });
    await register(c, T0 + DAYMS); await signIn(c, T0 + DAYMS);
    expect((await j<{ standing: string }>(await call('GET', '/v1/me', { as: c, now: T0 + DAYMS }))).standing).toBe('good');
    const d = await ready('Di');
    await act(d, 'ban', { days: 7 });
    await call('POST', '/v1/forget', { as: d, token: null, body: {} });
    const later = T0 + 8 * DAYMS;
    await register(d, later); await signIn(d, later);
    expect((await j<{ standing: string }>(await call('GET', '/v1/me', { as: d, now: later }))).standing).toBe('good');
  });
  it('erase (a player under 13): only an admin, named twice; everything goes but the ban, open reports and what they hold', async () => {
    const kid = await ready('Kid'), b = await ready('Bo'), c = await ready('Cy');
    const sent = await j<{ results: { hash: string }[] }>(await call('POST', '/v1/send', { as: kid, body: { envs: [{ env: sealTo(kid, b.box) }] } }));
    await call('POST', '/v1/send', { as: b, body: { envs: [{ env: sealTo(b, kid.box) }] } });
    const open = await j<{ id: number }>(await call('POST', '/v1/report', { as: b, body: { target: kid.fp, reason: 'harassment', hash: sent.results[0].hash } }));
    const byKid = await j<{ id: number }>(await call('POST', '/v1/report', { as: kid, body: { target: c.fp, reason: 'spam' } }));
    await admin('resolve', { report: byKid.id, state: 'dismissed' });
    expect((await admin('erase', { fp: kid.fp })).status).toBe(400);   // not named twice
    expect((await admin('erase', { fp: kid.fp, confirm: b.fp })).status).toBe(400);
    const keep = E.MOD_KEYS, mod = await edKey();
    try {
      (E as { MOD_KEYS: string }).MOD_KEYS = mod.pub;
      expect((await admin('erase', { fp: kid.fp, confirm: kid.fp }, T0, mod)).status).toBe(403);   // a moderator key may not
    } finally { (E as { MOD_KEYS: string }).MOD_KEYS = keep; }
    expect(await j(await admin('erase', { fp: kid.fp, confirm: kid.fp, report: open.id }))).toEqual({ ok: true, erased: true });
    for (const [table, col] of [['keys', 'fp'], ['devices', 'fp'], ['boxes', 'fp'], ['sessions', 'fp'], ['mail', 'to_fp'], ['names', 'fp']]) {
      expect(await E.DB.prepare('SELECT 1 FROM ' + table + ' WHERE ' + col + ' = ?').bind(kid.fp).first()).toBeNull();
    }
    expect(await E.DB.prepare('SELECT 1 FROM reports WHERE id = ?').bind(byKid.id).first()).toBeNull();   // closed: gone
    expect(await E.DB.prepare('SELECT state FROM reports WHERE id = ?').bind(open.id).first()).toEqual({ state: 'open' });
    expect(await E.DB.prepare('SELECT 1 FROM sendlog WHERE env_hash = ?').bind(sent.results[0].hash).first()).not.toBeNull();   // the open report holds it
    expect(await E.DB.prepare('SELECT what, until, report FROM actions WHERE fp = ?').bind(kid.fp).first()).toEqual({ what: 'ban', until: null, report: open.id });
    await register(kid); await signIn(kid);
    expect((await j<{ standing: string }>(await call('GET', '/v1/me', { as: kid }))).standing).toBe('banned');
    expect((await j(await admin('erase', { fp: c.fp + '', confirm: 'ab'.repeat(32) }))).error).toBe('bad_request');
    expect(await j(await admin('erase', { fp: 'ab'.repeat(32), confirm: 'ab'.repeat(32) }))).toEqual({ ok: true, erased: false });
  });
  it('a key named in an open child-safety report cannot Forget itself until the report is closed, and is not told why', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const normal = await j<{ id: number }>(await call('POST', '/v1/report', { as: b, body: { target: a.fp, reason: 'spam' } }));
    expect(normal.id).toBeGreaterThan(0);
    const child = await j<{ id: number }>(await call('POST', '/v1/report', { as: b, body: { target: a.fp, reason: 'child_safety' } }));
    const refused = await call('POST', '/v1/forget', { as: a, token: null, body: {} });
    expect(refused.status).toBe(403);
    const why = await j<{ error: string, message: string }>(refused);
    expect(why.error).toBe('not_now');
    expect(why.message).not.toMatch(/report|child|hold|safety|moderat/i);
    expect(await E.DB.prepare('SELECT 1 FROM keys WHERE fp = ?').bind(a.fp).first()).not.toBeNull();
    // The reporter is not held; once the report is closed, the key can go.
    await admin('resolve', { report: child.id, state: 'actioned' });
    expect((await j(await call('POST', '/v1/forget', { as: a, token: null, body: {} }))).forgotten).toBe(true);
  });
  it('inbox items carry the hash the send log keeps them by (feed items too, by the same column), so a report can name them', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const sent = await j<{ results: { hash: string }[] }>(await call('POST', '/v1/send', { as: a, body: { envs: [{ env: sealTo(a, b.box), req: true }] } }));
    const inbox = await j<{ items: { hash?: string, env?: unknown, blob?: string }[] }>(await call('GET', '/v1/inbox', { as: b }));
    expect(inbox.items[0].hash).toBe(sent.results[0].hash);
    const rep = await j<{ recorded: boolean }>(await call('POST', '/v1/report', { as: b, body: { target: a.fp, reason: 'spam', hash: inbox.items[0].hash } }));
    expect(rep.recorded).toBe(true);
  });
  it('takes the signature Pantheon\'s Moderation tab makes (a fixed vector, the same in Pantheon\'s engine tests)', async () => {
    // RFC 8032 test key 3 (this config's ADMIN_KEYS), nonce of sevens, at T0; Pantheon's WebCrypto must make this header.
    const header = '1._FHNjmIYoaONpH7QAjDwWAgW7RO6MwOsXeuRFUiQgCU.1797768000000.BwcHBwcHBwcHBwcHBwcHBw.wXrImSTWm1AH-vipxODbqr3hQFOGvCUbOYlqtKoFByPYXGoFUeFP5tCBMp0OLUesmOwsjuQBlC4eYnVz6-HaBw';
    expect(T0).toBe(1797768000000);
    const r = await call('POST', '/v1/admin/reports', { body: '{"state":"open"}', now: T0, headers: { 'x-pnth-admin': header } });
    expect(r.status).toBe(200);
    expect(Array.isArray((await j<{ reports: unknown[] }>(r)).reports)).toBe(true);
    // The same header for another body, path or time is refused.
    expect((await call('POST', '/v1/admin/reports', { body: '{"state":"dismissed"}', now: T0, headers: { 'x-pnth-admin': header } })).status).toBe(401);
    expect((await call('POST', '/v1/admin/actions', { body: '{"state":"open"}', now: T0, headers: { 'x-pnth-admin': header } })).status).toBe(401);
    expect((await call('POST', '/v1/admin/reports', { body: '{"state":"open"}', now: T0 + 6 * 60000, headers: { 'x-pnth-admin': header } })).status).toBe(401);
  });
  it('needs an admin or moderator key; only an admin changes the limits; every action needs its reasons', async () => {
    const a = await ready('Ana');
    const stranger = await edKey();
    expect((await admin('warn', { fp: a.fp, reason: 'r', notice: 'n' }, T0, stranger)).status).toBe(403);
    expect((await admin('warn', { fp: a.fp })).status).toBe(400);
    expect((await call('POST', '/v1/admin/warn', { body: {} })).status).toBe(401);
  });
});

describe('admin nonces (2026-12-23)', () => {
  const send = (header: string, body = '{"state":"open"}', now = T0) =>
    call('POST', '/v1/admin/reports', { body, now, headers: { 'x-pnth-admin': header } });
  it('takes a signed admin request once: the same header again is refused as a replay', async () => {
    const h = await adminHeader('POST', '/v1/admin/reports', '{"state":"open"}', T0 + 1000);
    expect((await send(h, undefined, T0 + 1000)).status).toBe(200);
    const again = await send(h, undefined, T0 + 2000);
    expect(again.status).toBe(401);
    expect((await j<{ error: string }>(again)).error).toBe('auth_replay');
  });
  it('takes two requests with the same body when their nonces differ', async () => {
    const a = await adminHeader('POST', '/v1/admin/reports', '{"state":"open"}', T0 + 3000);
    const b = await adminHeader('POST', '/v1/admin/reports', '{"state":"open"}', T0 + 3000);
    expect(a).not.toBe(b);
    expect((await send(a, undefined, T0 + 3000)).status).toBe(200);
    expect((await send(b, undefined, T0 + 3000)).status).toBe(200);
  });
  it('a request whose signature fails uses up no nonce', async () => {
    const h = await adminHeader('POST', '/v1/admin/reports', '{"state":"open"}', T0 + 4000);
    const nonce = h.split('.')[3];
    // The same header sent with another body: the signature fails, and nothing is written.
    const bad = await send(h, '{"state":"dismissed"}', T0 + 4000);
    expect(bad.status).toBe(401);
    expect((await j<{ error: string }>(bad)).error).toBe('auth_sig');
    const hexOf = Array.from(Uint8Array.from(atob(nonce.replace(/-/g, '+').replace(/_/g, '/') + '=='), ch => ch.charCodeAt(0)), x => x.toString(16).padStart(2, '0')).join('');
    expect((await E.DB.prepare('SELECT COUNT(*) AS n FROM admin_nonce WHERE nonce = ?').bind(hexOf).first<{ n: number }>())!.n).toBe(0);
    // The real request still goes through, once.
    expect((await send(h, undefined, T0 + 4000)).status).toBe(200);
    expect((await E.DB.prepare('SELECT COUNT(*) AS n FROM admin_nonce WHERE nonce = ?').bind(hexOf).first<{ n: number }>())!.n).toBe(1);
  });
  it('refuses the request when the nonce cannot be written (the database is down)', async () => {
    const path = '/v1/admin/reports', body = '{"state":"open"}';
    const h = await adminHeader('POST', path, body, T0 + 5000);
    const down = { ...E, DB: { prepare: () => { throw new Error('D1 is down'); } } } as unknown as typeof E;
    const req = new Request('https://relay.test' + path, { method: 'POST', headers: { 'x-pnth-admin': h }, body });
    let err: unknown = null;
    try { await adminAuth(down, req, new URL(req.url), new TextEncoder().encode(body), T0 + 5000); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(503);
    expect((err as HttpError).code).toBe('unavailable');
  });
  it('the hourly clean-up forgets nonces older than twice the time window, and keeps newer ones', async () => {
    const at = T0 + 30 * DAYMS;
    await E.DB.prepare('INSERT INTO admin_nonce (nonce, pub, t) VALUES (?, ?, ?), (?, ?, ?)')
      .bind('a1'.repeat(16), 'test', at - 2 * SKEW_MS - 1, 'b2'.repeat(16), 'test', at - SKEW_MS).run();
    const out = await expire(E, at, false);
    expect(out.admin_nonce).toBeGreaterThanOrEqual(1);
    const left = (await E.DB.prepare('SELECT nonce FROM admin_nonce WHERE nonce IN (?, ?)').bind('a1'.repeat(16), 'b2'.repeat(16)).all<{ nonce: string }>()).results.map(r => r.nonce);
    expect(left).toEqual(['b2'.repeat(16)]);
  });
});

describe('request ids (2026-12-23)', () => {
  // The page makes one id per action window; a second press with it (its first answer lost, or the report's closing
  // failed) is answered with the first action's result and sends the player no second notice.
  const notices = async (who: Awaited<ReturnType<typeof ready>>) =>
    (await j<Inbox>(await call('GET', '/v1/inbox', { as: who }))).items.filter(x => x.notice?.k === 'mod.notice').map(x => x.notice!.d.what);
  const body = (fp: string, extra = {}) => ({ fp, reason: 'Rule 1', notice: 'A made-up statement of reasons. Appeal by e-mail.', ...extra });
  it('a warn sent twice with one request id is one action and one notice; the second answer says again', async () => {
    const a = await ready('Ida');
    const first = await j<{ ok: boolean, again?: boolean, standing: string, until: number }>(await admin('warn', body(a.fp, { req: 'made-up-request-0001' })));
    const second = await j<{ ok: boolean, again?: boolean, standing: string, until: number }>(await admin('warn', body(a.fp, { req: 'made-up-request-0001' }), T0 + 1000));
    expect(first).toMatchObject({ ok: true, standing: 'warned' });
    expect(first.again).toBeUndefined();
    expect(second).toEqual({ ok: true, again: true, standing: 'warned', until: first.until });
    expect(await notices(a)).toEqual(['warn']);
    expect((await j<{ actions: unknown[] }>(await admin('actions', { fp: a.fp }))).actions).toHaveLength(1);
  });
  it('a request id used for another key or action is refused; a bad one too; without one each press acts, as before', async () => {
    const a = await ready('Jo'), b = await ready('Lu');
    expect((await admin('limit', body(a.fp, { req: 'made-up-request-0002', days: 7 }))).status).toBe(200);
    expect((await j(await admin('ban', body(a.fp, { req: 'made-up-request-0002' })))).error).toBe('req_used');
    expect((await j(await admin('limit', body(b.fp, { req: 'made-up-request-0002' })))).error).toBe('req_used');
    expect((await admin('warn', body(b.fp, { req: 'short' }))).status).toBe(400);
    expect((await admin('warn', body(b.fp))).status).toBe(200);
    expect((await admin('warn', body(b.fp), T0 + 1000)).status).toBe(200);
    expect(await notices(b)).toEqual(['warn', 'warn']);
    expect(await notices(a)).toEqual(['limit']);
  });
});
