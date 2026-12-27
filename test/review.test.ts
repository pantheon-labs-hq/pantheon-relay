// The security and stability review of 2026-12-25: each test is one problem found then, with made-up players.
import { describe, expect, it } from 'vitest';
import { b64u, randomBytes } from '../src/bytes';
import { expire } from '../src/cron';
import { ipNet } from '../src/iphash';
import { HttpError, readBody } from '../src/http';
import { forgetLimitsCache } from '../src/limits';
import { standingFromActions } from '../src/store';
import { hubFor } from '../src/hub';
import { admin, call, DAYMS, E, edKey, j, newId, player, ready, register, scopeEnv, sealTo, signCard, signIn, signList, T0 } from './helpers';
import { runInDurableObject } from 'cloudflare:test';

type Items = { items: { id: string, from?: string }[] };
const inbox = async (p: Parameters<typeof signIn>[0], now = T0) => (await j<Items>(await call('GET', '/v1/inbox', { as: p, now }))).items;
const boxOwner = async (box: string) => (await E.DB.prepare('SELECT fp FROM boxes WHERE box_pub = ?').bind(box).first<{ fp: string }>())?.fp;

describe('a mailbox key belongs to the identity that published it first', () => {
  it('a new identity\'s card cannot take another player\'s mailbox', async () => {
    const victim = await ready('Vic'), friend = await ready('Fay'), thief = await player('Eve');
    thief.box = victim.box;
    thief.card = await signCard(thief, thief.dl, thief.devs[0], 1);
    const r = await call('POST', '/v1/card', { as: thief, body: { card: thief.card } });
    expect(r.status).toBe(409);
    expect((await j(r)).error).toBe('box_taken');
    expect(await boxOwner(victim.box)).toBe(victim.fp);
    expect(await E.DB.prepare('SELECT 1 FROM keys WHERE fp = ?').bind(thief.fp).first()).toBeNull();
    const env = sealTo(friend, victim.box);
    await call('POST', '/v1/send', { as: friend, body: { envs: [{ env }] } });
    expect((await inbox(victim)).map(i => i.id)).toEqual([env.id]);
  });
  it('nor can a known identity\'s newer card, also for a mailbox its owner has replaced', async () => {
    const victim = await ready('Vic'), thief = await ready('Eve'), old = victim.box;
    const steal = async (box: string, seq: number) => call('POST', '/v1/card', { as: thief, token: null, body: { card: await signCard({ ...thief, box }, thief.dl, thief.devs[0], seq) } });
    expect((await steal(old, 2)).status).toBe(409);
    victim.box = b64u(randomBytes(32));
    expect((await call('POST', '/v1/card', { as: victim, token: null, body: { card: await signCard(victim, victim.dl, victim.devs[0], 2) } })).status).toBe(200);
    expect((await steal(old, 2)).status).toBe(409);
    expect(await boxOwner(old)).toBe(victim.fp);
    expect(await boxOwner(victim.box)).toBe(victim.fp);
    // The owner may go back to a mailbox key of their own.
    victim.box = old;
    expect((await call('POST', '/v1/card', { as: victim, token: null, body: { card: await signCard(victim, victim.dl, victim.devs[0], 3) } })).status).toBe(200);
    expect((await E.DB.prepare('SELECT until FROM boxes WHERE box_pub = ?').bind(old).first<{ until: number | null }>())!.until).toBeNull();
  });
  it('the migration gives a taken mailbox back when one card names it, and leaves it when two do', async () => {
    const victim = await ready('Vic'), thief = await ready('Eve'), sql = (E as unknown as { TEST_MIGRATIONS: { name: string, queries: string[] }[] }).TEST_MIGRATIONS.find(m => m.name.startsWith('0009'))!.queries;
    const repair = async () => { for (const q of sql) if (!q.includes('CREATE INDEX')) await E.DB.prepare(q).run(); };
    await E.DB.prepare('UPDATE boxes SET fp = ?, until = 5 WHERE box_pub = ?').bind(thief.fp, victim.box).run();
    await repair();
    expect(await boxOwner(victim.box)).toBe(victim.fp);
    await E.DB.prepare('DELETE FROM boxes WHERE box_pub = ?').bind(victim.box).run();
    await repair();
    expect(await boxOwner(victim.box)).toBe(victim.fp);
    await E.DB.prepare('UPDATE boxes SET fp = ? WHERE box_pub = ?').bind(thief.fp, victim.box).run();
    await E.DB.prepare('UPDATE keys SET box_pub = ? WHERE fp = ?').bind(victim.box, thief.fp).run();
    await repair();
    expect(await boxOwner(victim.box)).toBe(thief.fp);
    // The README's way out: the taker's identity is erased, and the owner's next Connect takes the mailbox back.
    expect((await admin('erase', { fp: thief.fp, confirm: thief.fp, reason: 'Took a mailbox' })).status).toBe(200);
    expect((await j(await call('POST', '/v1/card', { as: victim, token: null, body: { card: victim.card } }))).result).toBe('same');
    expect(await boxOwner(victim.box)).toBe(victim.fp);
  });
});

