// The transparency log: hashes only, a chain anyone can check, heads signed with the log key.
import { describe, expect, it } from 'vitest';
import { edVerify } from '../src/crypto';
import { entryHash, headBytes } from '../src/klog';
import { scheduled } from '../src/cron';
import { call, E, j, ready, signCard, T0 } from './helpers';

type Entry = { n: number, prev: string, kind: string, entry: string, rt: number, hash: string };

describe('the transparency log', () => {
  it('logs cards, device lists and names as hashes, in a chain; heads are signed and extend', async () => {
    const a = await ready('Kai Secretname');
    await call('POST', '/v1/name', { as: a, token: null, body: { list: true } });
    const { entries } = await j<{ entries: Entry[] }>(await call('GET', '/v1/log?after=0'));
    expect(entries.length).toBeGreaterThanOrEqual(3);
    const all = JSON.stringify(entries);
    expect(all).not.toContain('Secretname');
    expect(all.toLowerCase()).not.toContain('kaisecretname');
    expect(all).not.toContain(a.fp);
    // The chain checks from the first entry.
    let prev = '0'.repeat(64);
    for (const e of entries) {
      expect(e.prev).toBe(prev);
      expect(await entryHash(e.n, e.prev, e.kind, e.entry, e.rt)).toBe(e.hash);
      prev = e.hash;
    }
    await scheduled(E, T0 + 1, '*/10 * * * *');
    const info = await j<{ logKey: string, logHead: { n: number, hash: string, sig: string, rt: number } }>(await call('GET', '/v1/info'));
    const h1 = info.logHead;
    expect(h1.n).toBe(entries[entries.length - 1].n);
    expect(await edVerify(info.logKey, headBytes(h1.n, h1.hash, h1.rt), h1.sig)).toBe(true);
    // Nothing new: no new head. A change: a new head that extends the old one.
    expect(await (await import('../src/klog')).signHead(E, T0 + 2)).toBeNull();
    const c2 = await signCard({ ...a, name: 'Kai Other' }, a.dl, a.devs[0], 2);
    await call('POST', '/v1/card', { as: a, token: null, body: { card: c2 } });
    await scheduled(E, T0 + 600_000, '*/10 * * * *');
    const h2 = (await j<{ head: { n: number, hash: string } }>(await call('GET', '/v1/log/head'))).head;
    expect(h2.n).toBeGreaterThan(h1.n);
    const more = await j<{ entries: Entry[] }>(await call('GET', '/v1/log?after=' + h1.n));
    expect(more.entries[0].prev).toBe(h1.hash);
    const me = await E.DB.prepare('SELECT log_n FROM keys WHERE fp = ?').bind(a.fp).first<{ log_n: number }>();
    expect(me!.log_n).toBe(h2.n);
  });
});
