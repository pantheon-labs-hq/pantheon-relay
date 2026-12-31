// Writes public/help.html, the website's help page, from the answers the Discord bot gives (bot/src/answers.ts), so that
// both say the same and an answer is corrected in one place. The file it writes is not committed: `npm run test:site`,
// `npm run build:site` and the deploy make it. It reads one file, writes one file and goes nowhere online.
//
// Some answers name the bot's own commands or speak as the bot. FIXES holds the website's words for those. When an
// answer changes so that a fix no longer fits, or a new one names a command, this stops and says which answer it is.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ANSWERS } from '../../bot/src/answers.ts';

// Answers only the Discord server needs.
const LEFT_OUT = ['bot'];

const GROUPS = [
  ['Getting started', ['what', 'install', 'smartscreen', 'systems', 'console', 'cost', 'ban', 'update', 'version', 'uninstall', 'stop', 'autostart', 'offline', 'tour', 'pages', 'theme']],
  ['Something is wrong', ['helper', 'nostart', 'browser', 'crash', 'slow', 'settingslost', 'gamedata', 'numbers', 'overlay', 'reportbug']],
  ['Your account', ['account', 'alecaframe', 'notfound', 'stale', 'importfail', 'accounts', 'password', 'mastery', 'stats']],
  ['Privacy and safety', ['privacy', 'relayprivacy', 'screen', 'automation', 'forget', 'files', 'security']],
  ['Builds', ['build', 'best', 'factions', 'audit', 'share', 'overframe', 'forma', 'riven', 'companion', 'look']],
  ['Goals, items and trade', ['goal', 'where', 'sell', 'standing', 'keep']],
  ['Missions and the world', ['timers', 'phone', 'calendar', 'tracking', 'overlayoff', 'map', 'drops', 'squad', 'lich', 'portau', 'gameupdate']],
  ['Friends', ['friend', 'online', 'relaydown', 'identity', 'sharing', 'reportplayer']]
];
const REST = 'More about Pantheon';

const FIXES = {
  version: [['**/status** shows the newest version. What changed is in the news channel and in the release\'s notes.', 'The [newest release](https://github.com/pantheon-labs-hq/pantheon/releases/latest) is on GitHub, with notes on what changed.'],
    ['\n**/notify** gets you a mention when a new one is out.', '\nPantheon looks for new versions by itself. The news channel [on Discord](/discord) announces them too.']],
  nostart: [['Use **/report** and say what you see.', '[Report it](/report) and say what you see.']],
  crash: [['use **/report**. Say', '[report it](/report). Say'], [' **/status** lists the problems we already know.', '']],
  slow: [['send a **/report** with', '[send a report](/report) with']],
  numbers: [['please send a **/report** with the build', 'please [send a report](/report) with the build']],
  forget: [['\n- **What this bot holds:** the privacy notice says what it is and where to write.', '\n- **On our Discord server, and in the forms:** the privacy notice says what is kept and where to write.']],
  security: [["Please don't post it here.", "Please don't post it in public."], ["I don't discuss faults", "We don't discuss faults"]],
  best: [["I don't know builds, but Pantheon does. Open", 'Pantheon works it out for you. Open']],
  where: [["I don't know the drops, but Pantheon does. Open", 'Pantheon knows. Open']],
  relaydown: [['\n**/status** says whether the relay is up.', '']],
  reportplayer: [['**On this Discord server:**', '**On our Discord server:**']],
  coming: [['I have no dates to give. New versions are announced in the news channel, and **/notify** gets you a mention.', 'There are no dates to give. New versions are announced in the news channel [on Discord](/discord).']],
  idea: [['Post it in the ideas channel, where others can talk about it. **/idea** opens a private form instead.', 'Use the [idea form](/idea), which only the Pantheon team reads. Or post it in the ideas channel [on Discord](/discord), where others can talk about it.']],
  reportbug: [['**/report** opens a private form that only the Pantheon team reads.', 'The [problem form](/report) is private: only the Pantheon team reads it.'], ['post in the help channel instead', 'post in the help channel [on Discord](/discord) instead']]
};
// Words that make sense only inside Discord.
const BOT_WORDS = /\*\*\/(?!\*)|\bthis bot\b|\bthis Discord\b|\bI (?:don't|have|can't|am)\b/i;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// A link to the website itself becomes one inside it.
const link = (whole) => { const url = whole.replace(/^https:\/\/www\.pantheon-labs-hq\.com(?=\/)/, ''); if (!/^(https:\/\/|\/[a-z]+$)/.test(url)) throw new Error(`help page: odd link ${url}`); return esc(url); };

