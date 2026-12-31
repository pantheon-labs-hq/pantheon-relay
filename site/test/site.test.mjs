// Checks the website's files: that each page shows its own form, and that nothing on a page is refused by the page's own
// security header or missing from the folder. Nothing goes online.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

import clipsWorker, { part } from '../src/index.mjs';
import { newsPages, releases } from '../tools/make-news.mjs';
import { helpPage, toHtml } from '../tools/make-help.mjs';

const root = new URL('../public/', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');
const pages = readdirSync(root, { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.html'));

for (const [page, form] of [['report.html', '7XZ7y6'], ['idea.html', 'Qo0NGl']]) {
  test(`${page} shows its own form, and links to the same one`, () => {
    const ids = [...read(page).matchAll(/https:\/\/tally\.so\/(?:embed|r)\/(\w+)/g)].map((m) => m[1]);
    assert.deepEqual(ids, [form, form]);
  });
}

test('every file and page a page names is there', () => {
  for (const page of pages) {
    for (const [, path] of read(page).matchAll(/(?:src|href|srcset)="\/([^"#]*)(?:#[^"]*)?"/g)) {
      assert.ok(path === '' || existsSync(new URL(path, root)) || existsSync(new URL(`${path}.html`, root)), `${page}: /${path}`);
    }
  }
});

test('the help page holds the answers in the website\'s own words', () => {
  const html = helpPage();   // throws when an answer changed and its website words no longer fit
  assert.equal(read('help.html'), html, 'help.html is old: npm run build:site');
  assert.ok(html.match(/<details /g).length > 70);
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'an id is used twice');
  for (const page of pages) for (const [, id] of read(page).matchAll(/href="(?:\/help)?#([\w-]+)"/g)) assert.ok(id === 'main' || ids.includes(id), `${page}: /help#${id}`);
  assert.equal(toHtml('A **b <c>**\n- [x](https://a.b/?c&d)'), '<p>A <b>b &lt;c&gt;</b></p><ul><li><a href="https://a.b/?c&amp;d">x</a></li></ul>');
  assert.throws(() => toHtml('[x](javascript:1)'));
});

test('the news pages are the ones the texts make, and each update has its own', () => {
  const made = newsPages();
  for (const [name, html] of Object.entries(made)) assert.equal(read(name), html, `${name} is old: npm run build:site`);
  assert.deepEqual(pages.filter((p) => p.startsWith('news')).sort(), Object.keys(made).sort());
  const versions = releases().map((r) => r.version);
  assert.deepEqual(versions, [...versions].sort((a, b) => b.localeCompare(a, 'en', { numeric: true })));
  for (const v of versions) assert.ok(made['news.html'].includes(`href="/news/${v}"`), v);
});

test('a clip can be asked for in parts, as Discord and Safari do', async () => {
  assert.deepEqual([part('bytes=0-1', 10), part('bytes=4-', 10), part('bytes=-3', 10), part('bytes=8-99', 10)], [[0, 1], [4, 9], [7, 9], [8, 9]]);
  assert.deepEqual([part('bytes=10-', 10), part('bytes=-0', 10)], [null, null]);
  for (const odd of [undefined, '', 'bytes=-', 'bytes=5-2', 'bytes=0-1,4-5', 'lines=1-2']) assert.equal(part(odd, 10), undefined, odd);
  const env = { ASSETS: { fetch: async (r) => { assert.equal(r.headers.get('Range'), null); return new Response('0123456789', { headers: { 'Content-Type': 'video/mp4', ETag: '"a"' } }); } } };
  const ask = (headers) => clipsWorker.fetch(new Request('https://x/art/map.mp4', { headers }), env);
  const some = await ask({ Range: 'bytes=2-4' });
  assert.deepEqual([some.status, some.headers.get('Content-Range'), some.headers.get('Content-Type'), await some.text()], [206, 'bytes 2-4/10', 'video/mp4', '234']);
  const all = await ask({});
  assert.deepEqual([all.status, all.headers.get('Accept-Ranges'), await all.text()], [200, 'bytes', '0123456789']);
  assert.equal((await ask({ Range: 'bytes=2-4', 'If-Range': '"old"' })).status, 200);
  assert.equal((await ask({ Range: 'bytes=99-' })).status, 416);
});

test('every page has the same bar, and the download leads to the newest release', () => {
  const bar = (page) => /<nav.*<\/nav>/.exec(read(page))[0].replace(' aria-current="page"', '');
  for (const page of pages) assert.equal(bar(page), bar('index.html'), page);
  assert.match(read('download.html'), /data-newest href="https:\/\/github\.com\/pantheon-labs-hq\/pantheon\/releases\/latest"/);
});

test('scripts and frames come only from this site, Tally and Discord', () => {
  const policy = /Content-Security-Policy: (.*)/.exec(read('_headers'))[1];
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /script-src 'self' https:\/\/tally\.so;/);
  assert.match(policy, /connect-src https:\/\/api\.github\.com https:\/\/bot\.pantheon-labs-hq\.com;/);   // the Download button, download.js; the supporters, supporters.js
  assert.match(policy, /frame-src https:\/\/tally\.so https:\/\/discord\.com https:\/\/ko-fi\.com;/);
  assert.match(policy, /frame-ancestors 'none'/);
  for (const page of pages) assert.doesNotMatch(read(page), /<script(?! src="\/| type="application\/ld\+json">)|\son\w+=/, `${page} has a script the policy refuses`);
});

test('search engines are told of every page, by the address it has', () => {
  const listed = [...read('sitemap.xml').matchAll(/<loc>https:\/\/www\.pantheon-labs-hq\.com\/([^<]*)<\/loc>/g)].map((m) => `${m[1] || 'index'}.html`);
  assert.deepEqual(listed.sort(), pages.filter((p) => p !== '404.html').sort());
  for (const page of pages) for (const [, at] of read(page).matchAll(/(?:rel="canonical" href|property="og:url" content)="https:\/\/www\.pantheon-labs-hq\.com\/([^"]*)"/g)) assert.equal(`${at || 'index'}.html`, page);
});

test('a search result and a shared link have something of the page\'s own to show', () => {
  const seen = new Map();
  for (const page of pages.filter((p) => p !== '404.html')) {
    const html = read(page), one = (rx) => rx.exec(html)?.[1] ?? '';
    const title = one(/<title>(.*?)<\/title>/), about = one(/name="description" content="([^"]*)"/), picture = one(/property="og:image" content="https:\/\/www\.pantheon-labs-hq\.com\/([^"]*)"/);
    assert.ok(title && title.length <= 70, `${page}: title "${title}"`);
    assert.ok(about.length > 40 && about.length <= 165, `${page}: description of ${about.length} letters`);
    for (const words of [title, about]) { assert.ok(!seen.has(words), `${page} and ${seen.get(words)} say the same`); seen.set(words, page); }
    assert.ok(picture && existsSync(new URL(picture, root)), `${page}: its preview picture is missing`);
  }
  for (const [, data] of read('index.html').matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)) JSON.parse(data);
});
