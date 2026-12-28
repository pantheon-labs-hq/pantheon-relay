// A map replay in a post, played (2026-12-27; the record: engine/replay-card.js). replayCardView(card) answers an element: the
// map drawn from the record's masks in Pantheon's own colours, the path over it, Play and the time. It needs the record and
// a canvas only: no question to the helper, no style or script in the page, so the posts page on the web carries it too.
function replayCardView(raw) {
  const R = PantheonReplayCard, T = PantheonTrailMap, card = R.clean(raw), make = (tag, name, text) => { const n = document.createElement(tag); if (name) n.className = name; if (text) n.textContent = text; return n; };
  if (!card) return null;
  const span = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'), box = make('figure', 'replay-post'), words = make('figcaption', 'replay-post-words');
  words.append(make('strong', '', card.name), make('span', 'dim', [card.type && card.type !== card.name ? card.type : '', span(card.s)].filter(Boolean).join(' \u00b7 ')));
  if (!R.full(card)) { box.append(words); return box; }
  const { path, told, run } = R.open(card); if (!run) { box.append(words); return box; }
  const sheet = make('canvas'), small = sheet.getContext('2d'); sheet.width = card.w; sheet.height = card.h;
  const picture = small.createImageData(card.w, card.h), floor = R.bits(card.floor, card.w, card.h), walls = R.bits(card.walls, card.w, card.h);
  for (let i = 0; i < floor.length; i++) picture.data.set(walls[i] ? [142, 178, 204, 255] : floor[i] ? [32, 44, 66, 255] : [18, 20, 24, 255], 4 * i);
  small.putImageData(picture, 0, 0);
  const c = make('canvas', 'replay-post-map'), g = c.getContext('2d'); c.width = path.w; c.height = path.h; c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'The way through ' + card.name + ' on its map');
  const button = make('button', 'btn btn-secondary btn-small', 'Play'), clock = make('span', 'trail-clock', span(card.s)), bar = make('div', 'replay-post-bar'); button.type = 'button';
  // The whole mission plays in 10 to 20 seconds.
  const LONG = Math.max(10000, Math.min(20000, (run.to - run.from) / 10)), pace = (run.to - run.from) / LONG; let at = null, frame = 0, was = 0;
  const draw = () => {
    const m = at === null ? null : run.at(at), p = (m ? m.path : path).panels[0], now = m ? m.told.placed : told.placed, young = m ? now.filter(e => at - e.at < 1500 * pace) : [];
    g.drawImage(sheet, 0, 0, path.w, path.h); T.drawDoors(g, path, p, 0, 0); T.drawPanel(g, path, p, 0, 0, null);
    T.drawEvents(g, path, p, now.filter(e => !young.includes(e)), 0, 0, null);
    if (m) m.active.filter(e => !young.includes(e)).forEach(e => T.drawActive(g, path, p, e, 0, 0));
    young.forEach((e, i) => T.drawFresh(g, path, p, e, (at - e.at) / (1500 * pace), i === young.length - 1 ? e.text : '', 0, 0, path.w, path.h));
    if (m && m.now) T.drawPlayer(g, path, p, m.now, 0, 0);
    clock.textContent = at === null ? span(card.s) : span((at - run.from) / 1000) + ' of ' + span(card.s);
  };
  const stop = () => { cancelAnimationFrame(frame); frame = 0; button.textContent = 'Play'; };
  const step = t => {
    if (!c.isConnected) { stop(); return; }   // the feed was drawn anew
    if (!was || t - was >= 30) { if (was) at += Math.min(250, t - was) * pace; was = t; if (at >= run.to) { at = null; stop(); draw(); return; } draw(); }
    frame = requestAnimationFrame(step);
  };
  button.addEventListener('click', () => { if (frame) { stop(); return; } if (at === null) at = run.from; was = 0; button.textContent = 'Pause'; frame = requestAnimationFrame(step); });
  draw(); bar.append(button, clock); box.append(words, c, bar);
  return box;
}
