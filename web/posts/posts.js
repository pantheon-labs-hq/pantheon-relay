// The posts page: signs this browser in with the link Pantheon made, opens the sealed posts here, and keeps them live.
//
// The link is /#<code>.<key>. What stands after the # never leaves the browser by itself. The code goes to the relay once,
// for a sign-in that can only read posts. The key never goes anywhere: it opens the "box", in which the player's own
// Pantheon sealed the keys of their friends' posts for this one browser. It is kept in the browser's storage in a form
// that no script can read out, and signing out deletes it. Opened posts are kept in memory only.
// What it refuses: a part that isn't from the friend it says, or that the app's own checks (engine/) don't take.
import { door, feed, needsNames, waiting, when } from './view.js';

const $ = (id) => document.getElementById(id), X = window.PantheonSocialCrypto, V = window.PantheonEnvelope, P = window.PantheonPosts, C = window.PantheonSocialCodes;
const PART_MAX = 2e6, ASK_MAX = 200, PAGES_MAX = 20, HIDDEN_MS = 5 * 60000;

// ---- the key, in this browser's storage ----
const store = (mode, run) => new Promise((ok, no) => {
  const open = indexedDB.open('pantheon-posts', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('keys');
  open.onerror = () => no(open.error);
  open.onsuccess = () => {
    const t = open.result.transaction('keys', mode), r = run(t.objectStore('keys'));
    t.oncomplete = () => { open.result.close(); ok(r.result); }; t.onerror = t.onabort = () => { open.result.close(); no(t.error); };
  };
});
const readKey = () => store('readonly', (s) => s.get('box'));
const keepKey = (k) => store('readwrite', (s) => s.put(k, 'box'));
const dropKey = () => store('readwrite', (s) => s.delete('box'));

// ---- asking the relay ----
class Refused extends Error { constructor(status, o) { super(o.message || 'The posts could not be reached. Check your connection.'); this.status = status; this.code = o.error; } }
async function ask(step, body = {}) {
  let r;
  try { r = await fetch(`/v1/posts/${step}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' }); } catch { throw new Refused(0, {}); }
  const o = await r.json().catch(() => ({}));
  if (!r.ok) throw new Refused(r.status, o);
  return o;
}

// ---- what is known: s is what view.js draws from ----
let key = null, box = null, me = '';
let feeds = new Map();         // whose feed (fingerprint) -> { etag, parts: [a posts part], locked: a newer part this browser has no key for }
const opened = new Map();      // a part's hash -> what was in it
const s = { me: {}, names: null, open: new Set(), hidden: new Set(), known: new Map(), list: [], show: 'all', waiting: [], tab: 'friends', tabs: null };

async function readBox() {
  const o = await ask('me');
  if (o.number) { box = null; say('', ''); $('page').className = 'one'; $('page').replaceChildren(waiting(o.number)); setTimeout(() => { if (key && !box) later(['box']); }, 11 * 60000); return; }
  const raw = C.fromB64u(o.box), before = box;
  let text;
  try { text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: new TextEncoder().encode(`pantheon/v1/browser|${o.id}`) }, key, raw.slice(12)); } catch { throw new Refused(401, { error: 'box' }); }
  const b = JSON.parse(new TextDecoder().decode(text));
  if (b.v !== 1 || !Array.isArray(b.friends)) throw new Refused(401, { error: 'box' });
  box = b; me = o.fp; s.me = b.me; s.hidden = new Set(b.hide); s.known = new Map(b.friends.map((f) => [f.id, f.name]));
  feeds = new Map(); opened.clear();   // the keys may be others: everything is opened anew
  if (!before && line) { const w = line; line = null; clearInterval(beat); w.close(); connect(); }   // just let in: the line now also brings news
}
// Whose posts these are, with the keys held for each of their lists: { id, scopes: { list: keys } }.
const owner = (fp) => (fp === me ? { id: box.me.id, scopes: box.mine } : box.friends.find((f) => f.fp === fp));

async function openPart(item, who) {
  if (opened.has(item.hash)) return opened.get(item.hash);
  const sh = V.checkShape(item.env || await ask('blob', { hash: item.blob }), Date.now());
  if (!sh.ok || sh.env.cls !== 'scope' || C.b64u(sh.env.from) !== who.id || C.b64u(sh.env.to) !== item.scope || V.expired(sh.env, Date.now())) return null;
  const held = who.scopes[item.scope];
  if (!held.some((k) => k.epoch === sh.env.ep)) return { locked: sh.env.ep > Math.max(0, ...held.map((k) => k.epoch)) };
  const r = await X.openScope(sh.env, held), c = r.ok && await X.unpackContent(r.padded, sh.env.z, PART_MAX);
  const part = c && c.ok && c.kind === 'posts' ? { t: sh.env.t, data: P.clean(c.data, Date.now()) } : null;
  opened.set(item.hash, part);
  return part;
}
async function readFeed(fp, first) {
  const who = owner(fp), newest = new Map();
  let page = first, locked = false;
  for (let n = 0; page && n < PAGES_MAX; n++) {
    for (const item of page.items) {
      if (item.deleted || !Object.hasOwn(who.scopes, item.scope)) continue;
      let part = null;
      try { part = await openPart(item, who); } catch (e) { if (e.status !== 404) throw e; }   // 404: replaced meanwhile, the next word brings it
      if (part && part.locked) locked = true;
      else if (part && part.data && !(newest.get(item.scope)?.t > part.t)) newest.set(item.scope, part);
    }
    page = page.next ? await ask('more', { of: fp, after: page.next }) : null;
  }
  feeds.set(fp, { etag: first.etag, parts: [...newest.values()].map((p) => p.data), locked });
}
// Asks which of these feeds changed, and reads those that did.
async function look(fps) {
  let left = fps.filter((fp) => owner(fp));
  for (let n = 0; left.length && n < 50; n++) {
    const now = left.slice(0, ASK_MAX), o = await ask('feeds', { have: Object.fromEntries(now.map((fp) => [fp, feeds.get(fp)?.etag || ''])) });
    const again = [];
    for (const fp of now) {
      const f = o.feeds[fp];
      if (f?.more) again.push(fp); else if (f && !f.unchanged) await readFeed(fp, f);
    }
    left = again.concat(left.slice(ASK_MAX));
  }
}
const everyone = () => [me, ...box.friends.map((f) => f.fp)];

// ---- one look at a time; what is asked for meanwhile comes next ----
let wants = new Set(), running = null, soon = 0;
const signedOut = (e) => e.status === 401;
function refresh(what) {
  for (const w of what) wants.add(w);
  return (running ??= (async () => {
    try {
      while (wants.size && key) {
        const now = wants; wants = new Set();
        try {
          if (now.has('box')) await readBox();
          if (!box) continue;
          await look(now.has('box') || now.has('all') ? everyone() : [...now]);
        } catch (e) { for (const w of now) wants.add(w); throw e; }   // asked again when the line is back
        draw();
      }
    } finally { running = null; }
  })());
}
// Asked by the relay's word: a few at once are one look, and a look that fails is tried again when the line is back.
function later(what) {
  for (const w of what) wants.add(w);
  soon ||= setTimeout(() => { soon = 0; refresh([]).catch(trouble); }, 400);
}
function trouble(e) {
  if (signedOut(e)) return leave(e.code === 'box' ? 'This browser\'s key no longer fits. Make a new link in Pantheon.' : 'This browser is signed out.');
  say('off', 'Not live, trying again');
  if (line) line.close(); else connect(true);
}

// ---- drawing ----
const on = {
  show: (id) => { s.show = id; draw(); },
  open: (id) => { s.open.add(id); draw(); },
  tab: () => {}
};
function draw() {
  if (!box) return;
  const friends = [], waiting = [];
  for (const f of box.friends) {
    const got = feeds.get(f.fp);
    if (!got) continue;
    if (got.locked) waiting.push(f.name);
    friends.push({ id: f.id, name: f.name, data: { posts: P.join(got.parts, Date.now()) } });
  }
  s.waiting = waiting;
  s.list = P.timeline({ mine: P.join(feeds.get(me)?.parts || [], Date.now()), friends, show: s.show });
  // The place on the page stays: the first post in view keeps its height, and what had the keyboard or was open still is.
  const page = $('page'), at = [...page.querySelectorAll('[data-post]')].find((x) => x.getBoundingClientRect().bottom > 80), top = at && at.getBoundingClientRect().top, id = at && at.dataset.post;
  const focus = page.contains(document.activeElement) ? document.activeElement.dataset.show : '', details = (root) => [...root.querySelectorAll('[data-post]')].flatMap((x) => [...x.querySelectorAll('details')].map((d, i) => [`${x.dataset.post} ${i}`, d]));
  const wide = new Set(details(page).filter((x) => x[1].open).map((x) => x[0]));
  page.className = '';
  page.replaceChildren(...feed(s, on));
  for (const [k, d] of details(page)) d.open = wide.has(k);
  if (focus) page.querySelector(`[data-show="${focus}"]`)?.focus();
  const now = id && scrollY > 0 && [...page.querySelectorAll('[data-post]')].find((x) => x.dataset.post === id);
  if (now) scrollBy(0, now.getBoundingClientRect().top - top);
  if (!s.names && needsNames(s.list)) loadNames();
}
let names = null;
function loadNames() { names ??= fetch('names.json').then((r) => (r.ok ? r.json() : Promise.reject())).then((n) => { s.names = n; draw(); }).catch(() => { names = null; }); }
function say(how, text) { const l = $('live'); if (l.textContent !== text) l.textContent = text; l.className = how ? `live ${how}` : 'live'; }
setInterval(() => { for (const t of document.querySelectorAll('time[data-at]')) { const w = when(Number(t.dataset.at)); if (t.textContent !== w) t.textContent = w; } }, 60000);

// ---- live: the relay says whose feed has something new, and never what ----
let line = null, tries = 0, timer = 0, beat = 0, paused = false, hiddenAt = 0;
function connect(wait) {
  clearTimeout(timer);
  if (!key || paused || line) return;
  if (wait) { timer = setTimeout(() => connect(), Math.min(5 * 60000, 2000 * 2 ** tries++) * (0.7 + Math.random() * 0.6)); return; }
  const w = line = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/v1/posts/live`);
  w.onopen = () => {
    clearInterval(beat); beat = setInterval(() => w.send('ping'), 50000);
    // What came before the line was open would be missed: one look at everything.
    refresh([box ? 'all' : 'box']).then(() => { if (line === w) { tries = 0; if (box) say('on', 'Live'); } }).catch(trouble);
  };
  w.onmessage = (e) => {
    let o; try { o = JSON.parse(e.data); } catch { return; }
    if (o.t === 'box') later(['box']);
    const who = o.t === 'feed' && box && owner(o.from);
    if (who && (o.s || []).some((x) => Object.hasOwn(who.scopes, x))) later([o.from]);
  };
  w.onclose = (e) => {
    if (line !== w) return;
    line = null; clearInterval(beat);
    if (!key) return;
    if (e.code === 4001) { leave('This browser was signed out.'); return; }
    if (e.code === 4000) { paused = true; say('off', 'Live in another tab'); return; }
    if (paused) return;
    say('off', 'Not live, trying again'); connect(true);
  };
}
// A page nobody looks at closes its line after 5 minutes, and is live again when it is looked at.
setInterval(() => { if (document.hidden && hiddenAt && Date.now() - hiddenAt > HIDDEN_MS && line && !paused) { paused = true; say('off', 'Paused'); line.close(); } }, 30000);
document.addEventListener('visibilitychange', () => {
  hiddenAt = document.hidden ? Date.now() : 0;
  if (!document.hidden && key && !line) { paused = false; tries = 0; connect(); }
});
addEventListener('focus', () => { if (paused && key && !line) { paused = false; connect(); } });

// ---- signing in and out ----
function leave(why) {
  key = box = null; feeds.clear(); opened.clear(); wants.clear(); Object.assign(s, { me: {}, list: [], waiting: [], show: 'all' }); s.open.clear(); s.known.clear(); s.hidden.clear();
  clearTimeout(timer); if (line) line.close();
  dropKey().catch(() => {});
  $('out').hidden = true; say('', '');
  $('page').className = 'one'; $('page').replaceChildren(door(why));
}
$('out').onclick = async () => {
  $('out').disabled = true;
  try { await ask('signout'); leave('You are signed out.'); } catch (e) { if (signedOut(e)) leave('You are signed out.'); else say('off', 'Could not sign out: no connection'); }
  $('out').disabled = false;
};

async function start() {
  const link = /^#([\w-]{43})\.([\w-]{43})$/.exec(location.hash);
  if (location.hash) history.replaceState(null, '', location.pathname);   // out of the address and the history at once
  let why = '';
  // Without this the seals can't be checked, so nothing is shown, and the link stays unused.
  if ((link || await readKey().catch(() => null)) && !await X.supported()) { leave('This browser is too old to open sealed posts. Use a current Chrome, Edge, Firefox or Safari.'); return; }
  if (link) {
    try {
      const k = await crypto.subtle.importKey('raw', C.fromB64u(link[2]), 'AES-GCM', false, ['decrypt']);
      await ask('join', { code: link[1] });
      try { await keepKey(k); } catch (e) { await ask('signout').catch(() => {}); throw e; }
    } catch (e) { why = e instanceof Refused ? e.message : 'This browser can\'t keep a sign-in. A private window may be the reason: try a normal one.'; }
  }
  key = await readKey().catch(() => null);
  if (!key) { leave(why); return; }
  try { await refresh(['box']); } catch (e) {
    if (signedOut(e)) { leave(why || (e.code === 'box' ? 'This browser\'s key no longer fits. Make a new link in Pantheon.' : 'You were signed out.')); return; }
    $('page').textContent = e.message;
  }
  $('out').hidden = false; if (box) say('', 'Connecting');
  connect();
}
// A new link opened in a tab that already shows the page changes only the part after the #.
addEventListener('hashchange', () => { if (location.hash.length > 80) location.reload(); });
start();
