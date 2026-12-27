// The summary of a call and the notes of a staff meeting, written by the AI model on the owner's PC: what it may hold and how it looks.

/** What people said is shown as it is: it can't become a link, a mention or formatting. */
export const plain = (s: string) => s.replace(/([\\*_~`|>#[\]()-])/g, '\\$1').replace(/([@<:/])/g, '$1\u200b');

export interface Summary { points: string[]; decisions: string[]; tasks: string[] }
const MOST = 10, LONGEST = 300;
const list = (v: unknown, k: string, most = MOST, longest = LONGEST): string[] => {
  const l = (v as Record<string, unknown> | null | undefined)?.[k];
  return (Array.isArray(l) ? l : []).filter((s) => typeof s === 'string').map((s: string) => s.replace(/\s+/g, ' ').trim().slice(0, longest)).filter(Boolean).slice(0, most);
};
/** Null when there is nothing in it. */
export function readSummary(v: unknown): Summary | null {
  const s = { points: list(v, 'points'), decisions: list(v, 'decisions'), tasks: list(v, 'tasks') };
  return s.points.length + s.decisions.length + s.tasks.length ? s : null;
}
/** Discord takes 4096 characters in a card. What doesn't fit is in the text below it. */
export function shown(s: Summary): string {
  let left = 3300;
  const part = (title: string, list: string[]) => {
    const lines = list.map((l) => `- ${plain(l)}`).filter((l) => (left -= l.length + 1) >= 0);
    return lines.length ? [`### ${title}\n${lines.join('\n')}`] : [];
  };
  return [...part('Decided', s.decisions), ...part('To do', s.tasks), ...part('Talked about', s.points), '-# An AI model wrote this summary, so it can be wrong. The text below is what it is made from.'].join('\n');
}

/** What the voice bot found in a meeting. led: who seemed to run it. That only suggests: the leader is chosen here. */
export interface Minutes {
  people: { id: string, minutes: number, points: string[] }[];
  timeline: { from: number, to: number, topic: string, speakers: string[] }[];
  decisions: string[]; tasks: string[]; led: string | null;
}
const isId = (v: unknown): v is string => typeof v === 'string' && /^\d{1,20}$/.test(v);
const SHORT = 180;
export function readMinutes(v: unknown): Minutes | null {
  const rows = (k: string, most: number) => { const l = (v as Record<string, unknown> | null | undefined)?.[k]; return (Array.isArray(l) ? l : []).slice(0, most).filter((x) => x && typeof x === 'object') as Record<string, unknown>[]; };
  const time = (x: unknown) => Number.isFinite(x) ? Math.min(Math.max(Number(x), 0), 8e15) : 0;
  const m = {
    people: rows('people', 25).filter((p) => isId(p.id)).map((p) => ({ id: p.id as string, minutes: Math.round(time(p.minutes)), points: list(p, 'points', 6, SHORT) })),
    timeline: rows('timeline', 12).map((t) => ({ from: time(t.from), to: time(t.to), topic: list({ t: [t.topic] }, 't', 1, 100)[0] ?? '', speakers: (Array.isArray(t.speakers) ? t.speakers : []).filter(isId).slice(0, 4) })),
    decisions: list(v, 'decisions', MOST, SHORT), tasks: list(v, 'tasks', MOST, SHORT),
    led: isId((v as { led?: unknown } | null | undefined)?.led) ? (v as { led: string }).led : null
  };
  return m.people.length || m.timeline.length || m.decisions.length || m.tasks.length ? m : null;
}
/** The notes in two halves, for two cards: Discord takes 6000 characters in all of a message's cards, so each part has its share. */
export function minutes(m: Minutes, leader: string): [string, string] {
  let cut = false;
  const part = (title: string, lines: string[], share: number) => {
    const kept = lines.filter((l) => (share -= l.length + 1) >= 0);
    cut ||= kept.length < lines.length;
    return kept.length ? [`### ${title}`, ...kept] : [];
  };
  const clock = (ms: number) => `<t:${Math.floor(ms / 1000)}:t>`, others = m.people.filter((p) => p.id !== leader && p.points.length);
  const first = [
    ...part('Who spoke when', m.timeline.map((t) => `- ${clock(t.from)} to ${clock(t.to)} **${plain(t.topic) || 'Talk'}**${t.speakers.length ? `: ${t.speakers.map((s) => `<@${s}>`).join(', ')}` : ''}`), 1700),
    ...part("The leader's main points", (m.people.find((p) => p.id === leader)?.points ?? []).map((p) => `- ${plain(p)}`), 1150)
  ];
  const second = [
    ...part('What the others brought up', others.flatMap((p) => p.points.map((x) => `- <@${p.id}>: ${plain(x)}`)), 1200),
    ...part('Decided', m.decisions.map((d) => `- ${plain(d)}`), 500), ...part('To do', m.tasks.map((t) => `- ${plain(t)}`), 500)
  ];
  return [first.join('\n'), [...second, ...(cut ? ['-# Not everything fits here. The rest is in the text.'] : [])].join('\n')];
}
