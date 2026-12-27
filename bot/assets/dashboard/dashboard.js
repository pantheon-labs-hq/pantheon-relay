// The owner's dashboard. It only shows and asks: every right and every value is checked by the bot (src/dashboard.ts).
import { ago, bars, columnChart, dayName, empty, h, lineChart, meter, names, num, outside, postCard, table, time } from './parts.js';
import { blanks, fill } from './blanks.js';

const $ = (id) => document.getElementById(id);
const page = $('page');
let N, S, A, H, T, days = 30, serverProblem = '';   // the bot's numbers, the server as it is now, the answers, the handbook, the news templates
names.channel = (id) => S?.channels.find((c) => c.id === id)?.name ?? 'channel';

// ---- Talking to the bot ----
class Problem extends Error {}
async function api(path, body) {
  const r = await fetch(`api/${path}`, body ? body instanceof FormData ? { method: 'POST', body } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}).catch(() => { throw new Problem('The bot did not answer. Check your connection.'); });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'signin') { signInPage(); throw new Problem('You are signed out.'); }
  if (!r.ok) throw new Problem(data.problem ?? `The bot answered ${r.status}.`);
  return data;
}
function note(text, wrong = false) {
  const p = h('p', { class: wrong ? 'wrong' : undefined }, text);
  $('note').append(p); while ($('note').children.length > 3) $('note').firstChild.remove();
  setTimeout(() => p.remove(), wrong ? 9000 : 3500);
}
/** Sends a change, then loads what it touched and draws the page again. True when it worked. */
async function change(path, body, done = 'Saved') {
  try {
    await api(path, body);
    if (path === 'answer') A = undefined;
    if (path === 'handbook') H = undefined;
    if (['news', 'template', 'draft'].includes(path)) T = undefined;
    N = await api(`numbers?days=${days}`);
    note(done); await draw(); return true;
  } catch (e) { note(e.message, true); return false; }
}
function confirmBox(title, body, yes, danger = false) {
  const box = $('ask'), [no, ok] = box.querySelectorAll('button');
  box.querySelector('h2').textContent = title; box.querySelector('div').replaceChildren(...[body].flat());
  ok.textContent = yes; ok.className = danger ? 'danger' : '';
  return new Promise((done) => {
    no.onclick = () => box.close('no'); ok.onclick = () => box.close('yes'); box.returnValue = 'no';
    box.onclose = () => done(box.returnValue === 'yes'); box.showModal();
  });
}
/** Runs once at a time: the button rests until the work is done. */
const press = (work) => async (e) => { const b = e.currentTarget; b.disabled = true; try { await work(); } finally { b.disabled = false; } };

// ---- Numbers ----
const dayList = () => Array.from({ length: N.days }, (_, i) => N.first + i);
const perDay = (test) => { const m = new Map(); for (const c of N.counts) if (test(c.k)) m.set(c.day, (m.get(c.day) ?? 0) + c.n); return dayList().map((d) => m.get(d) ?? 0); };
const sum = (list) => list.reduce((a, b) => a + b, 0);
const total = (k) => sum(perDay((x) => x === k));
const isUse = (k) => k.startsWith('use:');
const tile = (name, value, more) => h('div', { class: 'card tile' }, name, h('b', {}, value), h('div', { class: 'dim' }, more));
const cardOf = (title, about, ...kids) => h('div', { class: 'card' }, h('h3', {}, title), about && h('small', {}, about), ...kids);
const state = (ok, title, text) => h('div', { class: `state ${ok ? 'good' : 'bad'}` }, h('i', { 'aria-hidden': 'true' }, ok ? '✓' : '!'), h('div', {}, h('b', {}, title), h('div', { class: 'dim' }, text)));
const signed = (n) => (n > 0 ? `+${num(n)}` : num(n));
const part = (n, all) => (all ? `${Math.round(100 * n / all)}%` : 'none yet');
const LEVEL = ['No boost level yet', 'Boost level 1', 'Boost level 2', 'Boost level 3'];

function range() {
  return h('div', { class: 'tabs', role: 'group', 'aria-label': 'Time shown' }, [7, 30, 90].map((d) => h('button', { 'aria-pressed': String(d === days), onclick: async () => {
    try { const n = await api(`numbers?days=${d}`); days = d; N = n; draw(); } catch (e) { note(e.message, true); }
  } }, `${d} days`)));
}
const heading = (title, ...right) => h('div', { class: 'row head' }, h('h2', {}, title), h('div', { class: 'row' }, ...right));
const memberChange = () => (N.sizes.length > 1 ? N.sizes.at(-1).members - N.sizes[0].members : null);
const asked = () => ({ answered: total('ask:answered'), choices: total('ask:choices'), nothing: total('ask:nothing') });

function health() {
  const ran = Number(N.state.ran ?? 0), misses = Number(N.state.relay ?? 0), today = Math.floor(N.now / 864e5);
  const errors = sum(N.errors.filter((e) => e.day >= today - 1).map((e) => e.n));
  const up = total('relay:up'), down = total('relay:down');
  return h('div', { class: 'card' }, h('h3', {}, 'Is everything working?'), h('div', {},
    state(N.now - ran < 25 * 6e4, N.now - ran < 25 * 6e4 ? 'The bot is running' : 'The bot has not woken up on time', ran ? `It last woke up by itself ${ago(ran, N.now)}. It does so every 10 minutes.` : 'It has not run since the dashboard was added.'),
    state(!misses, misses ? "Pantheon's server isn't answering" : "Pantheon's server is up", up + down ? `It answered ${(100 * up / (up + down)).toFixed(up && down ? 1 : 0)}% of checks in ${N.days} days.` : 'No checks counted yet.'),
    state(!errors, errors ? `${num(errors)} error${errors === 1 ? '' : 's'} since yesterday` : 'No errors since yesterday', errors ? h('a', { href: '#bot' }, 'See what failed') : 'Nothing the bot tried has failed.'),
    state(true, N.state.release ?? 'No release seen yet', 'The newest version the bot knows.')));
}
function waiting() {
  if (!S) return empty(serverProblem);
  const posts = S.forums.flatMap((f) => f.waiting.map((w) => ({ ...w, forum: f.name }))).sort((a, b) => a.at - b.at).slice(0, 8);
  if (!posts.length) return empty('Every open post has a reply.');
  return table(['Forum', 'Written', ''], posts.map((p) => [p.forum, ago(p.at), outside(`https://discord.com/channels/${S.id}/${p.id}`, 'Open in Discord')]));
}

function overview() {
  const uses = perDay(isUse), a = asked(), questions = sum(Object.values(a)), acts = sum(N.cases.map((c) => c.n)), diff = memberChange();
  const news = S?.roles.find((r) => r.id === N.roles.find((x) => x.k === 'ROLE_NEWS').v)?.held;
  return [
    heading('Overview', range()),
    h('section', { class: 'tiles' },
      tile('Members', S ? num(S.members) : '–', diff === null ? 'Change shows after a day' : `${signed(diff)} in ${N.days} days`),
      tile('Online now', S ? num(S.online) : '–', S ? `${part(S.online, S.members)} of members` : serverProblem),
      tile('Boosts', S ? num(S.boosts) : '–', S ? LEVEL[S.tier] : ''),
      tile('Get release news', news === undefined || news === null ? '–' : num(news), 'People with the role'),
      tile('Bot uses', num(sum(uses)), `${num(uses.at(-1))} today`),
      tile('Questions answered', part(a.answered, questions), `${num(questions)} asked with /ask`),
      tile('Reports', num(total('reported')), `In ${N.days} days`),
      tile('Staff actions', num(acts), `In ${N.days} days`)),
    h('div', { class: 'grid' },
      cardOf('Members', null, memberLine('members', 'Members')), cardOf('Bot uses by day', null, columnChart(dayList().map(dayName), [{ name: 'Uses', color: 'c4', values: uses }])),
      health(), cardOf('Posts nobody has replied to', 'Open posts in the forums, oldest first', waiting()))
  ];
}
const memberLine = (k, name, o) => lineChart(name, N.sizes.map((s) => ({ value: s[k], label: N.days === 7 ? time(s.hour * 36e5) : dayName(Math.floor(s.hour / 24)), short: dayName(Math.floor(s.hour / 24)) })), o);

