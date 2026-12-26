// Small building blocks. Everything is put on the page as text or as elements made here, never as HTML from a string.
export function h(tag, props = {}, ...kids) {
  const el = tag.startsWith('svg:') ? document.createElementNS('http://www.w3.org/2000/svg', tag.slice(4)) : document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}
export const num = (n) => Number(n).toLocaleString('en-US');
export const dayName = (day) => new Date(day * 864e5).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
export const time = (ms) => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export function ago(ms, now = Date.now()) {
  const m = Math.max(0, Math.round((now - ms) / 6e4));
  const some = (n, what) => `${n} ${what}${n === 1 ? '' : 's'} ago`;
  return m < 1 ? 'just now' : m < 60 ? some(m, 'minute') : m < 2880 ? some(Math.round(m / 60), 'hour') : some(Math.round(m / 1440), 'day');
}
export const outside = (href, ...kids) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, ...kids);
export const empty = (text) => h('p', { class: 'empty' }, text);
export const table = (heads, rows) => h('div', { class: 'scroll' }, h('table', {},
  h('thead', {}, h('tr', {}, heads.map((t, i) => h('th', { scope: 'col', class: i && typeof rows[0]?.[i] === 'number' ? 'num' : undefined }, t)))),
  h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', { class: typeof c === 'number' ? 'num' : undefined }, typeof c === 'number' ? num(c) : c)))))));

function ticks(low, high) {
  const span = Math.max(high - low, 1), rough = span / 3, p = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((x) => x * p).find((x) => x >= rough));
  const out = [];
  for (let v = Math.floor(low / step) * step; ; v += step) { out.push(v); if (v >= high) return out; }
}
const W0 = 44, TOP = 12, PLOT = 150;
/** Draws again whenever the room changes, so text keeps its size. */
function drawn(draw) {
  const box = h('div', { class: 'chart' });
  let width = 0;
  new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w && w !== width) { width = w; box.replaceChildren(...draw(w, box)); } }).observe(box);
  return box;
}
function frame(w, scale, x, labels) {
  const parts = scale.map((v) => { const y = TOP + PLOT * (1 - (v - scale[0]) / (scale.at(-1) - scale[0])); return [
    h('svg:line', { class: 'grid-line', x1: W0, x2: w, y1: y, y2: y }), h('svg:text', { x: W0 - 8, y: y + 4, 'text-anchor': 'end' }, num(v))]; }).flat();
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor((w - W0) / 80))));
  labels.forEach((t, i) => { if (i % every === 0 && (i === 0 || w - x(i) > 24)) parts.push(h('svg:text', { x: x(i), y: TOP + PLOT + 19, 'text-anchor': i ? 'middle' : labels.length > 1 && x(0) < W0 + 14 ? 'start' : 'middle' }, t)); });
  return parts;
}
/** The value under the pointer, or with the arrow keys. */
function hover(svg, box, w, count, x, lines, show) {
  const tip = h('div', { class: 'tip', hidden: true });
  let at = -1;
  const go = (i) => {
    at = i; show(i);
    if (i < 0) { tip.hidden = true; return; }
    tip.replaceChildren(...lines(i).map((l) => h('div', {}, l))); tip.hidden = false;
    tip.style.left = `${Math.max(0, Math.min(w - tip.offsetWidth, x(i) + (x(i) > w / 2 ? -tip.offsetWidth - 12 : 12)))}px`;
  };
  svg.addEventListener('pointermove', (e) => {
    const px = e.clientX - svg.getBoundingClientRect().left;
    let best = 0; for (let i = 1; i < count; i++) if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    go(best);
  });
  svg.addEventListener('pointerleave', () => go(-1));
  svg.addEventListener('blur', () => go(-1));
  svg.addEventListener('keydown', (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); go(Math.max(0, Math.min(count - 1, at < 0 ? count - 1 : at + d))); } });
  return tip;
}
const asTable = (heads, rows) => h('details', {}, h('summary', {}, 'Show as a table'), table(heads, rows));

