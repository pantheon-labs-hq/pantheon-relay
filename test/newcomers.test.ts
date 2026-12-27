// New players' daily limit for messages: 75 a day, the note at 50, what an admin sees of a player's traffic, and the
// higher limit an admin gives. The page's own sign-in is tested in mod.test.ts; here a session is made straight away.
import { beforeEach, describe, expect, it } from 'vitest';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { sha256Hex } from '../src/crypto';
import { expire } from '../src/cron';
import { forgetLimitsCache } from '../src/limits';
import { Office } from '../src/newcomers';
import { route } from '../src/router';
import { call, DAYMS, E, H, j, ready, sealTo, T0, type Player } from './helpers';

type O = Record<string, any>;
const MOD = 'https://mod.test';
const send = (from: Player, to: Player, n: number, now = T0) => call('POST', '/v1/send', { as: from, now, body: { envs: Array.from({ length: n }, () => ({ env: sealTo(from, to.box) })) } });
const nears = async () => (await E.DB.prepare('SELECT fp, n, max, seen FROM near_limit ORDER BY t').all<O>()).results;
const office = (after = 0) => new Office(createExecutionContext(), E).near(after);
// Someone signed in to the moderation page, whose passkey was used a moment ago.
async function staff(role: string) {
  const token = 'made-up-' + role + '-'.repeat(43 - 8 - role.length);
  const { id } = (await E.DB.prepare("INSERT INTO mod_staff (name, role, handle, made) VALUES ('Example', ?, 'x', ?) RETURNING id").bind(role, T0).first<{ id: number }>())!;
  await E.DB.prepare('INSERT INTO mod_passkeys (id, staff, label, alg, pub, made) VALUES (?, ?, ?, -7, ?, ?)').bind('key-' + role, id, 'Desk', '', T0).run();
  await E.DB.prepare('INSERT INTO mod_sessions (hash, staff, passkey, made, seen, touched) VALUES (?, ?, ?, ?, ?, ?)').bind(await sha256Hex(token), id, 'key-' + role, T0, T0, T0).run();
  return async (step: string, body: O = {}, now = T0) => {
    const ctx = createExecutionContext();
    const r = await route(E, new Request(MOD + '/v1/mod/' + step, { method: 'POST', headers: { origin: MOD, 'content-type': 'application/json', cookie: '__Host-moderation=' + token }, body: JSON.stringify(body) }), ctx, now);
    await waitOnExecutionContext(ctx);
    return r;
  };
}

beforeEach(async () => { for (const t of ['near_limit', 'grants', 'settings', 'mod_staff', 'mod_passkeys', 'mod_sessions', 'mod_log']) await E.DB.prepare('DELETE FROM ' + t).run(); forgetLimitsCache(); });

describe('new players and their daily limit', () => {
  it('75 a day in the first week, a note at 50 and not before, one a day; then the full limit without a note', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    expect((await send(a, b, 49)).status).toBe(200);
    expect(await nears()).toEqual([]);
    expect((await send(a, b, 2)).status).toBe(200);
    expect(await nears()).toEqual([{ fp: a.fp, n: 51, max: 75, seen: null }]);
    expect((await send(a, b, 24)).status).toBe(200);
    expect((await send(a, b, 1)).status).toBe(429);
    expect(await nears()).toHaveLength(1);
    const old = T0 + 8 * DAYMS;
    await E.DB.prepare('UPDATE sessions SET exp = ?').bind(old + DAYMS).run();
    for (let i = 0; i < 2; i++) expect((await send(a, b, 50, old)).status).toBe(200);
    expect(await nears()).toHaveLength(1);
  });
  it('a jump past the limit is noted too', async () => {
    const a = await ready('Ana'), b = await ready('Bo');
    await send(a, b, 40);
    expect((await send(a, b, 40)).status).toBe(429);
    expect(await nears()).toEqual([{ fp: a.fp, n: 40, max: 75, seen: null }]);
  });
  it('the bot learns when and how much, never who, and nothing an admin has dealt with', async () => {
    const a = await ready('Ana'), b = await ready('Bo'), admin = await staff('admin');
    await send(a, b, 50);
    expect(await office()).toEqual([{ t: T0, n: 50, max: 75 }]);
    expect(await office(T0)).toEqual([]);
    expect((await admin('grant', { fp: a.fp })).status).toBe(200);
    expect(await office()).toEqual([]);
  });
});

