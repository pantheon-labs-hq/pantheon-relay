// How the bot's posts look: Pantheon's gold and icon, one title, short lists. The server's own posts follow the same rules.
export const GOLD = 0xC9A24A, RED = 0xF58A78;
export const ICON = 'https://bot.pantheon-labs-hq.com/icon.png';   // bot/assets/icon.png

/** The server's own emoji: small gold figures, one for each kind of card. */
const emoji = (name: string, id: string) => `<:${name}:${id}>`;
export const FIGURE = {
  hourglass: emoji('hourglass', '1586401092290224138'), torch: emoji('torch', '1586401154542342295'), anvil: emoji('anvil', '1586401039299641364'),
  owl: emoji('owl', '1586401049676091392'), hermes: emoji('hermes', '1586401144597389342'), well: emoji('well', '1586401176126234725'), scales: emoji('scales', '1586401165678219415')
};

export const card = (title: string, description: string, more: object = {}): object => ({ title, description, color: GOLD, thumbnail: { url: ICON }, ...more });
export const linkButtons = (...links: [label: string, url: string][]): object[] =>
  [{ type: 1, components: links.map(([label, url]) => ({ type: 2, style: 5, label, url })) }];

const MOST = 6, LONGEST = 200;
function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max).replace(/\s+\S*$/, '')}...`;
}
/** One note as one line: what it is about in bold, then its first sentence. */
function line(note: string): string {
  const whole = note.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  // Who had the idea or found it stands at the end of a note, and is never cut off (src/thanks.ts).
  const credit = /[.!?] ((?:Idea|Found|Map) by [^.!?]{2,120}\.?)$/.exec(whole)?.[1] ?? '';
  const s = whole.slice(0, whole.length - credit.length).trim(), end = credit && ` ${credit}`;
  const lead = /^([^:.]{2,60}): (.+)$/.exec(s);
  const first = (t: string) => cut(/^(.+?[.!?])(\s|$)/.exec(t)?.[1] ?? t, LONGEST);
  if (!lead) return `- ${first(s)}${end}`;
  return `- **${lead[1]}:** ${first(lead[2])}${end}`;
}

export interface Post { text: string; image?: string; clip?: string }
/**
 * A release's notes as a short post. When the notes hold a hidden part, <!-- discord ... -->, its words are used as they
 * are. Otherwise the first notes are shortened to a line each. The first picture and clip in the notes come along.
 */
export function releasePost(body: string): Post {
  const media = (re: RegExp) => [...body.matchAll(re)].map((m) => m[1]).find((u) => /^https:\/\/(github\.com|[a-z-]+\.githubusercontent\.com)\//.test(u));
  const image = media(/!\[[^\]]*\]\((\S+?)\)/g) ?? media(/<img[^>]*\ssrc="([^"]+)"/g);
  const clip = media(/(https:\/\/[^\s)"<>]+\.(?:mp4|webm))/g);
  const own = /<!--\s*discord\s*\n([\s\S]*?)-->/i.exec(body)?.[1].trim();
  if (own) return { text: cut(own, 3500), image, clip };
  const notes: string[] = [];
  for (const l of body.replace(/<!--[\s\S]*?-->/g, '').split('\n')) {
    const top = /^[-*] (.+)/.exec(l), under = /^\s+[-*] (.+)/.exec(l);
    if (top) notes.push(top[1]);
    // "Faster:" with a list below it: the first line below says it.
    else if (under && notes.at(-1)?.trim().endsWith(':')) notes.push(`${notes.pop()!.trim()} ${under[1]}`);
  }
  if (!notes.length) return { text: 'The full notes say what is new.', image, clip };
  const rest = notes.length - MOST;
  return { text: notes.slice(0, MOST).map(line).join('\n') + (rest > 0 ? `\n-# And ${rest} more in the full notes.` : ''), image, clip };
}
