// The moderation page. It holds no secret: signing in is done by a passkey in the moderator's device, and the relay
// checks every request (src/mod). Everything is put on the page as text or as elements made here, never as HTML from a
// string: what players write in a report is shown exactly as they wrote it.
import { CLOSED, DID, LANES, LOGGED, notice, readNote, REASONS, ruleFor, RULES, span, STANDING, STEPS, tileset } from './words.js';
import { leave, looking, lookAt, reviewPage } from './tiles.js';

const $ = (id) => document.getElementById(id);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false && x !== ''));
  return el;
}
const b64 = { to: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  from: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)) };
const when = (ms) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : 'numeric', hour: 'numeric', minute: '2-digit' });
const day = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const some = (n, one, many = `${one}s`) => `${Number(n).toLocaleString()} ${n === 1 ? one : many}`;
function tell(text, wrong = false) {
  const p = h('p', { class: wrong && 'wrong' }, text);
  $('note').replaceChildren(p); setTimeout(() => p.remove(), wrong ? 12000 : 6000);
}

// ---- asking the relay ----
let me = null;
class Refused extends Error { constructor(status, o) { super(o.message || 'The relay did not answer as expected.'); this.status = status; this.code = o.error; this.more = o; } }
async function send(step, text, more = {}) {
  let r;
  try { r = await fetch(`/v1/mod/${step}`, { method: 'POST', headers: { 'content-type': 'application/json', ...more }, body: text, cache: 'no-store' }); }
  catch { throw new Refused(0, { message: 'The relay could not be reached. Check your connection and try again.' }); }
  const o = await r.json().catch(() => ({}));
  if (r.ok) return o;
  throw new Refused(r.status, o);
}
// One request. When the relay asks for the passkey (428), the person confirms on their device and the same bytes go again.
async function ask(step, body = {}) {
  const text = JSON.stringify(body);
  try {
    try { return await send(step, text); } catch (e) {
      if (e.status !== 428) throw e;
      return await send(step, text, { 'x-proof': b64.to(new TextEncoder().encode(JSON.stringify(await usePasskey(e.more)))) });
    }
  } catch (e) {
    if (e.code === 'signin' && me) { me = null; $('box').close(); start('You have been signed out: a sign-in ends after 12 hours, or an hour without use.'); }
    throw e;
  }
}
const notDone = (e) => (e.name === 'NotAllowedError' || e.name === 'AbortError' ? new Refused(-1, { message: 'Not confirmed: the passkey was not used. Nothing was changed.' }) : e.name === 'InvalidStateError' ? new Refused(-1, { message: 'This device already has a passkey here. Go to the page without the link and sign in.' }) : e);
async function usePasskey({ challenge, rp, allow = [] }) {
  if (!window.PublicKeyCredential) throw new Refused(-1, { message: 'This browser has no passkeys. Use a current Chrome, Edge, Firefox or Safari.' });
  const c = await navigator.credentials.get({ publicKey: { challenge: b64.from(challenge), rpId: rp, userVerification: 'required', timeout: 120000, allowCredentials: allow.map((id) => ({ type: 'public-key', id: b64.from(id) })) } }).catch((e) => { throw notDone(e); });
  return { id: b64.to(c.rawId), auth: b64.to(c.response.authenticatorData), client: b64.to(c.response.clientDataJSON), sig: b64.to(c.response.signature) };
}
// Runs a press: the button is off meanwhile, and a refusal is told.
const press = (label, run, props = {}) => h('button', { type: 'button', ...props, onclick: async (e) => {
  const b = e.currentTarget; b.disabled = true;
  try { await run(); } catch (x) { if (!(x.code === 'signin')) tell(x.message, true); } finally { b.disabled = false; }
} }, label);

// ---- signing in ----
function start(why = '') {
  const said = h('p', { class: 'look', role: 'alert' });
  $('nav').hidden = $('out').hidden = true; $('who').textContent = ''; document.title = 'Moderation - Pantheon';
  $('page').replaceChildren(h('div', { class: 'card narrow stack' }, h('h2', {}, 'Sign in'), why && h('p', { role: 'status' }, why),
    h('p', { class: 'dim' }, 'For the moderators of Pantheon\'s friends features. You sign in with a passkey: your device\'s PIN, face or fingerprint. There is no password.'),
    press('Sign in with a passkey', async () => {
      said.replaceChildren();
      // The browser doesn't say whether the device has no passkey here or the person closed its window: both are told, and it stays.
      const proof = await usePasskey(await send('challenge', '{}')).catch((e) => { if (e.status === -1) said.replaceChildren(window.PublicKeyCredential ? 'No passkey was used. If this browser was never let in, it has none yet: follow the steps below.' : e.message); else throw e; });
      if (proof) { await send('signin', JSON.stringify(proof)); await enter(); }
    }, { class: 'main' }), said,
    h('h3', {}, 'First time in this browser?'), h('p', {}, 'The button above can\'t work yet. You need a link that lets this browser in.'),
    h('ul', { class: 'steps' }, h('li', {}, h('b', {}, 'You run Pantheon\'s relay: '), 'in the Pantheon app, open Settings > Data and sites > Relay moderation, choose your key file, press "Let a browser in", then "Open it in this PC\'s browser".'),
      h('li', {}, h('b', {}, 'You are a moderator: '), 'ask an admin for a link. They make it on this page, under Moderators.'))));
}
async function useDoor(code) {
  let d;
  try { d = await send('door', JSON.stringify({ code })); } catch (e) { return start(e.message); }
  const label = h('input', { maxlength: 40, placeholder: 'Such as: Desk PC' });
  $('page').replaceChildren(h('div', { class: 'card narrow stack' }, h('h2', {}, 'Add this device'),
    h('p', {}, `This link lets ${d.name} in as ${d.role === 'admin' ? 'an admin' : 'a moderator'}.`),
    h('p', { class: 'dim' }, 'Your device makes a passkey for this page. Its secret half stays in the device and is never sent. You confirm with your PIN, face or fingerprint.'),
    h('label', { class: 'field' }, h('span', {}, 'What to call this device'), label),
    press('Make the passkey', async () => {
      if (!window.PublicKeyCredential) throw new Refused(-1, { message: 'This browser has no passkeys. Use a current Chrome, Edge, Firefox or Safari.' });
      const c = await navigator.credentials.create({ publicKey: { rp: { id: d.rp, name: 'Pantheon moderation' }, user: { id: b64.from(d.handle), name: d.name, displayName: d.name }, challenge: b64.from(d.challenge), timeout: 180000,
        pubKeyCredParams: [-7, -8, -257].map((alg) => ({ type: 'public-key', alg })), authenticatorSelection: { residentKey: 'required', userVerification: 'required' }, attestation: 'none',
        excludeCredentials: d.had.map((id) => ({ type: 'public-key', id: b64.from(id) })) } }).catch((e) => { throw notDone(e); });
      const pub = c.response.getPublicKey();
      if (!pub) throw new Refused(-1, { message: 'This device makes a kind of passkey the relay does not take.' });
      await send('join', JSON.stringify({ code, label: label.value, id: b64.to(c.rawId), alg: c.response.getPublicKeyAlgorithm(), pub: b64.to(pub), auth: b64.to(c.response.getAuthenticatorData()), client: b64.to(c.response.clientDataJSON) }));
      tell('This device is added. From now on, just open this page and sign in.');
      await enter();
    }, { class: 'main' })));
}
async function enter() {
  me = await send('me', '{}');
  $('who').textContent = `${me.name}, ${me.role === 'admin' ? 'admin' : 'moderator'}`;
  $('nav').hidden = $('out').hidden = false;
  near = me.near; count(me.waiting); await show();
}

