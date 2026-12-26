// The blanks of a message template, in braces. src/templates.ts says what each kind means.
const BLANK = /\{([^{}\n]{1,80})\}/g;
const read = (inside) => {
  const s = inside.trim();
  if (s.startsWith('#')) return { key: s, kind: 'channel', name: s.slice(1) };
  const optional = s.endsWith('?'), rest = optional ? s.slice(0, -1).trim() : s, time = /^time:\s*(.+)$/.exec(rest);
  return { key: s, kind: time ? 'time' : 'words', name: time ? time[1] : rest, optional };
};
/** The blanks to fill in, each once, in the order they stand. */
export function blanks(...texts) {
  const out = new Map();
  for (const t of texts) for (const m of t.matchAll(BLANK)) { const b = read(m[1]); if (!out.has(b.key)) out.set(b.key, b); }
  return [...out.values()];
}
/**
 * A text with its blanks filled in. A blank without a value stays as it is, so that it can be seen, and the bot refuses it.
 * A line whose optional blank is empty goes. channel(name) gives a channel's id, or nothing. A title can't show Discord's
 * own way of writing times and channels, so "plain" writes them as words.
 */
export function fill(text, values, channel, plain = false) {
  const lines = text.split('\n').filter((l) => !blanks(l).some((b) => b.optional && !values[b.key]?.trim()));
  return lines.join('\n').replace(BLANK, (whole, inside) => {
    const b = read(inside);
    if (b.kind === 'channel') { const id = channel(b.name); return id ? (plain ? `#${b.name}` : `<#${id}>`) : whole; }
    const v = values[b.key]?.trim().replace(/\s+/g, ' ');
    if (!v) return whole;
    if (b.kind !== 'time') return v;
    const at = new Date(v);
    if (Number.isNaN(at.getTime())) return whole;
    return plain ? at.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : `<t:${Math.floor(at / 1000)}:F>`;
  }).replace(/\n{3,}/g, '\n\n').trim();
}