/** One line over time. points: [{label, value}] */
export function lineChart(name, points, { zero = false } = {}) {
  if (points.length < 2) return empty('This fills in as the bot measures, once an hour.');
  const values = points.map((p) => p.value), scale = ticks(zero ? 0 : Math.min(...values), Math.max(...values));
  if (scale.length < 2) scale.push(scale[0] + 1);
  return h('div', {}, drawn((w, box) => {
    const x = (i) => W0 + 6 + (w - W0 - 14) * i / (points.length - 1), y = (v) => TOP + PLOT * (1 - (v - scale[0]) / (scale.at(-1) - scale[0]));
    const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join('');
    const cross = h('svg:line', { class: 'cross', y1: TOP, y2: TOP + PLOT, visibility: 'hidden' }), dot = h('svg:circle', { class: 'dot', r: 5 });
    const svg = h('svg:svg', { height: TOP + PLOT + 26, role: 'img', tabindex: 0, 'aria-label': `${name}: now ${num(values.at(-1))}, lowest ${num(Math.min(...values))}, highest ${num(Math.max(...values))}` },
      frame(w, scale, x, points.map((p) => p.short ?? p.label)), h('svg:path', { class: 'wash', d: `${path}L${x(points.length - 1)} ${TOP + PLOT}L${x(0)} ${TOP + PLOT}Z` }), cross, h('svg:path', { class: 'line', d: path }), dot);
    const show = (i) => { const j = i < 0 ? points.length - 1 : i; dot.setAttribute('cx', x(j)); dot.setAttribute('cy', y(values[j])); cross.setAttribute('visibility', i < 0 ? 'hidden' : 'visible'); cross.setAttribute('x1', x(j)); cross.setAttribute('x2', x(j)); };
    show(-1);
    return [svg, hover(svg, box, w, points.length, x, (i) => [points[i].label, `${name}: ${num(values[i])}`], show)];
  }), asTable(['When', name], points.map((p) => [p.label, p.value])));
}

/** Columns by day, stacked when there are several series. series: [{name, color, values}] */
export function columnChart(labels, series) {
  const total = labels.map((_, i) => series.reduce((n, s) => n + s.values[i], 0));
  if (!total.some(Boolean)) return empty('Nothing in this time.');
  const scale = ticks(0, Math.max(...total));
  return h('div', {}, series.length > 1 && h('div', { class: 'legend' }, series.map((s) => h('span', {}, h('i', { class: `sw ${s.color}` }), s.name))),
    drawn((w, box) => {
      const band = (w - W0) / labels.length, wide = Math.max(2, Math.min(24, band - 2)), x = (i) => W0 + band * (i + 0.5), high = (v) => PLOT * v / scale.at(-1);
      const cols = labels.map((_, i) => {
        let y = TOP + PLOT; const parts = series.filter((s) => s.values[i]);
        return h('svg:g', {}, parts.map((s, j) => {
          const top = j === parts.length - 1, tall = Math.max(1, high(s.values[i]) - (j ? 2 : 0)), r = top ? Math.min(4, tall, wide / 2) : 0, l = x(i) - wide / 2, b = y - (j ? 2 : 0), t = b - tall; y = t;
          return h('svg:path', { class: s.color, d: `M${l} ${b}V${t + r}q0 ${-r} ${r} ${-r}h${wide - 2 * r}q${r} 0 ${r} ${r}V${b}Z` });
        }));
      });
      const svg = h('svg:svg', { height: TOP + PLOT + 26, role: 'img', tabindex: 0, 'aria-label': series.map((s) => `${s.name}: ${num(s.values.reduce((a, b) => a + b, 0))}`).join(', ') }, frame(w, scale, x, labels), cols,
        h('svg:rect', { x: W0, y: TOP, width: w - W0, height: PLOT, fill: 'transparent' }));
      return [svg, hover(svg, box, w, labels.length, x, (i) => [labels[i], ...series.map((s) => `${s.name}: ${num(s.values[i])}`)], (i) => cols.forEach((c, j) => c.setAttribute('opacity', i < 0 || i === j ? 1 : 0.45)))];
    }), asTable(['Day', ...series.map((s) => s.name)], labels.map((l, i) => [l, ...series.map((s) => s.values[i])])));
}
/** Named amounts, longest first. rows: [[name, n]] */
export function bars(rows, none = 'Nothing in this time.') {
  if (!rows.length) return empty(none);
  const most = Math.max(...rows.map((r) => r[1]));
  return h('div', { class: 'bars' }, rows.map(([name, n]) => { const b = h('div', { class: 'bar' }); b.style.width = `${100 * n / most}%`; return [h('span', {}, name), h('div', {}, b), h('span', { class: 'num' }, num(n))]; }));
}
export function meter(name, used, most) {
  const part = most ? Math.min(1, used / most) : 1, fill = h('i'); fill.style.width = `${part * 100}%`;
  return h('div', {}, h('div', { class: 'row apart' }, h('span', {}, name), h('span', { class: 'num dim' }, `${num(used)} of ${num(most)}`)), h('div', { class: `meter${part > 0.8 ? ' high' : ''}` }, fill));
}

