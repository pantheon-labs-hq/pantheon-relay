// Whole days on the made-up server (test/world.ts): what members and staff do there, and what is left of it afterwards.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DAY, env, HOUR, MIN, OUTSIDE_MOST, World } from './world';

vi.setConfig({ testTimeout: 60_000 });   // days take a while
let w: World;
beforeEach(async () => { w = await new World().start(); });
afterEach(() => w.stop());
const cases = (name: string) => w.rows('SELECT kind, staff_id, reason, until FROM cases WHERE user_id = ? ORDER BY id', w.who(name).id);

test('a newcomer, from joining to an appeal', async () => {
  const zoe = w.join('zoe');
  expect(await w.command('zoe', 'status', {}, '24')).toContain('0.1.9');
  expect(await w.command('zoe', 'help', { about: 'install' }, '24')).toBeTruthy();
  expect(await w.command('zoe', 'notify', {}, '24')).toContain('Done');
  expect(zoe.roles).toEqual(['10']);
  expect(await w.command('zoe', 'warn', { user: 'ada', reason: 'no reason' }, '24')).toContain('for the staff');
  const rude = w.write('zoe', '24', 'You are all idiots');
  expect(await w.report('ada', '24', rude)).toContain('Thank you');
  expect((await w.press('helper', '21', 'Mark as handled')).type).toBe(7);
  expect(w.said('21').at(-1)).toContain('Handled by');
  expect(await w.command('helper', 'warn', { user: 'zoe', reason: 'Insults' })).toContain('Warnings in the last year: 1');
  w.tick(HOUR);
  expect(await w.command('helper', 'timeout', { user: 'zoe', length: 1440, reason: 'Again' })).toContain('up to 1 hour');
  expect(await w.command('helper', 'timeout', { user: 'zoe', length: 60, reason: 'Again' })).toContain('Timed out');
  expect(Date.parse(zoe.until!)).toBe(w.now + HOUR);
  await w.pass(2 * HOUR);
  expect(await w.command('mod', 'kick', { user: 'zoe', reason: 'And again' })).toContain('Removed');
  expect(zoe.here).toBe(false);
  zoe.here = true;
  expect(await w.command('mod', 'ban', { user: 'zoe', length: 1, reason: 'Came back for more', delete: 3600 })).toContain('Banned');
  expect(w.dms.get('zoe')).toHaveLength(4);
  await w.pass(DAY - 10 * MIN); expect(w.bans.has(zoe.id)).toBe(true);
  await w.pass(20 * MIN); expect(w.bans.has(zoe.id)).toBe(false);
  expect(w.said('22').some((x) => /ban ended/.test(x))).toBe(true);
  zoe.here = true;
  const t = await w.ticket('zoe', 'appeal', 'I was not that bad');
  expect(['mod', 'admin', 'owner', 'zoe'].every((x) => w.sees(x, t.room!.id))).toBe(true);
  expect(['helper', 'ada'].some((x) => w.sees(x, t.room!.id))).toBe(false);
  expect((await w.press('mod', '21', 'Claim')).text).toContain('somebody else');
  expect((await w.press('mod2', '21', 'Claim')).text).toContain('It is yours');
  expect(await w.fill('mod2', t.room!.id, await w.press('mod2', t.room!.id, 'Close'), { outcome: 'The warning was a mistake', again: 'yes' })).toBe('Closed.');
  expect(await w.command('mod2', 'pardon', { case: (await w.row("SELECT id FROM cases WHERE kind = 'warning'")).id, reason: 'A mistake' })).toContain('Struck out');
  await w.pass(DAY + 20 * MIN);
  expect(w.rooms.has(t.room!.id)).toBe(false);
  expect(await w.command('mod', 'history', { user: 'zoe' })).toMatch(/struck out[\s\S]*Ticket/);
  expect(await w.failures()).toEqual([]);
});

