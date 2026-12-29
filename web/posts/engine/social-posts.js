// Pantheon engine: posts for Mitra's feed (social step 4, first version). Asked by the owner on 2026-12-24: "Go for it",
// to a feed with friends' live status on top, a squad button, then posts; friends only, text first.
//
// All of a player's posts travel as one part ("posts"), which replaces the one before in its feed slot, as the help
// parts do. So an edit changes a post and a delete takes it away on friends' PCs at their next check, a new friend gets
// the posts there are, and the relay needs nothing new. The price is a cap: the newest 30 posts, 24,000 characters in
// all with their cards, none older than 180 days (how long the relay keeps a part).
// Pure: no page, no network, no storage. What a friend sent is never trusted: clean() bounds and tidies all of it.
'use strict';

(function (global) {
  const TEXT_MAX = 1000, POSTS_MAX = 30, TOTAL_MAX = 24000, MORE_MAX = 40000, KEEP_MS = 180 * 24 * 3600 * 1000;
  // What a post is about: a fixed list, so friends can filter and a made-up tag shows as none.
  const TAGS = [{ id: 'build', label: 'Build' }, { id: 'fashion', label: 'Fashion' }, { id: 'mission', label: 'Mission' }, { id: 'riven', label: 'Riven' }, { id: 'trade', label: 'Trade' }];
  const tagLabel = id => (TAGS.find(t => t.id === id) || {}).label || '';

  // Text as shown: no control characters and none that turn the reading direction around (they can disguise words),
  // at most one empty line in a row.
  function cleanText(s) {
    return (typeof s === 'string' ? s : '').slice(0, TEXT_MAX * 4).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
      .replace(/[ \u00a0]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  const cut = s => { const c = Array.from(s.slice(0, TEXT_MAX + 1)); while (c.join('').length > TEXT_MAX) c.pop(); return c.join('').trim(); };
  const tagOf = t => (TAGS.some(x => x.id === t) ? t : '');

  // Posts newest first, within the caps. The oldest go first. A map replay is larger than all other cards together may be,
  // and the whole list travels again with every comment: only the newest two keep their map, older ones just their title.
  // (2026-12-28) A shared loadout's finished figures only use the room that is left, the newest post's first: they never
  // push a post out. (2026-12-29) The same for the newer details of a loadout (PantheonCards.core), which have room of their
  // own beside TOTAL_MAX: MORE_MAX. An older Pantheon doesn't see them, so it counts as before.
  const REPLAYS_MAX = 2;
  function keep(list, now) {
    const out = [], C = global.PantheonCards;
    let total = 0, replays = 0;
    for (let p of list.slice().sort((a, b) => b.at - a.at)) {
      const whole = !!p.card && p.card.k === 'replay' && ++replays <= REPLAYS_MAX;
      if (p.card && p.card.k === 'replay' && !whole) p = Object.assign({}, p, { card: C.slim(p.card) });
      const size = p.text.length + (whole ? 200 : C.size(C.core(p.card)));
      if (out.length >= POSTS_MAX || now - p.at > KEEP_MS || total + size > TOTAL_MAX) break;
      total += size; out.push(p);
    }
    let more = Math.max(0, TOTAL_MAX - total) + MORE_MAX;
    return out.map(p => {
      if (!p.card || p.card.k !== 'loadout') return p;
      const least = C.size(C.core(p.card)), card = [p.card, C.bare(p.card), C.core(p.card)].find(c => C.size(c) - least <= more);
      more -= C.size(card) - least;
      return card === p.card ? p : Object.assign({}, p, { card });
    });
  }
  // card: the post's card, with which it needs no words.
  function checkText(text, card) {
    const t = cleanText(text);
    if (!t && !card) return { ok: false, error: 'Write something first.' };
    if (t.length > TEXT_MAX) return { ok: false, error: 'A post has at most ' + TEXT_MAX + ' characters; this one has ' + t.length + '.' };
    return { ok: true, text: t };
  }
  // A new post on top of my list. o: { id (random), text, tag, now, card (engine/social-cards.js) }. { ok, list, post } or { ok: false, error }.
  function add(list, o) {
    const card = global.PantheonCards.clean(o.card), t = checkText(o.text, card), now = Math.floor(Number(o.now) || 0);
    if (!t.ok) return t;
    const post = { id: String(o.id || ''), text: t.text, tag: tagOf(o.tag), at: now, edited: 0 };
    if (card) post.card = card;
    if (global.PantheonMilestones && global.PantheonMilestones.kindOf(o.auto)) post.auto = o.auto;   // (2026-12-25) Pantheon wrote it: engine/social-milestones.js
    return { ok: true, post, list: keep([post].concat(list || []), now) };
  }
  function edit(list, id, o) {
    const old = (list || []).find(p => p.id === id), t = checkText(o.text, old && old.card), now = Math.floor(Number(o.now) || 0);
    if (!old) return { ok: false, error: 'That post is not here any more.' };
    if (!t.ok) return t;
    return { ok: true, list: keep(list.map(p => (p.id !== id || (p.text === t.text && p.tag === tagOf(o.tag)) ? p : Object.assign({}, p, { text: t.text, tag: tagOf(o.tag), edited: now }))), now) };
  }
  const remove = (list, id) => (list || []).filter(p => p.id !== id);

  // The part friends get, from my list. An empty list still makes a part: it is what takes the last post away.
  // shows(key): whose comments and reactions go along (engine/social-threads.js); without it, none do.
  const part = (list, now, shows) => ({ posts: global.PantheonThreads.forFriends(keep(list || [], now), shows || (() => false)), updated: now });
  // A friend's part as it came: { posts, updated }, or null when out of shape. now: posts past 180 days are left out, and
  // one dated ahead (a wrong clock, or a try at staying on top) counts as made when the part was.
  function clean(d, now) {
    if (!d || typeof d !== 'object' || !Array.isArray(d.posts)) return null;
    const t = Number.isFinite(now) ? now : Date.now(), top = Math.min(t, Number(d.updated) > 0 ? Number(d.updated) : t), seen = new Set(), out = [];
    for (const p of d.posts.slice(0, POSTS_MAX)) {
      if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id || p.id.length > 40 || seen.has(p.id)) continue;
      const text = cut(cleanText(p.text)), card = global.PantheonCards.clean(p.card), at = Math.floor(Number(p.at) || 0);
      if ((!text && !card) || !(at > 0)) continue;
      seen.add(p.id);
      out.push(Object.assign({ id: p.id, text, tag: tagOf(p.tag), at: Math.min(at, top), edited: Number(p.edited) > 0 ? Math.min(Math.floor(Number(p.edited)), top) : 0 }, card ? { card } : {}, global.PantheonMilestones && global.PantheonMilestones.kindOf(p.auto) ? { auto: p.auto } : {}, global.PantheonThreads.clean(p, top)));
    }
    return { posts: keep(out, t), updated: top };
  }

  // One friend's lists (one from each of their PCs) as one: a post on two of them shows once, the later edit.
  function join(parts, now) {
    const byId = new Map();
    for (const d of parts || []) for (const p of (clean(d, now) || { posts: [] }).posts) if (!byId.has(p.id) || byId.get(p.id).edited < p.edited) byId.set(p.id, p);
    return keep([...byId.values()], now);
  }

  // The feed: my posts, friends' posts and squads, newest first; nothing is ranked.
  // o: { mine: [posts], friends: [{ id, name, data: a cleaned part }], squads: [{ id, name, post }], show }
  // show: 'all' | 'squads' | 'mine' | a tag. Returns [{ kind: 'post' | 'squad', mine, from, name, at, post, state? }].
  function timeline(o) {
    const out = [], show = o.show || 'all';
    if (show !== 'squads') {
      for (const p of o.mine || []) out.push({ kind: 'post', mine: true, from: '', name: '', at: p.at, post: p });
      if (show !== 'mine') for (const f of o.friends || []) for (const p of f.data.posts) out.push({ kind: 'post', mine: false, from: f.id, name: f.name, at: p.at, post: p });
    }
    if (show === 'all' || show === 'squads') for (const s of o.squads || []) out.push(Object.assign({}, s, { kind: 'squad', mine: false, from: s.id, at: s.post.made || s.post.at }));
    return out.filter(x => show === 'all' || show === 'squads' || show === 'mine' || x.post.tag === show)
      .sort((a, b) => b.at - a.at || (a.post.id < b.post.id ? -1 : 1));
  }

  const api = { TEXT_MAX, POSTS_MAX, TOTAL_MAX, MORE_MAX, KEEP_MS, TAGS, tagLabel, cleanText, checkText, add, edit, remove, part, clean, join, timeline };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PantheonPosts = api;
})(typeof window !== 'undefined' ? window : globalThis);