// The little Markdown the answers use: **bold**, `code`, [words](link), "- " and "1. " lists.
export function toHtml(text) {
  const line = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, words, url) => `<a href="${link(url.replace(/&amp;/g, '&'))}">${words}</a>`)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const out = [];
  let list = '';
  for (const l of text.split('\n')) {
    const item = /^(-|\d+\.) (.*)$/.exec(l), want = !item ? '' : item[1] === '-' ? 'ul' : 'ol';
    if (list !== want) { if (list) out.push(`</${list}>`); if (want) out.push(`<${want}>`); list = want; }
    out.push(item ? `<li>${line(item[2])}</li>` : `<p>${line(l)}</p>`);
  }
  if (list) out.push(`</${list}>`);
  return out.join('');
}

export function webText(answer) {
  let text = answer.text;
  for (const [from, to] of FIXES[answer.id] ?? []) {
    if (!text.includes(from)) throw new Error(`help page: the answer "${answer.id}" changed. Update its line in FIXES, site/tools/make-help.mjs.`);
    text = text.replace(from, () => to);
  }
  if (BOT_WORDS.test(text)) throw new Error(`help page: the answer "${answer.id}" speaks as the Discord bot or names a command. Give it website words in FIXES, site/tools/make-help.mjs.`);
  return text;
}

export function helpPage() {
  const left = new Map(ANSWERS.filter((a) => !LEFT_OUT.includes(a.id)).map((a) => [a.id, a]));
  const groups = GROUPS.map(([name, ids]) => [name, ids.map((id) => { const a = left.get(id); left.delete(id); return a; }).filter(Boolean)]);
  groups.push([REST, [...left.values()]]);   // a new answer shows here until it is given a group
  const slug = (s) => s.toLowerCase().replace(/[^a-z]+/g, '-');
  const shown = groups.filter(([, list]) => list.length);
  const one = (a) => `<details id="${a.id}" data-also="${esc(a.also)}"><summary>${esc(a.title)}</summary><div class="answer">${toHtml(webText(a))}<p class="from">From: <a href="${link(a.source.url)}">${esc(a.source.name)}</a></p></div></details>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Help with Pantheon, the Warframe companion</title>
<meta name="description" content="Answers about Pantheon, the free Warframe companion for Windows: installing it, loading your account, builds, goals, missions, and what it sends.">
<meta name="theme-color" content="#0B1022">
<meta property="og:site_name" content="Pantheon">
<meta property="og:title" content="Help with Pantheon, the Warframe companion">
<meta property="og:description" content="Answers about Pantheon, the free Warframe companion for Windows: installing it, loading your account, builds, goals, missions, and what it sends.">
<meta property="og:image" content="https://www.pantheon-labs-hq.com/art/card.jpg">
<meta property="og:url" content="https://www.pantheon-labs-hq.com/help">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="https://www.pantheon-labs-hq.com/help">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/art/temple.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/site.css">
</head>
<body>
<a class="skip" href="#main">Skip to the page</a>
<nav class="bar" aria-label="Site"><a class="home" href="/"><img src="/art/temple.svg" alt="">Pantheon</a><a href="/download">Download</a><a href="/news">News</a><a href="/help" aria-current="page">Help</a><a href="/discord">Discord</a><a href="/report">Report a problem</a><a href="/idea">Share an idea</a><a href="/support">Support us</a></nav>
<header>
<div class="key"></div>
<div class="top">
<img class="seal" src="/art/well.svg" alt="">
<div><h1>Help</h1><p class="line">Ask the well. It has heard most questions before.</p></div>
</div>
<div class="key"></div>
</header>
<main id="main">
<form class="find" role="search" hidden><label for="q">Search the answers</label><input id="q" type="search" autocomplete="off" placeholder="For example: overlay, AlecaFrame, update"><p class="count" role="status"></p></form>
<p class="jump">${shown.map(([name]) => `<a href="#${slug(name)}">${name}</a>`).join(' ')}</p>
${shown.map(([name, list]) => `<section class="group" id="${slug(name)}"><h2>${name}</h2>\n${list.map(one).join('\n')}\n</section>`).join('\n')}
<section class="more"><h2>Not answered here?</h2>
<p>The <a href="https://github.com/pantheon-labs-hq/pantheon/blob/master/docs/user-guide.md">user guide</a> goes through every page of Pantheon, and <a href="https://github.com/pantheon-labs-hq/pantheon/blob/master/docs/troubleshooting.md">troubleshooting</a> lists what its messages mean. You can also ask <a href="/discord">on Discord</a>, or <a href="/report">report a problem</a>.</p></section>
</main>
<footer>
<p><a href="https://relay.pantheon-labs-hq.com/privacy">Privacy notice</a></p>
<p>Pantheon is a free, fan-made companion for Warframe. Not affiliated with Digital Extremes.</p>
</footer>
<script src="/help.js"></script>
</body>
</html>
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(new URL('../public/help.html', import.meta.url), helpPage());
}