// ---- the pages ----
const ADMIN = () => me.role === 'admin';
const PAGES = { reports: ['Reports', reportsPage], players: ['Find a player', playersPage], traffic: ['Traffic', trafficPage, true], errors: ['Error reports', errorsPage, true], tiles: ['Map tiles', tilesPage, true], people: ['Moderators', peoplePage], log: ['Log', logPage, true] };
const allowed = (k) => PAGES[k] && (!PAGES[k][2] || ADMIN());
let waiting = 0, near = 0, turn = 0;
function count(rows) {
  waiting = rows.reduce((n, r) => n + r.n, 0);
  document.title = `${waiting ? `(${waiting}) ` : ''}Moderation - Pantheon`;
  drawNav();
}
const here = () => { const k = location.hash.slice(1); return allowed(k) ? k : 'reports'; };
function drawNav() {
  $('nav').replaceChildren(...Object.entries(PAGES).filter(([k]) => allowed(k)).map(([k, [name]]) => h('a', { href: `#${k}`, 'aria-current': here() === k && 'page' }, k === 'people' && !ADMIN() ? 'My devices' : name, k === 'reports' && waiting ? h('span', { class: 'count', 'aria-label': `${waiting} waiting` }, waiting) : null,
    k === 'traffic' && near ? h('span', { class: 'count', 'aria-label': `${near} near the limit` }, near) : null)));
}
// Draws the page asked for. An answer that comes after another page was opened is let go.
async function show() {
  if (!me) return;
  const mine = ++turn; drawNav();
  if (!$('page').firstChild || $('page').dataset.page !== here()) { $('page').dataset.page = here(); $('page').replaceChildren(h('p', { class: 'dim' }, 'Loading...')); }
  let parts;
  try { parts = await PAGES[here()][1](); } catch (e) {
    if (e.code === 'signin') return;
    parts = [h('div', { class: 'card empty stack' }, h('p', {}, e.message), press('Try again', show))];
  }
  if (mine === turn && me) $('page').replaceChildren(...[parts].flat());
}

