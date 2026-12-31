// Thanks to supporters: notices from Ko-fi, the post in the channel, the names under a release, and changing one.
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, beforeEach, expect, test } from 'vitest';
import worker from '../src/index';
import { ONCE, shownName, supporters, thanksCard } from '../src/supporters';
import { DAY, env, MIN, World } from './world';

let w: World, n = 0;
const E = env as typeof env & { KOFI_TOKEN?: string };
beforeEach(async () => { E.KOFI_TOKEN = 'made-up-token'; w = new World(); w.notice = 25; await w.start(); await w.ten(); });
afterEach(() => { w.stop(); E.KOFI_TOKEN = undefined; });

async function ask(path: string, body?: string): Promise<Response> {
  const ctx = createExecutionContext();
  const r = await worker.fetch(new Request(`https://bot.test${path}`, body === undefined ? {} : { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': String(new TextEncoder().encode(body).length) } }), env, ctx);
  await waitOnExecutionContext(ctx);
  return r;
}
const kofi = (more: object = {}) => ask('/support/kofi', String(new URLSearchParams({ data: JSON.stringify({
  verification_token: 'made-up-token', message_id: `m${++n}`, type: 'Donation', is_public: true, from_name: 'Ada', message: 'secret words', amount: '3.00', currency: 'USD', email: 'ada@example.test',
  is_subscription_payment: false, is_first_subscription_payment: false, ...more }) })));
const monthly = (first: boolean, more: object = {}) => kofi({ type: 'Subscription', is_subscription_payment: true, is_first_subscription_payment: first, ...more });
const wall = () => w.said(w.named('🔥・supporters')[0].id);
const list = async (v: string) => (await ask(`/supporters/${v}`)).json();
const release = async (v: string) => { w.release = `v${v}`; await w.ten(); };

test('the channel is made once, open to read and closed to write; a public tip is thanked there within a minute, once', async () => {
  expect(w.named('🔥・supporters')).toHaveLength(1); expect(wall()).toHaveLength(1);
  expect(w.sees('ada', w.named('🔥・supporters')[0].id)).toBe(true);
  expect((await kofi({ message_id: 'same' })).status).toBe(200); expect((await kofi({ message_id: 'same' })).status).toBe(200);
  await w.minute(); await w.minute(); await w.ten();
  expect(wall()).toHaveLength(2); expect(wall()[1]).toContain('**Ada** now supports Pantheon, as one of its founding supporters.');
  expect(w.said('43').at(-1)).toContain('New supporter');
  // Nothing of what Ko-fi sends beyond the name is kept or shown, and which tip brought how much isn't either.
  const all = JSON.stringify([await w.rows('SELECT * FROM supporters'), await w.rows('SELECT * FROM state'), w.calls]);
  for (const x of ['secret words', '3.00', 'example.test', 'made-up-token']) expect(all).not.toContain(x);
  expect(await w.failures()).toEqual([]);
});

test('a private tip, a link as a name and a word from the library show no name', async () => {
  await env.DB.prepare("INSERT INTO nominations (word, k, kind, place, state, at) VALUES ('Bad Word', 'bad word', 'insult', 'chat', 'yes', 1)").run();
  await kofi({ is_public: false }); await kofi({ from_name: 'join discord.gg/x' }); await kofi({ from_name: 'a bad word b' });
  await w.minute();
  expect(wall().slice(1).every((x) => x.includes('Somebody now supports'))).toBe(true);
  expect(wall()).toHaveLength(4);
  expect([' Ko-fi Supporter', '', '\u202e\u200b', 'x@y.zz', 'see evil.com now', '...'].map(shownName)).toEqual([null, null, null, null, null, null]);
  expect(shownName(' Zoë \n the  Great ')).toBe('Zoë the Great'); expect([...shownName('é'.repeat(99))!]).toHaveLength(40);
});

test('only Ko-fi itself gets in, and only with a tip', async () => {
  expect((await kofi({ verification_token: 'other' })).status).toBe(401); expect((await kofi({ verification_token: undefined })).status).toBe(400);
  expect((await ask('/support/kofi', 'data=nonsense')).status).toBe(400); expect((await ask('/support/kofi')).status).toBe(404); expect((await ask('/support/other', 'x')).status).toBe(404);
  expect((await ask('/support/kofi', 'x'.repeat(20_001))).status).toBe(413);
  expect((await kofi({ type: 'Shop Order' })).status).toBe(200);
  E.KOFI_TOKEN = undefined; expect((await kofi()).status).toBe(404);
  expect(await w.rows('SELECT * FROM supporters')).toEqual([]);
});

test('a monthly supporter is thanked for the first payment, stays active while they pay, and is gone after', async () => {
  await monthly(true); await w.minute();
  await w.pass(31 * DAY, DAY); await monthly(false); await w.minute();
  expect(wall()).toHaveLength(2); expect(wall()[1]).toContain('every month');
  await w.pass(20 * DAY, DAY); await release('0.2.0');
  await w.pass(20 * DAY, DAY); await release('0.2.1');
  expect(await list('0.2.0')).toEqual({ names: ['Ada'], others: false }); expect(await list('0.2.1')).toEqual({ names: [], others: false });
}, 60_000);

test('a release names who is active then, each once, and the website gets the same names', async () => {
  await kofi(); await kofi({ from_name: 'ADA' }); await kofi({ from_name: '*Ben*' }); await kofi({ is_public: false });
  w.tick(MIN); await release('0.2.0');
  const post = w.said('20').at(-1)!;
  expect(post).toContain('Pantheon 0.2.0 is out'); expect(post).toContain('**Ada**, **\\*Ben\\*** and others who would rather not be named');
  expect(await list('0.2.0')).toEqual({ names: ['Ada', '*Ben*'], others: true });
  await w.pass(ONCE + DAY, DAY); await release('0.2.1');
  expect(w.said('20').at(-1)).not.toContain('keep the fire lit');
  expect(await list('0.2.0')).toMatchObject({ names: ['Ada', '*Ben*'] });   // that post stays as it was
  const r = await ask('/supporters/0.2.0'); expect(r.headers.get('Access-Control-Allow-Origin')).toBe('https://www.pantheon-labs-hq.com');
  expect((await supporters(new Request('https://bot.test/supporters/now', { headers: { Origin: 'https://pantheon-labs-hq.com' } }), env, 'now', Date.now())).headers.get('Access-Control-Allow-Origin')).toBe('https://pantheon-labs-hq.com');
  for (const odd of ['9.9.9', 'x', "0.2.0'", '']) expect(await list(odd)).toEqual({ names: [], others: false });
  expect((thanksCard({ names: Array.from({ length: 60 }, (_, i) => `${i} ${'*'.repeat(37)}`), others: true }) as { description: string }).description.length).toBeLessThan(4096);
}, 60_000);

test('an Admin changes or takes away a name: everywhere it stands, and for the next payment too', async () => {
  await monthly(true); await w.minute(); w.tick(MIN); await release('0.2.0');
  const press = () => w.press('admin', '43', 'Change the name'), card = () => [...w.room('43').messages.values()].find((m) => World.words(m).includes('New supporter'))!;
  const id = (await w.row('SELECT id FROM supporters')).id;
  expect((await w.pressId('mod', '43', `supporter:name:${id}`)).text).toContain('takes an Admin');
  expect(await w.fill('admin', '43', await press(), { name: 'see www.evil.test' }, card())).toContain("can't be shown");
  await w.fill('admin', '43', await press(), { name: 'Countess' }, card());
  expect(wall()[1]).toContain('**Countess**'); expect(w.said('20').at(-1)).toContain('**Countess**'); expect(w.said('20').at(-1)).toContain('0.2.0 is out');
  w.tick(30 * DAY); await monthly(false);
  expect((await w.rows('SELECT name FROM supporters')).map((r) => r.name)).toEqual(['Countess', 'Countess']);
  await w.fill('admin', '43', await press(), { name: '' }, card());
  expect(wall()[1]).toContain('Somebody'); expect(w.said('20').at(-1)).not.toContain('Countess'); expect(await list('0.2.0')).toEqual({ names: [], others: true });
  expect(JSON.stringify(await w.rows('SELECT name FROM supporters'))).not.toContain('Ada');
  expect(await w.failures()).toEqual([]);
});

test('before the privacy notice covers it: no channel and no name', async () => {
  w.stop(); w = new World(); await w.start(); await w.ten();
  expect(w.named('🔥・supporters')).toEqual([]);
  await kofi(); await w.minute();
  expect(await w.rows('SELECT name, told FROM supporters')).toEqual([{ name: null, told: 0 }]);
  w.notice = 25; await w.ten(); await w.ten(); await w.minute();
  expect(wall()[1]).toContain('Somebody');
});

test('switched off, nothing is posted, also not later; a deleted channel is made again; after a year all is gone', async () => {
  await env.DB.prepare("INSERT INTO settings (k, v) VALUES ('SUPPORT', '0')").run();
  await kofi(); await w.minute();
  await env.DB.exec("DELETE FROM settings WHERE k = 'SUPPORT'"); await w.minute();
  expect(wall()).toHaveLength(1);
  w.rooms.delete(w.named('🔥・supporters')[0].id);
  await kofi({ from_name: 'Ben' }); await w.minute(); await w.ten(); await w.minute();
  expect(wall().join()).toContain('**Ben**');
  w.tick(367 * DAY); await w.ten(); await w.ten();
  expect((await w.rows('SELECT name FROM supporters')).map((r) => r.name)).toEqual(['Ada', 'Ben']);   // founders stay
  expect(wall().join()).not.toContain('**Ben**');
}, 60_000);

test('the goal: milestones are posted once, founders are those who paid before it was reached, and their names stay', async () => {
  const goal = async () => (await list('now') as { goal: object, founders: string[] });
  expect((await goal()).goal).toMatchObject({ dollars: 120, percent: 1 });
  await kofi({ amount: '29.00' }); await kofi({ amount: '29.00', message_id: 'again' }); await kofi({ amount: '29.00', message_id: 'again' }); await kofi({ amount: '50.00', currency: 'EUR', from_name: 'Eva' });
  await w.minute(); await w.minute();
  expect(wall().filter((x) => x.includes('% of the way'))).toHaveLength(1); expect(wall().at(-1)).toContain('25% of the way'); expect(wall().at(-1)).toContain('**Ada**, **Eva**');
  await monthly(true, { amount: '61.00', from_name: 'Ben' }); await w.minute();   // from 49% to 100%
  expect(wall().at(-1)).toContain('the goal is reached'); expect(wall().join()).not.toContain('75%');
  await kofi({ from_name: 'Late' }); await w.minute();
  expect(wall().at(-1)).toContain('**Late** now supports Pantheon. Thank'); expect(wall().at(-1)).not.toContain('founding');
  expect(await list('now')).toMatchObject({ names: ['Ada', 'Eva', 'Ben', 'Late'], founders: ['Ada', 'Eva', 'Ben'], goal: { percent: 100 } });
  w.tick(367 * DAY); await w.ten(); await w.ten();
  expect(await list('now')).toMatchObject({ names: [], founders: ['Ada', 'Eva', 'Ben'] });
  expect(w.made).toEqual(['Supporter']);
}, 60_000);

test("Ko-fi's role goes right above Supporter once, and never above the staff", async () => {
  await w.ten();
  const id = (await w.rows("SELECT v FROM state WHERE k = 'supporters_role'"))[0].v as string, start = w.ladder;
  const run = async (kofiAt: number, supporterAt: number, room = 0) => {
    await E.DB.prepare("DELETE FROM state WHERE k = 'supporters_order'").run();
    w.ladder = start.map((r) => ({ ...r, position: r.position + (r.position > 2 ? room : 0) }));
    w.ladder.push({ id, name: 'Supporter', position: supporterAt, permissions: '0' }, { id: '20', name: 'Ko-fi Bot', position: kofiAt, permissions: '0', tags: { bot_id: '77' } });
    w.tick(600_000); await w.ten();
    const p = (x: string) => w.ladder.find((r) => r.id === x)!.position;
    return { ok: p('20') > p(id) && p('20') < p('11') && p('11') < p('12') && p('12') < p('900r') && p('900r') < p('13'), done: (await w.rows("SELECT v FROM state WHERE k = 'supporters_order'")).length };
  };
  for (const [k, s, room] of [[1, 1, 0], [1, 2, 3], [1, 1, 3], [6, 1, 3], [2, 1, 0]]) expect({ k, s, ...await run(k, s, room) }).toEqual({ k, s, ok: true, done: 1 });
  expect(await run(12, 1, 3)).toEqual({ ok: false, done: 0 });   // above the bot: it can't be moved
  await E.DB.prepare("INSERT INTO state (k, v) VALUES ('supporters_order', 'x') ON CONFLICT DO UPDATE SET v = 'x'").run();
  w.ladder.find((r) => r.id === '20')!.position = 1; await w.ten();
  expect(w.ladder.find((r) => r.id === '20')!.position).toBe(1);   // once: afterwards the order is the owner's
});

test("the channel's first post gets new words once, in place", async () => {
  const id = w.named('🔥・supporters')[0].id, edits = () => w.calls.filter((c) => c.method === 'PATCH' && c.path.includes(`${id}/messages`)).length;
  await w.ten(); expect(edits()).toBe(0);
  await E.DB.prepare("DELETE FROM state WHERE k = 'supporters_words'").run();   // as before this was kept
  await w.ten(); await w.ten();
  expect(edits()).toBe(1); expect(wall()).toHaveLength(1); expect(wall()[0]).toContain('tick "Private message"');
});
