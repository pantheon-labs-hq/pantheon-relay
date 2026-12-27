// Pantheon engine: comments and reactions on posts (social step 4, stage two). Asked by the owner on 2026-12-24, as the
// second stage of "Go for it"; how they travel is the plan's own pick (60-social/50, D2 a).
//
// A friend's comment or reaction goes as sealed mail to the player who wrote the post, and only to them. Their Pantheon
// keeps it on the post and sends it on inside its posts part, so everyone who gets the post sees the comments (who
// wrote each, their words) and how many reacted each way, but not who reacted. The relay needs nothing new, and the
// writer of a post decides what stays on it: they can delete a comment or turn comments off.
// Because the writer's Pantheon passes comments on, another reader cannot prove who wrote one; a report says so.
// Pure: no page, no network, no storage. Everything that came from outside is bounded here.
'use strict';

(function (global) {
  const TEXT_MAX = 500, NAME_MAX = 40, PER_POST = 40, PER_FRIEND = 10, SENT_CHARS = 12000;
  // One reaction per friend per post, changeable; a fixed list, in words.
  const REACTIONS = [{ id: 'gg', label: 'GG' }, { id: 'nice', label: 'Nice' }, { id: 'fire', label: 'Fire' }, { id: 'lol', label: 'Lol' }, { id: 'oof', label: 'Oof' }, { id: 'salute', label: 'Salute' }];
  const known = k => REACTIONS.some(r => r.id === k);
  const keyOk = id => typeof id === 'string' && /^[A-Za-z0-9_-]{43}$/.test(id);
  const idOk = id => typeof id === 'string' && id.length > 0 && id.length <= 40;
  const P = () => global.PantheonPosts;
  const nameOf = s => P().cleanText(typeof s === 'string' ? s.replace(/[\u200b-\u200f\u2060-\u2064\ufeff]/g, '') : '').replace(/\s+/g, ' ').slice(0, NAME_MAX).trim();

  function checkText(text) {
    const t = P().cleanText(text);
    if (!t) return { ok: false, error: 'Write something first.' };
    if (t.length > TEXT_MAX) return { ok: false, error: 'A comment has at most ' + TEXT_MAX + ' characters; this one has ' + t.length + '.' };
    return { ok: true, text: t };
  }
  const patch = (list, id, fn) => (list || []).map(p => (p.id === id ? fn(p) : p));

  // ---- on my own posts (list: social.me.posts). Each returns a new list, or null when nothing changes. ----
  // A friend's comment. The same id again changes nothing; past the caps the oldest go, the writer's own first, so one
  // friend can never push out more than their share.
  function comment(list, postId, c) {
    const post = (list || []).find(p => p.id === postId), t = checkText(c && c.text);
    if (!post || post.closed || !t.ok || !idOk(c.id) || !keyOk(c.from) || (post.comments || []).some(x => x.id === c.id)) return null;
    let all = (post.comments || []).concat({ id: c.id, from: c.from, name: nameOf(c.name), text: t.text, at: Math.floor(Number(c.at) || 0) });
    const own = all.filter(x => x.from === c.from);
    if (own.length > PER_FRIEND) all = all.filter(x => x !== own[0]);
    return patch(list, postId, p => Object.assign({}, p, { comments: all.slice(-PER_POST) }));
  }
  // from: whose comment it must be, or '' when the post's writer deletes it.
  function uncomment(list, postId, id, from) {
    const post = (list || []).find(p => p.id === postId);
    if (!post || !(post.comments || []).some(c => c.id === id && (!from || c.from === from))) return null;
    return patch(list, postId, p => Object.assign({}, p, { comments: p.comments.filter(c => c.id !== id) }));
  }
  // kind '' takes the reaction back.
  function react(list, postId, from, kind) {
    const post = (list || []).find(p => p.id === postId);
    if (!post || !keyOk(from) || (kind && !known(kind)) || ((post.reacts || {})[from] || '') === (kind || '')) return null;
    const reacts = Object.assign({}, post.reacts);
    if (kind) reacts[from] = kind; else delete reacts[from];
    return patch(list, postId, p => Object.assign({}, p, { reacts }));
  }
  const setClosed = (list, postId, on) => patch(list, postId, p => Object.assign({}, p, { closed: !!on }));

  // ---- what friends get ----
  const count = reacts => { const out = {}; for (const k of Object.values(reacts || {})) if (known(k)) out[k] = (out[k] || 0) + 1; return out; };
  // My posts as they go out. shows(key): whether this key's comments and reactions still go (a friend now, or me): what
  // a removed or blocked friend wrote stops going out. Past SENT_CHARS the oldest comments stay behind.
  function forFriends(posts, shows) {
    const newest = posts.flatMap(p => (p.comments || []).filter(c => shows(c.from))).sort((a, b) => b.at - a.at), go = new Set();
    let total = 0;
    for (const c of newest) { total += c.text.length + 100; if (total > SENT_CHARS) break; go.add(c); }
    return posts.map(p => {
      const out = Object.assign({}, p), comments = (p.comments || []).filter(c => go.has(c));
      const reacts = count(Object.fromEntries(Object.entries(p.reacts || {}).filter(([k]) => shows(k))));
      delete out.comments; delete out.reacts; delete out.closed;
      if (comments.length) out.comments = comments;
      if (Object.keys(reacts).length) out.reacts = reacts;
      if (p.closed) out.closed = true;
      return out;
    });
  }
  // The same from a friend's post, as it came. top: no comment is dated later than this.
  function clean(p, top) {
    const out = {}, seen = new Set(), comments = [], reacts = {};
    for (const c of (Array.isArray(p.comments) ? p.comments : []).slice(0, PER_POST)) {
      if (!c || typeof c !== 'object' || !idOk(c.id) || seen.has(c.id) || !keyOk(c.from)) continue;
      const text = P().cleanText(c.text).slice(0, TEXT_MAX).trim(), at = Math.floor(Number(c.at) || 0);
      if (!text || !(at > 0)) continue;
      seen.add(c.id); comments.push({ id: c.id, from: c.from, name: nameOf(c.name), text, at: Math.min(at, top) });
    }
    if (p.reacts && typeof p.reacts === 'object') for (const r of REACTIONS) { const n = Math.floor(Number(p.reacts[r.id]) || 0); if (n > 0) reacts[r.id] = Math.min(n, 9999); }
    if (comments.length) out.comments = comments;
    if (Object.keys(reacts).length) out.reacts = reacts;
    if (p.closed === true) out.closed = true;
    return out;
  }

  // ---- what I sent to friends' posts (social.me.said: { reacts: { post: kind }, comments: [{ id, post, text, at, seen?, gone? }] }) ----
  const SAID_MAX = 60, SAID_REACTS = 200;
  const said = s => ({ reacts: Object.assign({}, s && s.reacts), comments: (s && Array.isArray(s.comments) ? s.comments : []).slice(-SAID_MAX) });
  function sayReact(s, post, kind) {
    const out = said(s);
    delete out.reacts[post];
    if (kind) out.reacts[post] = kind;
    out.reacts = Object.fromEntries(Object.entries(out.reacts).slice(-SAID_REACTS));
    return out;
  }
  function sayComment(s, c) { const out = said(s); out.comments = out.comments.concat(c).slice(-SAID_MAX); return out; }
  // Taken back: hidden here at once, also while the post's writer has yet to pass it on.
  function sayGone(s, id, post) { const out = said(s); out.comments = out.comments.filter(c => c.id !== id).concat({ id, post, gone: true }).slice(-SAID_MAX); return out; }
  // Marks what a friend's posts now show of mine, so one they delete later does not come back as "on its way".
  // null when nothing changed.
  function saySeen(s, posts) {
    const there = new Set((posts || []).flatMap(p => (p.comments || []).map(c => c.id))), out = said(s);
    if (!out.comments.some(c => !c.seen && !c.gone && there.has(c.id))) return null;
    out.comments = out.comments.map(c => (there.has(c.id) && !c.gone ? Object.assign({}, c, { seen: true }) : c));
    return out;
  }
  // A friend's post's comments as I see them, oldest first: hidden(key) leaves out those I blocked or muted; mine not
  // passed on yet come last, marked waiting.
  function shown(post, s, me, hidden) {
    const x = said(s), gone = new Set(x.comments.filter(c => c.gone).map(c => c.id)), there = new Set((post.comments || []).map(c => c.id));
    return (post.comments || []).filter(c => !gone.has(c.id) && !(hidden && hidden(c.from))).sort((a, b) => a.at - b.at)
      .concat(x.comments.filter(c => c.post === post.id && !c.gone && !c.seen && !there.has(c.id)).map(c => ({ id: c.id, from: me, name: '', text: c.text, at: c.at, waiting: true })));
  }

  const api = { TEXT_MAX, PER_POST, PER_FRIEND, SENT_CHARS, REACTIONS, checkText, comment, uncomment, react, setClosed, count, forFriends, clean, sayReact, sayComment, sayGone, saySeen, shown };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PantheonThreads = api;
})(typeof window !== 'undefined' ? window : globalThis);