describe('a feed says nothing to someone it is not shared with', () => {
  it('a stranger gets one fixed tag whatever the player does; a reader sees each change; taking a reader away ends it', async () => {
    const a = await ready('Ana'), friend = await ready('Fay'), stranger = await ready('Sam'), scope = newId();
    const acl = (readers: string[]) => call('POST', '/v1/acl', { as: a, body: { scopes: [{ scope, readers }] } });
    const publish = () => call('POST', '/v1/publish', { as: a, body: { envs: [{ env: scopeEnv(a, scope) }] } });
    const one = async (p: typeof a, held = '') => { const r = await call('GET', '/v1/feed/' + a.fp, { as: p, headers: held ? { 'if-none-match': held } : {} }); return { status: r.status, tag: r.headers.get('etag')! }; };
    const many = async (p: typeof a, held: string) => (await j<{ feeds: Record<string, { etag: string, unchanged?: boolean, items?: unknown[] }> }>(await call('POST', '/v1/feeds', { as: p, body: { have: { [a.fp]: held } } }))).feeds[a.fp];
    await acl([friend.fp]); await publish();
    const s1 = await one(stranger), f1 = await one(friend);
    expect(s1).toEqual({ status: 200, tag: '"f0"' });
    expect(f1.tag).not.toBe('"f0"');
    expect((await one(friend, f1.tag)).status).toBe(304);
    await publish();
    expect((await one(stranger, s1.tag)).status).toBe(304);
    expect(await many(stranger, '')).toEqual({ etag: '"f0"', items: [], next: null });
    expect(await many(stranger, '"f0"')).toEqual({ etag: '"f0"', unchanged: true });
    const f2 = await one(friend, f1.tag);
    expect(f2.status).toBe(200);
    expect((await many(friend, f1.tag)).items).toHaveLength(2);
    // Tags are random, so two of them do not tell how much happened between.
    expect(Math.abs(Number(f2.tag.slice(2, -1)) - Number(f1.tag.slice(2, -1)))).toBeGreaterThan(1000);
    await acl([]);
    expect(await one(friend, f2.tag)).toEqual({ status: 200, tag: '"f0"' });
    await publish();
    expect((await one(friend, '"f0"')).status).toBe(304);
    await acl([friend.fp]);   // back again: "f0" is not taken for the newest
    expect((await many(friend, '"f0"')).items).toHaveLength(3);
  });
});