test('roles are given by an Admin, and count at once', async () => {
  expect(await w.command('mod', 'role', { user: 'ada', role: 'helper' }, '21', 'give')).toContain('for the staff');
  expect(await w.command('admin', 'role', { user: 'ada', role: 'helper' }, '21', 'give')).toContain('now a Helper');
  expect(await w.command('ada', 'warn', { user: 'ben', reason: 'Spam' })).toContain('Warned');
  expect(await w.command('admin', 'role', { user: 'ada', role: 'helper' }, '21', 'take')).toContain('no longer');
  expect(await w.command('ada', 'warn', { user: 'ben', reason: 'Spam' })).toContain('for the staff');
});

test('two staff ban the same person at once: it still ends', async () => {
  const ada = w.who('ada');
  await Promise.all([w.command('mod', 'ban', { user: 'ada', length: 1, reason: 'Spam one' }), w.command('mod2', 'ban', { user: 'ada', length: 1, reason: 'Spam two' })]);
  expect(w.bans.has(ada.id)).toBe(true);
  await w.pass(DAY + 20 * MIN, HOUR);
  expect(w.bans.has(ada.id)).toBe(false);
});

test('a longer ban at the same moment is not cut short by the shorter one', async () => {
  const ada = w.who('ada');
  await Promise.all([w.command('mod', 'ban', { user: 'ada', length: 1, reason: 'Spam one' }), w.command('mod2', 'ban', { user: 'ada', length: 7, reason: 'Spam two' })]);
  const kept = await cases('ada');
  expect(kept).toHaveLength(1);
  await w.pass(DAY + 20 * MIN, HOUR);
  expect(w.bans.has(ada.id)).toBe(kept[0].until > w.now);
});

test('Discord breaks after it acted: the case stays, and a timed ban still ends', async () => {
  for (const [who, f] of [['ada', 'lost'], ['ben', 502]] as const) {
    const id = w.who(who).id;
    w.fault = (c) => { if (!(c.method === 'PUT' && c.path.endsWith(`/bans/${id}`))) return undefined; w.bans.set(id, c.reason); return f; };
    expect(await w.command('mod', 'ban', { user: who, length: 1, reason: 'Spam' })).toContain('Check whether it happened');
    w.fault = () => undefined;
    expect(await cases(who)).toHaveLength(1);
    expect(w.said('22').at(-1)).toContain('not confirmed');
  }
  await w.pass(DAY + 20 * MIN, HOUR);
  expect(w.bans.size).toBe(0);
});

test('a ban for good that two agreed on takes the place of one that ends', async () => {
  const ada = w.who('ada');
  expect(await w.command('mod', 'ban', { user: 'ada', length: 0, reason: 'Threats' })).toContain('needs a second');
  expect(await w.command('mod2', 'ban', { user: 'ada', length: 1, reason: 'Until we have decided' })).toContain('Banned');
  w.tick(MIN);
  await w.press('admin', '21', 'Approve the ban');
  expect(w.said('21').join()).toContain('Banned for good');
  await w.pass(2 * DAY, HOUR);
  expect(w.bans.has(ada.id)).toBe(true);
  expect((await cases('ada')).at(-1)).toMatchObject({ kind: 'ban', until: null });
});

