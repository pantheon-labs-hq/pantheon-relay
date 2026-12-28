// The made-up server (test/world.ts) when things go wrong: Discord slow, silent or refusing, and a lost database.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { COPIED, LEFT_OUT } from '../src/backup';
import { DAY, env, HOUR, MIN, OUTSIDE_MOST, World } from './world';

/** Which dice, how many requests of a hundred fail, and whether the bot's own runs fall into the same moment as what the people do. */
const DAYS: [number, number, boolean][] = [[1, 10, false], [2, 35, true]];
vi.setConfig({ testTimeout: 60_000 });
let w: World;
beforeEach(async () => { w = await new World().start(); });
afterEach(() => w.stop());

test('three hours in which Discord answers nothing: afterwards all is as it should be', async () => {
  const { room } = await w.ticket('ada');
  await w.command('mod', 'ban', { user: 'ben', length: 1, reason: 'Spam' });
  await w.pass(22 * HOUR, HOUR);
  w.release = 'v0.2.0';
  w.fault = (c) => c.path.startsWith('http') ? undefined : 'dead';
  await w.press('helper', room!.id, 'Claim (staff)');
  expect(await w.command('mod', 'kick', { user: 'cleo', reason: 'Spam' })).toBe('');   // the answer can't arrive either
  await w.pass(3 * HOUR);
  w.fault = () => undefined;
  expect(w.bans.size).toBe(1);
  await w.pass(HOUR);
  expect(w.bans.size).toBe(0);
  expect(w.said('20').filter((x) => x.includes('0.2.0 is out'))).toHaveLength(1);
  expect((await w.row('SELECT staff_id FROM tickets')).staff_id).toBe('105');
});

test('a message whose answer was lost is not posted twice', async () => {
  w.release = 'v0.2.0';
  let once = true;
  w.fault = (c) => c.method === 'POST' && c.path === '/channels/20/messages' && once ? (once = false, 'lost') : undefined;
  await w.pass(HOUR);
  expect(w.said('20').filter((x) => x.includes('0.2.0 is out'))).toHaveLength(1);
});

const ticketRooms = () => [...w.rooms.values()].filter((r) => r.name.startsWith('ticket-')).map((r) => r.name);
test('two rooms whose answers were lost at the same moment are both taken away again', async () => {
  w.fault = (c) => c.method === 'POST' && c.path.endsWith('/channels') && /^ticket-/.test(c.body?.name) ? 'lost' : undefined;
  await w.ticket('ada'); await w.ticket('ben');
  expect(ticketRooms()).toHaveLength(2);
  w.fault = () => undefined;
  await w.pass(HOUR);
  expect(ticketRooms()).toEqual([]);
});

test('a ticket opened while the bot compares the rooms stays open', async () => {
  w.fault = (c) => c.method === 'POST' && c.path.endsWith('/channels') && /^ticket-/.test(c.body?.name) ? 'lost' : undefined;
  await w.ticket('ada');
  w.fault = () => undefined;
  // The bot has its list of rooms by the time it takes the useless one away.
  const real = globalThis.fetch;
  let opened = 0;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    if (init?.method === 'DELETE' && !opened++) await w.ticket('ben');
    return real(url, init);
  }) as typeof fetch;
  try { await w.pass(HOUR); } finally { globalThis.fetch = real; }
  expect(opened).toBeGreaterThan(0);
  expect(await w.rows('SELECT closed, room_gone FROM tickets')).toEqual([{ closed: null, room_gone: 0 }]);
  expect(ticketRooms()).toHaveLength(1);
});