function server() {
  if (!S) return [heading('Server'), empty(serverProblem)];
  const KIND = { 0: 'Text', 2: 'Voice', 5: 'News', 15: 'Forum' };
  return [
    heading('Server', range()),
    h('section', { class: 'grid' }, cardOf('Members', 'At the end of each day. Discord does not tell the bot who joins or leaves, so this shows only the difference.', memberLine('members', 'Members')),
      cardOf('Online', N.days === 7 ? 'Measured every hour' : 'The highest of each day', memberLine('online', 'Online', { zero: true }))),
    h('section', { class: 'grid' },
      ...S.forums.map((f) => cardOf(`Forum: ${f.name}`, `${num(f.open)} open post${f.open === 1 ? '' : 's'}, ${num(f.waiting.length)}${f.waiting.length === 10 ? ' or more' : ''} without a reply`, bars(Object.entries(f.marks).sort((a, b) => b[1] - a[1]), 'No open post has a tag.'))),
      cardOf('Posts nobody has replied to', 'Oldest first', waiting()),
      cardOf('Last message in each channel', 'When, not what: the bot cannot read messages.', table(['Channel', 'Kind', 'Last'], S.channels.map((c) => [h('span', {}, c.name, c.hidden && h('span', { class: 'tag' }, 'staff')), KIND[c.type], c.last ? ago(c.last) : 'none yet']))),
      cardOf('Roles', 'How many people hold each', table(['Role', 'People'], S.roles.filter((r) => !r.managed).map((r) => [r.name, r.held ?? '–']))))
  ];
}

/** Downloads of the app and updates, from GitHub's totals (src/downloads.ts). */
async function downloads() {
  const d = await api(`downloads?days=${days}`), late = d.read && N.now - d.read > 864e5;
  const all = (k) => sum(d.releases.map((r) => r[k])), byDay = (k) => dayList().map((day) => sum(d.days.filter((x) => x.day === day).map((x) => x[k])));
  const lately = (tag) => sum(d.days.filter((x) => x.tag === tag).map((x) => x.fresh + x.updates)), name = (r) => r.tag.replace(/^v/, '');
  const whole = (text) => h('span', { class: 'whole' }, text);   // a version is not broken in two on a phone
  const newest = d.releases[0], fresh = byDay('fresh'), updates = byDay('updates');
  const versions = (list) => table(['Version', 'Published', 'New downloads', 'Updates', `Last ${N.days} days`], list.map((r) => [whole(name(r)), whole(dayName(r.at / 864e5)), r.fresh, r.updates, lately(r.tag)]));
  if (!newest) return [heading('Downloads', range()), empty('Nothing read from GitHub yet. The bot asks every 10 minutes.')];
  return [
    heading('Downloads', range()),
    late && h('p', { class: 'bad mark' }, `GitHub last answered ${ago(d.read, N.now)}. These numbers are from then.`),
    h('section', { class: 'tiles' },
      tile('New downloads', num(all('fresh')), d.from ? `${num(sum(fresh))} in ${N.days} days` : 'All versions together'),
      tile('Updates', num(all('updates')), d.from ? `${num(sum(updates))} in ${N.days} days` : 'All versions together'),
      tile(`Updates to ${name(newest)}`, num(newest.updates), `The newest version, out since ${dayName(newest.at / 864e5)}`)),
    h('section', { class: 'grid' },
      cardOf('Downloads by day', d.from ? `Counted by day since ${dayName(d.from / 864e5)}. GitHub gives no dates, so earlier ones are only in the totals.` : 'The count by day starts within the hour.',
        columnChart(dayList().map(dayName), [{ name: 'New downloads', color: 'c1', values: fresh }, { name: 'Updates', color: 'c2', values: updates }])),
      cardOf('What is counted', null, h('ul', {},
        h('li', {}, h('b', {}, 'Update: '), 'Pantheon fetched a new version by itself. It takes a small check file along, and that tells it apart.'),
        h('li', {}, h('b', {}, 'New download: '), 'the zip alone, from the website or GitHub.'),
        h('li', {}, 'These are downloads, not people. Somebody who fetches both files by hand counts as an update, and so do our own checks of a release.'),
        h('li', {}, 'Pantheon sends nothing for this. GitHub keeps the numbers.')))),
    h('section', {}, cardOf('By version', null, versions(d.releases.slice(0, 12)),
      d.releases.length > 12 && h('details', {}, h('summary', {}, `${num(d.releases.length - 12)} older versions`), versions(d.releases.slice(12)))))
  ].filter(Boolean);
}

const KINDS = { warning: 'Warnings', timeout: 'Timeouts', 'timeout ended': 'Timeouts ended early', kick: 'Kicks', ban: 'Bans', 'ban lifted': 'Bans lifted' };
function bot() {
  const labels = dayList().map(dayName), byCommand = new Map(), kinds = new Map();
  for (const c of N.counts) if (isUse(c.k)) byCommand.set(c.k.slice(4), (byCommand.get(c.k.slice(4)) ?? 0) + c.n);
  for (const c of N.cases) kinds.set(c.kind, (kinds.get(c.kind) ?? 0) + c.n);
  const top = (m) => [...m].sort((a, b) => b[1] - a[1]), limits = Object.fromEntries(N.limits.map((l) => [l.k, l.v]));
  const actDays = dayList().map((d) => sum(N.cases.filter((c) => c.day === d).map((c) => c.n)));
  return [
    heading('Bot', range()),
    h('section', { class: 'grid' },
      cardOf('Uses by day', 'Commands and the report menu', columnChart(labels, [{ name: 'Uses', color: 'c4', values: perDay(isUse) }])),
      cardOf('Most used', null, bars(top(byCommand).slice(0, 10).map(([k, n]) => [/^[a-z]+$/.test(k) ? `/${k}` : k, n]))),
      cardOf('How /ask ended', 'The questions themselves are never kept.', columnChart(labels, [
        { name: 'Answered', color: 'c1', values: perDay((k) => k === 'ask:answered') }, { name: 'Offered a choice', color: 'c2', values: perDay((k) => k === 'ask:choices') }, { name: 'Found nothing', color: 'c3', values: perDay((k) => k === 'ask:nothing') }])),
      cardOf('Answers given most', null, bars(N.answers.map((a) => [N.titles[a.id] ?? 'An answer that is gone', a.n])))),
    h('section', { class: 'grid' },
      cardOf('Staff actions by day', `${num(N.bans)} timed ban${N.bans === 1 ? '' : 's'} running now`, columnChart(labels, [{ name: 'Actions', color: 'c4', values: actDays }])),
      cardOf('What the staff did', null, bars(top(kinds).map(([k, n]) => [KINDS[k] ?? k, n]))),
      cardOf('Used today', 'Days end at midnight UTC. Everything runs on free plans: at a limit things pause, nothing is billed.',
        meter('Uses by players', N.used.players ?? 0, limits.PLAYERS_A_DAY), meter('Uses by staff', N.used.staff ?? 0, limits.STAFF_A_DAY), meter('Reports', N.used.reports ?? 0, limits.REPORTS_ALL), meter('Questions to the AI model', N.used.ask ?? 0, limits.QUESTIONS_A_DAY)),
      cardOf('What failed', null, N.errors.length ? table(['Where', 'What', 'Last', 'Times'], N.errors.map((e) => { const at = e.what.lastIndexOf(':'); return [e.what.slice(0, at), e.what.slice(at + 1), dayName(e.day), e.n]; })) : empty('Nothing failed in this time.')))
  ];
}

