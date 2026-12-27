// Draws the pictures that Discord, Reddit and others show under a link to a page: public/art/cards/<page>.jpg, 1200 x 630,
// with the page's own heading, its line and its figure, so the picture never says something else than the page. It also
// draws the two small icons that browsers and phones ask for. It reads and writes files here and goes nowhere online.
//
// Run it by hand when a heading or a figure changes, and commit what it draws: node site/tools/make-cards.mjs
// It needs Playwright with Chromium (npm install --global playwright). That is no dependency of this repository, since neither the tests
// nor the deploy draw anything. The front page, /download, /help, /discord and the forms keep the general picture, art/card.jpg.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const root = new URL('../public/', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');
const inline = (name) => `data:image/svg+xml;base64,${Buffer.from(read(name)).toString('base64')}`;
const { chromium } = createRequire(`${execFileSync('npm', ['root', '--global'], { encoding: 'utf8' }).trim()}/`)('playwright');

const card = (figure, heading, line) => `<!DOCTYPE html><style>
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;padding:0 84px;display:flex;flex-direction:column;justify-content:center;background:linear-gradient(#141c3c,#0b1022);color:#f3ede0;font:34px/1.4 "Segoe UI",Inter,system-ui,sans-serif}
body::after{content:"";position:absolute;inset:auto 0 0;height:14px;background:#c9a24a}
main{display:flex;align-items:center;gap:56px}
.seal{flex:none;width:236px;height:236px;padding:44px;border:2px solid #2b3761;border-radius:50%;background:#1f2a4a}
h1{font:700 66px/1.12 "Palatino Linotype",Palatino,"TeX Gyre Pagella","P052",Georgia,serif;text-wrap:balance}
p{margin-top:20px;color:#a9b2cc}
footer{position:absolute;left:84px;bottom:52px;display:flex;align-items:center;gap:16px;font-size:28px;color:#c9a24a}
footer img{width:40px}
main{margin-bottom:56px}
</style><main><img class="seal" src="${inline(figure)}"><div><h1>${heading}</h1><p>${line}</p></div></main>
<footer><img src="${inline('art/temple.svg')}">Pantheon, a free Warframe companion for Windows</footer>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
mkdirSync(new URL('art/cards/', root), { recursive: true });
for (const name of readdirSync(root).filter((f) => f.endsWith('.html'))) {
  const html = read(name), at = /art\/cards\/([\w-]+\.jpg)"/.exec(html);
  if (!at) continue;
  const [, figure, heading, line] = /<img class="seal" src="\/([^"]+)"[^>]*>\s*<div><h1>(.*?)<\/h1><p class="line">(.*?)<\/p>/s.exec(html);
  await page.setContent(card(figure, heading, line));
  writeFileSync(new URL(`art/cards/${at[1]}`, root), await page.screenshot({ type: 'jpeg', quality: 84 }));
}

// The icons: the temple on the site's own blue. favicon.ico is a PNG in the small wrapper that format has.
const icon = async (size, pad) => {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0;padding:${pad}px;box-sizing:border-box;height:${size}px;background:#0b1022}img{display:block;width:100%}</style><img src="${inline('art/temple.svg')}">`);
  return page.screenshot({ type: 'png' });
};
writeFileSync(new URL('apple-touch-icon.png', root), await icon(180, 22));
const small = await icon(48, 3), head = Buffer.alloc(22);
head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head[6] = 48; head[7] = 48; head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12); head.writeUInt32LE(small.length, 14); head.writeUInt32LE(22, 18);
writeFileSync(new URL('favicon.ico', root), Buffer.concat([head, small]));
await browser.close();