test('old work that can never be done does not hold up the rest', async () => {
  const old = w.now - 400 * DAY;
  for (let n = 0; n < 12; n++) {
    await env.DB.prepare('INSERT INTO posts (message_id, channel_id, at) VALUES (?, ?, ?)').bind(`bad${n}`, '43', old + n).run();
    await env.DB.prepare('INSERT INTO bans (user_id, case_id, until) VALUES (?, 1, ?)').bind(`90000${n}`, old + n).run();
    await env.DB.prepare('INSERT INTO open_cases (thread_id, user_id, staff_id, at) VALUES (?, ?, ?, ?)').bind(`bad${n}`, '1', '2', old + n).run();
    await env.DB.prepare("INSERT INTO tickets (user_id, kind, room, at, closed) VALUES (?, 'report', ?, ?, ?)").bind(`9${n}`, `bad${n}`, w.now, old + n).run();
  }
  const ada = w.who('ada');
  await w.command('mod', 'ban', { user: 'ada', length: 1, reason: 'Spam' });
  const t = await w.ticket('ben'), mine = w.write('Pantheon', '21', 'an old line');
  await w.press('ben', t.room!.id, 'Close').then((a) => w.pressId('ben', t.room!.id, a.data.components[0].components[0].custom_id));
  await env.DB.prepare('INSERT INTO posts (message_id, channel_id, at) VALUES (?, ?, ?)').bind(mine.id, '21', old + 100).run();
  w.fault = (c) => /bad\d+|90000\d+/.test(c.path) ? 403 : undefined;
  await w.pass(3 * DAY, HOUR);
  expect(w.bans.has(ada.id)).toBe(false);
  expect(w.rooms.has(t.room!.id)).toBe(false);
  expect(w.room('21').messages.has(mine.id)).toBe(false);
});

test('two staff open a case about the same person at once: one post', async () => {
  const said = await Promise.all([w.command('mod', 'case', { user: 'ada', reason: 'Difficult' }), w.command('helper', 'case', { user: 'ada', reason: 'Hard to say' })]);
  expect([...w.rooms.values()].filter((r) => r.parent_id === '41')).toHaveLength(1);
  expect(said.filter((x) => x.startsWith('Opened'))).toHaveLength(1);
  const id = [...w.rooms.values()].find((r) => r.parent_id === '41')!.id;
  expect(await w.fill('mod', id, await w.press('mod', id, 'Close this case'), { outcome: 'A talk was enough' })).toBe('Closed.');
  expect(w.room(id)).toMatchObject({ archived: true, locked: true, applied_tags: ['52'] });
  expect(await w.command('helper', 'case', { user: 'ada', reason: 'Once more' })).toContain('Opened');
});
test('a case post that Discord refuses can be tried again', async () => {
  w.fault = (c) => c.path.endsWith('/threads') ? 500 : undefined;
  expect(await w.command('mod', 'case', { user: 'ada', reason: 'Difficult' })).not.toContain('Opened');
  w.fault = () => undefined;
  expect(await w.command('mod', 'case', { user: 'ada', reason: 'Difficult' })).toContain('Opened');
});

const call = async (who: string, room: string) => { const a = await w.press(who, room, 'Ask for a voice call'); return w.pressId(who, room, a.data.components[0].components[0].custom_id); };
test('a voice call in a ticket: one question, one room, and it goes when nobody is in it', async () => {
  const { room } = await w.ticket('ada'); await w.press('helper', room!.id, 'Claim (staff)');
  await Promise.all([call('ada', room!.id), call('helper', room!.id)]);
  expect(w.said(room!.id).filter((x) => x.includes('would like to talk'))).toHaveLength(1);
  const asked = (await w.row('SELECT asked_by FROM ticket_calls')).asked_by === w.who('ada').id;
  await Promise.all([w.press(asked ? 'helper' : 'ada', room!.id, 'Agree'), w.press(asked ? 'helper' : 'ada', room!.id, 'Agree')]);
  expect(w.named(`call-1`).length + w.named(`call-${(await w.row('SELECT id FROM tickets')).id}`).length).toBe(1);
  const voice = [...w.rooms.values()].find((r) => r.name.startsWith('call-'))!;
  expect(w.sees('mod', voice.id)).toBe(false); expect(w.sees('helper', voice.id)).toBe(true);
  w.voice.set(w.who('ada').id, voice.id);
  await w.pass(HOUR); expect(w.rooms.has(voice.id)).toBe(true);
  w.voice.clear();
  await w.pass(20 * MIN); expect(w.rooms.has(voice.id)).toBe(false);
});