// ---- Settings ----
const setting = (x, control, wide) => h('div', { class: `set${wide ? ' wide' : ''}` }, h('div', {}, h('b', {}, x.name), h('div', {}, h('small', {}, x.about))), h('div', { class: 'act' }, control));
function limitRow(x) {
  const input = h('input', { type: 'number', min: x.min, max: x.max, step: 1, value: x.v, 'aria-label': x.name, oninput: () => { save.hidden = Number(input.value) === x.v; } });
  const save = h('button', { hidden: true, onclick: press(() => change('setting', { k: x.k, v: input.value === '' ? '' : Number(input.value) }, `${x.name}: ${input.value}`)) }, 'Save');
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !save.hidden) save.click(); });
  const back = x.v !== x.def && h('button', { class: 'plain', onclick: press(() => change('setting', { k: x.k, v: null }, `${x.name} is back to ${num(x.def)}`)) }, `Back to ${num(x.def)}`);
  return setting({ ...x, about: `${x.about} From ${num(x.min)} to ${num(x.max)}.` }, [save, back, input], true);
}
function switchRow(x) {
  const box = h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: x.v, 'aria-label': x.name, onchange: async () => {
    box.disabled = true;
    if (x.k === 'PLAYERS' && !box.checked && !(await confirmBox('Switch off commands for players?', 'The bot tells them it is resting. Reports to moderators keep working.', 'Switch off', true))) { box.checked = true; box.disabled = false; return; }
    if (!(await change('setting', { k: x.k, v: box.checked }, `${x.name} is ${box.checked ? 'on' : 'off'}`))) { box.checked = x.v; box.disabled = false; }
  } });
  return setting(x, box);
}
function pickRow(x, list, kind) {
  const name = (id) => (!id && x.none) || (list.find((c) => c.id === id)?.name ?? 'Gone from the server');
  const select = h('select', { 'aria-label': `${x.name} ${kind}`, onchange: async () => {
    const id = select.value;
    if (!(await confirmBox(`Use ${name(id)} for ${x.name}?`, h('p', {}, `Until now this was ${name(x.v)}. It counts from the next command on.`), 'Change it')) || !(await change('setting', { k: x.k, v: id || null }, `${x.name} is now ${name(id)}`))) select.value = x.v;
  } }, x.none && h('option', { value: '' }, x.none), !(x.none && !x.v) && !list.some((c) => c.id === x.v) && h('option', { value: x.v }, 'Gone from the server'), list.map((c) => h('option', { value: c.id }, c.name)));
  select.value = x.v;
  const back = x.v !== x.def && h('button', { class: 'plain', onclick: press(() => change('setting', { k: x.k, v: null }, `${x.name} is back to ${name(x.def)}`)) }, 'Undo');
  return setting(x, [back, select], true);
}
function settings() {
  const channels = S?.channels.filter((c) => c.type !== 2).map((c) => ({ id: c.id, name: `# ${c.name}` })), roles = S?.roles.filter((r) => !r.managed);
  return [
    heading('Settings'),
    h('section', {}, h('div', { class: 'card' }, h('h3', {}, 'What the bot does'), N.switches.map(switchRow))),
    h('section', {}, h('div', { class: 'card' }, h('h3', {}, 'Limits'), h('small', {}, 'Bursts are fixed: 12 uses a minute for a player, 40 for staff, 150 for all players together.'), N.limits.map(limitRow))),
    h('section', { class: 'grid' }, h('div', { class: 'card' }, h('h3', {}, 'Channels'), S ? N.channels.map((x) => pickRow(x, channels, 'channel')) : empty(serverProblem)),
      h('div', { class: 'card' }, h('h3', {}, 'Roles'), S ? N.roles.map((x) => pickRow(x, roles, 'role')) : empty(serverProblem)))
  ];
}

// ---- Answers ----
let chosen = null, looked = '';
const field = (name, control, about) => h('label', { class: 'field' }, h('span', {}, name), control, about && h('small', {}, about));
async function answers() {
  A ??= await api('answers');
  const list = h('div', { class: 'card list' }), right = h('div', {}), inUse = A.list.filter((a) => !a.hidden).length;
  const pick = (id) => { chosen = id; fill(); right.replaceChildren(...editor()); };
  const fill = () => {
    const words = looked.toLowerCase().split(/\s+/).filter(Boolean), found = A.list.filter((a) => { const t = `${a.title} ${a.also} ${a.text}`.toLowerCase(); return words.every((w) => t.includes(w)); });
    list.replaceChildren(...(found.length ? found.map((a) => h('button', { class: 'item', 'aria-current': a.id === chosen ? 'true' : undefined, onclick: () => pick(a.id) }, a.title,
      a.hidden && h('span', { class: 'tag' }, 'hidden'), a.own && h('span', { class: 'tag' }, 'yours'), a.changed && h('span', { class: 'tag' }, 'changed'), a.stale && h('span', { class: 'tag' }, 'original is newer'))) : [empty('No answer has these words.')]));
  };
  const editor = () => {
    const a = chosen === 'new' ? { id: null, title: '', covers: '', also: '', text: '', sourceName: 'User guide', sourceUrl: 'https://github.com/pantheon-labs-hq/pantheon/blob/master/docs/user-guide.md' } : A.list.find((x) => x.id === chosen);
    if (!a) return [h('div', { class: 'card' }, empty('Pick an answer to read or change it.'))];
    const m = A.longest, f = {
      title: h('input', { value: a.title, maxlength: m.title }), text: h('textarea', { value: a.text, maxlength: m.text, rows: 9 }), covers: h('input', { value: a.covers, maxlength: m.covers }),
      also: h('textarea', { value: a.also, maxlength: m.also, rows: 3 }), sourceName: h('input', { value: a.sourceName, maxlength: m.source }), sourceUrl: h('input', { type: 'url', value: a.sourceUrl, maxlength: 300 })
    };
    f.also.style.minHeight = '4.5rem';
    const look = h('div'), show = () => look.replaceChildren(postCard(f.title.value, f.text.value));
    f.title.oninput = f.text.oninput = show; show();
    const send = (step, done, more = {}) => change('answer', { id: a.id, do: step, ...more }, done);
    return [h('div', { class: 'card' },
      a.stale && h('p', { class: 'bad mark' }, 'The original answer was updated after you changed this one. Check that yours is still right, or put the original back.'),
      field('Title', f.title), field('Answer', f.text, 'Discord\'s writing works: **bold**, - lists, [words](address).'), h('div', { class: 'field' }, look),
      field('What it covers', f.covers, 'One line. The AI model reads only this when it picks an answer.'), field('Other ways to ask', f.also, 'Separated by commas. The bot\'s own word search uses them.'),
      field('Source: name', f.sourceName), field('Source: address', f.sourceUrl),
      h('div', { class: 'row' },
        h('button', { onclick: press(async () => { if (await send('save', a.id ? 'Answer saved' : 'Answer added', Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]))) && !a.id) { chosen = null; draw(); } }) }, a.id ? 'Save' : 'Add answer'),
        a.id && h('button', { class: 'plain', onclick: press(() => send(a.hidden ? 'show' : 'hide', a.hidden ? 'Shown again' : 'Hidden: /ask no longer gives it')) }, a.hidden ? 'Show again' : 'Hide'),
        a.changed && h('button', { class: 'plain', onclick: press(async () => { if (await confirmBox('Put the original back?', 'Your version of this answer is deleted.', 'Put it back')) await send('reset', 'The original is back'); }) }, 'Put the original back'),
        a.own && h('button', { class: 'danger', onclick: press(async () => { if (await confirmBox('Delete this answer?', a.title, 'Delete', true)) { chosen = null; await send('reset', 'Answer deleted'); } }) }, 'Delete')))];
  };
  fill(); right.replaceChildren(...editor());
  return [heading('Answers', h('span', { class: 'dim' }, `${inUse} of ${A.most} in use`), h('button', { disabled: inUse >= A.most, onclick: () => pick('new') }, 'New answer')),
    h('div', { class: 'split' }, h('div', {}, h('label', { class: 'field' }, h('span', {}, 'Find an answer'), h('input', { type: 'search', value: looked, oninput: (e) => { looked = e.target.value; fill(); } })), list), right)];
}