// ---- reports ----
const view = { closed: false, open: null, rows: [], total: 0 };
async function reportsPage() {
  const rows = []; let r;
  // 50 at a time, up to 500.
  do { r = await ask('reports', { closed: view.closed, skip: rows.length }); rows.push(...r.reports.filter((x) => !rows.some((y) => y.id === x.id))); } while (r.reports.length && rows.length < Math.min(r.total, view.closed ? 100 : 500));
  view.rows = rows; view.total = r.total; view.read = Date.now(); count(r.waiting);
  return drawReports();
}
const redraw = () => { if (here() === 'reports') $('page').replaceChildren(...drawReports()); };
const nameOf = (r) => r.card_name || r.name || r.code;
function drawReports() {
  const { rows, closed } = view, wide = matchMedia('(min-width:821px)').matches;
  const now = rows.find((r) => r.id === view.open) || (wide ? rows[0] : null);
  const tab = (label, on) => h('button', { type: 'button', 'aria-pressed': String(closed === on), onclick: () => { if (closed !== on) { view.closed = on; view.open = null; show(); } } }, label);
  const top = h('div', { class: 'row apart' }, h('div', { class: 'seg', role: 'group', 'aria-label': 'Which reports' }, tab('Waiting', false), tab('Closed', true)),
    h('div', { class: 'row' }, h('small', {}, `Read at ${new Date(view.read).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`), press('Read again', show)));
  if (!rows.length) return [h('div', { class: 'stack' }, top, h('div', { class: 'card empty close' }, h('h2', {}, closed ? 'No closed reports' : 'No reports are waiting'), h('p', { class: 'dim' }, closed ? 'A closed report is kept for a year, then deleted.' : 'New ones appear here by themselves while this page is open.')))];
  const item = (r) => { const n = readNote(r.note); return h('button', { type: 'button', class: 'item', 'aria-current': now === r && 'true', onclick: () => { view.open = r.id; redraw(); (wide ? document.querySelector('.item[aria-current]') : $('page')).focus(); } },
    h('b', {}, REASONS[r.reason] || r.reason), h('span', {}, `${nameOf(r)}${n.what ? `, ${n.what}` : ''}`), h('span', {}, closed ? `${CLOSED[r.state]}, ${day(r.closed)}` : `${span(Date.now() - r.t)} ago`)); };
  const lanes = closed ? [['', `Closed, the newest first${view.total > rows.length ? ` (${rows.length} of ${view.total})` : ''}`, rows]] : LANES.map(([k, label]) => [k, label, rows.filter((r) => r.lane === k)]).filter((l) => l[2].length);
  return [h('div', { class: 'stack' }, top, h('div', { class: `split${now ? ' open' : ''}` },
    h('div', { class: 'card list' }, lanes.map(([, label, list]) => h('div', { class: 'lane' }, h('h3', {}, `${label}${closed ? '' : ` (${list.length})`}`), list.map(item)))),
    h('div', { class: 'detail' }, now && reportCard(now))))];
}
const chip = (standing, until) => { const [t, c] = STANDING[standing] || ['No longer on the relay', 'hint']; return h('span', { class: `chip ${c}` }, `${t}${standing === 'good' || !standing ? '' : until ? ` until ${day(until)}` : standing === 'banned' ? ' for good' : ''}`); };
const pastList = (list) => h('ul', { class: 'lines' }, list.map((a) => h('li', {}, h('b', {}, DID[a.what] || a.what), a.what === 'unban' ? '' : `${a.until ? ` until ${day(a.until)}` : a.what === 'ban' ? ' for good' : ''}: ${a.reason}`, h('div', { class: 'dim' }, `${when(a.since)}, by ${a.who}${a.report ? `, report ${a.report}` : ''}`), a.notice && h('details', {}, h('summary', {}, 'What the player was told'), h('blockquote', {}, a.notice)))));
function reportCard(r) {
  const n = { ...readNote(r.note) }, child = r.lane === 'child', fact = (k, ...v) => [h('dt', {}, k), h('dd', {}, ...v)];
  if (r.record?.text) n.said = r.record.text;   // a public post, as the relay itself had it
  const others = view.rows.filter((x) => x.target === r.target && x.id !== r.id && x.state === 'open');
  return h('article', { class: 'card stack' },
    h('button', { class: 'back', type: 'button', onclick: () => { view.open = null; redraw(); } }, 'Back to the list'),
    h('div', { class: 'close' }, h('div', { class: 'row apart' }, h('h2', {}, REASONS[r.reason] || r.reason), h('small', {}, `Report ${r.id}, ${when(r.t)}`)), h('p', { class: 'dim' }, n.what ? `About ${n.what} by ${nameOf(r)}` : `About ${nameOf(r)}`)),
    child && r.state === 'open' && h('p', { class: 'warn' }, h('b', { class: 'look' }, 'Child safety. '), 'If it shows a child at risk, report it to NCMEC first (', h('a', { href: 'https://report.cybertip.org', target: '_blank', rel: 'noopener noreferrer' }, 'report.cybertip.org'), ') and keep this report open until you have. The player is never told that anyone else knows.'),
    n.said ? h('div', {}, h('h3', {}, 'What it said'), h('blockquote', {}, n.said)) : h('p', { class: 'dim' }, 'The report quotes nothing.'),
    n.own && h('div', {}, h('h3', {}, 'What the reporter wrote'), h('blockquote', {}, n.own)),
    h('dl', { class: 'facts' },
      fact('Player', h('b', {}, nameOf(r)), ' ', chip(r.standing, r.until)),
      r.standing && fact('See also', toPlayer(r), ADMIN() && [', ', toTraffic(r)]),
      fact('Friend code', h('code', {}, r.code)),
      r.target_made && fact('Identity made', `${span(Date.now() - r.target_made)} ago`),
      fact('Proof', r.record ? `The relay's own record: this player ${r.post ? 'wrote' : 'sent'} it${r.record.name ? `, under the name "${r.record.name}"` : ''}${r.record.feed ? ' (their status)' : ''}.` : h('span', { class: 'look' }, 'No record that this player sent it. The words are only what the reporter\'s Pantheon says.')),
      ADMIN() && fact('Reporter', r.by_name || 'No longer on the relay', r.by_made ? `, identity made ${span(Date.now() - r.by_made)} ago` : ''),
      r.weight < 1 && fact('Weight', `${r.weight}. Less than 1: a new identity, one whose reports were closed as abuse, or several from one network.`),
      r.post && fact('The post', r.up ? 'Still there. Enough reports hide it until someone here has looked.' : 'Gone: its writer or a moderator took it away, or it ran out.'),
      r.state !== 'open' && fact('Closed', `${CLOSED[r.state]}, ${when(r.closed)}`)),
    others.length > 0 && h('div', {}, h('h3', {}, `${some(others.length, 'other report')} waiting about this player`), h('ul', { class: 'lines' }, others.map((o) => h('li', {}, h('button', { type: 'button', class: 'link', onclick: () => { view.open = o.id; redraw(); } }, `${REASONS[o.reason] || o.reason}, ${span(Date.now() - o.t)} ago`))))),
    h('div', {}, h('h3', {}, 'Decided before'), r.past.length ? pastList(r.past) : h('p', { class: 'dim' }, 'Nothing: no warning, limit or ban.')),
    r.state === 'open' ? h('div', { class: 'stack' }, h('div', { class: 'row' }, stepButtons(r, r)), h('div', { class: 'row' }, h('span', { class: 'dim' }, 'Close without a step:'), h('button', { type: 'button', onclick: () => closeBox(r, 'dismissed') }, 'Nothing broke the rules'), h('button', { type: 'button', onclick: () => closeBox(r, 'abuse') }, 'Abuse of reports'), r.target_actions > 0 && h('button', { type: 'button', onclick: () => closeBox(r, 'actioned') }, 'Already acted on')))
      : h('div', { class: 'row' }, press('Open it again', async () => { await ask('resolve', { report: r.id, state: 'open' }); tell(`Report ${r.id} is open again.`); view.closed = false; view.open = r.id; await show(); })));
}

