// Downloads and updates, from GitHub's totals. GitHub is played here.
import { applyD1Migrations } from 'cloudflare:test';
import { env as raw } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Env } from '../src/env';
import { downloads, PAGE, readDownloads } from '../src/downloads';

const env = raw as unknown as Env & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const DAY = 864e5, DAY1 = 20_000 * DAY + 5000, today = (now: number) => Math.floor(now / DAY);
let github: { tag: string, zips: number, checks: number, signed?: number }[], ok: boolean, most: number, asked: string[];
const release = (r: (typeof github)[number]) => ({ tag_name: r.tag, published_at: '2026-12-01T00:00:00Z', assets: [
  { name: `Pantheon-${r.tag.slice(1)}.zip`, download_count: r.zips }, { name: `Pantheon-${r.tag.slice(1)}.zip.sha256.txt`, download_count: r.checks },
  ...(r.signed ? [{ name: `Pantheon-${r.tag.slice(1)}.zip.signed.txt`, download_count: r.signed }] : []), { name: 'notes.pdf', download_count: 99 }] });

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  for (const t of ['state', 'counts', 'releases']) await env.DB.exec(`DELETE FROM ${t}`);
  ok = true; most = 99; asked = []; github = [{ tag: 'v0.1.2', zips: 5, checks: 3 }, { tag: 'v0.1.1', zips: 9, checks: 9 }];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url); const page = Number(new URL(url).searchParams.get('page'));
    return ok && asked.length <= most ? Response.json(github.slice((page - 1) * PAGE, page * PAGE).map(release)) : new Response('limit', { status: 403 });
  });
});
afterEach(() => vi.unstubAllGlobals());
const view = async (now: number) => await downloads(env, today(now) - 6) as { from: number | null, read: number | null, releases: any[], days: any[] };

test('the first reading is only a starting point; what comes after it is counted on its day', async () => {
  await readDownloads(env, DAY1);
  let v = await view(DAY1);
  expect(v.days).toEqual([]); expect(v.from).toBe(DAY1);
  expect(v.releases.map((r) => [r.tag, r.fresh, r.updates]).sort()).toEqual([['v0.1.1', 0, 9], ['v0.1.2', 2, 3]]);

  github[0] = { tag: 'v0.1.2', zips: 9, checks: 6 };   // three updates and one new download
  await readDownloads(env, DAY1 + 6e5); await readDownloads(env, DAY1 + 12e5);   // the same totals again add nothing
  github[0].zips = 10;
  await readDownloads(env, DAY1 + DAY);
  v = await view(DAY1 + DAY);
  expect(v.days).toEqual([{ day: 20_000, tag: 'v0.1.2', fresh: 1, updates: 3 }, { day: 20_001, tag: 'v0.1.2', fresh: 1, updates: 0 }]);
});

test('a new version counts from its first download, and a signature counts like a checksum', async () => {
  await readDownloads(env, DAY1);
  github.unshift({ tag: 'v0.1.3', zips: 7, checks: 2, signed: 4 });
  await readDownloads(env, DAY1 + 6e5);
  expect((await view(DAY1)).days).toEqual([{ day: 20_000, tag: 'v0.1.3', fresh: 1, updates: 6 }]);
});

test('an update read halfway is still one update', async () => {
  await readDownloads(env, DAY1);
  github[0].checks++; await readDownloads(env, DAY1 + 6e5);   // the check file comes first, then the zip
  github[0].zips++; await readDownloads(env, DAY1 + 12e5);
  expect((await view(DAY1)).days).toEqual([{ day: 20_000, tag: 'v0.1.2', fresh: 0, updates: 1 }]);
});

test('many releases are read page by page, and days begin after the last page', async () => {
  github = Array.from({ length: PAGE + 5 }, (_, i) => ({ tag: `v0.1.${99 - i}`, zips: 2, checks: 1 }));
  most = 1; await readDownloads(env, DAY1);   // GitHub says no after the first page
  expect((await view(DAY1)).from).toBeNull();
  most = 99; await readDownloads(env, DAY1 + 6e5); await readDownloads(env, DAY1 + 12e5);
  expect(asked.map((u) => new URL(u).searchParams.get('page'))).toEqual(['1', '2', '2', '1', '2']);   // on from where it stopped
  const v = await view(DAY1); expect(v.releases).toHaveLength(PAGE + 5); expect(v.days).toEqual([]);
});

test("GitHub's no loses nothing, a falling total is no download, and an odd name is left out", async () => {
  await readDownloads(env, DAY1);
  ok = false; github[0].zips += 2; await readDownloads(env, DAY1 + 6e5);
  expect((await view(DAY1)).read).toBe(DAY1);
  ok = true; github[1].zips = 1; github.push({ tag: 'v1:x', zips: 5, checks: 0 }); await readDownloads(env, DAY1 + 12e5);
  const v = await view(DAY1);
  expect(v.days).toEqual([{ day: 20_000, tag: 'v0.1.2', fresh: 2, updates: 0 }]); expect(v.releases).toHaveLength(2);
});