// ---- The staff's handbook and training cases ----
let openPage = null, kind = 'sop';
const LEVELS = [[1, 'All staff'], [2, 'Moderators and Admins'], [3, 'Admins only']];
async function handbook() {
  H ??= await api('handbook');
  const m = H.longest, list = H.list.filter((d) => d.kind === kind), training = kind === 'training';
  const pick = (id) => { openPage = id; draw(); };
  const editor = () => {
    const d = openPage === 'new' ? { id: null, title: '', covers: '', text: '', level: '', choices: [{ label: '', right: true, why: '' }, { label: '', right: false, why: '' }] } : list.find((x) => x.id === openPage);
    if (!d) return empty(training ? 'Pick a case to read or change it.' : 'Pick a section to read or change it.');
    const title = h('input', { value: d.title, maxlength: m.title }), covers = h('input', { value: d.covers, maxlength: m.covers }), words = h('textarea', { value: d.text, maxlength: m.text, rows: 12 });
    const look = h('div', { class: 'field' }), show = () => look.replaceChildren(postCard(title.value, words.value)); title.oninput = words.oninput = show; show();
    const level = h('select', {}, !d.level && h('option', { value: '' }, 'Pick one'), LEVELS.map(([v, name]) => h('option', { value: v }, name))); level.value = d.level;
    const rows = h('div');
    const row = (c) => {
      const label = h('input', { value: c.label, maxlength: m.label, placeholder: 'Words on the button', 'aria-label': 'Choice' }), why = h('input', { value: c.why, maxlength: m.why, placeholder: 'What they read after picking it', 'aria-label': 'Reason' });
      const right = h('input', { type: 'checkbox', checked: c.right }), box = h('div', { class: 'choice' }, label, why, h('div', { class: 'row apart' }, h('label', { class: 'check' }, right, 'Right choice'),
        h('button', { class: 'plain', onclick: () => { box.remove(); } }, 'Remove')));
      box.read = () => ({ label: label.value, why: why.value, right: right.checked });
      return box;
    };
    rows.append(...d.choices.map(row));
    const send = (step, done, more = {}) => change('handbook', { id: d.id, kind, do: step, ...more }, done);
    return h('div', { class: 'card' }, field('Title', title), field('Words', words, '- makes a list, **bold**, -# small print, [words](address) a link.'), look,
      field('What it covers', covers, training ? 'For you only.' : 'Shown in the menu, and searched when staff ask with /sop.'),
      field('Who may read it', level),
      training && h('div', { class: 'field' }, h('b', {}, 'Choices'), rows, h('button', { class: 'plain', onclick: () => { if (rows.children.length < 5) rows.append(row({ label: '', why: '', right: false })); else note('A case can have 5 choices.', true); } }, 'Add a choice')),
      h('div', { class: 'row' },
        h('button', { onclick: press(async () => { if (await send('save', 'Saved', { title: title.value, covers: covers.value, text: words.value, level: Number(level.value), choices: [...rows.children].map((r) => r.read()) }) && !d.id) pick(null); }) }, d.id ? 'Save' : 'Add'),
        d.id && list[0].id !== d.id && h('button', { class: 'plain', onclick: press(() => send('up', 'Moved up')) }, 'Move up'),
        d.id && h('button', { class: 'danger', onclick: press(async () => { if (await confirmBox('Delete this page?', d.title, 'Delete', true)) { openPage = null; await send('delete', 'Deleted'); } }) }, 'Delete')));
  };
  const tab = (k, name) => h('button', { 'aria-pressed': String(k === kind), onclick: () => { kind = k; pick(null); } }, name);
  return [heading('Handbook', h('div', { class: 'tabs', role: 'group', 'aria-label': 'What to edit' }, tab('sop', 'Handbook'), tab('training', 'Training cases')), h('button', { disabled: list.length >= H.most, onclick: () => pick('new') }, training ? 'New case' : 'New section')),
    h('p', { class: 'dim' }, training ? 'Made-up cases for /training, in this order.' : 'What the staff read with /sop. The cards in the guide channels follow within ten minutes.'),
    h('div', { class: 'split' }, h('div', { class: 'card list' }, list.length ? list.map((d) => h('button', { class: 'item', 'aria-current': d.id === openPage ? 'true' : undefined, onclick: () => pick(d.id) }, d.title, d.level > 1 && h('span', { class: 'tag' }, LEVELS[d.level - 1][1]))) : empty('Nothing here yet.')), editor())];
}

// ---- News and known problems ----
let draft = null, everyDraft = '', wordsOpen = false;
const WORDS = ['figure', 'title', 'text', 'label', 'link', 'mention'];
const fresh = (more = {}) => ({ once: crypto.randomUUID(), figure: 'hermes', title: '', text: '', label: '', link: '', mention: false, fill: {}, template: null, draft: null, everyone: false, picture: null, about: '', ...more });
const wordsOf = (d) => JSON.stringify([...WORDS.map((k) => d[k]), d.fill]);
/** What would be sent: the words with every blank filled in. */
function filled(d) {
  const channel = (name) => S?.channels.find((c) => c.name === name || c.name.split('・').pop() === name)?.id;
  const line = (s) => fill(s, d.fill, channel, true);
  return { title: line(d.title), text: fill(d.text, d.fill, channel), label: line(d.label), link: line(d.link) };
}
const stillOpen = (d) => { const f = filled(d); return blanks(f.title, f.text, f.label, f.link); };

/** Takes other words into the editor. Asks first when words nobody kept would be lost. */
async function use(next) {
  if (draft && wordsOf(draft) !== everyDraft && !(await confirmBox('Leave these words?', 'What you wrote is not kept. Cancel and press "Save as draft" to keep it.', 'Leave them'))) return;
  if (draft?.picture) URL.revokeObjectURL(draft.picture.url);
  draft = next; everyDraft = wordsOf(next); await draw(); $('write').scrollIntoView({ block: 'start' });
}
function templateList() {
  const start = (x) => () => use(fresh({ ...Object.fromEntries(WORDS.map((k) => [k, x[k]])), template: x.id }));
  return h('section', { class: 'card' }, h('h3', {}, 'Start from a template'), h('small', {}, 'Pick one, fill in its blanks, check how it looks, and post it.'),
    Object.entries(T.groups).map(([g, name]) => h('div', { class: 'group' }, h('b', {}, name), h('div', { class: 'row' }, T.list.filter((x) => x.group === g).map((x) =>
      h('button', { class: 'plain', 'aria-pressed': String(draft.template === x.id), onclick: start(x) }, x.name, x.own && h('span', { class: 'tag' }, 'yours'), x.changed && h('span', { class: 'tag' }, x.stale ? 'original is newer' : 'changed')))))),
    h('div', { class: 'group' }, h('b', {}, 'Your own'), h('div', { class: 'row' }, h('button', { class: 'plain', onclick: () => use(fresh()) }, 'Empty post'))),
    T.drafts.length > 0 && h('div', { class: 'group' }, h('b', {}, 'Drafts'), h('div', { class: 'row' }, T.drafts.map((d) => h('button', { class: 'plain', 'aria-pressed': String(draft.draft === d.id), onclick: () => use(fresh({ ...Object.fromEntries(WORDS.map((k) => [k, d[k]])), fill: { ...d.fill }, template: d.template || null, draft: d.id })) },
      fill(d.title, d.fill, () => null, true) || 'Without a title', h('span', { class: 'tag' }, ago(d.at)))))));
}
/** The blanks as fields. They follow the words: a blank written into them gets its field at once. */
function blankFields(show) {
  const box = h('div', { class: 'blanks' }); let had;
  const draw = () => {
    const list = blanks(draft.title, draft.text, draft.label, draft.link), now = JSON.stringify(list);
    if (now === had) return;
    had = now; box.hidden = !list.length;
    box.replaceChildren(h('h3', {}, 'Fill in the blanks'), ...list.filter((b) => b.kind !== 'channel').map((b) => {
      const input = b.kind === 'time' ? h('input', { type: 'datetime-local' }) : h('textarea', { rows: 1, maxlength: 600 });
      input.value = draft.fill[b.key] ?? ''; input.oninput = () => { draft.fill[b.key] = input.value; show(); };
      if (b.kind !== 'time') input.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
      return field(b.name[0].toUpperCase() + b.name.slice(1), input, b.optional ? 'May stay empty: its line is left out.' : b.kind === 'time' ? 'In your time. Everyone sees it in their own.' : null);
    }));
    const gone = S ? list.filter((b) => b.kind === 'channel' && !filled({ ...draft, title: '', text: `{${b.key}}`, label: '', link: '' }).text.startsWith('<#')) : [];
    if (gone.length) box.append(h('p', { class: 'bad mark' }, `The server has no channel called ${gone.map((b) => b.key).join(' or ')}. Change it in the words.`));
    if (box.children.length === 1) box.hidden = true;
  };
  return { box, draw };
}
function saveTemplateBox() {
  const name = h('input', { maxlength: T.longest.name }), group = h('select', {}, Object.entries(T.groups).map(([g, n]) => h('option', { value: g }, n)));
  group.value = T.list.find((x) => x.id === draft.template)?.group ?? 'updates';
  return confirmBox('Save as a new template', [h('p', {}, 'The words are kept with their blanks open.'), field('Name', name), field('Group', group)], 'Save it').then((yes) => yes && { name: name.value, group: group.value });
}
async function keepDraft() {
  try {
    const { id } = await api('draft', { ...Object.fromEntries(WORDS.map((k) => [k, draft[k]])), fill: draft.fill, template: draft.template, id: draft.draft, do: 'save' });
    draft.draft = id; everyDraft = wordsOf(draft); T = undefined; note(draft.picture ? 'Draft saved, without the picture' : 'Draft saved'); await draw();
  } catch (e) { note(e.message, true); }
}