/** How a channel's id reads. dashboard.js knows the server's channels and sets it. */
export const names = { channel: () => 'channel' };
/** The part of Discord's writing the bot's posts use: ## titles, lists, -# small print, **bold**, `code`, [words](address), channels and times. A blank still open is marked. */
const inline = (s) => {
  const out = []; let last = 0;
  for (const m of s.matchAll(/\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(<?(https:\/\/[^)\s>]+)>?\)|<#(\d+)>|<t:(\d+):F>|(\{[^{}\n]{1,80}\})|(https:\/\/[^\s<>]+)/g)) {
    out.push(s.slice(last, m.index)); last = m.index + m[0].length;
    out.push(m[1] ? h('b', {}, inline(m[1])) : m[2] ? h('code', {}, m[2]) : m[3] ? outside(m[4], inline(m[3]))
      : m[5] ? h('span', { class: 'at' }, `#${names.channel(m[5])}`) : m[6] ? h('span', { class: 'when' }, new Date(m[6] * 1000).toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' }))
        : m[7] ? h('mark', {}, m[7].slice(1, -1)) : outside(m[8], m[8]));
  }
  return [...out, s.slice(last)];
};
export function discord(text) {
  const out = []; let list = null;
  for (const l of text.split('\n')) {
    const item = /^\s*(?:([-*])|\d+\.) (.+)/.exec(l);
    if (item) { const tag = item[1] ? 'ul' : 'ol'; if (list?.localName !== tag) out.push(list = h(tag)); list.append(h('li', {}, inline(item[2]))); continue; }
    list = null;
    const head = /^#{1,3} (.+)/.exec(l), small = /^-# (.+)/.exec(l);
    out.push(head ? h('h5', {}, inline(head[1])) : small ? h('p', { class: 'small' }, inline(small[1])) : h('p', {}, inline(l)));
  }
  return out;
}
/** A post as it will look. more: the small figure before the title, who is mentioned above it, its picture and its button. */
export const postCard = (title, text, { figure, ping, picture, about, label } = {}) => {
  const card = h('div', { class: 'post' }, figure && h('img', { class: 'corner', src: '/icon.png', alt: '' }),
    h('h4', {}, figure && h('img', { src: `figures/${figure}.png`, alt: '', width: 22, height: 22 }), inline(title || 'Title')), discord(text || 'Your words'), picture && h('img', { class: 'picture', src: picture, alt: about ?? '' }));
  return figure ? h('div', {}, ping && h('p', {}, h('span', { class: 'at' }, ping)), card, label && h('span', { class: 'link' }, inline(label), ' ↗')) : card;
};