describe('storage keeps nothing that no row holds', () => {
  const stored = async () => (await E.BLOBS.list({ prefix: 'b/' })).objects.length;
  it('a large body sent or published under an id used before is not kept, and the first one stays', async () => {
    const a = await ready('Ana'), b = await ready('Bo'), scope = newId(), start = await stored();
    const e1 = scopeEnv(a, scope, '', 32768), e2 = { ...scopeEnv(a, scope, '', 32768), id: e1.id };
    for (const env of [e1, e1, e2]) expect((await call('POST', '/v1/publish', { as: a, body: { envs: [{ env }] } })).status).toBe(200);
    expect(await stored()).toBe(start + 1);
    const m1 = sealTo(a, b.box, 32768), m2 = { ...sealTo(a, b.box, 32768), id: m1.id };
    for (const env of [m1, m1, m2]) expect((await call('POST', '/v1/send', { as: a, body: { envs: [{ env }] } })).status).toBe(200);
    expect(await stored()).toBe(start + 2);
    for (const [table, who] of [['feed', a.fp], ['mail', b.fp]]) {
      const row = await E.DB.prepare('SELECT r2 FROM ' + table + ' WHERE ' + (table === 'feed' ? 'owner' : 'to_fp') + ' = ?').bind(who).first<{ r2: string }>();
      expect(await E.BLOBS.head(row!.r2)).not.toBeNull();
    }
  });
  it('a slot replaced by an id used before keeps its body; of two envelopes for one slot in a call the later one stays', async () => {
    const a = await ready('Ana'), scope = newId(), slot = newId(), start = await stored();
    const other = scopeEnv(a, scope), first = scopeEnv(a, scope, slot, 32768), clash = { ...scopeEnv(a, scope, slot, 32768), id: other.id };
    for (const env of [other, first, clash]) await call('POST', '/v1/publish', { as: a, body: { envs: [{ env }] } });
    const row = await E.DB.prepare('SELECT id, r2 FROM feed WHERE owner = ? AND slot = ?').bind(a.fp, slot).first<{ id: string, r2: string }>();
    expect(row!.id).toBe(first.id);
    expect(await E.BLOBS.head(row!.r2)).not.toBeNull();
    expect(await stored()).toBe(start + 1);
    const slot2 = newId(), x = scopeEnv(a, scope, slot2, 32768), y = scopeEnv(a, scope, slot2, 32768);
    const r = await j<{ results: { ok: boolean }[] }>(await call('POST', '/v1/publish', { as: a, body: { envs: [{ env: x }, { env: y }] } }));
    expect(r.results.map(i => i.ok)).toEqual([true, true]);
    expect((await E.DB.prepare('SELECT id FROM feed WHERE owner = ? AND slot = ?').bind(a.fp, slot2).all<{ id: string }>()).results.map(i => i.id)).toEqual([y.id]);
    expect(await stored()).toBe(start + 2);
  });
  it('one identity\'s large parts have a total cap; replacing a slot does not count twice', async () => {
    const a = await ready('Ana'), scope = newId(), slot = newId();
    await E.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('limits', ?)").bind(JSON.stringify({ feed_store_bytes: 60000 })).run();
    forgetLimitsCache();
    const put = async (s: string) => (await call('POST', '/v1/publish', { as: a, body: { envs: [{ env: scopeEnv(a, scope, s, 32768) }] } })).status;
    expect(await put(slot)).toBe(200);
    expect(await put(slot)).toBe(200);
    expect(await put('')).toBe(400);
    expect((await call('POST', '/v1/publish', { as: a, body: { envs: [{ env: scopeEnv(a, scope) }] } })).status).toBe(200);
    await E.DB.prepare("DELETE FROM settings WHERE k = 'limits'").run();
  });
  it('the hourly tidying takes more large bodies than one statement can name', async () => {
    const st = Array.from({ length: 250 }, (_, i) => E.DB.prepare("INSERT INTO mail (to_fp, id, rt, exp, size, r2) VALUES ('made-up', ?, 1, 2, 1, ?)").bind('id' + i, 'b/xx/' + i));
    await E.DB.batch(st);
    expect((await expire(E, T0, false)).mail).toBeGreaterThanOrEqual(250);
    expect(await E.DB.prepare("SELECT 1 FROM mail WHERE to_fp = 'made-up'").first()).toBeNull();
  });
});

