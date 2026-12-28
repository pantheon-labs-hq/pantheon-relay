// The posts page: signs this browser in with the link Pantheon made, opens the sealed posts here, and keeps them live.
//
// The link is /#<code>.<link key>. What stands after the # never leaves the browser by itself. After a press, this browser
// makes a key pair of its own and gives the relay the code, its public key and a mark made with the link key. Then it waits
// until the player has compared the number in Pantheon and let it in (engine/social-browser.js says how the number and the
// marks are made). The keys of the posts come in a "box" that Pantheon sealed for this browser's key alone, so the link,
// which a browser's history may keep, opens nothing. The private key can't be read out by any script, and signing out
// deletes it, with a connection or without. Opened posts are kept in memory only, and leave the screen when this tab can't
// be sure any more that it is still signed in.
// What it refuses: a part that isn't from the friend it says, or that the app's own checks (engine/) don't take.
import { away, door, feed, invite, needs, publicFeed, reportBox, waiting, when } from './view.js';

const $ = (id) => document.getElementById(id), X = window.PantheonSocialCrypto, V = window.PantheonEnvelope, P = window.PantheonPosts, C = window.PantheonSocialCodes, K = window.PantheonBrowserKeys;
const PART_MAX = 2e6, ASK_MAX = 200, PAGES_MAX = 20, HIDDEN_MS = 5 * 60000, LOST_MS = 3 * 60000, ENTER_MS = 3000, PING_MS = 50000, PONG_MS = 10000, LINK_MS = 10 * 60000;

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
// 'box': this browser's sign-in, { priv, pub, link }. 'new': the same for one that waits, with its number and its end.
const read = (name) => store('readonly', (t) => t.get(name)), keep = (name, v) => store('readwrite', (t) => t.put(v, name)), drop = (name) => store('readwrite', (t) => t.delete(name));
// Only this sign-in's key: another tab may have put a newer one in its place.
const dropMine = (pub) => store('readwrite', (t) => { const r = t.get('box'); r.onsuccess = () => { if (r.result && r.result.pub === pub) t.delete('box'); }; return r; });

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
const s = { me: {}, names: null, pictures: [], glyphs: null, faces: {}, open: new Set(), hidden: new Set(), known: new Map(), list: [], show: 'all', waiting: [], tab: 'friends', tabs: null, pub: null, live: false };
const TABS = [['friends', 'Friends'], ['public', 'Public']], noPub = () => ({ list: null, next: null, fresh: false, busy: false, said: '', hides: 0, tag: '' });
s.pub = noPub();

async function readBox() {
  const o = await ask('me');
  let b;
  try { b = await K.open({ text: o.box, id: o.id, ...key }); } catch { throw new Refused(401, { error: 'box' }); }
  if (b.v !== 1 || !Array.isArray(b.friends)) throw new Refused(401, { error: 'box' });
  s.tabs = o.public ? TABS : null; if (!s.tabs) { s.tab = 'friends'; s.pub = noPub(); }
  box = b; me = o.fp; s.me = b.me; s.faces = b.faces && typeof b.faces === 'object' ? b.faces : {}; s.hidden = new Set(b.hide); s.known = new Map([...b.friends, ...(b.others || [])].map((f) => [f.id, f.name]));
  feeds = new Map(); opened.clear();   // the keys may be others: everything is opened anew
}
// Whose posts these are, with the keys held for each of their lists: { id, scopes: { list: keys } }.
const owner = (fp) => (fp === me ? { id: box.me.id, scopes: box.mine } : box.friends.find((f) => f.fp === fp));

