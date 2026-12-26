// Error reports: taken only when the privacy page is out, cleaned again here, counted by kind without naming anyone.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanText, expireErrors, versionOrder } from '../src/routes/errors';
import { dayKey, forgetLimitsCache, resetLoadCache } from '../src/limits';
import { admin, call, DAYMS, E, edKey, j, T0 } from './helpers';
import texts from './fixtures/error-texts.json';

const err = (extra: object = {}) => ({ src: 'helper', step: 'Live: clues', type: 'System.IO.IOException', msg: 'The step failed after 12 tries', stack: ['Sync-PantheonLiveClues Pantheon.Live.psm1:120'], n: 3, first: 1, ...extra });
const send = (errors: unknown[] = [err()], o: { app?: string, win?: string, ip?: string, now?: number } = {}) =>
  call('POST', '/v1/errors', { body: { v: 1, app: o.app || '0.1.94', win: o.win ?? '10.0.26100', errors }, now: o.now, headers: { 'cf-connecting-ip': o.ip || '203.0.113.7' } });
interface Row { id: string, msg: string, step: string, stack: string[], state: string, first_day: string, last_day: string, counts: { app: string, win: string, n: number, pcs: number }[] }
const list = async (body: object = {}, now = T0) => j<{ errors: Row[], total: number }>(await admin('errors', body, now));

