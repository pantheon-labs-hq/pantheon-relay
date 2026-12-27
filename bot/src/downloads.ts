// How often Pantheon is downloaded, and how often a copy updates itself. Both come from the totals GitHub keeps for each file
// of a public release, so Pantheon sends nothing for this and nobody is counted by name.
// The two are told apart by a second file: when Pantheon updates itself it fetches the zip and the small file that proves it
// (.sha256.txt, or .signed.txt once releases are signed; Install-PantheonAppUpdate in the app). The website's button and most
// people fetch the zip alone. Somebody who fetches both by hand looks like an update, and a retry counts twice.
import { DAY, type Env } from './env';
import { spend } from './discord';
import { getState, setState } from './state';

/** Releases in one answer, and answers in one run: all of them at once would be large, and the free plan gives the bot little time. */
export const PAGE = 30, PAGES = 6;
interface Release { tag_name: string; published_at: string | null; assets: { name: string, download_count: number }[] }
interface Row { tag: string; at: number; zips: number; checks: number }

function rowOf(r: Release): Row | undefined {
  if (!r.published_at || !/^v?\d+(\.\d+)*$/.test(r.tag_name)) return undefined;
  const sum = (end: RegExp) => r.assets.reduce((n, a) => (end.test(a.name) ? n + a.download_count : n), 0);
  return { tag: r.tag_name, at: Date.parse(r.published_at), zips: sum(/\.zip$/), checks: sum(/\.zip\.(sha256|signed)\.txt$/) };
}

/**
 * Reads the releases from the newest to the oldest, and writes what was added under today. GitHub often says no (its hourly
 * limit is shared with other users of Cloudflare), so when it answers the bot reads on, and otherwise starts there next time.
 * GitHub's totals have no dates: until every page was read once ("downloads_from"), they are only written down.
 */
export async function readDownloads(env: Env, now: number): Promise<void> {
  for (let i = 0; i < PAGES; i++) if (!(await readPage(env, now))) return;
}
/** Whether there is another page to read now. */
async function readPage(env: Env, now: number): Promise<boolean> {
  const page = Number((await getState(env, 'downloads_page')) ?? 1);
  spend(env);
  const r = await fetch(`https://api.github.com/repos/${env.RELEASES_REPO}/releases?per_page=${PAGE}&page=${page}`,
    { headers: { 'User-Agent': 'pantheon-bot', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
  // Nothing is lost by a no: the next answer holds the full totals. The dashboard says when the last one is old.
  if (!r.ok) { console.error('downloads: GitHub answered', r.status); await r.body?.cancel(); return false; }
  const list = await r.json<Release[]>(), rows = list.map(rowOf).filter((x) => x !== undefined);
  const from = await getState(env, 'downloads_from'), day = Math.floor(now / DAY);
  const had = new Map((await env.DB.prepare('SELECT * FROM releases').all<Row>()).results.map((x) => [x.tag, x]));
  const todo: D1PreparedStatement[] = [];
  for (const x of rows) {
    const old = had.get(x.tag);
    if (old && old.zips === x.zips && old.checks === x.checks) continue;
    todo.push(env.DB.prepare('INSERT OR REPLACE INTO releases (tag, at, zips, checks) VALUES (?, ?, ?, ?)').bind(x.tag, x.at, x.zips, x.checks));
    if (!from) continue;
    // A total can also fall, when a file is replaced. That is no download.
    for (const [k, n] of [['zip', x.zips - (old?.zips ?? 0)], ['check', x.checks - (old?.checks ?? 0)]] as const) {
      if (n > 0) todo.push(env.DB.prepare('INSERT INTO counts (day, k, n) VALUES (?, ?, ?) ON CONFLICT (day, k) DO UPDATE SET n = n + excluded.n').bind(day, `dl:${k}:${x.tag}`, n));
    }
  }
  if (todo.length) await env.DB.batch(todo);   // all or nothing: a total without its count would lose downloads
  const last = list.length < PAGE;
  if (last && !from) await setState(env, 'downloads_from', String(now));
  await setState(env, 'downloads_page', String(last ? 1 : page + 1));
  await setState(env, 'downloads_read', String(now));
  return !last;
}

/** For the dashboard. Updates are never more than the downloads they are part of, so the two always add up. */
const split = (zips: number, checks: number) => { const updates = Math.min(zips, checks); return { updates, fresh: zips - updates }; };
export async function downloads(env: Env, first: number): Promise<object> {
  const [releases, counts, from, read] = await Promise.all([
    env.DB.prepare('SELECT * FROM releases ORDER BY at DESC').all<Row>(),
    env.DB.prepare("SELECT day, k, n FROM counts WHERE day >= ? AND k LIKE 'dl:%' ORDER BY day").bind(first).all<{ day: number, k: string, n: number }>(),
    getState(env, 'downloads_from'), getState(env, 'downloads_read')
  ]);
  const days = new Map<string, { day: number, tag: string, zip: number, check: number }>();
  for (const c of counts.results) {
    const [, kind, tag] = c.k.split(':'), id = `${c.day} ${tag}`, d = days.get(id) ?? { day: c.day, tag, zip: 0, check: 0 };
    d[kind as 'zip' | 'check'] = c.n; days.set(id, d);
  }
  return {
    from: from && Number(from), read: read && Number(read),
    releases: releases.results.map((r) => ({ tag: r.tag, at: r.at, ...split(r.zips, r.checks) })),
    days: [...days.values()].map((d) => ({ day: d.day, tag: d.tag, ...split(d.zip, d.check) }))
  };
}