describe('one identity cannot use up the day for everyone', () => {
  it('reader lists, refused keys and taking a name out have daily limits or write nothing the second time', async () => {
    const a = await ready('Ana'), fp = (n: number) => n.toString(16).padStart(64, '0');
    const acl = (from: number) => call('POST', '/v1/acl', { as: a, body: { scopes: Array.from({ length: 10 }, (_, s) => ({ scope: newId(), readers: Array.from({ length: 200 }, (_, i) => fp(from + s * 200 + i)) })) } });
    expect([(await acl(0)).status, (await acl(5000)).status, (await acl(9000)).status, (await acl(20000)).status]).toEqual([200, 200, 200, 429]);
    const refuse = (b: unknown) => call('POST', '/v1/refuse', { as: a, body: b });
    const list = Array.from({ length: 1000 }, (_, i) => fp(i));
    expect([(await refuse({ add: list })).status, (await refuse({ remove: list })).status, (await refuse({ add: list })).status, (await refuse({ remove: list })).status]).toEqual([200, 200, 200, 429]);
    const count = async () => (await E.DB.prepare('SELECT COUNT(*) AS n FROM klog').first<{ n: number }>())!.n;
    const off = () => call('POST', '/v1/name', { as: a, token: null, body: { list: false } });
    await off();
    const n = await count();
    expect(await j(await off())).toEqual({ listed: false });
    expect(await count()).toBe(n);
  });
  it('an ack of mail that is not there writes nothing, also with two devices', async () => {
    const a = await ready('Ana');
    await E.DB.prepare('INSERT INTO devices (fp, dev, added, removed) VALUES (?, ?, 1, NULL)').bind(a.fp, 'second').run();
    expect((await call('POST', '/v1/ack', { as: a, body: { ids: [newId(), newId()] } })).status).toBe(200);
    expect(await E.DB.prepare('SELECT 1 FROM mail_ack WHERE to_fp = ?').bind(a.fp).first()).toBeNull();
  });
  it('the addresses of one IPv6 home count as one', async () => {
    expect(ipNet('2001:db8:1:2:aaaa::1', 32, 64)).toBe(ipNet('2001:0db8:0001:0002:ffff:1:2:3', 32, 64));
    expect(ipNet('2001:db8::1', 32, 64)).toBe('2001:db8:0:0');
    expect(ipNet('2001:db8::1', 24, 48)).toBe('2001:db8:0');
    expect(ipNet('::1', 32, 64)).toBe('0:0:0:0');
    expect(ipNet('::ffff:192.0.2.9', 24, 48)).toBe('192.0.2');
    expect(ipNet('192.0.2.9', 32, 64)).toBe('192.0.2.9');
    const got = [];
    for (let i = 0; i < 6; i++) { const p = await player('P' + i); p.ip = '2001:db8:77:1::' + (i + 1); got.push((await call('POST', '/v1/card', { as: p, body: { card: p.card } })).status); }
    expect(got).toEqual([201, 201, 201, 201, 201, 429]);
  });
});

describe('odd requests get an answer in words', () => {
  it('a stray % in a friend code is a bad code, not a server error', async () => {
    const a = await ready('Ana');
    expect((await call('GET', '/v1/card/%E0%A4%A%AAAAAAAAAAAA', { as: a })).status).toBe(400);
  });
  it('a body sent without its length is stopped at the cap', async () => {
    let made = 0;
    const body = new ReadableStream<Uint8Array>({ pull(c) { made++; if (made > 1000) c.close(); else c.enqueue(new Uint8Array(1024)); } });
    const req = new Request('https://relay.test/v1/ack', { method: 'POST', body });
    await expect(readBody(req, 4096)).rejects.toBeInstanceOf(HttpError);
    expect(made).toBeLessThan(20);
    const small = new Request('https://relay.test/v1/ack', { method: 'POST', body: new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array([1, 2])); c.enqueue(new Uint8Array([3])); c.close(); } }) });
    expect([...await readBody(small, 4096)]).toEqual([1, 2, 3]);
  });
});

