// Writes the news pages from site/news: public/news.html, which lists everything, and public/news/<version>.html, one post
// for each release with an address of its own (/news/0.1.96) for Discord and Ko-fi to link to. Like the help page they are
// not committed: `npm run build:site`, the tests and the deploy make them. It goes nowhere online.
//
// A post is a text file: "name: value" lines, an empty line, then the little Markdown of make-help.mjs plus "## " headings.
//   <version>.md   title, date (Denver), line (one sentence for the list and for search results)
//   clip-<n>-<id>.md   title, date, clip (art/<clip>.mp4 and its still), shows (for people who can't see it), caption, after
// Clips stand on /news itself, in the order of their numbers.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { toHtml } from './make-help.mjs';

const from = new URL('../news/', import.meta.url), to = new URL('../public/', import.meta.url);
const SITE = 'https://www.pantheon-labs-hq.com', NOTES = 'https://github.com/pantheon-labs-hq/pantheon/releases';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function read(name) {
  const [head, ...rest] = readFileSync(new URL(name, from), 'utf8').replace(/\r/g, '').trim().split('\n\n');
  const post = { text: rest.join('\n\n') };
  for (const l of head.split('\n')) { const m = /^(\w+): (.+)$/.exec(l); if (!m) throw new Error(`news: ${name} has an odd line: ${l}`); post[m[1]] = m[2]; }
  for (const need of name.startsWith('clip-') ? ['title', 'date', 'clip', 'shows', 'caption', 'after'] : ['title', 'date', 'line']) if (!post[need]) throw new Error(`news: ${name} has no "${need}"`);
  return post;
}
const files = () => readdirSync(from).filter((f) => f.endsWith('.md'));
/** The releases that have a post, newest first. */
export const releases = () => files().map((f) => /^(\d+\.\d+\.\d+)\.md$/.exec(f)?.[1]).filter(Boolean)
  .sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((version) => ({ version, ...read(`${version}.md`) }));
const clips = () => files().filter((f) => f.startsWith('clip-')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((f) => ({ id: f.replace(/^clip-\d+-|\.md$/g, ''), ...read(f) }));

const day = (date) => `<p class="said"><time datetime="${date}">${new Date(`${date}T12:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}</time></p>`;
const words = (text) => text.split('\n\n').map((part) => {
  const m = /^## (.+)(?:\n([\s\S]+))?$/.exec(part);
  return m ? `<h2>${esc(m[1])}</h2>${m[2] ? toHtml(m[2]) : ''}` : toHtml(part);
}).join('\n');

const page = ({ at, title, about, heading, line, main, script = '' }) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(about)}">
<meta name="theme-color" content="#0B1022">
<meta property="og:site_name" content="Pantheon">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(about)}">
<meta property="og:image" content="${SITE}/art/cards/news.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="News from Pantheon">
<meta property="og:url" content="${SITE}/${at}">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="${SITE}/${at}">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/art/temple.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/site.css">${script}
</head>
<body>
<a class="skip" href="#main">Skip to the page</a>
<nav class="bar" aria-label="Site"><a class="home" href="/"><img src="/art/temple.svg" alt="">Pantheon</a><a href="/download">Download</a><a href="/news" aria-current="page">News</a><a href="/help">Help</a><a href="/discord">Discord</a><a href="/report">Report a problem</a><a href="/idea">Share an idea</a><a href="/support">Support us</a></nav>
<header>
<div class="key"></div>
<div class="top">
<img class="seal" src="/art/hermes.svg" alt="">
<div><h1>${esc(heading)}</h1><p class="line">${esc(line)}</p></div>
</div>
<div class="key"></div>
</header>
<main id="main" class="feature">
${main}
</main>
<footer>
<p><a href="https://relay.pantheon-labs-hq.com/privacy">Privacy notice</a> · <a href="https://github.com/pantheon-labs-hq/pantheon">Code on GitHub</a> · <a href="/support">Support Pantheon</a> · <a href="mailto:contact@pantheon-labs-hq.com">contact@pantheon-labs-hq.com</a></p>
<p>This website keeps nothing about you and sets no cookies.</p>
<p>Pantheon is a free, fan-made companion for Warframe. Warframe and its art belong to Digital Extremes Ltd. Pantheon is not affiliated with or endorsed by them.</p>
</footer>
</body>
</html>
`;
const get = `<p class="first"><a class="get" href="/download">Download for Windows</a></p>
<p class="said">Free, for Windows 10 or 11.`;

/** From 0.1.98 on, the bot remembers who supported Pantheon when a version came out; public/supporters.js fills in the names. */
const thanked = (version) => version.localeCompare('0.1.97', 'en', { numeric: true }) > 0;

export function newsPages() {
  const list = releases(), out = {};
  out['news.html'] = page({
    at: 'news', title: 'Pantheon news: updates and short clips', heading: 'News', line: 'Every update to Pantheon, and short clips of what it can do.',
    about: 'What is new in Pantheon, the free Warframe companion for Windows: a post for each update, and short clips that show one thing it can do.',
    main: `<h2>Updates</h2>
<ul class="posts">
${list.map((r) => `<li><a href="/news/${r.version}">Pantheon ${r.version}: ${esc(r.title)}</a>${day(r.date)}<p>${esc(r.line)}</p></li>`).join('\n')}
</ul>
<p>Older versions are <a href="${NOTES}">listed on GitHub</a>. Already have Pantheon? Open <b>Settings</b>, then <b>Update</b>.</p>
${clips().map((c) => `<h2 id="${c.id}">${esc(c.title)}</h2>
${day(c.date)}
${words(c.text)}
<figure class="shot"><video src="/art/${c.clip}.mp4" poster="/art/${c.clip}-still.webp" controls muted loop playsinline preload="none" width="1920" height="1080" aria-label="${esc(c.shows)}"></video><figcaption>${esc(c.caption)}</figcaption></figure>
${toHtml(c.after)}`).join('\n')}
${get} New versions are announced on <a href="/discord">Discord</a> too.</p>`
  });
  list.forEach((r, i) => {
    const near = [list[i - 1] && `Next: <a href="/news/${list[i - 1].version}">${list[i - 1].version}</a>`, list[i + 1] && `Before: <a href="/news/${list[i + 1].version}">${list[i + 1].version}</a>`, '<a href="/news">All news</a>'].filter(Boolean).join(' · ');
    out[`news/${r.version}.html`] = page({
      at: `news/${r.version}`, title: `Pantheon ${r.version}: ${r.title}`, about: `What is new in Pantheon ${r.version}, the free Warframe companion for Windows. ${r.line}`, heading: r.title, line: `Pantheon ${r.version}. ${r.line}`,
      ...(thanked(r.version) && { script: '\n<script src="/supporters.js" defer></script>' }),
      main: `${day(r.date)}
${words(r.text)}${thanked(r.version) ? `\n<section data-thanks="${r.version}" hidden><h2>They keep the fire lit</h2><p></p></section>` : ''}
<p><a href="${NOTES}/tag/v${r.version}">Every change, one by one</a></p>
${get} Already have Pantheon? Open <b>Settings</b>, then <b>Update</b>.</p>
<p>${near}</p>`
    });
  });
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  rmSync(new URL('news/', to), { recursive: true, force: true });   // a post that was taken away must not stay
  mkdirSync(new URL('news/', to));
  for (const [name, html] of Object.entries(newsPages())) writeFileSync(new URL(name, to), html);
}