async function news() {
  T ??= await api('templates');
  if (!draft) { draft = fresh(); everyDraft = wordsOf(draft); }
  const editing = draft.sent, now = T.list.find((x) => x.id === draft.template), look = h('div'), left = h('p', { class: 'left', role: 'status' });
  const channel = S?.channels.find((c) => c.id === N.channels.find((x) => x.k === 'CH_NEWS').v)?.name ?? 'news';
  const reach = S?.roles.find((r) => r.id === N.roles.find((x) => x.k === 'ROLE_NEWS').v)?.held;
  const view = () => { const f = filled(draft); return postCard(f.title, f.text, { figure: draft.figure, label: f.label, picture: draft.picture?.url, about: draft.about, ping: editing ? null : draft.everyone ? '@everyone' : draft.mention ? '@Release news' : null }); };
  const show = () => {
    const more = stillOpen(draft), missing = more.map((b) => (b.kind === 'channel' ? b.key : b.name)); fields.draw(); look.replaceChildren(view());
    go.disabled = more.length > 0 || !draft.title.trim() || !draft.text.trim();
    left.textContent = missing.length ? `Still to fill in: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ` and ${missing.length - 4} more` : ''}.` : '';
    if (keep) keep.hidden = WORDS.every((k) => draft[k] === now[k]);
  };
  const fields = blankFields(show);
  const bind = (k, el) => { el.value = draft[k]; el.oninput = () => { draft[k] = el.value; show(); }; return el; };
  const check = (k, text, more) => { const box = h('input', { type: 'checkbox', checked: draft[k], onchange: () => { draft[k] = box.checked; if (box.checked) more?.(); show(); } }); return [box, h('label', { class: 'check' }, box, text)]; };
  const [mention, mentionRow] = check('mention', 'Mention Release news', () => { draft.everyone = everyone.checked = false; });
  const [everyone, everyoneRow] = check('everyone', 'Notify everyone on the server (@everyone)', () => { draft.mention = mention.checked = false; });
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', onchange: () => {
    const f = file.files[0]; if (!f) return;
    if (f.size > 8e6) { file.value = ''; note('The picture can have 8 MB.', true); return; }
    if (draft.picture) URL.revokeObjectURL(draft.picture.url);
    draft.picture = { file: f, url: URL.createObjectURL(f) }; void draw();
  } });
  const send = press(async () => {
    const f = filled(draft), all = draft.everyone && !editing;
    const m = draft.mention && !editing ? ` It mentions Release news${reach ? ` (${num(reach)} ${reach === 1 ? 'person' : 'people'})` : ''}.` : '';
    if (!(await confirmBox(editing ? 'Change this post?' : `Post in #${channel}?`, [h('p', {}, editing ? 'Everyone sees the new words at once.' : `Everyone on the server sees it at once.${m}`), view()], editing ? 'Change it' : 'Post it'))) return;
    if (all && !(await confirmBox('Notify everyone?', h('p', {}, `This sends a notification to ${S ? `all ${num(S.members)} members` : 'every member'}, whatever they are doing. It can't be taken back. Use it only when people have to act or can't use Pantheon.`), 'Notify everyone', true))) return;
    const body = { once: draft.once, do: editing ? 'edit' : 'send', ...f, figure: draft.figure, mention: draft.mention, everyone: all, template: draft.template, draft: draft.draft, pictureAbout: draft.about };
    let data = body;
    if (draft.picture) { data = new FormData(); data.set('post', JSON.stringify(body)); data.set('picture', draft.picture.file); }
    const before = [draft, everyDraft]; draft = null;
    if (!(await change('news', data, editing ? 'Post changed' : 'Posted'))) { [draft, everyDraft] = before; await draw(); }
  });
  const template = (step, done, more = {}) => change('template', { id: draft.template, do: step, ...more }, done);
  const words = () => Object.fromEntries(WORDS.map((k) => [k, draft[k]]));
  const keep = now && h('button', { class: 'plain', onclick: press(async () => { if (await template('save', 'Template changed', words())) everyDraft = wordsOf(draft); }) }, 'Save to this template');
  const go = h('button', { onclick: send }, editing ? 'Change it...' : 'Post it...');
  const figure = h('select', { onchange: () => { draft.figure = figure.value; show(); } }, T.figures.map((f) => h('option', { value: f }, f[0].toUpperCase() + f.slice(1)))); figure.value = draft.figure;
  const newText = h('input', { maxlength: 200, placeholder: 'In one line', 'aria-label': 'New known problem' });
  const parts = [
    heading('News and known problems'), templateList(),
    h('section', { class: 'split', id: 'write' }, h('div', { class: 'card' }, h('h3', {}, editing ? 'Change a post' : now ? now.name : 'Write a post'), now?.about && !editing && h('p', { class: 'dim' }, now.about),
      now?.stale && !editing && h('p', { class: 'bad mark' }, 'The original was updated after you changed this template. Yours is still used.'),
      fields.box,
      h('details', { class: 'words', open: wordsOpen || !now || editing, ontoggle: (e) => { if (now && !editing) wordsOpen = e.currentTarget.open; } }, h('summary', {}, 'Title, words and button'),
      field('Title', bind('title', h('input', { maxlength: 200 }))), field('Words', bind('text', h('textarea', { maxlength: 3500, rows: 12 })), '- a list, **bold**, ## a title, -# small print, [words](address) a link. {what happened} makes a blank, {what happened?} one that may stay empty, {time: it starts} a time, {#help} a channel.'),
      field('Figure before the title', figure),
      !editing && [h('div', { class: 'pair' }, field('Button, if any', bind('label', h('input', { maxlength: 80, placeholder: 'Words on it' }))), field('Its address', bind('link', h('input', { type: 'url', placeholder: 'https://' }))))]),
      !editing && [
        field('Picture, if any', file, 'PNG, JPG, GIF or WebP, up to 8 MB. Pictures are not kept in drafts.'),
        draft.picture && [field('What the picture shows', bind('about', h('input', { maxlength: 300 })), 'Read aloud to people who can\'t see it.'), h('div', { class: 'field' }, h('button', { class: 'plain', onclick: () => { URL.revokeObjectURL(draft.picture.url); draft.picture = null; draft.about = ''; void draw(); } }, 'Take the picture out'))],
        mentionRow, now?.everyone && [everyoneRow, h('small', {}, 'Off unless you switch it on. It asks once more before it goes out.')]],
      editing && h('p', { class: 'dim' }, 'Its picture and its button, if it has them, stay as they are.'), left,
      h('div', { class: 'row' }, go, editing ? h('button', { class: 'plain', onclick: () => { draft = null; void draw(); } }, 'Cancel') : [
        h('button', { class: 'plain', onclick: press(keepDraft) }, draft.draft ? 'Save the draft' : 'Save as draft'),
        draft.draft && h('button', { class: 'danger', onclick: press(async () => { if (await confirmBox('Delete this draft?', 'Nothing was posted from it.', 'Delete', true)) { const id = draft.draft; draft = null; await change('draft', { id, do: 'delete' }, 'Draft deleted'); } }) }, 'Delete the draft')]),
      !editing && h('div', { class: 'row templates' }, keep, h('button', { class: 'plain', onclick: press(async () => { const x = await saveTemplateBox(); if (x && await change('template', { id: null, do: 'save', ...words(), ...x }, 'Template added')) everyDraft = wordsOf(draft); }) }, 'Save as a new template...'),
        now?.changed && h('button', { class: 'plain', onclick: press(async () => { if (await confirmBox('Put the original back?', 'Your version of this template is deleted, and the words here start again from the original.', 'Put it back')) { draft = null; await resetTemplate(now.id, 'The original is back'); } }) }, 'Put the original back'),
        now?.own && h('button', { class: 'danger', onclick: press(async () => { if (await confirmBox('Delete this template?', now.name, 'Delete', true)) { draft = null; await resetTemplate(now.id, 'Template deleted'); } }) }, 'Delete this template'))),
    h('div', {}, h('div', { class: 'card stay' }, h('h3', {}, 'How it will look'), look),
      h('div', { class: 'card', id: 'sent' }, h('h3', {}, 'Your latest posts'), N.news.length ? table(['Title', 'Posted', ''], N.news.map((p) => [p.title, p.sent ? ago(p.at) : 'not confirmed: look in Discord', h('div', { class: 'row' },
        p.sent ? h('button', { class: 'plain', onclick: () => use(fresh({ once: p.once, title: p.title, text: p.text, figure: p.figure, sent: true })) }, 'Change') : null,
        h('button', { class: 'danger', onclick: press(async () => { if (await confirmBox('Delete this post?', p.sent ? 'It disappears from Discord for everyone.' : 'This only takes the line off this list.', 'Delete', true)) await change('news', { once: p.once, do: 'delete' }, 'Post deleted'); }) }, 'Delete'))])) : empty('Nothing posted from here yet.')))),
    h('section', { class: 'card' }, h('h3', {}, 'Known problems'), h('small', {}, 'Shown to everyone who uses /status, at most 8.'),
      N.known.map((k) => { const input = h('input', { value: k.text, maxlength: 200, 'aria-label': `Known problem ${k.id}`, oninput: () => { save.hidden = input.value === k.text; } });
        const save = h('button', { hidden: true, onclick: press(() => change('known', { do: 'edit', id: k.id, text: input.value })) }, 'Save');
        return h('div', { class: 'set' }, input, h('div', { class: 'act' }, save, h('button', { class: 'danger', onclick: press(() => change('known', { do: 'remove', id: k.id }, 'Removed')) }, 'Remove'))); }),
      N.known.length < 8 && h('div', { class: 'set' }, newText, h('div', { class: 'act' }, h('button', { onclick: press(() => change('known', { do: 'add', text: newText.value }, 'Added')) }, 'Add'))))
  ];
  show();
  return parts;
}
const resetTemplate = (id, done) => change('template', { id, do: 'reset' }, done);

