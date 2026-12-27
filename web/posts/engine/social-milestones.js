// Pantheon engine: automatic posts for the feed (social step 4). Asked by the owner on 2026-12-25: "share milestones
// automatically, like a finished prime set, a mastery rank up or a rare drop, rather than only posts people type out".
//
// What was reached is told by comparing the account and the missions as they are now with what was seen before (the
// "base"). The first look, and the first one of another account, only notes how things stand: nothing from before is
// ever posted. A kind that is switched off is noted all the same, so switching it on does not post what is old.
// A post says only what was reached: no place, squad or count, and nothing of what else is owned.
//   set:  a Prime item that is owned built, or whose blueprint and parts are all owned.
//   rank: a higher Mastery Rank.
//   drop: the rare reward of the player's own relic, or a Legendary mod or Arcane that a mission brought.
// Pure: no page, no network, no storage, no clock.
'use strict';

(function (global) {
  const KINDS = [{ id: 'set', label: 'A Prime set finished' }, { id: 'rank', label: 'A new Mastery Rank' }, { id: 'drop', label: 'A rare drop' }];
  const DAY = 24 * 3600 * 1000, DAY_MAX = 5, NAMES_MAX = 6, SETTLE_MS = 10 * 60000;   // at most so many automatic posts a day, and names in one post
  const kindOf = k => (KINDS.some(x => x.id === k) ? k : '');

  // The Prime items that are complete: { all: [names], done: [{ id, name }] }.
  // o: { recipes (the game's ExportRecipes list), nameOf(id) (the name of a thing that gives mastery, else ''), owned(id) }.
  function primeSets(o) {
    const byResult = new Map(), all = [], done = [];
    for (const r of o.recipes || []) if (r && r.resultType && !byResult.has(r.resultType)) byResult.set(r.resultType, r);
    for (const [id, r] of byResult) {
      const name = String(o.nameOf(id) || '');
      if (!/ Prime$/.test(name)) continue;
      all.push(name);
      const parts = new Map();   // (a recipe may list one part twice: Akbronco Prime's two Broncos)
      for (const g of r.ingredients || []) if (g && g.ItemType && !/\/(MiscItems|Resources|Gameplay)\//.test(g.ItemType)) parts.set(g.ItemType, (parts.get(g.ItemType) || 0) + Math.max(1, Number(g.ItemCount) || 1));
      // A Warframe's part counts as its blueprint too: that is what relics give.
      const has = ([part, n]) => { const p = byResult.get(part); return o.owned(part) + (p && p.uniqueName ? o.owned(p.uniqueName) : 0) >= n; };
      if (o.owned(id) || (parts.size > 0 && o.owned(r.uniqueName) && [...parts].every(has))) done.push({ id, name });
    }
    return { all, done };
  }

  // The rare things missions brought since a time: { list: [{ id, name }], at (the end of the newest one looked at),
  // wait }. A mission is looked at ten minutes after its end, once what it brought has been read; wait: one is not yet.
  // o: { now, rare(relic path, reward path) -> { id, name } | null, legendary(id) -> { id, name } | null }.
  function drops(missions, since, o) {
    const out = new Map(), endOf = m => Number(m && m.endedAt) || 0;
    let at = since, wait = false;
    for (const m of missions || []) {
      const end = endOf(m);
      if (!(end > since)) continue;
      if (o.now - end < SETTLE_MS) { wait = true; continue; }
      at = Math.max(at, end);
      const f = m.fissure || {};
      for (const reward of f.rewards || []) { const hits = (f.relics || []).map(r => o.rare(r, reward)); if (hits.length && hits.every(Boolean)) out.set(hits[0].id, hits[0]); }   // (rare in every relic it can be from)
      if (m.confidence !== 'full') continue;
      for (const [k, pair] of Object.entries(m.changes || {})) {
        if (!/^RawUpgrades\|/.test(k) || !Array.isArray(pair) || !(Number(pair[1]) > (Number(pair[0]) || 0))) continue;
        const x = o.legendary(k.slice(k.indexOf('|') + 1));
        if (x) out.set(x.id, x);
      }
    }
    return { list: [...out.values()], at, wait };
  }

  const names = l => (l.length > NAMES_MAX ? l.slice(0, NAMES_MAX).map(x => x.name).join(', ') + ' and ' + (l.length - NAMES_MAX) + ' more' : l.map(x => x.name).join(', ').replace(/, ([^,]*)$/, ' and $1'));
  const rankText = n => (n > 30 ? 'Legendary Rank ' + (n - 30) : 'Mastery Rank ' + n);

  // base: { acc, rank, sets: [done names], known: [all names], at } or null; seen: { acc, rank (null: not known), sets:
  // primeSets() or null, missions: a function(since) giving drops() , now }.
  // Returns { base, wait (look again soon), news: [{ kind, key, text, item: { id, name } | null }] }.
  function compare(base, seen) {
    const b = base && base.acc === seen.acc ? base : null, news = [], next = { acc: seen.acc, rank: b ? b.rank : null, sets: b ? b.sets : null, known: b ? b.known : null, at: b ? b.at : seen.now };
    if (Number.isInteger(seen.rank)) {
      if (b && Number.isInteger(b.rank) && seen.rank > b.rank) news.push({ kind: 'rank', key: 'rank|' + seen.rank, text: 'Reached ' + rankText(seen.rank) + '.', item: null });
      next.rank = Math.max(seen.rank, Number.isInteger(next.rank) ? next.rank : 0);
    }
    if (seen.sets && seen.sets.all.length) {
      const had = new Set(next.sets || []), known = new Set(next.known || []);
      // One that this PC's game data did not have at the last look may have been finished long ago: noted, not posted.
      const fresh = next.sets ? seen.sets.done.filter(x => !had.has(x.name) && known.has(x.name)) : [];
      if (fresh.length) news.push({ kind: 'set', key: 'set|' + fresh.map(x => x.name).sort().join('|'), text: 'Completed ' + names(fresh) + '.', item: fresh.length === 1 ? fresh[0] : null });
      next.sets = [...new Set([...had, ...seen.sets.done.map(x => x.name)])].sort();
      next.known = [...new Set([...known, ...seen.sets.all])].sort();
    }
    let wait = false;
    if (b) {
      const d = seen.missions(b.at);
      if (d.list.length) news.push({ kind: 'drop', key: 'drop|' + d.at + '|' + d.list.map(x => x.name).sort().join('|'), text: (d.list.length === 1 ? 'Rare drop: ' : 'Rare drops: ') + names(d.list) + '.', item: d.list.length === 1 ? d.list[0] : null });
      next.at = d.at; wait = !!d.wait;
    }
    return { base: next, news, wait };
  }
  // Which of the news go out: those of a kind switched on, while the day has room. posted: when the last ones went.
  function choose(news, on, posted, now) {
    const today = (posted || []).filter(t => now - t < DAY && t <= now);
    return { go: news.filter(n => on && on[n.kind] === true).slice(0, Math.max(0, DAY_MAX - today.length)), posted: today };
  }

  const api = { KINDS, DAY_MAX, kindOf, primeSets, drops, compare, choose };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PantheonMilestones = api;
})(typeof window !== 'undefined' ? window : globalThis);