describe('moderation steps', () => {
  const act = (p: { fp: string }, what: string, days: number | undefined, now: number) => admin(what, { fp: p.fp, reason: 'Rule 1', notice: 'Made up.', ...(days === undefined ? {} : { days }) }, now);
  const standing = async (p: Awaited<ReturnType<typeof ready>>, now: number) => { await signIn(p, now); return (await j(await call('GET', '/v1/me', { as: p, now }))).standing; };
  it('after a ban has lapsed a limit and a warning count again', async () => {
    const a = await ready('Ana');
    await act(a, 'ban', 7, T0);
    expect(await j(await act(a, 'warn', undefined, T0 + DAYMS))).toMatchObject({ standing: 'banned' });
    expect(await j(await act(a, 'limit', 7, T0 + 8 * DAYMS))).toMatchObject({ standing: 'limited' });
    expect(await standing(a, T0 + 9 * DAYMS)).toBe('limited');
  });
  it('a warning does not end a limit that still runs', async () => {
    const a = await ready('Ana');
    await act(a, 'limit', 7, T0);
    expect(await j(await act(a, 'warn', undefined, T0 + 1))).toMatchObject({ standing: 'limited' });
    expect(await j(await act(a, 'warn', undefined, T0 + 8 * DAYMS))).toMatchObject({ standing: 'warned' });
  });
  it('forgetting and coming back does not turn a ban into a later warning', async () => {
    const a = await ready('Ana');
    await act(a, 'ban', 0, T0); await act(a, 'warn', undefined, T0 + 1);
    expect(await standingFromActions(E, a.fp, T0 + 2)).toMatchObject({ state: 'banned' });
    await call('POST', '/v1/forget', { as: a, token: null, body: {} });
    await register(a, T0 + 5);
    expect(await standing(a, T0 + 6)).toBe('banned');
  });
  it('reports closed as abuse lower that reporter\'s next ones', async () => {
    const by = await ready('Rae'), now = T0 + 8 * DAYMS, got: number[] = [];
    await signIn(by, now);
    for (let i = 0; i < 4; i++) {
      const target = await ready('T' + i, now);
      const { id } = await j<{ id: number }>(await call('POST', '/v1/report', { as: by, now, body: { target: target.fp, reason: 'spam' } }));
      got.push((await E.DB.prepare('SELECT weight FROM reports WHERE id = ?').bind(id).first<{ weight: number }>())!.weight);
      await admin('resolve', { report: id, state: 'abuse' }, now);
    }
    expect(got).toEqual([1, 0.5, 0.25, 0]);
  });
  it('more than 100 open reports: the total, and the next page', async () => {
    const before = (await j<{ total: number }>(await admin('reports', {}))).total;
    await E.DB.batch(Array.from({ length: 130 }, (_, i) => E.DB.prepare("INSERT INTO reports (target, by_fp, reason, lane, t) VALUES ('x', 'y', 'spam', 'normal', ?)").bind(i)));
    const one = await j<{ total: number, reports: { id: number }[] }>(await admin('reports', {})), two = await j<{ reports: { id: number }[] }>(await admin('reports', { skip: 100 }));
    expect(one.total).toBe(before + 130);
    expect(one.reports).toHaveLength(100);
    expect(new Set([...one.reports, ...two.reports].map(r => r.id)).size).toBe(before + 130);
  });
});

