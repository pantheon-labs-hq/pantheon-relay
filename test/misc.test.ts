// /v1/info and the load header, moving, export and forget, the expiry cron, and the push socket.
import { describe, expect, it } from 'vitest';
import { createExecutionContext } from 'cloudflare:test';
import { route } from '../src/router';
import { expire } from '../src/cron';
import { call, DAYMS, E, H, j, ready, sealTo, T0 } from './helpers';

describe('info', () => {
  it('says what the relay is, its keys and limits; no public parts; cached 10 minutes', async () => {
    const r = await call('GET', '/v1/info');
    const o = await j<{ speaks: string[], public: boolean, admins: string[], logKey: string, limits: { send: number }, pollMinutes: number }>(r);
    expect(o.speaks).toEqual(['PNV1']);
    expect(o.public).toBe(false);
    expect(o.admins).toHaveLength(1);
    expect(o.logKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(o.limits.send).toBe(300);
    expect(o.pollMinutes).toBe(5);
    expect(r.headers.get('cache-control')).toBe('public, max-age=600');
    expect(r.headers.get('x-pnth-load')).toBe('0');
    expect((await call('GET', '/v1/public')).status).toBe(401);   // public posts: signed in only (public.test.ts)
    expect((await call('POST', '/v1/react', { body: {} })).status).toBe(404);
    expect((await call('DELETE', '/v1/info')).status).toBe(405);
  });
  it('slows fallback polling as the load rises', async () => {
    await E.DB.prepare('INSERT OR REPLACE INTO usage (day, requests) VALUES (?, ?)').bind(new Date(T0).toISOString().slice(0, 10), 75_000).run();
    const r = await call('GET', '/v1/info');
    expect(r.headers.get('x-pnth-load')).toBe('0.75');
    expect(r.headers.get('x-pnth-poll')).toBe('60');
    await E.DB.prepare('DELETE FROM usage').run();
  });
  it('a moved relay says where in /v1/info and answers 308 elsewhere', async () => {
    const moved = { ...E, MOVED_TO: 'https://relay2.example' };
    const ctx = createExecutionContext();
    const info = await (await route(moved, new Request('https://relay.test/v1/info'), ctx, T0)).json() as { moved: string };
    expect(info.moved).toBe('https://relay2.example');
    const r = await route(moved, new Request('https://relay.test/v1/inbox?after=1.x'), ctx, T0);
    expect(r.status).toBe(308);
    expect(r.headers.get('location')).toBe('https://relay2.example/v1/inbox?after=1.x');
  });
});

describe('export and forget', () => {
  it('exports what the relay holds; forget deletes it', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    await call('POST', '/v1/send', { as: a, body: { envs: [{ env: sealTo(a, b.box) }] } });
    const ex = await j<{ key: { fp: string }, mailFromMe: unknown[], sendlog: unknown[] }>(await call('GET', '/v1/export', { as: a }));
    expect(ex.key.fp).toBe(a.fp);
    expect(ex.mailFromMe).toHaveLength(1);
    expect(ex.sendlog).toHaveLength(1);
    expect((await call('GET', '/v1/export', { as: a })).status).toBe(429);   // once a day
    expect((await j(await call('POST', '/v1/forget', { as: a, token: null, body: {} }))).forgotten).toBe(true);
    expect(await E.DB.prepare('SELECT 1 FROM keys WHERE fp = ?').bind(a.fp).first()).toBeNull();
    expect(await E.DB.prepare('SELECT 1 FROM sendlog WHERE fp = ?').bind(a.fp).first()).toBeNull();
    expect((await call('GET', '/v1/card/' + a.fp, { as: b })).status).toBe(404);
    expect((await call('GET', '/v1/me', { as: a })).status).toBe(401);
  });
});

