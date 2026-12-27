// The push mailbox: a Durable Object holding players' hibernating WebSockets (one per device) and the version
// tags that make polling cheap (a 304 reads no D1 rows).
//
// Changed from the design (20-relay.md says one object per player): players are spread over HUB_SHARDS objects
// by their fingerprint. Telling 20 friends "something new" then costs one Durable Object request per shard
// instead of one per friend, which keeps presence inside the free plan's 100,000 requests a day. With one shard
// (the start), every note is one request. Raise HUB_SHARDS when one object gets busy; nothing else changes.
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';

export interface Note { t: 'mail' | 'feed' | 'notice', from?: string }

/** scopes: the parts that changed, of those this player may read. own: the player's own feed, for their browsers only. */
export interface Item { fp: string, note: Note, scopes?: string[], own?: boolean }

/** Version tags held in memory; the others are read from storage when asked for. */
const TAGS_KEPT = 20_000;

export class Hub extends DurableObject<Env> {
  private vers = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS ver (k TEXT PRIMARY KEY, n INTEGER NOT NULL)');
    // Pings are answered without waking the object (no charge while idle).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  private get(k: string): number {
    const hit = this.vers.get(k);
    if (hit !== undefined) return hit;
    const row = this.ctx.storage.sql.exec<{ n: number }>('SELECT n FROM ver WHERE k = ?', k).toArray()[0];
    if (!row) return 0;   // not remembered: only tags that exist take memory
    this.keep(k, row.n);
    return row.n;
  }
  private keep(k: string, n: number) {
    this.vers.set(k, n);
    for (const oldest of this.vers.keys()) { if (this.vers.size <= TAGS_KEPT) break; this.vers.delete(oldest); }
  }
  // (Security review, 2026-12-25) Each change gives a new random tag, not the next number: a count told anyone who asked
  // how often a player had published or got mail. 0 stays "nothing yet". Readers only compare tags.
  private bump(k: string): number {
    const old = this.get(k), r = new Uint32Array(2);
    let n = 0;
    while (!n || n === old) { crypto.getRandomValues(r); n = (r[0] & 0x1fffff) * 0x100000000 + r[1]; }
    this.ctx.storage.sql.exec('INSERT INTO ver (k, n) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET n = excluded.n', k, n);
    this.keep(k, n);
    return n;
  }

  // The version tag of a mailbox ("m:<fp>") or a feed ("f:<owner fp>").
  async version(k: string): Promise<number> { return this.get(k); }
  async versions(ks: string[]): Promise<number[]> { return ks.map(k => this.get(k)); }
  async bumpVersion(k: string): Promise<number> { return this.bump(k); }

  // A forgotten identity's tags go too (the next change makes a new random one).
  async dropVersions(ks: string[]): Promise<void> {
    for (const k of ks) { this.ctx.storage.sql.exec('DELETE FROM ver WHERE k = ?', k); this.vers.delete(k); }
  }

  // "Something new" for each player: bumps their mailbox version (for mail and notices) and tells their sockets.
  // No content ever goes out: only which kind, and for feeds whose.
  async notify(items: Item[]): Promise<number> {
    let sent = 0;
    for (const { fp, note, scopes, own } of items) {
      if (note.t === 'feed' && note.from && scopes) await this.tellPages(fp, note.from, scopes);
      if (own) continue;
      if (note.t !== 'feed') this.bump('m:' + fp);
      const msg = JSON.stringify(note);
      for (const ws of this.ctx.getWebSockets('p:' + fp)) {
        try { ws.send(msg); sent++; } catch { /* a closing socket */ }
      }
    }
    return sent;
  }
  // A browser on the posts page hears only of the parts it may be given: whose, and that there is something new.
  private async tellPages(fp: string, from: string, scopes: string[]): Promise<void> {
    if (!this.ctx.getWebSockets('w:' + fp).length) return;
    const rows = (await this.env.DB.prepare('SELECT id, parts FROM browsers WHERE fp = ? AND parts IS NOT NULL').bind(fp).all<{ id: string, parts: string }>()).results;
    for (const b of rows) {
      const may = (JSON.parse(b.parts) as Record<string, string[]>)[from] || [];
      if (scopes.some(s => may.includes(s))) for (const ws of this.ctx.getWebSockets('b:' + b.id)) { try { ws.send(JSON.stringify({ t: 'feed', from })); } catch { /* a closing socket */ } }
    }
  }
  async online(fp: string): Promise<number> { return this.ctx.getWebSockets('p:' + fp).length; }
  // The posts page (src/posts): one browser, by its id.
  async tellBrowsers(ids: string[], note: { t: 'box' }): Promise<void> {
    for (const id of ids) for (const ws of this.ctx.getWebSockets('b:' + id)) { try { ws.send(JSON.stringify(note)); } catch { /* a closing socket */ } }
  }
  // Every open posts page: there is a new public post, or some are gone. Never what it says or who wrote it.
  async tellAllPages(note: { t: 'public', gone?: string[] }): Promise<void> {
    const msg = JSON.stringify(note);
    for (const ws of this.ctx.getWebSockets('page')) { try { ws.send(msg); } catch { /* a closing socket */ } }
  }
  async closeBrowsers(ids: string[]): Promise<void> {
    for (const id of ids) for (const ws of this.ctx.getWebSockets('b:' + id)) { try { ws.close(4001, 'signed out'); } catch { /* already closed */ } }
  }
  // Closes a player's sockets (sign out everywhere, a removed device, forget, a ban).
  async closeSockets(fp: string, dev?: string): Promise<void> {
    for (const ws of this.ctx.getWebSockets(dev ? 'd:' + fp + ':' + dev : 'p:' + fp)) {
      try { ws.close(4001, 'signed out'); } catch { /* already closed */ }
    }
  }

  // The socket itself: the Worker has checked the session and passes who it is in headers.
  async fetch(req: Request): Promise<Response> {
    const fp = req.headers.get('x-pnth-fp') || '', dev = req.headers.get('x-pnth-dev') || '';
    const browser = req.headers.get('x-pnth-browser') || '';
    if (req.headers.get('upgrade') !== 'websocket' || !fp || (!dev && !browser)) return new Response('expected a WebSocket', { status: 426 });
    if (browser) {
      // One for each browser: the tab opened last is the live one.
      for (const old of this.ctx.getWebSockets('b:' + browser)) { try { old.close(4000, 'opened in another tab'); } catch { /* */ } }
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], ['page', 'w:' + fp, 'b:' + browser]);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    // One socket per device: an older one for the same device is closed.
    for (const old of this.ctx.getWebSockets('d:' + fp + ':' + dev)) { try { old.close(4000, 'replaced by a newer connection'); } catch { /* */ } }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], ['p:' + fp, 'd:' + fp + ':' + dev]);
    pair[1].send(JSON.stringify({ t: 'hello', mail: this.get('m:' + fp) }));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer): Promise<void> {
    // Players send nothing but pings (answered automatically). Anything else is ignored.
    if (typeof msg === 'string' && msg.length > 64) ws.close(1009, 'too large');
  }
  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try { ws.close(code === 1005 ? 1000 : code, 'closing'); } catch { /* */ }
  }
}