// The review of 2026-12-27: what one identity may keep or change in a day is counted the same way on every path.
describe('the same counts on every path', () => {
  const limitsAre = async (o: Record<string, number>) => { await E.DB.prepare("INSERT OR REPLACE INTO settings (k, v) VALUES ('limits', ?)").bind(JSON.stringify(o)).run(); forgetLimitsCache(); };
  const asBefore = async () => { await E.DB.prepare("DELETE FROM settings WHERE k = 'limits'").run(); forgetLimitsCache(); };
  it('a device list that comes with a card counts as one sent by itself', async () => {
    const a = await ready('Ana'), got: number[] = [];
    for (let seq = 2; seq <= 7; seq++) {
      const extra = await edKey();
      const dl = await signList(a.rec, { p: 'PNDL1', id: a.rec.pub, seq, made: T0, devs: [a.dl.devs[0], { k: extra.pub, label: 'L', since: T0 }] });
      got.push((await call('POST', '/v1/card', { as: a, token: null, body: { card: await signCard(a, dl, a.devs[0], seq) } })).status);
    }
    expect(got).toEqual([200, 200, 200, 200, 200, 429]);
    expect((await E.DB.prepare('SELECT dl_seq FROM keys WHERE fp = ?').bind(a.fp).first<{ dl_seq: number }>())!.dl_seq).toBe(6);
  });
  it('a feed holds a fixed number of parts; a slot\'s new version and a delete still go through', async () => {
    const a = await ready('Ana'), scope = newId(), slot = newId();
    await limitsAre({ feed_rows: 3 });
    try {
      const put = async (...envs: ReturnType<typeof scopeEnv>[]) => (await call('POST', '/v1/publish', { as: a, body: { envs: envs.map(env => ({ env })) } })).status;
      const first = scopeEnv(a, scope);
      expect(await put(first, scopeEnv(a, scope))).toBe(200);
      expect(await put(scopeEnv(a, scope), scopeEnv(a, scope))).toBe(400);
      expect(await put(scopeEnv(a, scope, slot))).toBe(200);
      expect(await put(scopeEnv(a, scope))).toBe(400);
      expect(await put(scopeEnv(a, scope, slot))).toBe(200);
      expect((await call('POST', '/v1/delete', { as: a, body: { ids: [first.id] } })).status).toBe(200);
      expect(await put(scopeEnv(a, scope))).toBe(200);
    } finally { await asBefore(); }
  });
  it('sealed evidence is kept only while the relay has a report key', async () => {
    const a = await ready('Ana'), b = await ready('Bo'), keep = E.REPORT_KEY;
    const kept = async () => {
      const { id } = await j<{ id: number }>(await call('POST', '/v1/report', { as: b, body: { target: a.fp, reason: 'spam', evidence: 'c2VhbGVk' } }));
      return (await E.DB.prepare('SELECT evidence FROM reports WHERE id = ?').bind(id).first<{ evidence: string | null }>())!.evidence;
    };
    expect(await kept()).toBeNull();
    try { (E as { REPORT_KEY: string }).REPORT_KEY = 'made-up'; expect(await kept()).toBe('c2VhbGVk'); } finally { (E as { REPORT_KEY: string }).REPORT_KEY = keep; }
  });
  it('the hub remembers only tags that exist, and a bounded number of them', async () => {
    const hub = hubFor(E, '00'), key = (n: number) => 'f:' + n.toString(16).padStart(64, '0');
    await hub.bumpVersion(key(1));
    expect(await hub.versions([key(1), key(2), key(3)])).toEqual([expect.any(Number), 0, 0]);
    await runInDurableObject(hub, (o) => {
      const { vers } = o as unknown as { vers: Map<string, number> };
      expect(vers.has(key(1))).toBe(true);
      expect(vers.has(key(2))).toBe(false);
      for (let n = 0; n < 60_000; n++) vers.set('x' + n, 1);
    });
    await hub.bumpVersion(key(4));
    await runInDurableObject(hub, (o) => { expect((o as unknown as { vers: Map<string, number> }).vers.size).toBeLessThan(20_001); });
    expect((await hub.versions([key(1)]))[0]).toBeGreaterThan(0);
  });
});