// ---- a step on a player ----
// p: { fp or target, name, code, standing }. r: the report it answers, if any.
function stepButtons(p, r = null) {
  const take = r?.post && r.up ? [h('button', { type: 'button', onclick: () => stepBox('remove', p, r) }, `${STEPS.remove.label}...`)] : [];
  const gone = !p.standing, on = p.standing && p.standing !== 'good', locked = !ADMIN() && p.standing === 'banned' && !p.until;
  if (gone) return h('span', { class: 'dim' }, 'This identity is no longer on the relay, so there is no one to warn or ban.');
  if (locked) return h('span', { class: 'dim' }, 'Banned for good. Only an admin can change that.');
  return [...take, ...['warn', 'limit', 'ban'].map((s) => h('button', { type: 'button', class: s === 'ban' ? 'danger' : null, onclick: () => stepBox(s, p, r) }, `${STEPS[s].label}...`))]
    .concat(on ? h('button', { type: 'button', onclick: () => stepBox('unban', p, r) }, 'Lift it...') : [], ADMIN() ? h('button', { type: 'button', class: 'danger', onclick: () => eraseBox(p, r) }, 'Erase (under 18)...') : []);
}
function openBox(title, ...parts) {
  $('box').replaceChildren(h('div', { class: 'stack' }, h('h2', { id: 'box-title' }, title), ...parts));
  if (!$('box').open) $('box').showModal();
}
const cancel = () => h('button', { type: 'button', onclick: () => $('box').close() }, 'Cancel');
const confirmNote = () => h('p', {}, h('small', {}, 'Your device then asks for your passkey: it confirms exactly this step.'));
const fpOf = (p) => p.fp || p.target;
function stepBox(step, p, r) {
  const s = STEPS[step], child = r?.lane === 'child', req = b64.to(crypto.getRandomValues(new Uint8Array(16)));   // one id for every press of this window: the relay does it once
  const rule = h('select', {}, RULES.map(([k, label]) => h('option', { value: k }, label))); rule.value = ruleFor(r?.reason);
  const days = s.days && h('select', {}, s.days.filter((d) => d || ADMIN()).map((d) => h('option', { value: String(d) }, d ? `${d} days` : 'For good')));
  const words = h('textarea', { maxlength: 2000 }), shut = h('input', { type: 'checkbox', checked: !child && step !== 'unban' });
  let edited = false;
  const fill = () => { if (!edited) words.value = notice(step, rule.value, days ? Number(days.value) : 0); };
  words.addEventListener('input', () => { edited = true; }); rule.addEventListener('change', fill); days?.addEventListener('change', fill); fill();
  const go = press(s.send, async () => {
    const body = { fp: fpOf(p), reason: step === 'unban' ? 'Lifted' : rule.value, notice: words.value.trim(), req, ...(days ? { days: Number(days.value) } : {}), ...(r ? { report: r.id } : {}) };
    if (!body.notice) throw new Refused(-1, { message: 'Write what the player is told.' });
    await ask(step, step === 'remove' ? { report: r.id, reason: body.reason, notice: body.notice, req } : body);
    let end = '';
    // Closing the report is a step of its own: if it fails, the first one still stands.
    if (r && shut.checked) await ask('resolve', { report: r.id, state: 'actioned' }).then(() => { end = ` Report ${r.id} is closed.`; }, (e) => { end = ` The report is still open: ${e.message}`; });
    $('box').close(); tell(`Done. ${nameOf(p)} was sent the statement.${end}`); await again(); await show();
  }, { class: step === 'ban' ? 'danger' : 'main' });
  openBox(s.title, h('p', { class: 'dim' }, `${nameOf(p)}, ${p.code}`),
    child && step !== 'unban' && h('p', { class: 'warn' }, 'Child safety: report to NCMEC first if a child is at risk. This report stays open until you close it.'),
    step !== 'unban' && h('label', { class: 'field' }, h('span', {}, 'Which rule was broken'), rule), days && h('label', { class: 'field' }, h('span', {}, 'For how long'), days),
    h('label', { class: 'field' }, h('span', {}, 'What the player is told'), words), h('p', {}, h('small', {}, `Pantheon adds where to appeal: ${me.contact || 'the contact address'}.`)),
    r && !child && h('label', { class: 'tick' }, shut, `Close report ${r.id} as acted on`), confirmNote(), h('div', { class: 'row end' }, cancel(), go));
}
function eraseBox(p, r) {
  const why = h('input', { type: 'checkbox' }), sure = h('input', { type: 'checkbox' });
  const go = press('Erase this player', async () => {
    await ask('erase', { fp: fpOf(p), confirm: fpOf(p), reason: 'The age rule (18 or older)', ...(r ? { report: r.id } : {}) });
    $('box').close(); tell('Erased, and banned for good.'); await again(); await show();
  }, { class: 'danger', disabled: true });
  const both = () => { go.disabled = !(why.checked && sure.checked); }; why.addEventListener('change', both); sure.addEventListener('change', both);
  openBox('Erase a player under 18', h('p', { class: 'dim' }, `${nameOf(p)}, ${p.code}`), h('p', {}, 'The relay bans this identity for good and deletes everything else it holds for it: the card, name, mail, what it shared, and closed reports. Only the ban and reports that are still open stay. The player gets no message.'),
    h('label', { class: 'tick' }, why, 'I have good reason to believe this player is under 18.'), h('label', { class: 'tick' }, sure, 'I understand that this cannot be undone.'), confirmNote(), h('div', { class: 'row end' }, cancel(), go));
}
function closeBox(r, state) {
  const child = r.lane === 'child', sure = child && h('input', { type: 'checkbox' });
  const what = { dismissed: 'Nothing in it breaks the rules. The player is not told.', abuse: 'It was made to harass or to flood. This reporter\'s next reports count for less.', actioned: 'You have acted on it already, by another report.' }[state];
  const go = press('Close the report', async () => { await ask('resolve', { report: r.id, state }); $('box').close(); tell(`Report ${r.id} is closed.`); view.open = null; await show(); }, { class: 'main', disabled: child });
  if (child) sure.addEventListener('change', () => { go.disabled = !sure.checked; });
  openBox(`Close report ${r.id}`, h('p', {}, what), h('p', { class: 'dim' }, 'A closed report is kept for a year, and you can open it again.'), child && h('label', { class: 'tick' }, sure, 'If it showed a child at risk, I have reported it to NCMEC.'), h('div', { class: 'row end' }, cancel(), go));
}