// ---- Tickets ----
/** A length of time in one unit, or two below a day: 45 minutes, 2 h 10 min, 3 days. */
function lasting(ms) {
  const m = Math.max(0, Math.round(ms / 6e4));
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  return m < 1440 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : m < 2880 ? '1 day' : `${Math.floor(m / 1440)} days`;
}
async function tickets() {
  const t = await api('tickets'), who = (id) => t.names[id] ?? `Id ${id}`, nobody = t.open.filter((x) => !x.staff_id), all = sum(t.month.kinds.map(([, n]) => n));
  const longest = nobody.length ? lasting(t.now - nobody[0].at) : null;
  return [
    heading('Tickets', h('button', { class: 'plain', onclick: press(draw) }, 'Load again')),
    !t.ready && h('p', { class: 'wait' }, N.switches.find((s) => s.k === 'TICKETS')?.v ? 'Tickets have not started yet: nobody can open one.' : 'Tickets are switched off under Settings: nobody can open a new one.'),
    h('section', { class: 'tiles' },
      tile('Open now', num(t.open.length), `${num(all)} opened in 30 days`),
      tile('Nobody has taken', num(nobody.length), longest ? `The longest wait: ${longest}` : 'Nobody is waiting'),
      tile('Usual time until taken', t.month.claimed === null ? '–' : lasting(t.month.claimed), 'Half were faster. In 30 days, up to the last one who took it'),
      tile('Usual time until closed', t.month.closed === null ? '–' : lasting(t.month.closed), 'Half were faster. In 30 days')),
    h('section', { class: 'card', id: 'open' }, h('h3', {}, 'Open tickets'), h('small', {}, 'The longest open first, complaints about staff included.'),
      t.open.length ? table(['No.', 'About', 'Open for', 'Taken by', 'Who', ''], t.open.map((x) => [String(x.id), t.kinds[x.kind], lasting(t.now - x.at), x.staff_id ? who(x.staff_id) : h('span', { class: 'wait' }, 'nobody yet'), who(x.user_id),
        x.room ? outside(`https://discord.com/channels/${t.guild}/${x.room}`, 'Open in Discord') : 'room is being made'])) : empty('No open tickets.')),
    h('section', { class: 'grid' },
      cardOf('What they were about', 'Opened in the last 30 days', bars(t.month.kinds.filter(([, n]) => n).map(([k, n]) => [t.kinds[k], n]).sort((a, b) => b[1] - a[1]), 'No tickets in this time.')),
      cardOf('Who can\'t open tickets', 'A staff member stopped them when closing one. It ends by itself.', t.blocks.length ? table(['Who', 'Stopped by', 'Until', ''], t.blocks.map((b) => [who(b.user_id), who(b.staff_id), time(b.until),
        h('button', { class: 'plain', onclick: press(async () => { if (await confirmBox('Allow tickets again?', `${who(b.user_id)} can open tickets again at once.`, 'Allow')) await change('tickets', { do: 'allow', id: b.user_id }, 'They can open tickets again'); }) }, 'Allow again')])) : empty('Nobody is stopped.')))
  ].filter(Boolean);
}