async function openPart(item, fp, who) {
  if (opened.has(item.hash)) return opened.get(item.hash);
  const sh = V.checkShape(item.env || await ask('blob', { of: fp, hash: item.blob }), Date.now());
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
      try { part = await openPart(item, fp, who); } catch (e) { if (e.status !== 404) throw e; }   // 404: replaced meanwhile, the next word brings it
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
let wants = new Set(), running = null, soon = 0, seen = 0, lost = false;   // seen: when the relay last answered this sign-in
const signedOut = (e) => e.status === 401;
function refresh(what) {
  for (const w of what) wants.add(w);
  return (running ??= (async () => {
    try {
      while (wants.size && key) {
        const now = wants; wants = new Set();
        try {
          if (now.has('box')) await readBox();
          await look(now.has('box') || now.has('all') ? everyone() : [...now]);
        } catch (e) { for (const w of now) wants.add(w); throw e; }   // asked again when the line is back
        seen = Date.now(); lost = false;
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
  if (signedOut(e)) { if (key) leave(e.code === 'box' ? 'This browser\'s key no longer fits. Make a new link in Pantheon.' : 'This browser is signed out.'); return; }
  say('off', 'Not live, trying again');
  if (line) line.close(); else connect(true);
}

// ---- drawing ----
const on = {
  show: (id) => { s.show = id; draw(); },
  open: (id) => { s.open.add(id); draw(); },
  tab: (id) => { s.tab = id; draw(); scrollTo(0, 0); if (id === 'public') on.fresh(); },
  tag: (id) => { s.pub = { ...noPub(), hides: s.pub.hides, tag: id }; draw(); pull(); },
  fresh: () => pull(),
  more: () => pull(s.pub.next),
  hide: (p) => tryPub(async () => { s.pub.hides = (await ask('hide', { post: p.id })).hides; s.pub.list = s.pub.list.filter((x) => x.key !== p.key); }),
  unhide: () => tryPub(async () => { s.pub.hides = (await ask('hide', { all: true })).hides; await pull(); }),
  report: (p) => reportBox(s.known.get(p.key) || p.name || 'a player', async (reason, note, hide) => {
    try { await ask('report', { post: p.id, reason, note }); } catch (e) { if (signedOut(e)) trouble(e); if (e.status !== 404) throw e; }
    s.pub.said = 'Thank you. The moderators have your report.'; draw();
    if (hide) on.hide(p);
  })
};
// ---- public posts: asked for only while that tab is open ----
async function tryPub(f) { try { await f(); } catch (e) { if (signedOut(e)) { trouble(e); return; } s.pub.said = e.message; } draw(); }
const plainName = (n) => String(n || '').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/(\p{M}{3})\p{M}+/gu, '$1').slice(0, 40);
// The newest page, or the next older one after "before". What came in the meantime for another filter is left alone.
async function pull(before) {
  const p = s.pub;
  if (p.busy || !s.live) return;   // without a live line nobody would hear of removed ones
  p.busy = true; p.said = ''; goneIds.clear();
  await tryPub(async () => {
    try {
      if (!before) p.fresh = false;
      const o = await ask('public', { tag: p.tag, ...(before ? { before } : {}) }), words = (x) => ({ ...x, text: P.cleanText(x.text), name: plainName(x.name) });
      const got = o.posts.filter((x) => !goneIds.has(x.id)).map(words), had = before ? p.list : [];
      p.list = had.concat(got.filter((x) => !had.some((y) => y.id === x.id))); p.next = o.next; p.hides = o.hides;
    } finally { p.busy = false; if (!p.list) p.list = []; }
  });
}
const goneIds = new Set();   // removed while a page of posts was still on its way: left out when it comes
function publicWord(gone) {
  if (gone) { for (const id of gone) goneIds.add(id); if (s.pub.list?.some((x) => gone.includes(x.id))) { s.pub.list = s.pub.list.filter((x) => !gone.includes(x.id)); if (s.tab === 'public') draw(); } } else if (s.pub.list && !s.pub.fresh) { s.pub.fresh = true; if (s.tab === 'public') draw(); }
}
function draw() {
  if (!box || paused || lost) return;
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
  const has = page.contains(document.activeElement) ? document.activeElement.dataset : {}, focus = has.show ? `[data-show="${has.show}"]` : has.topic ? '[data-topic]' : has.tab ? `[data-tab="${has.tab}"]` : '', details = (root) => [...root.querySelectorAll('[data-post]')].flatMap((x) => [...x.querySelectorAll('details')].map((d, i) => [`${x.dataset.post} ${i}`, d]));
  const wide = new Set(details(page).filter((x) => x[1].open).map((x) => x[0]));
  page.className = '';
  page.replaceChildren(...(s.tab === 'public' ? publicFeed : feed)(s, on));
  for (const [k, d] of details(page)) d.open = wide.has(k);
  if (focus) page.querySelector(focus)?.focus();
  const now = id && scrollY > 0 && [...page.querySelectorAll('[data-post]')].find((x) => x.dataset.post === id);
  if (now) scrollBy(0, now.getBoundingClientRect().top - top);
  for (const name of needs(s.list)) load(name);
  if (Object.keys(s.faces).length) load('glyphs');
  for (const x of page.querySelectorAll('[data-code-of]')) codeOf(x.dataset.codeOf).then((t) => { x.textContent = t || ''; }, () => {});
}
const codes = new Map(), codeOf = (id) => { if (!codes.has(id)) codes.set(id, X.fingerprint(id).then((f) => C.friendCode(f))); return codes.get(id); };
// The page's own lists (names.json, glyphs.json, pictures.json, pictures-more.json), each fetched once, when a post first needs it.
const lists = new Map();
function load(name) {
  if (lists.has(name)) return;
  lists.set(name, fetch(`${name}.json`).then((r) => (r.ok ? r.json() : Promise.reject())).then((o) => { if (name === 'names' || name === 'glyphs') s[name] = o; else s.pictures.push(o); draw(); }).catch(() => { lists.delete(name); }));
}
function say(how, text) { const l = $('live'); if (l.textContent !== text) l.textContent = text; l.className = how ? `live ${how}` : 'live'; }
setInterval(() => { for (const t of document.querySelectorAll('time[data-at]')) { const w = when(Number(t.dataset.at)); if (t.textContent !== w) t.textContent = w; } }, 60000);

// ---- live: the relay says whose feed has something new, and never what ----
let line = null, tries = 0, timer = 0, beat = 0, pong = 0, paused = false, asking = false, hiddenAt = 0;   // asking: a link is being answered here
// A line can die without a word. So each ping has to be answered, and a tab that is looked at again asks at once.
function ping() {
  const w = line;
  if (!w || w.readyState !== 1 || pong) return;
  try { w.send('ping'); } catch { /* its close comes */ }
  pong = setTimeout(() => { pong = 0; if (line === w) { w.close(); ended(w, 0, true); } }, PONG_MS);
}
function connect(wait) {
  clearTimeout(timer);
  if (!key || paused || line) return;
  if (wait) { timer = setTimeout(() => connect(), Math.min(5 * 60000, 2000 * 2 ** tries++) * (0.7 + Math.random() * 0.6)); return; }
  const w = line = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/v1/posts/live`);
  let was = false;
  w.onopen = () => {
    was = true;
    clearInterval(beat); beat = setInterval(ping, PING_MS);
    // What came before the line was open would be missed: one look at everything.
    refresh([box ? 'all' : 'box']).then(() => { if (line === w) { tries = 0; say('on', 'Live'); s.live = true; if (s.tab === 'public') pull(); } }).catch(trouble);
  };
  w.onmessage = (e) => {
    if (line === w) { clearTimeout(pong); pong = 0; seen = Date.now(); }
    let o; try { o = JSON.parse(e.data); } catch { return; }
    if (o.t === 'box') later(['box']);
    if (o.t === 'public' && s.tabs) publicWord(o.gone);
    if (o.t === 'feed' && box && owner(o.from)) later([o.from]);
  };
  w.onclose = (e) => ended(w, e.code, was);
}
function ended(w, code, was) {
  if (line !== w) return;
  line = null; clearInterval(beat); clearTimeout(pong); pong = 0;
  if (!key) return;
  if (code === 4001) { leave('This browser was signed out.'); return; }
  if (code === 4000) { rest('Open in another tab', 'Your friends\' posts are open in another tab of this browser.', 'Show them here'); return; }
  if (paused) return;
  say('off', 'Not live, trying again');
  dropPublic();
  // A line that never opened doesn't say why. Signed out is the one reason not to try again, so that is asked first.
  if (!was) ask('me').then(() => connect(true), (x) => { if (signedOut(x)) trouble(x); else connect(true); }); else connect(true);
}
// Public posts go off the page with the line: which ones were removed meanwhile, nobody here would know.
function dropPublic(quiet) {
  s.live = false; s.pub = { ...noPub(), hides: s.pub.hides, tag: s.pub.tag };
  if (s.tab === 'public' && !quiet) { document.querySelector('dialog')?.close(); draw(); }
}
// Takes the posts off the screen and closes the line, until the player comes back to this tab.
function rest(title, words, label) {
  paused = true; dropPublic(true); clearTimeout(timer); clearInterval(beat); clearTimeout(pong); pong = 0;
  const w = line; line = null; if (w) w.close();
  say('off', title); blank(title, words, label, back);
}
function blank(...x) { document.querySelector('dialog')?.close(); $('page').className = 'one'; $('page').replaceChildren(away(...x)); }
function back() { if (!key || line || asking) return; paused = false; tries = 0; say('', 'Connecting'); blank('One moment', 'Asking for the newest posts.', 'Try again', back); connect(); }
setInterval(() => {
  if (!key || paused || asking) return;
  if (document.hidden && hiddenAt && Date.now() - hiddenAt > HIDDEN_MS) rest('Paused', 'Nobody looked at this page for a while.', 'Show the posts');
  // Without an answer from the relay, nobody here knows whether this browser has been signed out meanwhile.
  // (A line that hangs while it opens is given up here too.)
  else if (!lost && seen && Date.now() - seen > LOST_MS) { if (line) { const w = line; w.close(); ended(w, 0, true); } lost = true; blank('No connection', 'The posts show again as soon as our server can be reached.', 'Try now', () => { clearTimeout(timer); connect(); }); }
}, 15000);
document.addEventListener('visibilitychange', () => {
  hiddenAt = document.hidden ? Date.now() : 0;
  if (document.hidden || !key) return;
  if (line) ping(); else back();
});
// The other tabs of this browser hear of a sign-in and a sign-out at once.
const tabs = new BroadcastChannel('pantheon-posts');
tabs.onmessage = (e) => { if (e.data.out && key?.pub === e.data.out) { if (asking) key = box = null; else leave('This browser was signed out.', true); } if (e.data.in && !asking) location.reload(); };

// ---- signing in and out ----
function leave(why, told) {
  if (key) { dropMine(key.pub).catch(() => {}); if (!told) tabs.postMessage({ out: key.pub }); }
  key = box = null; asking = false; s.live = false; seen = 0; paused = lost = false; feeds.clear(); opened.clear(); wants.clear(); Object.assign(s, { me: {}, list: [], waiting: [], show: 'all', tab: 'friends', tabs: null, pub: noPub() }); document.querySelector('dialog')?.close(); s.open.clear(); s.known.clear(); s.hidden.clear();
  clearTimeout(timer); clearInterval(beat); clearTimeout(pong); pong = 0; const w = line; line = null; if (w) w.close();
  $('out').hidden = true; say('', '');
  $('page').className = 'one'; $('page').replaceChildren(door(why));
}
$('out').onclick = async () => {
  $('out').disabled = true;
  let told = true;
  try { await ask('signout'); } catch (e) { told = signedOut(e); }
  leave(told ? 'You are signed out.' : 'The posts and their key are gone from this browser, but our server could not be told. To end the sign-in there too, press "Sign out" for this browser in Pantheon: Mitra, then the You tab.');
  $('out').disabled = false;
};

// A link was opened. Nothing is asked of the relay before the player presses.
function offer(code, link) {
  asking = true;
  $('page').className = 'one';
  $('page').replaceChildren(invite(!!key, { no: () => { if (key) begin(); else leave('', true); }, yes: async (e) => {
    e.currentTarget.disabled = true;
    try {
      const k = { ...await K.newKeys(), link: await K.linkKey(link) };
      await keep('new', { ...k, number: await K.number(code, k.pub), until: Date.now() + LINK_MS });
      try { await ask('join', { code, pub: k.pub, mac: await K.mark(k.link, k.pub) }); } catch (x) { await drop('new'); throw x; }
      wait();
    } catch (x) { stop(x instanceof Refused ? x.message : 'This browser can\'t keep a sign-in. A private window may be the reason: try a normal one.'); }
  } }));
}
// What was there before goes on; without one, the door says why.
function stop(why) { drop('new').catch(() => {}); if (key) { begin(); say('off', why); } else leave(why, true); }
async function wait() {
  const n = await read('new');
  if (!n) return;
  let over = false; asking = true;
  $('out').hidden = true; say('', ''); $('page').className = 'one';
  $('page').replaceChildren(waiting(n.number, () => { over = true; ask('enter', { cancel: true }).catch(() => {}); stop(''); }));
  while (!over) {
    let o = null;
    try { o = await ask('enter'); } catch (e) { if (signedOut(e)) { stop(e.message); return; } }
    if (over) return;
    if (o && !o.waiting) {
      await keep('box', { priv: n.priv, pub: n.pub, link: n.link }); await drop('new');
      tabs.postMessage({ in: n.pub }); key = await read('box'); begin(); return;
    }
    if (Date.now() > n.until) { stop('Pantheon did not let this browser in. Make a new link there.'); return; }
    await new Promise((r) => setTimeout(r, ENTER_MS));
  }
}
async function begin() {
  asking = paused = false;
  $('page').textContent = 'Loading...';
  try { await refresh(['box']); } catch (e) {
    if (signedOut(e)) { leave(e.code === 'box' ? 'This browser\'s key no longer fits. Make a new link in Pantheon.' : 'You were signed out.'); return; }
    $('page').textContent = e.message;
  }
  $('out').hidden = false; say('', 'Connecting');
  connect();
}
async function start() {
  const link = /^#([\w-]{43})\.([\w-]{43})$/.exec(location.hash);
  if (location.hash) history.replaceState(null, '', location.pathname);   // out of the address; the history may keep it
  key = await read('box').catch(() => null) || null;
  const next = await read('new').catch(() => null);
  // Without this the seals can't be checked, so nothing is shown, and the link stays unused.
  if ((link || key || next) && !await X.supported()) { leave('This browser is too old to open sealed posts. Use a current Chrome, Edge, Firefox or Safari.', true); return; }
  if (link) offer(link[1], link[2]); else if (next && next.until > Date.now()) wait(); else if (key) begin(); else leave('', true);
}
// A new link opened in a tab that already shows the page changes only the part after the #.
addEventListener('hashchange', () => { if (location.hash.length > 80) location.reload(); });
start();