// ---- one player ----
let looked = { find: '', players: null };
function playersPage() {
  const field = h('input', { value: looked.find, maxlength: 100, 'aria-label': 'Name, friend code or fingerprint', placeholder: 'Exact in-game name, or a friend code (PNTH-...)' });
  const go = press('Find', find, { class: 'main' });
  async function find() { looked = { find: field.value.trim(), players: null }; if (looked.find) { looked.players = (await ask('player', { find: looked.find })).players; } await show(); }
  field.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
  const list = looked.players;
  return [h('div', { class: 'stack' }, h('div', { class: 'card stack' }, h('p', {}, 'For an appeal, or to see what was decided about someone. Banned players are found too. Every search that finds someone is written in the log.'), h('div', { class: 'row', role: 'search' }, h('div', { class: 'grow' }, field), go)),
    list && !list.length && h('div', { class: 'card empty' }, 'No player with that name or code. The name must be exact.'),
    (list || []).map((p) => h('article', { class: 'card stack' }, h('div', { class: 'row' }, h('h2', {}, nameOf(p)), chip(p.standing, p.until)),
      h('dl', { class: 'facts' }, h('dt', {}, 'Friend code'), h('dd', {}, h('code', {}, p.code)), h('dt', {}, 'Fingerprint'), h('dd', {}, h('code', {}, p.fp)), p.made && [h('dt', {}, 'Identity made'), h('dd', {}, day(p.made))],
        p.reportsMade && [h('dt', {}, 'Reports made'), h('dd', {}, `${p.reportsMade.n}${p.reportsMade.abuse ? `, ${p.reportsMade.abuse} closed as abuse` : ''}`)]),
      h('div', {}, h('h3', {}, 'Decided so far'), p.actions.length ? pastList(p.actions) : h('p', { class: 'dim' }, 'Nothing: no warning, limit or ban.')),
      h('div', {}, h('h3', {}, 'Reports about this player'), p.reports.length ? h('ul', { class: 'lines' }, p.reports.map((r) => { const n = readNote(r.note); return h('li', {}, h('b', {}, REASONS[r.reason] || r.reason), `, ${when(r.t)}, ${CLOSED[r.state].toLowerCase()}`, n.said && h('blockquote', {}, n.said), r.state === 'open' && h('div', {}, h('button', { type: 'button', class: 'link', onclick: () => { view.closed = false; view.open = r.id; location.hash = 'reports'; } }, 'Open this report'))); })) : h('p', { class: 'dim' }, 'None in the last year.')),
      ADMIN() && !p.gone && h('p', {}, toTraffic(p)),
      h('div', { class: 'row' }, stepButtons(p)))))];
}
const toPlayer = (p) => h('button', { type: 'button', class: 'link', onclick: async () => { const find = fpOf(p); looked = { find, players: null }; await againPlayer(find); } }, 'Reports and decisions about them');
async function againPlayer(find) {
  try { looked.players = (await ask('player', { find })).players; } catch (e) { if (e.code !== 'signin') tell(e.message, true); return; }
  location.hash = 'players';
}
// After a step: the player on the page, read again.
const again = async () => { if (here() === 'players' && looked.players) looked.players = (await ask('player', { find: looked.find })).players; };