export function hubFor(env: Env, fp: string): DurableObjectStub<Hub> {
  const shards = Math.max(1, Math.min(64, Number(env.HUB_SHARDS) || 1));
  const shard = parseInt(fp.slice(0, 4), 16) % shards;
  return env.HUB.get(env.HUB.idFromName('hub-' + shard));
}
export async function everyPage(env: Env, note: { t: 'public', gone?: string[] }): Promise<void> {
  const shards = Math.max(1, Math.min(64, Number(env.HUB_SHARDS) || 1));
  await Promise.all(Array.from({ length: shards }, (_, i) => env.HUB.get(env.HUB.idFromName('hub-' + i)).tellAllPages(note)));
}
// Many version tags in one request per shard (POST /v1/feeds).
export async function versionsOf(env: Env, keys: { fp: string, k: string }[]): Promise<Map<string, number>> {
  const shards = Math.max(1, Math.min(64, Number(env.HUB_SHARDS) || 1)), by = new Map<number, { fp: string, k: string }[]>();
  for (const it of keys) {
    const s = parseInt(it.fp.slice(0, 4), 16) % shards;
    if (!by.has(s)) by.set(s, []);
    by.get(s)!.push(it);
  }
  const out = new Map<string, number>();
  await Promise.all([...by.values()].map(async g => {
    const ns = await hubFor(env, g[0].fp).versions(g.map(x => x.k));
    g.forEach((x, i) => out.set(x.k, ns[i]));
  }));
  return out;
}
// Notes grouped by shard: one request per shard involved.
export async function notifyAll(env: Env, items: Item[]): Promise<void> {
  const by = new Map<string, { stub: DurableObjectStub<Hub>, items: Item[] }>();
  const shards = Math.max(1, Math.min(64, Number(env.HUB_SHARDS) || 1));
  for (const it of items) {
    const s = String(parseInt(it.fp.slice(0, 4), 16) % shards);
    if (!by.has(s)) by.set(s, { stub: hubFor(env, it.fp), items: [] });
    by.get(s)!.items.push(it);
  }
  await Promise.all([...by.values()].map(g => g.stub.notify(g.items)));
}