// ---- The voice bot ----
let newKey = null;   // shown once, until the page is left
const HOW = { words: 'Word list', ai: 'AI on your PC', 'words+ai': 'Word list, then the AI on your PC', sound: 'Sound, not words', count: 'Counts what was told before' };
/** What the voice bot listens for, as the PC sent it, with a search over all of it. The owner's own words come from the settings. */
function listensFor(v) {
  const l = v.library, own = v.controls.own_words;
  const words = (list) => h('ul', { class: 'said' }, list.map((w) => h('li', {}, w)));
  const line = (name, text) => text && h('p', {}, h('b', {}, `${name} `), text);
  const kinds = [...(l?.kinds ?? []).filter((k) => k.kind !== 'own_word'), { kind: 'own_word', name: 'Your own words', catches: 'The words and phrases you add above, under Own words.', how: 'words', after: 'The staff are told.', missed: [], lists: own.length ? [{ name: 'Yours', words: own }] : [] }];
  const cards = kinds.map((k) => {
    const name = k.name ?? v.kinds[k.kind].replace(/^./, (c) => c.toUpperCase()), all = sum(k.lists.map((x) => x.words.length));
    const lists = k.lists.map((x) => ({ x, el: h('div', {}, h('h4', {}, `${x.name} (${num(x.words.length)})`), words(x.words)) }));
    const el = h('div', { class: 'card kind' }, h('h3', {}, name), h('small', {}, [HOW[k.how], all ? `${num(all)} ${all === 1 ? 'entry' : 'entries'}` : ''].filter(Boolean).join(' \u00b7 ')),
      h('p', {}, k.catches), line('After a hit:', k.after), k.missed.length > 0 && h('div', { class: 'gaps' }, h('b', {}, 'Gets through:'), h('ul', {}, k.missed.map((m) => h('li', {}, m)))), lists.map((x) => x.el));
    return { el, lists, about: `${name} ${k.catches}`.toLowerCase() };
  });
  // Whole lists can be put into the filter for written chat too, so a long card is folded and has a search of its own.
  const nominated = (n) => setting({ name: n.word, about: `${n.about}, for ${n.place}, ${time(n.at)}${n.state === 'yes' ? '' : '. Waits for a decision'}` },
    n.state === 'yes' && h('button', { class: 'plain', onclick: press(() => change('voice', { do: 'takeout', id: n.id }, 'Taken out of the library')) }, 'Take out'));
  const waiting = v.nominated.filter((n) => n.state !== 'yes').map(nominated), taken = v.nominated.filter((n) => n.state === 'yes'), rows = taken.map(nominated);
  const pick = h('input', { type: 'search', placeholder: 'Find an added word', 'aria-label': 'Search the added words', oninput: () => {
    const q = pick.value.trim().toLowerCase(); taken.forEach((n, i) => { rows[i].hidden = !n.word.toLowerCase().includes(q); });
  } });
  const staffs = v.nominated.length > 0 && h('div', { class: 'grid' }, h('div', { class: 'card' }, h('h3', {}, 'Added to the library'),
    h('small', {}, 'What the staff nominated, and the words put into Discord\u2019s filter for written chat. You decide on nominations in the moderators\u2019 channel, or the role you pick under Settings.'),
    waiting, rows.length > 10 ? h('details', {}, h('summary', {}, `${num(rows.length)} words that count now`), pick, h('div', { class: 'scroll' }, rows)) : rows));
  const none = h('p', { class: 'empty', hidden: true }, 'Nothing on the lists matches. The AI may still catch it from what is said around it.');
  const find = h('input', { type: 'search', placeholder: 'Is this word on a list?', 'aria-label': 'Search what it listens for', oninput: () => {
    const q = find.value.trim().toLowerCase(); let any = false;
    for (const c of cards) {
      let hit = false; const whole = c.about.includes(q);
      for (const { x, el } of c.lists) {
        const items = el.querySelectorAll('li'); let some = false;
        x.words.forEach((w, i) => { const on = whole || w.toLowerCase().includes(q); items[i].hidden = !on; some ||= on; });
        el.hidden = !some; hit ||= some;
      }
      c.el.hidden = !(hit || whole); any ||= !c.el.hidden;
    }
    none.hidden = any;
  } });
  return h('section', { id: 'library' }, h('div', { class: 'card' }, h('h3', {}, 'What it listens for'),
    h('small', {}, l ? `Sent by the voice bot on your PC on ${time(l.at)}, from the lists it really uses. A new version sends its new lists by itself.` : 'The voice bot on your PC has not sent its lists yet. It does so by itself once its newest version has started there. Until then, only your own words stand here.'),
    find, l?.missed.length > 0 && h('div', { class: 'gaps' }, h('b', {}, 'What it misses'), h('ul', {}, l.missed.map((m) => h('li', {}, m)))), none), staffs, h('div', { class: 'grid' }, cards.map((c) => c.el)));
}
const STRICT = { calm: ['Calm', 'One insult is not told, only when it adds up'], normal: ['Normal', 'A single insult is told too, and heated talk gets a reminder'], strict: ['Strict', 'Reminds and tells after fewer heated lines, with more false alarms'] };
async function voice() {
  const v = await api('voice'), c = v.controls, s = v.status, key = newKey; newKey = null;
  const send = (k, value, done) => change('voice', { k, v: value }, done);
  const flip = (k, name, about) => { const box = h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: c[k], 'aria-label': name, onchange: async () => { box.disabled = true; if (!(await send(k, box.checked, `${name} is ${box.checked ? 'on' : 'off'}`))) { box.checked = c[k]; box.disabled = false; } } }); return setting({ name, about }, box); };
  const strict = h('select', { 'aria-label': 'Strictness', onchange: async () => { if (!(await send('strictness', strict.value, `Strictness: ${STRICT[strict.value][0]}`))) strict.value = c.strictness; } }, v.strictness.map((k) => h('option', { value: k }, STRICT[k][0])));
  strict.value = c.strictness;
  const [from, to] = (c.quiet_hours ?? '23:00-07:00').split('-').map((value, i) => h('input', { type: 'time', class: 'clock', value, 'aria-label': i ? 'Quiet hours end' : 'Quiet hours begin', oninput: () => { hours.hidden = false; } }));
  const hours = h('button', { hidden: !!c.quiet_hours, onclick: press(() => send('quiet_hours', `${from.value}-${to.value}`, `Quiet from ${from.value} to ${to.value}`)) }, c.quiet_hours ? 'Save' : 'Switch on');
  const words = h('textarea', { class: 'mono', spellcheck: 'false', 'aria-label': 'Own words', oninput: () => { keep.hidden = false; } }), keep = h('button', { hidden: true, onclick: press(() => send('own_words', words.value.split('\n'), 'Own words saved')) }, 'Save');
  words.value = c.own_words.join('\n');
  const make = press(async () => {
    if (v.key && !(await confirmBox('Make a new key?', 'The voice bot stops being connected until the new key is on the PC.', 'Make a new key', true))) return;
    try { newKey = (await api('voice', { do: 'key' })).key; await draw(); } catch (e) { note(e.message, true); }
  });
  const count = (what, k) => total(`voice:${what}:${k}`), kinds = Object.keys(v.kinds).map((k) => [k, count('alert', k), count('dismissed', k)]).filter(([, a, d]) => a || d).sort((a, b) => b[1] - a[1]);
  const places = [...(S?.channels.filter((x) => x.type === 2 && !x.hidden) ?? []), ...v.channels.filter((id) => !S?.channels.some((x) => x.id === id && !x.hidden)).map((id) => ({ id, name: 'A channel that is gone or closed to players' }))];
  const listen = (x) => { const was = v.channels.includes(x.id), box = h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: was, 'aria-label': `Listen in ${x.name}`, onchange: async () => {
    box.disabled = true;
    const sure = was || await confirmBox(`Listen in ${x.name}?`, v.covered ? 'The bot joins as soon as somebody is there, and turns what everybody says into text. The staff get to see what sounds like trouble.' : 'It starts when the new privacy notice is online.', 'Listen here');
    if (!sure || !(await change('voice', { do: 'channel', id: x.id, on: !was }, was ? `It no longer listens in ${x.name}` : `It may listen in ${x.name}`))) { box.checked = was; box.disabled = false; }
  } }); return setting({ name: x.name, about: was ? v.covered ? 'It listens here when somebody is in it.' : 'Picked. It starts when the new privacy notice is online.' : 'Nobody listens.' }, box); };
  const place = (r) => S?.channels.find((x) => x.id === r.channel)?.name ?? 'a voice channel', listening = s?.there && s.ready && s.rooms.length > 0;
  return [
    heading('Voice', h('button', { class: 'plain', onclick: () => $('library').scrollIntoView({ behavior: 'smooth' }) }, 'What it listens for'), h('button', { class: 'plain', onclick: press(draw) }, 'Load again')),
    !v.covered && h('p', { class: 'wait' }, 'Public voice channels on this server are not listened to yet: the privacy notice that covers it is not online. Calls that both sides agreed to in a ticket work already.'),
    h('section', { class: 'grid' },
      cardOf('Now', null, h('div', {},
        state(s?.there, !s ? 'The voice bot has never connected' : s.there ? 'The voice bot is connected' : `Not connected since ${time(s.at)}`, s && !s.here ? 'It runs on another server, for trying it out.' : 'It runs on your PC and reports once a minute.'),
        state(listening, listening ? `Listening in ${s.rooms.map((r) => (r.call ? 'a private call' : place(r))).join(' and ')}` : 'Nobody is listening', listening ? `${num(sum(s.rooms.map((r) => r.people)))} people there` : 'It joins when somebody is in a channel it looks after.')),
        h('div', { class: 'row' }, h('button', { class: 'plain', onclick: press(async () => { try { await api('voice', { do: 'practice' }); note('Sent to the moderators\' channel'); } catch (e) { note(e.message, true); } }) }, 'Send a practice alert'))),
      cardOf('Key for the PC', v.key ? 'There is one. It is never shown again; a new one ends the old one.' : 'The voice bot needs a key to reach this bot. It opens nothing else.',
        key && h('div', { class: 'blanks' }, h('p', {}, 'Copy it now, it is shown only this once. On the PC, put it into config\\secrets.env after STAFF_KEY= and start the voice bot again. Never send it to anybody.'),
          h('p', { class: 'row' }, h('input', { readonly: true, value: key, 'aria-label': 'The new key', onclick: (e) => e.target.select() }), h('button', { class: 'plain', onclick: async () => { try { await navigator.clipboard.writeText(key); note('Copied'); } catch { note('Copying did not work. Mark it and copy it yourself.', true); } } }, 'Copy'))),
        h('div', { class: 'row' }, h('button', { onclick: make }, v.key ? 'Make a new key' : 'Make a key'),
          v.key && h('button', { class: 'danger', onclick: press(async () => { if (await confirmBox('Sign the PC out?', 'The voice bot can send no alerts here until you make a new key.', 'Sign it out', true)) await change('voice', { do: 'nokey' }, 'The PC is signed out'); }) }, 'Sign the PC out')))),
    h('section', { class: 'card', id: 'where' }, h('h3', {}, 'Where it listens'), h('small', {}, 'In the busiest of these, and in a second one while no private call needs it. Whoever joins gets a note first, and the line under the channel\'s name says that a bot listens.'),
      S ? places.length ? places.map(listen) : empty('There is no voice channel that players can see.') : empty(serverProblem)),
    h('section', { class: 'card' }, h('h3', {}, 'How it behaves'), h('small', {}, 'The voice bot takes a change over within a minute. It only ever tells or reminds: a warning or a timeout is always given by a person.'),
      setting({ name: 'Strictness', about: `${STRICT[c.strictness][1]}. Threats, hate speech and danger to somebody are always told.` }, strict, true),
      flip('speak', 'May speak aloud', 'Off: its reminders are written into the channel\'s text chat.'),
      flip('reminders', 'Reminders', 'A calm word when talk gets heated or a microphone is noisy.'),
      setting({ name: 'Quiet hours', about: 'It listens, but does not speak. By the clock of the PC.' }, [from, to, hours, c.quiet_hours && h('button', { class: 'plain', onclick: press(() => send('quiet_hours', null, 'Quiet hours are off')) }, 'Switch off')], true)),
    h('section', { class: 'grid' },
      h('div', { class: 'card' }, h('h3', {}, 'Own words'), h('small', {}, `Tell the staff when somebody says one of these. One word or phrase a line, at most ${v.most}, 2 to ${v.longest} characters.`), words, h('div', { class: 'row end' }, keep)),
      cardOf('Alerts', `In the last ${N.days} days. Many dismissed ones of a kind mean that it is too strict there. The alerts are deleted after ${v.kept} days.`,
        kinds.length ? table(['About', 'Alerts', 'Dismissed'], kinds.map(([k, a, d]) => [v.kinds[k], num(a), num(d)])) : empty('No alerts in this time.'))),
    listensFor(v)
  ].filter(Boolean);
}