// ---- traffic: the whole relay in numbers, its busiest players, and new players near their limit ----
// one: the player whose traffic was asked for, shown first. span7: the busiest of 7 days instead of today.
let one = null, span7 = false;
const toTraffic = (p) => h('button', { type: 'button', class: 'link', onclick: () => { one = fpOf(p); if (here() === 'traffic') { show(); scrollTo(0, 0); } else location.hash = 'traffic'; } }, 'How much they send');
function bars(hours) {
  const NS = 'http://www.w3.org/2000/svg', H = 36e5, end = Math.floor(Date.now() / H) * H, from = end - 47 * H, most = Math.max(1, ...hours.map((x) => x.n));
  const make = (tag, props, text) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) el.setAttribute(k, v); if (text) el.append(text); return el; };
  const svg = make('svg', { viewBox: '0 0 480 60', preserveAspectRatio: 'none', class: 'bars', role: 'img', 'aria-label': `The last 48 hours, hour by hour. The most in one hour: ${most}.` });
  svg.append(make('line', { x1: 0, y1: 59.5, x2: 480, y2: 59.5 }));
  for (const x of hours) {
    const at = (x.t - from) / H, tall = Math.max(3, Math.round(56 * x.n / most)); if (at < 0 || at > 47) continue;
    const r = make('rect', { x: at * 10 + 1, y: 59 - tall, width: 8, height: tall }); r.append(make('title', {}, `${when(x.t)}: ${x.n}`)); svg.append(r);
  }
  return h('div', {}, svg, h('div', { class: 'row apart dim' }, h('small', {}, when(from)), h('small', {}, 'now')));
}
const utcDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const size = (b) => (b < 1e6 ? `${Math.ceil(b / 1e3)} KB` : `${(b / 1e6).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB`);
const num = (n) => Number(n).toLocaleString();
const grid = (heads, rows) => h('div', { class: 'scroll' }, h('table', { class: 'nums' }, h('thead', {}, h('tr', {}, heads.map((x) => h('th', { scope: 'col' }, x)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((x) => h('td', {}, x)))))));
function relayCard(s) {
  const t = s.week[0], part = t.requests / s.cap, fact = (label, n, more) => h('div', {}, h('span', { class: 'dim' }, label), h('b', {}, n), more && h('small', {}, more));
  return h('article', { class: 'card stack' }, h('h2', {}, 'The relay today'),
    h('div', { class: 'figures' }, fact('Requests', num(t.requests), `${part > 0 && part < 0.01 ? 'under 1' : Math.round(part * 100)}% of ${num(s.cap)} a day`), fact('Messages', num(t.send), `${some(t.req, 'friend request')} among them`),
      fact('Updates shared', num(t.publish)), fact('Players sending', num(t.players)), fact('Data sent', size(t.bytes))),
    h('meter', { min: 0, max: s.cap, high: s.cap * 0.7, optimum: 0, value: Math.min(t.requests, s.cap), 'aria-label': 'Requests today, of the day\'s allowance' }),
    h('p', { class: 'dim' }, h('small', {}, 'Requests are every call to the relay, this page included; the count can run a little low. The Discord bot and the website use the same daily allowance and are not in this number.')),
    h('div', {}, h('h3', {}, 'Messages and updates, the last 48 hours'), s.hours.length ? bars(s.hours) : h('p', { class: 'dim' }, 'Nothing sent.')),
    h('div', {}, h('h3', {}, 'The last 7 days'), grid(['Day', 'Requests', 'Messages', 'Friend requests', 'Updates shared', 'Players sending', 'Data sent'], s.week.map((d) => [utcDay(d.day), num(d.requests), num(d.send), num(d.req), num(d.publish), num(d.players), size(d.bytes)]))));
}
function topCard(s) {
  const tab = (label, on) => h('button', { type: 'button', 'aria-pressed': String(span7 === on), onclick: () => { if (span7 !== on) { span7 = on; show(); } } }, label);
  return h('article', { class: 'card stack' }, h('div', { class: 'row apart' }, h('h2', {}, 'The 10 busiest players'), h('div', { class: 'seg', role: 'group', 'aria-label': 'Which days' }, tab('Today', false), tab('7 days', true))),
    s.top.length ? grid(['', 'Player', 'Messages', 'Friend requests', 'Updates shared', 'Of all traffic', ''], s.top.map((p, i) => [String(i + 1), h('div', {}, h('b', {}, nameOf(p)), ' ', p.fresh && h('span', { class: 'chip' }, 'New'), p.standing !== 'good' && chip(p.standing, p.until)), num(p.send), num(p.req), num(p.publish), `${Math.round((p.send + p.publish) / Math.max(1, s.all) * 100)}%`, toTraffic(p)]))
      : h('p', { class: 'dim' }, span7 ? 'Nobody has sent anything in the last 7 days.' : 'Nobody has sent anything today.'),
    h('p', { class: 'dim' }, h('small', {}, 'By messages and updates shared together. Every player counts, new or not. Requests to the relay are not counted by player.')));
}
async function trafficPage() {
  const s = await ask('stats', { days: span7 ? 7 : 1 }), wanted = one, rows = []; let r;
  do { r = await ask('traffic', { skip: rows.length }); rows.push(...r.players.filter((x) => !rows.some((y) => y.fp === x.fp))); } while (r.players.length && rows.length < Math.min(r.total, 100));
  near = r.near; drawNav();
  const extra = wanted ? (await ask('traffic', { fp: wanted })).players : [], rest = rows.filter((p) => p.fp !== wanted);
  const set = (p, send) => async () => { await ask('grant', { fp: p.fp, ...(send === undefined ? {} : { send }) }); tell(send === undefined ? `${nameOf(p)} keeps ${p.traffic.max} a day.` : `${nameOf(p)} may now send ${send || p.traffic.usual} a day until the first week ends.`); await show(); };
  const card = (p) => {
    const t = p.traffic, today = t.days.find((d) => d.day === t.today)?.send ?? 0, last = t.near[0], left = t.newUntil && t.newUntil > r.now;
    const more = [100, 200, t.most].filter((n, i, all) => n > t.max && n <= t.most && all.indexOf(n) === i);
    return h('article', { class: 'card stack' }, h('div', { class: 'row' }, h('h2', {}, nameOf(p)), chip(p.standing, p.until), p.open && h('span', { class: 'chip look' }, 'Near the limit')),
      h('dl', { class: 'facts' }, h('dt', {}, 'Messages today'), h('dd', {}, h('b', {}, `${today} of ${t.max}`), t.grant && left ? `, raised from ${t.usual} on ${when(t.grant.t)}` : ''),
        last && [h('dt', {}, 'Came near the limit'), h('dd', {}, `${when(last.t)}, at ${last.n} of ${last.max}${t.near.length > 1 ? `; ${some(t.near.length, 'day')} in all` : ''}`)],
        h('dt', {}, 'Identity made'), h('dd', {}, `${when(p.made)}${left ? `, new until ${when(t.newUntil)}` : ', past the first week'}`), h('dt', {}, 'Friend code'), h('dd', {}, h('code', {}, p.code))),
      h('div', {}, h('h3', {}, 'The last 48 hours'), t.hours.length ? bars(t.hours) : h('p', { class: 'dim' }, 'Nothing sent.')),
      t.days.length > 0 && h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Day', 'Messages', 'Friend requests', 'Updates shared'].map((x) => h('th', { scope: 'col' }, x)))), h('tbody', {}, t.days.map((d) => h('tr', {}, [utcDay(d.day), d.send, d.req, d.publish].map((x) => h('td', {}, String(x)))))))),
      h('div', { class: 'row' }, left && [more.map((n) => press(`Allow ${n} a day`, set(p, n), { class: n === more[0] && p.open ? 'main' : null })), t.grant && press(`Back to ${t.usual}`, set(p, 0)), p.open && press('Leave it as it is', set(p))], toPlayer(p)));
  };
  return [h('div', { class: 'stack' }, h('div', { class: 'row apart' }, h('p', { class: 'dim grow' }, `The relay can't read what players send, only count it. Days begin at midnight UTC.`), press('Read again', show)),
    extra.map(card), wanted && !extra.length && h('div', { class: 'card empty' }, 'That player is no longer on the relay.'), wanted && press('Close this player', async () => { one = null; await show(); }), relayCard(s), topCard(s),
    h('div', { class: 'close part' }, h('h2', {}, 'New players near their limit'), h('p', { class: 'dim' }, 'Who came near the daily limit for messages of the first week. A new friend takes about six messages.')),
    !rest.length && !wanted && h('div', { class: 'card empty close' }, h('h2', {}, 'Nobody came near the limit'), h('p', { class: 'dim' }, 'In the last 14 days.')), rest.map(card))];
}