test('a room somebody deleted by hand: its ticket is over, and nobody is reminded of it', async () => {
  const { room } = await w.ticket('ada');
  w.rooms.delete(room!.id);
  await w.pass(3 * DAY, HOUR);
  expect(await w.row('SELECT outcome, room_gone FROM tickets')).toEqual({ outcome: 'The room was gone', room_gone: 1 });
  expect(w.said('43').filter((x) => x.includes('still waiting'))).toHaveLength(0);
  expect(w.said('21').at(-1)).toContain('**Room:** closed');
});

test('a room that Discord made without answering is not left behind', async () => {
  let once = true;
  w.fault = (c) => c.method === 'POST' && c.path === '/guilds/1/channels' && c.body.name.startsWith('ticket-') && once ? (once = false, 'lost') : undefined;
  const first = await w.ticket('ada');
  expect(first.text).toContain("didn't work");
  await w.pass(30 * MIN);
  expect([...w.rooms.values()].filter((r) => r.name.startsWith('ticket-'))).toEqual([]);
  const { room } = await w.ticket('ada'); expect(room).toBeTruthy();
  await w.press('helper', room!.id, 'Claim (staff)');
  await call('ada', room!.id); once = true;
  w.fault = (c) => c.method === 'POST' && c.path === '/guilds/1/channels' && c.body.name.startsWith('call-') && once ? (once = false, 'lost') : undefined;
  await w.press('helper', room!.id, 'Agree');
  await w.pass(30 * MIN);
  expect([...w.rooms.values()].filter((r) => r.name.startsWith('call-'))).toEqual([]);
});

const nominate = (who: string, words: string, where = 'both') => w.command(who, 'nominate', { words, kind: 'insult', where, reason: 'Heard it today' });
test('a word goes from a nomination into the filter, and out again', async () => {
  expect(await w.command('helper', 'nominate', { words: 'blorp', kind: 'insult', where: 'chat', reason: 'Bad' })).toContain('for the staff');
  const said = await Promise.all([nominate('mod', 'blorp'), nominate('mod2', 'Blorp')]);
  expect(said.filter((x) => x.startsWith('Nominated'))).toHaveLength(1);
  expect(w.blocked('ada', 'you blorp')).toBe(false);
  expect((await w.press('mod', '21', 'Approve')).text).toContain('The owner decides');
  await Promise.all([w.press('owner', '21', 'Approve'), w.press('owner', '21', 'Approve')]);
  expect(w.blocked('ada', 'you blorp')).toBe(true); expect(w.blocked('helper', 'you blorp')).toBe(false);
  expect(w.said('22').filter((x) => x.includes('Library: approved'))).toHaveLength(1);
  await w.press('owner', '21', 'Take it out again');
  expect(w.blocked('ada', 'you blorp')).toBe(false); expect(w.rules.size).toBe(0);
});
test('the filter rule is made once, whatever Discord answers', async () => {
  await nominate('mod', 'blorp');
  let once = true;
  w.fault = (c) => c.method === 'POST' && c.path.endsWith('/rules') && once ? (once = false, 'lost') : undefined;
  await w.press('owner', '21', 'Approve');
  await w.pass(30 * MIN);
  await w.press('owner', '21', 'Approve');
  expect(w.rules.size).toBe(1); expect(w.blocked('ada', 'blorp')).toBe(true);
  await nominate('mod', 'glarf'); w.rules.clear();   // somebody deleted the rule by hand
  await w.press('owner', '21', 'Approve');
  expect(w.rules.size).toBe(1); expect(w.blocked('ada', 'glarf')).toBe(true);
});