/** What has to be true once the trouble is over and time has passed. */
async function inOrder(): Promise<void> {
  for (const [id] of w.bans) {
    const last = await w.row("SELECT until FROM cases WHERE user_id = ? AND kind = 'ban' ORDER BY id DESC LIMIT 1", id);
    expect(last, `the ban of ${id} has a case`).toBeTruthy(); expect(last.until, `the ban of ${id} should have ended`).toBeNull();
  }
  const tickets = await w.rows('SELECT * FROM tickets'), calls = await w.rows("SELECT room FROM ticket_calls WHERE state = 'open'");
  const mine = new Set([...tickets.filter((t) => !t.room_gone).map((t) => t.room), ...calls.map((c) => c.room)]);
  expect([...w.rooms.values()].filter((r) => /^(ticket|call)-/.test(r.name) && !mine.has(r.id)).map((r) => r.name), 'rooms nobody knows of').toEqual([]);
  expect(tickets.filter((t) => !t.closed && !w.rooms.has(t.room)), 'open tickets without a room').toEqual([]);
  expect(w.named('🕯️・talk-to-staff')).toHaveLength(1); expect(w.named('Private rooms').length).toBeLessThanOrEqual(1);
  const words = (await w.rows("SELECT word FROM nominations WHERE state = 'yes' AND place <> 'voice' ORDER BY id")).map((r) => r.word);
  expect([...w.rules.values()].flatMap((r) => r.trigger_metadata.keyword_filter)).toEqual(words);
  expect(w.rules.size).toBeLessThanOrEqual(1);
  expect(await w.rows("SELECT id FROM ban_asks WHERE state = 'busy'")).toEqual([]);
  expect(w.most).toBeLessThanOrEqual(OUTSIDE_MOST);
}

test.each(DAYS)('two days of everything at once (dice %i, trouble in %i%% of the requests, runs alongside: %s)', async (seed, bad, alongside) => {
  let s = seed * 7919;
  const chance = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }, pick = <T,>(l: T[]) => l[Math.floor(chance() * l.length)];
  const trouble = (c: { path: string }) => c.path.startsWith('http') || chance() * 100 > bad ? undefined : pick([500, 502, 503, 429, 'dead', 'lost', 'lost'] as const as (number | 'dead' | 'lost')[]);
  const players = ['ada', 'ben', 'cleo', 'dora', 'eli', 'finn', 'gus', 'hana'], staff = ['helper', 'helper2', 'mod', 'mod2', 'admin', 'owner'], mods = ['mod', 'mod2', 'admin', 'owner'];
  const press = async (who: string, room: string, name: string) => { try { return await w.press(who, room, name); } catch (e) { if (!/no button|sees|no room/.test(String(e))) throw e; return undefined; } };
  const open = () => [...w.rooms.values()].filter((r) => r.name.startsWith('ticket-'));
  const things: (() => Promise<unknown>)[] = [
    () => w.command(pick(staff), 'warn', { user: pick(players), reason: 'Rude' }),
    () => w.command(pick(staff), 'timeout', { user: pick(players), length: pick([10, 60, 1440]), reason: 'Rude' }),
    () => w.command(pick(mods), 'untimeout', { user: pick(players), reason: 'Enough' }),
    () => w.command(pick(mods), 'kick', { user: pick(players), reason: 'Rude' }),
    () => w.command(pick(mods), 'ban', { user: pick(players), length: pick([1, 1, 7, 0]), reason: 'Rude', ...(chance() < 0.2 && { emergency: true }) }),
    () => w.command(pick(mods), 'unban', { user: pick(players), reason: 'Forgiven' }),
    () => press(pick(mods), '21', pick(['Approve the ban', 'Decline', 'It was right'])),
    () => w.command(pick(staff), 'case', { user: pick(players), reason: 'Difficult' }),
    () => w.ticket(pick(players), pick(['report', 'appeal', 'private', 'staff'])),
    () => press(pick(staff), '21', 'Claim'),
    async () => { const r = pick(open()); if (!r) return; const who = pick(staff), form = await press(who, r.id, 'Close'); if (form?.type === 9) await w.fill(who, r.id, form, { outcome: 'Talked about it' }); },
    async () => { const r = pick(open()); if (!r) return; await press(pick(staff), r.id, 'Claim (staff)'); const who = pick([...staff, ...players]), a = await press(who, r.id, 'Ask for a voice call'); const id = a?.data.components?.[0]?.components[0].custom_id; if (id) await w.pressId(who, r.id, id); },
    async () => { const r = pick(open()); if (r) await press(pick([...staff, ...players]), r.id, pick(['Agree', 'Not now', 'End the call'])); },
    async () => { const r = pick(open()); if (r && chance() < 0.3) w.rooms.delete(r.id); },
    () => w.command(pick(mods), 'nominate', { words: `${pick(['blorp', 'glarf', 'snib', 'wozzle'])}`, kind: 'insult', where: pick(['chat', 'both', 'voice']), reason: 'Heard it' }),
    () => press('owner', '21', pick(['Approve', 'Take it out again', 'Decline'])),
    async () => { for (const p of players) if (!w.bans.has(w.who(p).id)) w.who(p).here = true; }
  ];
  w.fault = trouble;
  for (let n = 0; n < 144; n++) {
    await Promise.all([...Array.from({ length: Math.floor(chance() * 4) }, () => pick(things)()), ...(alongside ? [w.minute(), w.ten()] : [])]);
    await w.pass(20 * MIN);
  }
  w.fault = () => undefined;
  await w.pass(HOUR);
  await w.pass(8 * DAY, HOUR);
  await w.pass(HOUR);
  await inOrder();
});