// ---- error reports ----
async function errorsPage() {
  const rows = []; let r;
  do { r = await ask('errors', { skip: rows.length }); rows.push(...r.errors.filter((x) => !rows.some((y) => y.id === x.id))); } while (r.errors.length && rows.length < Math.min(r.total, 500));
  const list = rows.map((e) => {
    const by = new Map(); for (const c of e.counts) { const v = by.get(c.app) || { n: 0, pcs: 0 }; v.n += c.n; v.pcs += c.pcs; by.set(c.app, v); }
    const versions = [...by].sort((a, b) => b[0].localeCompare(a[0], 'en', { numeric: true }));
    return { ...e, n: e.counts.reduce((x, c) => x + c.n, 0), pcs: Math.max(0, ...versions.map(([, v]) => v.pcs)), versions };
  }).sort((a, b) => b.pcs - a.pcs || b.n - a.n);
  const mark = (e, to, version) => async () => { await ask('errors', { set: [e.id], to, version }); tell(to === 'fixed' ? `Marked as fixed in ${version}. It comes back if that version or a later one reports it.` : 'Ignored: it stays off this list.'); await show(); };
  const fixBox = (e) => { const last = (e.versions[0]?.[0] || '0.1.0').split('-')[0].split('.'), v = h('input', { value: `${last[0]}.${last[1]}.${Number(last[2]) + 1}`, maxlength: 14 });
    openBox('Mark as fixed', h('label', { class: 'field' }, h('span', {}, 'The first version with the fix'), v), h('div', { class: 'row end' }, cancel(), press('Mark as fixed', async () => { await mark(e, 'fixed', v.value.trim())(); $('box').close(); }, { class: 'main' }))); };
  const asText = () => list.map((e) => [`${[e.step, e.type].filter(Boolean).join(', ')} (${e.src})`, e.msg, ...e.stack.map((f) => `  at ${f}`), ...e.versions.map(([v, c]) => `${v}: ${some(c.n, 'time')} on ${some(c.pcs, 'PC')}`), `first ${e.first_day}, last ${e.last_day}; id ${e.id}`].join('\n')).join('\n\n');
  return [h('div', { class: 'stack' }, h('div', { class: 'row apart' }, h('p', { class: 'dim' }, 'What went wrong in players\' Pantheons, the most PCs first. Nothing says who sent it.'), list.length > 0 && press('Copy all as text', async () => { await navigator.clipboard.writeText(asText()); tell('Copied.'); })),
    !list.length && h('div', { class: 'card empty' }, 'No open errors.'),
    list.map((e) => h('article', { class: 'card stack' }, h('div', { class: 'close' }, h('h2', {}, e.step || e.type || 'Error'), h('p', { class: 'dim' }, `${some(e.n, 'time')} on ${some(e.pcs, 'PC')} or more, last on ${e.last_day}`)), h('blockquote', {}, e.msg),
      h('details', {}, h('summary', {}, 'Where, and in which versions'), e.stack.map((f) => h('div', {}, h('code', {}, f))), e.versions.map(([v, c]) => h('div', { class: 'dim' }, `${v}: ${some(c.n, 'time')} on ${some(c.pcs, 'PC')}`))),
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => fixBox(e) }, 'Fixed...'), press('Ignore', mark(e, 'ignored'))))))];
}

// ---- map tiles ----
async function tilesPage() {
  if (looking()) return reviewPage({ $, h, ask, press, tell, openBox, cancel, some, show, here, utcDay });
  const { sets } = await ask('tilesets'), by = new Map(), done = me.owner ? (await ask('reviews')).sets : [];
  const decided = (s) => { const d = done.find((x) => x.name === s.name); return d ? `, ${some(d.decided, 'decision')}${d.waiting ? ` (${d.waiting} not sent yet)` : ''}` : ''; };
  for (const s of sets) { const t = tileset(s.name); if (!by.has(t.place)) by.set(t.place, []); by.get(t.place).push({ ...s, kind: t.kind }); }
  const flip = (s) => async () => { await ask('tilesets', { [s.open ? 'close' : 'open']: [s.name] }); tell(`${s.kind} is ${s.open ? 'closed' : 'open'}.`); await show(); };
  return [h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'The relay takes players\' map tiles only for open tilesets. Closing one stops new tiles; those already sent stay until they are 180 days old. A tileset that is not listed yet is opened in Pantheon, on a PC that has learned it.'),
    !sets.length && h('div', { class: 'card empty' }, 'No tilesets yet.'),
    [...by].sort((a, b) => a[0].localeCompare(b[0])).map(([place, list]) => h('section', { class: 'card' }, h('h2', {}, place), h('ul', { class: 'lines' }, list.map((s) => h('li', { class: 'row apart' }, h('span', {}, h('b', {}, s.kind), ' ', h('span', { class: `chip ${s.open ? 'good' : 'hint'}` }, s.open ? 'Open' : 'Closed'), h('div', { class: 'dim' }, s.pcs ? `Sent by ${some(s.pcs, 'PC')}, ${some(Math.ceil(s.bytes / 1024), 'KB', 'KB')}` : 'Nothing sent yet', decided(s))), h('div', { class: 'row' }, me.owner && (s.pcs > 0 || decided(s)) && press('Look at the tiles', async () => { lookAt(s.name); await show(); }), press(s.open ? 'Close' : 'Open', flip(s)))))))))];
}