test("one of the server's posts that can't be written does not stop the others", async () => {
  await env.DB.batch(['{emoji:nobody} one', 'two', 'three'].map((t, n) => env.DB.prepare('INSERT INTO server_posts (id, position, channel, text) VALUES (?, ?, ?, ?)').bind(`p${n}`, n, '19', t)));
  await w.pass(30 * MIN);
  expect(w.said('19').join()).toMatch(/two[\s\S]*three/);
  expect((await w.failures()).length).toBeGreaterThan(0);
});
test("a page of the handbook that can't be written does not stop the others", async () => {
  await env.DB.batch(['one', 'two', 'three'].map((t, n) => env.DB.prepare("INSERT INTO staff_docs (id, kind, title, text, level, position) VALUES (?, 'sop', ?, ?, ?, ?)").bind(`s${n}`, t, `about ${t}`, n === 0 ? 2 : 1, n)));
  w.fault = (c) => c.method === 'POST' && c.path === '/channels/46/messages' ? 403 : undefined;
  await w.pass(30 * MIN);
  expect(w.said('45').join()).toMatch(/two[\s\S]*three[\s\S]*The rest of the handbook/);
});

test('what the staff are to be told comes later when Discord is down at that moment', async () => {
  await w.command('mod', 'case', { user: 'ada', reason: 'Difficult' });
  await w.command('mod', 'ban', { user: 'ben', length: 0, reason: 'Threats' });
  await w.pass(11 * HOUR, HOUR);
  w.fault = (c) => c.method === 'POST' && c.path.endsWith('/messages') ? 503 : undefined;
  await w.pass(3 * HOUR);
  w.fault = () => undefined;
  await w.pass(HOUR);
  expect(w.said('21').filter((x) => x.includes('Still waiting for a second person'))).toHaveLength(1);
  w.fault = (c) => c.method === 'POST' && c.path.endsWith('/messages') ? 503 : undefined;
  await w.pass(3 * DAY, HOUR);
  w.fault = () => undefined;
  await w.pass(HOUR);
  expect(w.said('21').filter((x) => x.includes('in three days, so it is gone'))).toHaveLength(1);
  // The Monday after.
  await w.pass(3 * DAY + 5 * HOUR, HOUR);
  w.tick(Date.parse('2027-03-08T14:00:00Z') - w.now);
  w.fault = (c) => c.method === 'POST' && c.path.endsWith('/messages') ? 503 : undefined;
  await w.pass(2 * HOUR); w.fault = () => undefined; await w.pass(HOUR);
  expect(w.said('43').filter((x) => x.includes('Cases still open'))).toHaveLength(1);
});

test('two timeouts at once: one counts, and Discord and the record agree on it', async () => {
  const ada = w.who('ada');
  const said = await Promise.all([w.command('mod', 'timeout', { user: 'ada', length: 1440, reason: 'Spam' }), w.command('helper', 'timeout', { user: 'ada', length: 10, reason: 'Spam' })]);
  expect(said.filter((x) => x.includes('Somebody else is giving'))).toHaveLength(1);
  const kept = await cases('ada');
  expect(kept).toHaveLength(1); expect(Date.parse(ada.until!)).toBe(kept[0].until);
  w.tick(MIN);   // a moment later the longer one is taken
  if (kept[0].until < w.now + HOUR) expect(await w.command('mod', 'timeout', { user: 'ada', length: 1440, reason: 'Spam' })).toContain('Timed out');
});

test('a raid: the staff hear of it once, pause joining, and the raiders go', async () => {
  await w.pass(HOUR);
  for (let n = 0; n < 30; n++) { w.join(`raider${n}`); if (n % 10 === 9) { w.tick(MIN); await w.minute(); } }
  await w.pass(5 * MIN, MIN);
  expect(w.said('21').filter((x) => x.includes('Many people are joining'))).toHaveLength(1);
  await w.press('mod', '21', 'Pause joining for an hour');
  expect(Date.parse(w.incidents.invites_disabled_until!)).toBe(w.now + HOUR);
  const said: string[] = [];
  for (let n = 0; n < 30; n++) said.push(await w.command('mod', 'ban', { user: `raider${n}`, length: 7, reason: 'Raid' }));
  expect(said.filter((x) => x.startsWith('Banned'))).toHaveLength(25);
  for (let n = 25; n < 30; n++) expect(await w.command('mod2', 'ban', { user: `raider${n}`, length: 7, reason: 'Raid' })).toContain('Banned');
  await w.press('mod2', '21', 'Let people in again');
  expect(w.incidents.invites_disabled_until).toBeNull();
  await w.pass(7 * DAY, HOUR);
  await w.pass(HOUR);
  expect(w.bans.size).toBe(0);
  expect(await w.failures()).toEqual([]);
  expect(w.most).toBeLessThanOrEqual(50);
});