describe('expiry', () => {
  it('deletes mail after 30 days, ended sessions, old pairing boxes', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    await call('POST', '/v1/send', { as: a, body: { envs: [{ env: sealTo(a, b.box, 32768) }] } });
    const before = await E.DB.prepare('SELECT r2 FROM mail WHERE to_fp = ?').bind(b.fp).first<{ r2: string }>();
    expect(await E.BLOBS.head(before!.r2)).not.toBeNull();
    const out = await expire(E, T0 + 31 * DAYMS);
    expect(out.mail).toBeGreaterThanOrEqual(1);
    expect(out.sessions).toBeGreaterThanOrEqual(2);
    expect(await E.DB.prepare('SELECT 1 FROM mail WHERE to_fp = ?').bind(b.fp).first()).toBeNull();
    expect(await E.BLOBS.head(before!.r2)).toBeNull();
    expect(await E.DB.prepare('SELECT 1 FROM sessions WHERE fp = ?').bind(a.fp).first()).toBeNull();
  });
});

describe('the push mailbox', () => {
  it('a WebSocket per device hears "something new", with no content', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const ctx = createExecutionContext();
    const res = await route(E, new Request('https://relay.test/v1/live', { headers: { upgrade: 'websocket', authorization: 'Bearer ' + b.token } }), ctx, T0);
    expect(res.status).toBe(101);
    const ws = res.webSocket!;
    const got: string[] = [];
    ws.accept();
    ws.addEventListener('message', e => got.push(String(e.data)));
    await call('POST', '/v1/send', { as: a, body: { envs: [{ env: sealTo(a, b.box) }] } });
    for (let i = 0; i < 50 && got.length < 2; i++) await new Promise(r => setTimeout(r, 10));
    expect(JSON.parse(got[0]).t).toBe('hello');
    expect(JSON.parse(got[1])).toEqual({ t: 'mail' });
    ws.close();
    expect((await route(E, new Request('https://relay.test/v1/live', { headers: { authorization: 'Bearer ' + b.token } }), ctx, T0)).status).toBe(426);
    void H;
  });
});

describe('expiry cost (2026-12-20)', () => {
  it('counts go by day range, week rows by their own; the hourly run leaves the daily tidying alone', async () => {
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10), now = T0 + 20 * DAYMS;
    const who = 'c'.repeat(64);
    for (const [d, what] of [[day(T0), 'send'], [day(now - DAYMS), 'send'], ['w' + day(T0 - 7 * DAYMS), 'name_week'], ['w' + day(now - 2 * DAYMS), 'name_week']]) {
      await E.DB.prepare('INSERT INTO counts (day, who, what, n, bytes) VALUES (?, ?, ?, 1, 0)').bind(d, who, what).run();
    }
    await E.DB.prepare('INSERT INTO sessions (tok_hash, fp, dev, made, exp) VALUES (?, ?, ?, ?, ?)').bind('d'.repeat(64), who, 'dev', T0, T0 + 1).run();
    const hourly = await expire(E, now, false);
    const left = await E.DB.prepare('SELECT COUNT(*) AS n FROM sessions WHERE tok_hash = ?').bind('d'.repeat(64)).first<{ n: number }>();
    expect(hourly.counts).toBeUndefined();
    expect(left!.n).toBe(1);
    const daily = await expire(E, now);
    const kept = (await E.DB.prepare('SELECT day FROM counts WHERE who = ? ORDER BY day').bind(who).all<{ day: string }>()).results.map(r => r.day);
    expect(daily.counts).toBeGreaterThanOrEqual(2);   // other tests' counts of that day go too
    expect(kept).toEqual([day(now - DAYMS), 'w' + day(now - 2 * DAYMS)]);
    expect(daily.sessions).toBeGreaterThanOrEqual(1);
  });
  it('the acks of expiring mail go with it', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    const sent = await j<{ results: { id: string }[] }>(await call('POST', '/v1/send', { as: a, body: { envs: [{ env: sealTo(a, b.box) }] } }));
    await E.DB.prepare('INSERT INTO mail_ack (to_fp, id, dev) VALUES (?, ?, ?)').bind(b.fp, sent.results[0].id, 'another-device').run();
    const out = await expire(E, T0 + 31 * DAYMS, false);
    expect(out.mail_ack).toBe(1);
    expect(await E.DB.prepare('SELECT 1 FROM mail_ack WHERE to_fp = ?').bind(b.fp).first()).toBeNull();
  });
});