test('the server goes on from a weekly copy', async () => {
  const later = w.join('later');
  await w.command('mod', 'ban', { user: 'ada', length: 7, reason: 'Spam' });
  await w.command('mod', 'warn', { user: 'ben', reason: 'Rude' });
  const { room } = await w.ticket('cleo');
  await w.press('helper', room!.id, 'Claim (staff)');
  await w.command('mod', 'nominate', { words: 'blorp', kind: 'insult', where: 'both', reason: 'Heard it' }); await w.press('owner', '21', 'Approve');
  await w.command('helper', 'case', { user: 'ben', reason: 'Difficult' });
  await env.DB.prepare("INSERT INTO staff_docs (id, kind, title, text) VALUES ('a', 'sop', 'One', 'It''s; \n\"quoted\"')").run();
  await w.pass(7 * DAY - HOUR, HOUR); await env.DB.exec("DELETE FROM state WHERE k = 'backup'"); await w.pass(HOUR, 10 * MIN);
  // After the copy, and lost with the database.
  const lost = await w.ticket('later');
  await w.command('mod', 'ban', { user: 'dora', length: 1, reason: 'Spam' });
  const files = (await env.BACKUPS!.list()).objects.map((o) => o.key).sort(), text = await (await env.BACKUPS!.get(files.at(-1)!))!.text();
  for (const t of [...Object.keys(COPIED), ...LEFT_OUT]) await env.DB.exec(`DELETE FROM ${t}`);
  await env.DB.exec('DELETE FROM sqlite_sequence');
  await env.DB.batch(text.split(/;\n(?=INSERT OR REPLACE INTO |$)/).filter((l) => l.trim()).map((l) => env.DB.prepare(l)));
  const count = w.room('21').messages.size, book = w.said('45').length;
  w.tick(10 * MIN); await w.ten(); await w.pass(HOUR);
  expect(await w.failures()).toEqual([]);
  expect(w.said('45')).toHaveLength(book); expect(w.rules.size).toBe(1); expect(w.blocked('ada', 'blorp')).toBe(true);
  expect(w.named('🕯️・talk-to-staff')).toHaveLength(1);
  expect(w.said('21').slice(count).filter((x) => /out|Boost/.test(x))).toEqual([]);
  expect((await w.press('helper', room!.id, 'Close')).type).toBe(9);
  expect(await w.command('mod', 'history', { user: 'ben' })).toContain('Rude');
  expect(w.rooms.has(lost.room!.id)).toBe(true);   // the bot no longer knows this one, and leaves it alone
  // Whoever was in it can open another one.
  expect((await w.ticket('later')).room).toBeTruthy();
  expect(later.here).toBe(true);
  await w.pass(2 * DAY, HOUR);
  expect(w.bans.has(w.who('ada').id)).toBe(false);
});