describe('error reports', () => {
  beforeEach(async () => {
    E.TERMS_DATE = '2026-12-31';
    for (const t of ['errors', 'error_counts', 'counts', 'settings', 'usage']) await E.DB.prepare('DELETE FROM ' + t).run();
    forgetLimitsCache(); resetLoadCache();
  });
  afterEach(() => { E.TERMS_DATE = ''; forgetLimitsCache(); resetLoadCache(); });

  it('cleans texts as Pantheon does', () => { for (const [raw, clean] of texts) expect(cleanText(raw, 500)).toBe(clean); });
  it('cleaning a clean text changes nothing', () => { for (const [, clean] of texts) expect(cleanText(clean, 500)).toBe(clean); });
  it('takes a long bad text quickly', () => {
    const t = Date.now();
    for (const x of ["'", '"', 'a\\', '1.1.1.', 'aaaa:', 'a@', 'C:\\', 'a1_', "'C:/"]) cleanText(x.repeat(2000), 500);
    expect(Date.now() - t).toBeLessThan(1500);
  });
  it('takes none while the privacy page is not published, and info says so', async () => {
    expect((await j<{ errors: boolean }>(await call('GET', '/v1/info'))).errors).toBe(true);
    E.TERMS_DATE = '';
    expect((await send()).status).toBe(403);
    expect((await j<{ errors: boolean }>(await call('GET', '/v1/info'))).errors).toBe(false);
  });
  it('counts one kind together over PCs, line numbers and numbers in its text, by version', async () => {
    expect(await j(await send())).toEqual({ ok: true, kept: 1 });
    await send([err({ msg: 'The step failed after 99 tries', stack: ['Sync-PantheonLiveClues Pantheon.Live.psm1:140'], n: 2, first: 0 })]);
    await send([err({ n: 1 })], { app: '0.1.95' });
    const l = await list();
    expect([l.total, l.errors.length]).toEqual([1, 1]);
    expect(l.errors[0].counts.map(c => [c.app, c.n, c.pcs]).sort()).toEqual([['0.1.94', 5, 1], ['0.1.95', 1, 1]]);
    await send([err({ step: 'Trail' }), err({ type: '' }), err({ stack: [] })]);
    expect((await list()).total).toBe(4);
  });
  it('keeps no address, no name and no field it does not know', async () => {
    await send([err({ player: 'Bo', at: 1766600000123, msg: "Cannot open 'C:\\Users\\Ana Lind\\x' for \"Ana\"" })], { ip: '198.51.100.9' });
    const kept = JSON.stringify([(await E.DB.prepare('SELECT * FROM errors').all()).results, (await E.DB.prepare('SELECT * FROM error_counts').all()).results]);
    for (const w of ['198.51', 'Ana', 'Lind', 'Bo"', 'player', '1766600000123']) expect(kept).not.toContain(w);
  });
  it('refuses reports out of shape', async () => {
    const bad = [{ src: 'other' }, { step: 1 }, { msg: undefined }, { type: 'a b' }, { stack: 'x' }, { stack: ['C:\\Users\\Ana\\x.ps1:1'] }, { stack: Array(9).fill('A b.js:1') }, { n: 0 }, { n: 1.5 }, { first: 2 }, { first: true }, { step: '', msg: '' }];
    for (const b of bad) expect((await send([err(b)])).status, JSON.stringify(b)).toBe(400);
    expect((await send([])).status).toBe(400);
    expect((await send(Array(21).fill(err()))).status).toBe(400);
    for (const o of [{ app: 'mine' }, { win: 'Ana-PC' }]) expect((await send([err()], o)).status).toBe(400);
    expect((await send([err()], { app: '0.1.94-dev', win: '' })).status).toBe(200);
  });
  it('holds back one network, everyone together, and new kinds when full', async () => {
    await admin('limits', { limits: { errors_net: 2, errors_day: 5, errors_kinds: 1 } }); forgetLimitsCache();
    expect([(await send()).status, (await send()).status, (await send()).status]).toEqual([200, 200, 429]);
    expect(await j(await send([err({ step: 'New' }), err()], { ip: '192.0.2.1' }))).toEqual({ ok: true, kept: 1 });
    expect((await send([err(), err()], { ip: '192.0.3.1' })).status).toBe(429);
    const l = await list();
    expect([l.total, l.errors[0].counts[0].n]).toEqual([1, 9]);
  });
  it('counts known kinds only once a network has sent its new ones for the day', async () => {
    await admin('limits', { limits: { errors_new: 2 } }); forgetLimitsCache();
    expect((await j<{ kept: number }>(await send([err(), err({ step: 'Trail' })]))).kept).toBe(2);
    expect(await j(await send([err({ step: 'New' }), err()]))).toEqual({ ok: true, kept: 1 });
    expect(await j(await send([err({ step: 'New' })]))).toEqual({ ok: true, kept: 0 });
    expect((await j<{ kept: number }>(await send([err({ step: 'New' })], { ip: '192.0.2.1' }))).kept).toBe(1);
    expect((await list()).total).toBe(3);
  });
  it('one setting turns reports off, and a busy relay sends them away', async () => {
    await E.DB.prepare('INSERT INTO usage (day, requests) VALUES (?, 60000)').bind(dayKey(T0)).run(); resetLoadCache();
    expect((await send()).status).toBe(503);
    await E.DB.prepare('DELETE FROM usage').run(); resetLoadCache();
    await admin('limits', { limits: { errors_day: 0 } }); forgetLimitsCache();
    expect((await send()).status).toBe(403);
  });
  it('a fixed error stays away for older versions and opens again from the fixed one on', async () => {
    await send();
    const id = (await list()).errors[0].id;
    expect((await list({ set: [id], to: 'fixed', version: '0.1.95' })).total).toBe(0);
    await send();
    expect((await list()).total).toBe(0);
    await send([err()], { app: '0.1.95' });
    expect((await list()).total).toBe(1);
    expect((await list({ state: 'ignored', set: [id], to: 'ignored' })).errors[0].state).toBe('ignored');
    await send([err()], { app: '0.1.99' });
    expect((await list()).total).toBe(0);
    expect([versionOrder('0.1.100', '0.1.99'), versionOrder('0.1.95-dev', '0.1.95'), versionOrder('0.1.9', '0.2.0')]).toEqual([1, 0, -1]);
  });
  it('is read by an admin alone, by the page', async () => {
    for (let k = 0; k < 3; k++) await send(Array.from({ length: 18 }, (_, i) => err({ step: 'Step ' + 'abcdefghijklmnopqr'[i] + 'xyz'[k] })), { ip: '192.0.2.' + k });
    const a = await list(), b = await list({ skip: 50 });
    expect([a.total, a.errors.length, b.errors.length]).toEqual([54, 50, 4]);
    expect(new Set([...a.errors, ...b.errors].map(e => e.id)).size).toBe(54);
    expect((await admin('errors', {}, T0, await edKey())).status).toBe(403);
    expect((await call('POST', '/v1/admin/errors', { body: {} })).status).toBe(401);
    for (const bad of [{ state: 'x' }, { skip: -1 }, { set: ['x'], to: 'open' }, { set: [a.errors[0].id], to: 'fixed' }]) expect((await admin('errors', bad)).status).toBe(400);
  });
  it('kinds nobody reports go after 180 days, with their counts', async () => {
    await send(); await send([err({ step: 'Trail' })]); await send([err({ step: 'Trail' })], { now: T0 + 100 * DAYMS });
    expect(await expireErrors(E, T0 + 181 * DAYMS)).toBe(1);
    expect((await E.DB.prepare('SELECT COUNT(DISTINCT id) AS n FROM error_counts').first<{ n: number }>())!.n).toBe(1);
  });
});