test('a flood of reports and tickets ends at the limits, and the staff go on', async () => {
  const m = w.write('ada', '24', 'hello');
  const said: string[] = [];
  for (let n = 0; n < 110; n++) { if (n % 5 === 0) w.join(`flood${n}`); said.push(await w.report(`flood${n - n % 5}`, '24', m)); }
  expect(said.filter((x) => x.startsWith('Thank you'))).toHaveLength(100);
  expect(w.said('21').filter((x) => x.includes('Too many reports today'))).toHaveLength(1);
  const tickets = [];
  for (let n = 0; n < 45; n++) { w.join(`asker${n}`); tickets.push(await w.ticket(`asker${n}`)); }
  expect(tickets.filter((t) => t.room)).toHaveLength(40);
  expect(tickets.at(-1)!.text).toContain('All rooms are taken');
  expect(await w.command('helper', 'warn', { user: 'flood0', reason: 'Reports for fun' })).toContain('Warned');
  await w.pass(5 * HOUR);
  // Everyone who waits was told of, whatever else the runs had to do.
  expect((await w.row('SELECT COUNT(*) AS n FROM tickets WHERE reminded = 2')).n).toBe(40);
  expect(w.most).toBeLessThanOrEqual(OUTSIDE_MOST);
  expect(await w.failures()).toEqual([]);
});

test('much work at the same moment: every run stays inside the free plan, and all of it is done', async () => {
  await env.DB.batch(Array.from({ length: 10 }, (_, n) => env.DB.prepare('INSERT INTO server_posts (id, position, channel, text) VALUES (?, ?, ?, ?)').bind(`p${n}`, n, '19', `post ${n}`)));
  await env.DB.batch(Array.from({ length: 20 }, (_, n) => env.DB.prepare("INSERT INTO staff_docs (id, kind, title, text, level, position) VALUES (?, 'sop', ?, 'words', 1, ?)").bind(`s${n}`, `page ${n}`, n)));
  for (let n = 0; n < 25; n++) { w.join(`r${n}`); await w.command('mod', 'ban', { user: `r${n}`, length: 1, reason: 'Raid' }); }
  for (let n = 0; n < 15; n++) { w.join(`t${n}`); await w.ticket(`t${n}`); }
  const old = [...w.room('21').messages.keys()];
  for (let n = 0; n < 30; n++) { const m = w.write('Pantheon', '21', `old ${n}`); await env.DB.prepare('INSERT INTO posts (message_id, channel_id, at) VALUES (?, ?, 1)').bind(m.id, '21').run(); }
  w.tick(DAY); w.release = 'v0.2.0';
  w.most = 0;
  await w.pass(5 * HOUR);
  expect(w.most).toBeLessThanOrEqual(OUTSIDE_MOST);
  expect(await w.failures()).toEqual([]);
  expect(w.bans.size).toBe(0);
  expect(w.said('19')).toHaveLength(10); expect(w.said('45')).toHaveLength(21);
  expect(w.said('20').filter((x) => x.includes('0.2.0 is out'))).toHaveLength(1);
  expect(w.said('21').filter((x) => x.startsWith('old'))).toHaveLength(0);
  expect(old.length).toBeGreaterThan(0);
});