describe('the Traffic page', () => {
  it('shows an admin counts by day and hour, and nothing of what was sent or to whom', async () => {
    const a = await ready('Ana'), b = await ready('Bo'), admin = await staff('admin');
    await send(a, b, 50);
    const text = await (await admin('traffic')).text(), r = JSON.parse(text) as O;
    expect([r.near, r.total, r.players.length]).toEqual([1, 1, 1]);
    expect(r.players[0]).toMatchObject({ fp: a.fp, name: 'Ana', open: true, traffic: { max: 75, usual: 75, most: 300, grant: null } });
    expect(r.players[0].traffic.days[0]).toMatchObject({ send: 50, publish: 0, req: 0 });
    expect(r.players[0].traffic.hours).toEqual([{ t: T0, n: 50 }]);
    expect(text).not.toContain(b.fp); expect(text).not.toContain(b.box);
    expect((await j<O>(await admin('me'))).near).toBe(1);
    // Anyone can be opened from their reports, near the limit or not; that look is in the log.
    expect((await j<O>(await admin('traffic', { fp: b.fp }))).players[0]).toMatchObject({ fp: b.fp, open: false, traffic: { near: [] } });
    expect((await E.DB.prepare("SELECT fp FROM mod_log WHERE what = 'traffic'").all()).results).toEqual([{ fp: b.fp }]);
  });
  it('the whole relay in numbers and its 10 busiest players, today or in 7 days, with a line in the log', async () => {
    await E.DB.batch([E.DB.prepare('DELETE FROM counts'), E.DB.prepare('DELETE FROM usage'), E.DB.prepare('DELETE FROM sendlog')]);
    const admin = await staff('admin'), mod = await staff('mod'), all: Player[] = [];
    expect(await j<O>(await admin('stats'))).toMatchObject({ days: 1, all: 0, top: [], hours: [] });
    for (let i = 0; i < 12; i++) all.push(await ready('Player' + i));
    await E.DB.prepare('DELETE FROM counts').run();
    const day = (ago: number) => new Date(T0 - ago * DAYMS).toISOString().slice(0, 10), put = (ago: number, who: string, what: string, n: number, bytes = 0) => E.DB.prepare('INSERT INTO counts VALUES (?, ?, ?, ?, ?)').bind(day(ago), who, what, n, bytes).run();
    for (const [i, p] of all.entries()) await put(0, p.fp, 'send', i + 1, 100);
    await put(0, all[0].fp, 'publish', 40, 1000); await put(0, all[0].fp, 'req', 1); await put(0, all[1].fp, 'card_get', 200);   // looking up cards isn't sending
    await put(0, 'ip:x', 'new_identity', 500); await put(3, all[2].fp, 'send', 90); await put(7, all[3].fp, 'send', 999); await put(0, 'f'.repeat(64), 'send', 0);
    await E.DB.prepare('INSERT INTO usage VALUES (?1, 1234) ON CONFLICT (day) DO UPDATE SET requests = 1234').bind(day(0)).run();
    const text = await (await admin('stats')).text(), r = JSON.parse(text) as O;
    expect(r.top.map((p: O) => p.name)).toEqual(['Player0', ...Array.from({ length: 9 }, (_, i) => 'Player' + (11 - i))]);
    expect(r.top[0]).toEqual({ fp: all[0].fp, code: expect.any(String), name: 'Player0', send: 1, publish: 40, req: 1, fresh: true, standing: 'good', until: null });
    expect([r.all, r.week.length, r.cap]).toEqual([78 + 40, 7, 100000]);
    expect(r.week[0]).toEqual({ day: day(0), requests: expect.any(Number), send: 78, publish: 40, req: 1, bytes: 2200, players: 12 });
    expect(r.week[0].requests).toBeGreaterThanOrEqual(1234);
    expect(r.week[1]).toEqual({ day: day(1), requests: 0, send: 0, publish: 0, req: 0, bytes: 0, players: 0 });
    const week = await j<O>(await admin('stats', { days: 7 }));
    expect([week.top[0].name, week.top[0].send, week.all]).toEqual(['Player2', 93, 208]);
    // The two looks are one line; an hour later there is another. A moderator sees none of it.
    const lines = async () => (await E.DB.prepare("SELECT fp, detail FROM mod_log WHERE what = 'traffic'").all<O>()).results;
    expect(await lines()).toEqual([{ fp: null, detail: 'The busiest players' }]);
    await E.DB.prepare('UPDATE mod_sessions SET seen = ?').bind(T0 + H).run();   // still in use
    await admin('stats', {}, T0 + H + 1); expect(await lines()).toHaveLength(2);
    expect((await mod('stats')).status).toBe(403);
  });
  it('messages by hour for everyone together', async () => {
    await E.DB.prepare('DELETE FROM sendlog').run();
    const a = await ready('Ana'), b = await ready('Bo'), admin = await staff('admin');
    await send(a, b, 5); await send(b, a, 3);
    expect((await j<O>(await admin('stats'))).hours).toEqual([{ t: T0, n: 8 }]);
  });
  it('an admin gives more, is told again near the new limit, and takes it back', async () => {
    const a = await ready('Ana'), b = await ready('Bo'), admin = await staff('admin');
    await send(a, b, 50); await send(a, b, 25);
    for (const n of [75, 301, -1, 1.5, '100']) expect((await admin('grant', { fp: a.fp, send: n })).status).toBe(400);
    expect((await admin('grant', { fp: a.fp, send: 100 })).status).toBe(200);
    expect((await nears())[0].seen).toBe(T0);
    expect((await send(a, b, 4)).status).toBe(200);
    expect((await nears())[0]).toMatchObject({ n: 50, max: 75 });   // 79 of 100
    expect((await send(a, b, 1)).status).toBe(200);
    expect(await nears()).toEqual([{ fp: a.fp, n: 80, max: 100, seen: null }]);
    expect((await admin('grant', { fp: a.fp, send: 0 })).status).toBe(200);
    expect((await send(a, b, 1)).status).toBe(429);
    expect((await E.DB.prepare("SELECT detail FROM mod_log WHERE what = 'grant' ORDER BY id").all<O>()).results.map(x => x.detail)).toEqual(['100 messages a day', '75 messages a day']);
  });
  it('is for admins only, asks for a recent passkey, and refuses players past their first week', async () => {
    const a = await ready('Ana'), mod = await staff('mod'), admin = await staff('admin');
    for (const s of ['traffic', 'grant']) expect((await mod(s, { fp: a.fp })).status).toBe(403);
    expect((await j<O>(await mod('me'))).near).toBe(0);
    await E.DB.prepare('UPDATE mod_sessions SET touched = ?').bind(T0 - 2 * H).run();
    expect((await admin('grant', { fp: a.fp, send: 100 })).status).toBe(428);
    await E.DB.prepare('UPDATE mod_sessions SET touched = ?').bind(T0).run();
    await E.DB.prepare('UPDATE keys SET made = ? WHERE fp = ?').bind(T0 - 8 * DAYMS, a.fp).run();
    expect((await admin('grant', { fp: a.fp, send: 100 })).status).toBe(400);
    expect((await admin('grant', { fp: 'f'.repeat(64) })).status).toBe(404);
  });
  it('the player gets it with their data; it goes with the identity, and by itself', async () => {
    const a = await ready('Ana'), b = await ready('Bo'), admin = await staff('admin');
    await send(a, b, 50); await send(b, a, 50);
    for (const p of [a, b]) await admin('grant', { fp: p.fp, send: 200 });
    const mine = await j<O>(await call('GET', '/v1/export', { as: a }));
    expect(mine.nearLimit).toHaveLength(1); expect(mine.raisedLimit).toEqual([{ send: 200, t: T0 }]);
    expect((await call('POST', '/v1/forget', { as: a, body: {} })).status).toBe(200);
    expect((await nears()).map(x => x.fp)).toEqual([b.fp]);
    await expire(E, T0 + 8 * DAYMS);
    expect((await E.DB.prepare('SELECT * FROM grants').all()).results).toEqual([]);
    expect(await nears()).toHaveLength(1);
    await expire(E, T0 + 15 * DAYMS);
    expect(await nears()).toEqual([]);
  });
});
