// Finds the written answer that fits a plainly worded question. No AI: words are weighed by how rare they are among the
// answers, close spellings count, and when nothing fits well the bot says so. The question is not kept or passed on.
import { ANSWERS, type Answer } from './answers';

// Words that say nothing about what is asked.
const STOP = new Set(`a about after again all also am an and any are as at be been but by can cant could did do does doesnt doing dont for from get gets getting go
got had has have having he help her here hey hi hello him his how i id if ill im in into is isnt it its ive just know let like me mean my need no not now of on one or our
out over please pantheon pantheons really see she should so some someone something sure tell than thank thanks that thats the their them then there these they thing things
this those to too try trying up us use used using very want was way we were what whats when where wheres which while who why will wont with would yes you your
app program tool question warframe wf anyone anybody guys make makes keep keeps`.split(/\s+/));
// Different words for one thing. Each is searched as the first one.
const SAME: Record<string, string> = {};
for (const line of [
  'crash crashed crashing freeze frozen', 'slow lag laggy sluggish stutter', 'memory ram', 'remove delete uninstall erase', 'start launch boot run startup starting', 'update upgrade',
  'ban banned bannable bans', 'virus malware trojan', 'overlay hud', 'fullscreen full-screen', 'price prices pricing', 'platinum plat', 'password credentials',
  'picture pictures screenshot screenshots image images', 'phone mobile smartphone', 'inventory items stuff', 'error errors', 'send sends sent sending', 'data info information',
  'relay server servers', 'login signin logon', 'steamdeck deck', 'mac macos macbook osx', 'syndicate syndicates', 'free cost costs', 'friend friends buddy', 'quit exit close closing closes',
  'open opens opening', 'allowed legal allow', 'ai llm chatgpt', 'computer pc', 'work working works', 'missing gone lost lose', 'harass harassing harassment bully bullying', 'record recorded recording', 'notification notifications notify notified', 'wrong incorrect inaccurate', 'color colour colors colours'
]) { const [first, ...rest] = line.split(' '); for (const w of rest) SAME[w] = first; }

/** A word without its ending: missions and mission, tracking and track. */
function stem(w: string): string {
  const s = SAME[w] ?? w;
  if (s.length < 5) return s.replace(/([^s])s$/, '$1');
  const t = s.replace(/(?:ies)$/, 'y').replace(/(ss)es$/, '$1').replace(/([^su])s$/, '$1').replace(/(?:ing|ed)$/, '').replace(/([b-df-hj-np-tv-z])\1$/, '$1').replace(/e$/, '');
  return SAME[t] ?? t;
}
export function words(text: string): string[] {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').replace(/full screen/g, 'fullscreen').replace(/steam deck/g, 'steamdeck').replace(/(log|sign) in\b/g, 'login')
    .split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w)).map(stem);
}

/** Whether two words differ by one slip: a letter wrong, missing, extra, or two swapped. */
export function near(x: string, y: string): boolean {
  if (Math.min(x.length, y.length) < 5 || Math.abs(x.length - y.length) > 1 || x[0] !== y[0]) return false;
  let i = 0; while (i < x.length && x[i] === y[i]) i++;
  const [p, q] = [x.slice(i), y.slice(i)];
  return p.slice(1) === q.slice(1) || p.slice(1) === q || p === q.slice(1) || (p[0] === q[1] && p[1] === q[0] && p.slice(2) === q.slice(2));
}

interface Index { list: { answer: Answer, w: Map<string, number>, ways: Set<string>[] }[]; spread: Map<string, number>; vocabulary: string[]; rare: (x: string) => number }
function build(answers: Answer[]): Index {
  const list = answers.map((answer) => {
    const w = new Map<string, number>();
    const add = (text: string, weight: number) => { for (const x of words(text)) w.set(x, Math.max(w.get(x) ?? 0, weight)); };
    add(answer.title, 1); add(answer.also, 0.9); add(answer.text, 0.35);
    // Its title and each way of asking, as a set of words of their own.
    const ways = [answer.title, ...answer.also.split(', ')].map((x) => new Set(words(x))).filter((x) => x.size);
    return { answer, w, ways };
  });
  const spread = new Map<string, number>();
  for (const { w } of list) for (const [x, weight] of w) spread.set(x, (spread.get(x) ?? 0) + (weight >= 0.9 ? 1 : 0.25));
  return { list, spread, vocabulary: [...spread.keys()], rare: (x) => Math.log(1 + answers.length / (spread.get(x) ?? 1)) };
}
/** The index of the list searched last: building it takes most of a search's time, so the usual one is built as the bot loads. */
let last = { answers: ANSWERS, index: build(ANSWERS) };
function indexOf(answers: Answer[]): Index {
  if (last.answers !== answers) last = { answers, index: build(answers) };
  return last.index;
}

export interface Found { answer: Answer; score: number }
/** How alike the question and one way of asking are: 1 when both hold the same words. */
function alike(asked: { x: string, sure: number }[], way: Set<string>, rare: Index['rare']): number {
  let both = 0, all = 0;
  for (const { x, sure } of asked) { const n = sure ? rare(x) : 2; all += n; if (way.has(x)) both += n * sure; }
  for (const x of way) all += rare(x);
  return 2 * both / all;
}
/** The best fits, best first, 0 to 1: how much of the question the answer covers, and how close it comes to one way of asking. */
export function search(question: string, answers: Answer[]): Found[] {
  const { list, spread, vocabulary, rare } = indexOf(answers);
  const asked = [...new Set(words(question))].slice(0, 40).map((x) => {
    if (spread.has(x)) return { x, sure: 1 };
    const close = vocabulary.find((v) => near(x, v));
    return close ? { x: close, sure: 0.8 } : { x, sure: 0 };
  });
  if (!asked.length) return [];
  // A word no answer knows counts against every answer, but less than a rare one that is known.
  const total = asked.reduce((n, { x, sure }) => n + (sure ? rare(x) : 2), 0);
  return list.map(({ answer, w, ways }) => ({
    answer, score: 0.6 * asked.reduce((n, { x, sure }) => n + (w.get(x) ?? 0) * sure * rare(x), 0) / total + 0.4 * Math.max(...ways.map((way) => alike(asked, way, rare)), 0)
  }))
    .filter((f) => f.score > 0).sort((p, q) => q.score - p.score);
}

/** One answer when it clearly fits, else up to three to choose from, else nothing. */
export function find(question: string, answers: Answer[] = ANSWERS): { answer?: Answer, maybe: Answer[] } {
  // "What does Pantheon do?" holds no other word to go by.
  if (!words(question).length && /pantheon/i.test(question)) return { answer: answers.find((x) => x.id === 'what'), maybe: [] };
  const found = search(question, answers), [best, second] = found;
  if (!best) return { maybe: [] };
  if (best.score >= 0.5 && best.score - (second?.score ?? 0) >= 0.1) return { answer: best.answer, maybe: [] };
  return { maybe: found.filter((f) => f.score >= 0.25 && f.score >= best.score * 0.6).slice(0, 3).map((f) => f.answer) };
}
