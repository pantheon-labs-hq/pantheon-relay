// Checks the website's files: that each page shows its own form, and that nothing on a page is refused by the page's own
// security header or missing from the folder. Nothing goes online.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const root = new URL('../public/', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');
const pages = readdirSync(root).filter((f) => f.endsWith('.html'));

for (const [page, form] of [['report.html', '7XZ7y6'], ['idea.html', 'Qo0NGl']]) {
  test(`${page} shows its own form, and links to the same one`, () => {
    const ids = [...read(page).matchAll(/https:\/\/tally\.so\/(?:embed|r)\/(\w+)/g)].map((m) => m[1]);
    assert.deepEqual(ids, [form, form]);
  });
}

test('every file and page a page names is there', () => {
  for (const page of pages) {
    for (const [, path] of read(page).matchAll(/(?:src|href)="\/([^"]*)"/g)) {
      assert.ok(path === '' || existsSync(new URL(path, root)) || existsSync(new URL(`${path}.html`, root)), `${page}: /${path}`);
    }
  }
});

test('scripts and frames come only from this site and Tally', () => {
  const policy = /Content-Security-Policy: (.*)/.exec(read('_headers'))[1];
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /script-src 'self' https:\/\/tally\.so;/);
  assert.match(policy, /frame-src https:\/\/tally\.so;/);
  assert.match(policy, /frame-ancestors 'none'/);
  for (const page of pages) assert.doesNotMatch(read(page), /<script(?! src="\/)|\son\w+=/, `${page} has a script the policy refuses`);
});