// ---- who has access ----
function linkBox(link, name, own) {
  const field = h('input', { value: link.url, readonly: true, 'aria-label': 'The link', onfocus: (e) => e.currentTarget.select() });
  openBox(own ? 'A link for your other device' : `A link for ${name}`, h('p', {}, own ? 'Open it on the other device within 10 minutes.' : `Send it to ${name} yourself, in a private message. It works for 24 hours.`),
    h('p', { class: 'warn' }, 'It works once, and whoever opens it first gets in. A newer link ends this one.'), field,
    h('div', { class: 'row end' }, press('Copy', async () => { await navigator.clipboard.writeText(link.url); tell('Copied.'); }, { class: 'main' }), h('button', { type: 'button', onclick: () => { $('box').close(); show(); } }, 'Done')));
}
async function peoplePage() {
  const s = await ask('staff');
  const addBox = () => { const name = h('input', { maxlength: 40 }), role = h('select', {}, h('option', { value: 'mod' }, 'Moderator'), h('option', { value: 'admin' }, 'Admin'));
    openBox('Add a person', h('label', { class: 'field' }, h('span', {}, 'What to call them'), name), h('label', { class: 'field' }, h('span', {}, 'What they may do'), role),
      h('p', { class: 'dim' }, 'A moderator warns, limits, bans for up to 30 days and closes reports. They don\'t see child-safety reports or who made a report, and can\'t erase players, lift a ban for good, or see this list and the log. An admin can do everything you can.'),
      confirmNote(), h('div', { class: 'row end' }, cancel(), press('Add and make their link', async () => { const n = name.value.trim(); linkBox(await ask('staff', { do: 'add', name: n, role: role.value }), n, false); }, { class: 'main' }))); };
  const sureBox = (title, text, label, body) => openBox(title, h('p', {}, text), confirmNote(), h('div', { class: 'row end' }, cancel(), press(label, async () => { await ask('staff', body); $('box').close(); tell('Done.'); await show(); }, { class: 'danger' })));
  const renameBox = (p) => { const name = h('input', { maxlength: 40, value: p.name }); openBox('Change the name', name, h('div', { class: 'row end' }, cancel(), press('Save', async () => { await ask('staff', { do: 'rename', id: p.id, name: name.value }); $('box').close(); if (p.id === s.me) { me.name = name.value.trim(); $('who').textContent = `${me.name}, ${ADMIN() ? 'admin' : 'moderator'}`; } await show(); }, { class: 'main' }))); };
  return [h('div', { class: 'stack' }, ADMIN() && h('div', { class: 'row apart' }, h('p', { class: 'dim' }, 'Who can open this page, and the devices they sign in with.'), h('button', { type: 'button', class: 'main', onclick: addBox }, 'Add a person...')),
    s.people.map((p) => h('section', { class: 'card stack' }, h('div', { class: 'row' }, h('h2', {}, p.name), h('span', { class: 'chip hint' }, p.role === 'admin' ? 'Admin' : 'Moderator'), p.id === s.me && h('span', { class: 'dim' }, 'You')),
      p.devices.length ? h('ul', { class: 'lines' }, p.devices.map((d) => h('li', { class: 'row apart' }, h('span', {}, h('b', {}, d.label), d.id === s.using && h('span', { class: 'good' }, ' (this one)'), h('div', { class: 'dim' }, `Added ${day(d.made)}${d.used ? `, last used ${when(d.used)}` : ''}`)),
        d.id !== s.using && h('button', { type: 'button', class: 'danger', onclick: () => sureBox('Remove this device', `${d.label} can no longer sign in, and is signed out now.`, 'Remove it', { do: 'drop', passkey: d.id }) }, 'Remove...')))) : h('p', { class: 'dim' }, 'No device yet.'),
      p.link && h('p', { class: 'look' }, `A link is waiting to be used until ${when(p.link)}.`),
      h('div', { class: 'row' }, press(p.id === s.me ? 'Add another device' : 'New link', async () => linkBox(await ask('staff', { do: 'link', id: p.id }), p.name, p.id === s.me)), h('button', { type: 'button', onclick: () => renameBox(p) }, 'Change the name...'),
        p.id === s.me ? press(`Sign out everywhere${p.signins > 1 ? ` (${p.signins})` : ''}`, async () => { await ask('signout', { all: true }); me = null; start('You are signed out on every device.'); })
          : h('button', { type: 'button', class: 'danger', onclick: () => sureBox(`Take away ${p.name}'s access`, 'They are signed out at once and their devices are removed. What they decided stays, and so does the log.', 'Take it away', { do: 'end', id: p.id }) }, 'Take away access...')))),
    ADMIN() && s.people.find((p) => p.id === s.me)?.devices.length === 1 && h('p', { class: 'dim' }, 'You have one device. Add a second one, such as your phone, so that losing one never locks you out. If all are lost, the relay\'s admin key makes a new link.'))];
}

// ---- the log ----
let logShown = 50;
async function logPage() {
  const rows = []; let r;
  do { r = await ask('log', { skip: rows.length }); rows.push(...r.log.filter((x) => !rows.some((y) => y.id === x.id))); } while (r.log.length && rows.length < Math.min(r.total, logShown));
  const line = (l) => h('tr', {}, h('td', {}, when(l.t)), h('td', {}, l.who || (l.what === 'door' ? 'The admin key' : 'A former moderator')), h('td', {}, LOGGED[l.what] || l.what, !l.done && h('span', { class: 'look' }, ' (started, no answer: check the player)'), h('div', { class: 'dim' }, [l.fp && (l.name || `identity ${l.fp.slice(0, 12)}`), l.report && `report ${l.report}`, l.what === 'close' ? CLOSED[l.detail] : l.detail].filter(Boolean).join(', '))));
  return [h('div', { class: 'stack' }, h('p', { class: 'dim' }, 'Every sign-in, search and step on this page, kept for a year. Nobody can change it here.'), h('div', { class: 'card scroll' }, h('table', { class: 'stackable' }, h('thead', {}, h('tr', {}, ['When', 'Who', 'What'].map((t) => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows.map(line)))),
    r.total > rows.length && press('Show more', async () => { logShown += 100; await show(); }))];
}

// ---- going ----
$('out').addEventListener('click', async () => { await send('signout', '{}').catch(() => {}); me = null; leave(); Object.assign(view, { rows: [], open: null }); looked = { find: '', players: null }; one = null; start('You are signed out.'); });
$('box').addEventListener('close', () => { $('box').replaceChildren(); });
// New reports show by themselves every 2 minutes, while the page is in front and someone has used it in the last half hour
// (reading keeps a sign-in alive, so an empty chair must not).
let used = Date.now();
for (const e of ['pointerdown', 'keydown', 'wheel']) addEventListener(e, () => { used = Date.now(); }, { passive: true });
setInterval(() => { if (me && document.visibilityState === 'visible' && Date.now() - used < 18e5 && here() === 'reports' && !view.closed && !$('box').open) show(); }, 12e4);
const code = () => (/^#[A-Za-z0-9_-]{43}$/.test(location.hash) ? location.hash.slice(1) : '');
async function go() {
  const door = code();
  // The link's code leaves the address bar and the history at once.
  if (door) { history.replaceState(null, '', '/'); me = null; $('nav').hidden = $('out').hidden = true; return useDoor(door); }
  if (me) return show();
  try { await enter(); } catch (e) { start(e.code === 'signin' ? '' : e.message); }
}
addEventListener('hashchange', go);
go();