function log() {
  return [heading('Change log', h('button', { class: 'plain', onclick: press(() => signOut(true)) }, `Sign out everywhere (${N.signins})`)),
    h('p', { class: 'dim' }, 'Everything done here in the last year, newest first. Each line also stands in mod-log. If you see a sign-in that was not you, sign out everywhere.'),
    h('div', { class: 'card' }, N.changes.length ? table(['When', 'What', 'Before', 'After'], N.changes.map((c) => { const plain = /^\d{15,}$/; return [time(c.at), readable(c.what), plain.test(c.old) ? '' : c.old ?? '', plain.test(c.new) ? '' : c.new ?? '']; })) : empty('Nothing yet.'))];
}
/** Discord's way of writing a channel or role, as its name. */
const readable = (s) => s.replace(/<(#|@&)(\d+)>/g, (_, kind, id) => (kind === '#' ? S?.channels.find((c) => c.id === id) && `#${S.channels.find((c) => c.id === id).name}` : S?.roles.find((r) => r.id === id)?.name) || 'one that is gone');

// ---- Pages ----
const PAGES = { overview: ['Overview', overview], server: ['Server', server], downloads: ['Downloads', downloads], bot: ['Bot', bot], settings: ['Settings', settings], answers: ['Answers', answers], news: ['News', news], tickets: ['Tickets', tickets], voice: ['Voice', voice], handbook: ['Handbook', handbook], log: ['Change log', log] };
const here = () => (Object.hasOwn(PAGES, location.hash.slice(1)) ? location.hash.slice(1) : 'overview');
async function draw() {
  const k = here();
  $('nav').replaceChildren(...Object.entries(PAGES).map(([id, [name]]) => h('a', { href: `#${id}`, 'aria-current': id === k ? 'page' : undefined }, name)));
  const tab = $('nav').querySelector('[aria-current]'); $('nav').scrollLeft = tab.offsetLeft - $('nav').offsetLeft - 60;   // on a phone the row is longer than the screen
  try {
    const parts = await PAGES[k][1]();
    if (k === here()) page.replaceChildren(...parts);   // still the page that was asked for
  } catch (e) { if (!page.querySelector('.signin')) page.replaceChildren(empty(e.message)); }
}
async function signOut(all) { try { await api('signout', { all }); } catch { /* signed out already */ } signInPage(); }
function signInPage(problem) {
  $('nav').hidden = $('out').hidden = true; N = S = A = H = T = undefined;
  page.replaceChildren(h('div', { class: 'card signin' }, h('h2', {}, 'Sign in from Discord'), problem && h('p', { class: 'bad mark' }, problem),
    h('p', {}, 'On the Pantheon server, use ', h('b', {}, '/dashboard'), '. Only the server\'s owner gets a link. It works once, for 5 minutes, and signs you in for 12 hours.')));
}
async function start() {
  const code = /^#([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1];
  if (code) {
    history.replaceState(null, '', location.pathname);   // out of the address bar and the history at once
    try { await api('signin', { code }); } catch (e) { return signInPage(e.message); }
  }
  try { N = await api(`numbers?days=${days}`); } catch (e) { if (!page.querySelector('.signin')) page.replaceChildren(empty(e.message)); return; }
  try { S = await api('server'); } catch (e) { serverProblem = `Discord's part could not be loaded. ${e.message}`; }
  if (!N) return;   // signed out in between
  $('nav').hidden = $('out').hidden = false;
  await draw();
}
$('out').onclick = () => signOut(false);
addEventListener('hashchange', async () => {
  if (/^#[A-Za-z0-9_-]{43}$/.test(location.hash)) return start();   // a fresh link, opened in this tab
  if (N) { await draw(); page.focus({ preventScroll: true }); scrollTo(0, 0); }
});
start();
