// A made-up Discord server that remembers: members, roles, channels, messages, bans, timeouts, voice rooms and word
// filters. The bot runs against it for whole days (test/days.test.ts), on a clock the tests move. It holds the bot to
// Discord's own limits (lengths, 50 channels in a group, one pinned forum post), and to the 50 outside requests that
// Cloudflare's free plan allows in one run. Nobody in it is real, and nothing goes online.
import { applyD1Migrations, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env as raw } from 'cloudflare:workers';
import { expect, vi } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/env';
import { reopen } from '../src/limits';
import { COPIED, LEFT_OUT } from '../src/backup';

export const env = raw as unknown as Env & { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1], TEST_SIGN_KEY: string };
export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** Cloudflare's free plan, developers.cloudflare.com/workers/platform/limits: outside requests in one run. */
export const OUTSIDE_MOST = 50;

export interface Person { id: string; username: string; roles: string[]; permissions: string; until: string | null; dms: boolean; here: boolean }
export interface Post { id: string; author: string; content: string; embeds: any[]; components: any[]; files: { name: string, text: string }[]; at: number; flags: number }
export interface Room { id: string; name: string; type: number; parent_id: string | null; permission_overwrites: any[]; messages: Map<string, Post>; owner_id?: string; applied_tags: string[]; available_tags: { id: string, name: string }[]; archived: boolean; locked: boolean; flags: number }
export interface Call { method: string; path: string; body: any; reason: string }
/** What goes wrong with a request: a status, nothing done and no answer (dead), or done but the answer never came (lost). */
export type Fault = number | 'dead' | 'lost' | undefined;

const VIEW = 1n << 10n, SEND = 1n << 11n;
const EVERYONE = String((1n << 38n) | 0x1CC00n), ALL = String((1n << 60n) - 1n);
const TIMED_OUT = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');

export class World {
  now = Date.parse('2027-03-01T08:00:00Z');   // a Monday
  people = new Map<string, Person>();
  rooms = new Map<string, Room>();
  bans = new Map<string, string>();
  rules = new Map<string, any>();
  voice = new Map<string, string>();
  dms = new Map<string, string[]>();          // what the bot wrote to someone directly
  answers = new Map<string, string>();        // by the interaction's token
  calls: Call[] = [];
  /** Decides for each request whether it goes wrong. */
  fault: (c: Call) => Fault = () => undefined;
  incidents: Record<string, string | null> = {};
  emojis = [{ id: '71', name: 'owl' }];
  release = 'v0.1.9'; relayOk = true; strangers = 0; made: string[] = []; notice = 15;
  /** The server's roles. A bot can only move those below its own. */
  ladder: { id: string, name: string, position: number, permissions: string, tags?: { bot_id: string } }[] = [{ id: '1', name: '@everyone', position: 0, permissions: EVERYONE }, ...[['13', 'Admin', 9], ['12', 'Moderator', 4], ['11', 'Helper', 3], ['10', 'News', 1]].map(([id, name, position]) => ({ id: id as string, name: name as string, position: position as number, permissions: '0' })), { id: '900r', name: 'Pantheon', position: 5, permissions: '268435456', tags: { bot_id: '900' } }];
  /** Outside requests of the run that is going on, and the most in any run so far. */
  outside = 0; most = 0;
  private last = 0n;
  private tokens = new Map<string, { room: string, message: string } | null>();

  /** Discord's ids hold the time, and grow. */
  id = (): string => { const at = BigInt(this.now - 1420070400000) << 22n; this.last = at > this.last ? at : this.last + 1n; return String(this.last); };
  private marks = new Map<string, string>();   // messages by their nonce

  constructor() {
    const add = (username: string, id: string, roles: string[] = [], permissions = '0') => this.people.set(id, { id, username, roles, permissions, until: null, dms: true, here: true });
    add('owner', '101', [], ALL); add('admin', '102', ['13']); add('mod', '103', ['12']); add('mod2', '104', ['12']); add('helper', '105', ['11']); add('helper2', '115', ['11']);
    add('Pantheon', '900', ['900r']);
    for (const n of ['ada', 'ben', 'cleo', 'dora', 'eli', 'finn', 'gus', 'hana']) add(n, String(200 + this.people.size));
    const staff = [{ id: '1', type: 0, allow: '0', deny: String(VIEW) }, ...['11', '12', '13'].map((id) => ({ id, type: 0, allow: String(VIEW), deny: '0' })), { id: '900r', type: 0, allow: String(VIEW | SEND), deny: '0' }];
    const room = (id: string, name: string, type = 0, more: Partial<Room> = {}) => this.rooms.set(id, { id, name, type, parent_id: null, permission_overwrites: [], messages: new Map(), applied_tags: [], available_tags: [], archived: false, locked: false, flags: 0, ...more });
    room('18', 'Lobby', 4); room('19', 'welcome', 0, { parent_id: '18' }); room('20', 'news', 0, { parent_id: '18' }); room('24', 'general', 0, { parent_id: '18' });
    room('23', 'help', 15, { available_tags: [{ id: '1', name: 'Planned' }, { id: '2', name: 'Released' }, { id: '3', name: 'Answered' }] });
    room('40', 'Staff', 4, { permission_overwrites: staff });
    for (const [id, name] of [['21', 'moderators'], ['22', 'mod-log'], ['42', 'training'], ['43', 'admins'], ['45', 'handbook'], ['46', 'handbook-moderators']]) room(id, name, 0, { parent_id: '40', permission_overwrites: staff });
    room('41', 'cases', 15, { parent_id: '40', permission_overwrites: staff, available_tags: [{ id: '51', name: 'Open' }, { id: '52', name: 'Closed' }] });
    room('47', 'staff voice', 2, { parent_id: '40', permission_overwrites: staff });
  }

  /** An empty database, the clock, and this server in Discord's place. */
  async start(): Promise<this> {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
    for (const t of [...Object.keys(COPIED), ...LEFT_OUT]) await env.DB.exec(`DELETE FROM ${t}`);
    await env.DB.exec("INSERT INTO goals (id, title, target, raised) VALUES (1, 'Seal', 12000, 100)");
    await env.BACKUPS!.delete((await env.BACKUPS!.list()).objects.map((o) => o.key));
    env.AI = undefined; env.PERSON_BURST = env.STAFF_BURST = env.SERVER_BURST = undefined; reopen();
    vi.useFakeTimers({ toFake: ['Date'], now: this.now });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // Real ones would pile up: the days here take seconds. What doesn't answer is decided by "fault".
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => new AbortController().signal);
    vi.stubGlobal('fetch', (url: string | URL, init: RequestInit = {}) => this.fetch(String(url), init));
    await this.ten();   // the first run sets the bot up
    await this.ten();
    return this;
  }
  stop(): void { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); }

  // ---- Looking ----
  who = (name: string): Person => { const p = [...this.people.values()].find((x) => x.username === name); if (!p) throw new Error(`nobody is called ${name}`); return p; };
  room = (id: string): Room => { const r = this.rooms.get(id); if (!r) throw new Error(`no room ${id}`); return r; };
  /** All the words of a message, for looking something up. */
  static words = (m: Post) => [m.content, ...m.embeds.map((e) => `${e.title ?? ''}\n${e.description ?? ''}\n${(e.fields ?? []).map((f: any) => `${f.name} ${f.value}`).join('\n')}`), ...m.files.map((f) => f.text)].join('\n');
  said = (room: string): string[] => [...this.room(room).messages.values()].map(World.words);
  named = (name: string): Room[] => [...this.rooms.values()].filter((r) => r.name === name);
  row = <T = any>(sql: string, ...b: unknown[]) => env.DB.prepare(sql).bind(...b).first<T>();
  rows = async <T = any>(sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).all<T>()).results;
  /** The failures the bot counted, by name. */
  failures = async () => (await this.rows<{ k: string }>("SELECT DISTINCT k FROM counts WHERE k LIKE 'error:%'")).map((r) => r.k);
  sees(who: string, room: string): boolean {
    const p = this.who(who), r = this.room(room);
    if (p.permissions === ALL) return true;
    const over = (list: any[]) => list.reduce((v: boolean | undefined, o) => (BigInt(o.deny ?? 0) & VIEW ? false : v) as boolean | undefined, undefined);
    const allow = (list: any[]) => list.some((o) => BigInt(o.allow ?? 0) & VIEW);
    const all = r.permission_overwrites, mine = all.filter((o) => p.roles.includes(o.id)), own = all.filter((o) => o.id === p.id);
    let v = over(all.filter((o) => o.id === '1')) ?? true;
    if (allow(all.filter((o) => o.id === '1'))) v = true;
    if (allow(mine)) v = true;
    return allow(own) ? true : over(own) ?? v;
  }

  // ---- Time ----
  tick(ms: number): void { this.now += ms; vi.setSystemTime(this.now); }
  private async cron(cron: string): Promise<void> {
    const ctx = createExecutionContext();
    await this.counted(async () => { await worker.scheduled({ cron, scheduledTime: this.now, noRetry() {} } as unknown as ScheduledController, env, ctx); await waitOnExecutionContext(ctx); });
  }
  minute = () => this.cron('* * * * *');
  ten = () => this.cron('*/10 * * * *');
  /** Lets time go by. Both timers run at every step. */
  async pass(ms: number, step = 10 * MIN): Promise<void> {
    for (const end = this.now + ms; this.now < end;) { this.tick(Math.min(step, end - this.now)); await this.minute(); await this.ten(); }
  }
  private async counted<T>(work: () => Promise<T>): Promise<T> {
    this.outside = 0;
    try { return await work(); } finally { this.most = Math.max(this.most, this.outside); }
  }

  // ---- People doing things ----
  join(name: string): Person { const p = { id: this.id(), username: name, roles: [], permissions: '0', until: null, dms: true, here: true }; this.people.set(p.id, p); return p; }
  write(who: string, room: string, content: string): Post {
    const m: Post = { id: this.id(), author: this.who(who).id, content, embeds: [], components: [], files: [], at: this.now, flags: 0 };
    this.room(room).messages.set(m.id, m);
    return m;
  }
  /** What Discord's word filter would do with these words from this person. */
  blocked(who: string, words: string): boolean {
    const p = this.who(who);
    return [...this.rules.values()].some((r) => r.enabled && !r.exempt_roles.some((x: string) => p.roles.includes(x)) && r.trigger_metadata.keyword_filter.some((k: string) => ` ${words.toLowerCase()} `.includes(` ${k.toLowerCase()} `)));
  }
  private member = (p: Person) => ({ roles: p.roles, permissions: p.permissions, communication_disabled_until: p.until, user: { id: p.id, username: p.username } });
  private async send(who: string, room: string, type: number, data: object, message?: Post): Promise<{ type: number, data: any, text: string }> {
    const p = this.who(who), token = `t${this.id()}`;
    this.tokens.set(token, message ? { room, message: message.id } : null);
    const text = JSON.stringify({
      id: this.id(), application_id: '900', guild_id: '1', channel_id: room, channel: { parent_id: this.rooms.get(room)?.parent_id ?? null }, token, type, data, member: this.member(p),
      ...(message && { message: { id: message.id, embeds: message.embeds } })
    }), time = String(Math.floor(this.now / 1000));
    const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(env.TEST_SIGN_KEY), (c) => c.charCodeAt(0)), { name: 'Ed25519' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, new TextEncoder().encode(time + text)));
    const ctx = createExecutionContext();
    const a = await this.counted(async () => {
      const r = await worker.fetch(new Request('https://bot.test/discord', { method: 'POST', body: text, headers: { 'X-Signature-Timestamp': time, 'X-Signature-Ed25519': Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('') } }), env, ctx);
      await waitOnExecutionContext(ctx);
      return r.json<{ type: number, data: any }>();
    });
    if (a.type === 9) this.checkForm(a.data);
    if (a.type === 4 || a.type === 7) this.checkMessage(a.data);
    if (a.type === 7) this.change(message!, a.data);
    return { ...a, text: a.type === 4 ? World.words({ files: [], embeds: [], content: '', ...a.data }) : this.answers.get(token) ?? '' };
  }
  /** A command. "user" names a person; everything else goes as it is. */
  async command(who: string, name: string, options: Record<string, string | number | boolean> = {}, room = '21', sub?: string): Promise<string> {
    const u = options.user === undefined ? undefined : this.who(String(options.user));
    const list = Object.entries(options).map(([k, v]) => ({ name: k, type: 3, value: k === 'user' ? u!.id : v }));
    return (await this.send(who, room, 2, {
      name, type: 1, options: sub ? [{ name: sub, type: 1, options: list }] : list,
      resolved: u && { users: { [u.id]: { id: u.id, username: u.username } }, members: u.here ? { [u.id]: this.member(u) } : {} }
    })).text;
  }
  async report(who: string, room: string, m: Post): Promise<string> {
    const w = this.people.get(m.author)!;
    return (await this.send(who, room, 2, { name: 'Report to moderators', type: 3, target_id: m.id, resolved: { messages: { [m.id]: { id: m.id, channel_id: room, content: m.content, author: { id: w.id, username: w.username } } } } })).text;
  }
  /** Presses the newest button with this label in a room. It has to be there, and the person has to see the room. */
  async press(who: string, room: string, label: string): Promise<{ type: number, data: any, text: string }> {
    expect(this.sees(who, room), `${who} sees ${this.room(room).name}`).toBe(true);
    for (const m of [...this.room(room).messages.values()].reverse()) {
      const b = m.components.flatMap((r: any) => r.components).find((c: any) => c.label === label);
      if (b) return this.send(who, room, 3, { custom_id: b.custom_id }, m);
    }
    throw new Error(`no button "${label}" in ${this.room(room).name}`);
  }
  /** Presses a button that is known by its id, such as one in an answer only that person sees. */
  pressId = (who: string, room: string, custom_id: string) => this.send(who, room, 3, { custom_id });
  /** Fills in the form that an answer opened. */
  async fill(who: string, room: string, form: { type: number, data: any }, fields: Record<string, string>, message?: Post): Promise<string> {
    expect(form.type, `a form, not ${JSON.stringify(form)}`).toBe(9);
    return (await this.send(who, room, 5, { custom_id: form.data.custom_id, components: form.data.components.map((l: any) => {
      const c = l.component, v = fields[c.custom_id];
      return { component: { custom_id: c.custom_id, ...(c.type === 3 ? { values: [v ?? c.options.find((o: any) => o.default)?.value] } : { value: v }) } };
    }) }, message)).text;
  }
  /** Opens a ticket the way a player does, and gives back its room. */
  async ticket(who: string, kind = 'report', words = 'Somebody keeps shouting at me'): Promise<{ text: string, room?: Room }> {
    const form = await this.pressId(who, '19', 'ticket:new');
    if (form.type !== 9) return { text: form.text };
    const text = await this.fill(who, '19', form, { kind, words });
    return { text, room: this.rooms.get(/<#(\d+)>/.exec(text)?.[1] ?? '') };
  }

  // ---- Discord's limits ----
  private long(s: string | undefined, most: number, what: string): void { if (s && [...s].length > most) throw new Error(`${what} is ${[...s].length} characters long, ${most} are allowed: ${s.slice(0, 80)}`); }
  private checkMessage(b: any): void {
    this.long(b.content, 2000, 'a message');
    if ((b.embeds?.length ?? 0) > 10) throw new Error('more than 10 embeds');
    let all = 0;
    for (const e of b.embeds ?? []) {
      this.long(e.title, 256, 'a title'); this.long(e.description, 4096, 'an embed');
      all += [...`${e.title ?? ''}${e.description ?? ''}${e.footer?.text ?? ''}`].length;
      for (const f of e.fields ?? []) { this.long(f.name, 256, 'a field name'); this.long(f.value, 1024, 'a field'); all += f.name.length + f.value.length; }
    }
    if (all > 6000) throw new Error(`embeds of ${all} characters together, 6000 are allowed`);
    if ((b.components?.length ?? 0) > 5) throw new Error('more than 5 rows');
    for (const r of b.components ?? []) {
      if (!r.components.length || r.components.length > 5) throw new Error('a row holds 1 to 5 buttons');
      for (const c of r.components) { this.long(c.label, 80, 'a button'); this.long(c.custom_id, 100, 'a custom_id'); }
    }
  }
  private checkForm(f: any): void {
    this.long(f.title, 45, 'a form title'); this.long(f.custom_id, 100, 'a custom_id');
    for (const l of f.components) { this.long(l.label, 45, 'a form label'); this.long(l.description, 100, 'a form description'); for (const o of l.component.options ?? []) { this.long(o.label, 100, 'an option'); this.long(o.description, 100, 'an option'); } }
  }
  private change(m: Post, b: any): void { for (const k of ['content', 'embeds', 'components'] as const) if (b[k] !== undefined) (m as any)[k] = b[k]; if (b.attachments?.length === 0) m.files = []; }

  // ---- Discord itself ----
  private async fetch(url: string, init: RequestInit): Promise<Response> {
    if (++this.outside > OUTSIDE_MOST) throw new Error('Too many subrequests by single Worker invocation.');
    if (url.startsWith('https://files.test/')) { const m = [...this.rooms.values()].flatMap((r) => [...r.messages.values()]).find((x) => url.endsWith(`/${x.id}`)); return new Response(m?.files[0]?.text, { status: m?.files.length ? 200 : 404 }); }
    const path = url.replace('https://discord.com/api/v10', ''), h = new Headers(init.headers);
    let body: any = init.body ? undefined : null, files: { name: string, text: string }[] = [];
    if (init.body instanceof FormData) {
      const f = init.body.get('files[0]') as File | null;
      body = init.body.has('payload_json') ? JSON.parse(init.body.get('payload_json') as string) : Object.fromEntries(init.body);
      if (f) files = [{ name: f.name, text: /\.txt$/.test(f.name) ? await f.text() : '' }];
    } else if (init.body) body = JSON.parse(init.body as string);
    const c: Call = { method: init.method ?? 'GET', path, body, reason: decodeURIComponent(h.get('X-Audit-Log-Reason') ?? '') };
    this.calls.push(c);
    const f = this.fault(c);
    if (f === 'dead') throw TIMED_OUT();
    if (typeof f === 'number') return Response.json({ code: 0, retry_after: 0.01 }, { status: f });
    const r = this.outsideDiscord(url) ?? this.discord(c, files);
    if (f === 'lost') throw TIMED_OUT();
    return r;
  }
  private outsideDiscord(url: string): Response | undefined {
    if (url.startsWith('https://discord.com/')) return undefined;
    if (url.endsWith('/releases/latest')) return new Response(null, { status: 302, headers: { Location: `https://github.com/x/y/releases/tag/${this.release}` } });
    if (url.includes('/releases?per_page=')) return Response.json([]);
    if (url.includes('/releases/tags/')) return Response.json({ body: '- **Better:** more', published_at: new Date(this.now).toISOString(), assets: [] });
    if (url === env.RELAY_INFO) return Response.json({ termsVersion: this.notice }, { status: this.relayOk ? 200 : 503 });
    throw new Error(`an unknown address: ${url}`);
  }
  private discord(c: Call, files: { name: string, text: string }[]): Response {
    const ok = (x: unknown) => Response.json(x), done = () => new Response(null, { status: 204 }), no = (status: number, code: number) => Response.json({ code }, { status });
    const { method: m, body: b } = c, at = c.path.split('?')[0].split('/').slice(1);
    const out = (x: Room) => ({ id: x.id, name: x.name, type: x.type, parent_id: x.parent_id, permission_overwrites: x.permission_overwrites, owner_id: x.owner_id, applied_tags: x.applied_tags, available_tags: x.available_tags });
    const message = (x: Post) => ({ id: x.id, type: 0, author: { id: x.author, username: this.people.get(x.author)?.username }, content: '', embeds: x.embeds, timestamp: new Date(x.at).toISOString(), attachments: x.files.map((f) => ({ filename: f.name, url: `https://files.test/${x.id}` })) });
    const post = (into: Room, x: any): Post => {
      this.checkMessage(x);
      if (!x.content && !x.embeds?.length && !files.length) throw new Error('an empty message');
      const p: Post = { id: this.id(), author: '900', content: x.content ?? '', embeds: x.embeds ?? [], components: x.components ?? [], files, at: this.now, flags: x.flags ?? 0 };
      into.messages.set(p.id, p);
      return p;
    };
    if (at[0] === 'webhooks') {
      this.checkMessage(b);
      const on = this.tokens.get(at[2]);
      if (on) { const x = this.rooms.get(on.room)?.messages.get(on.message); if (x) this.change(x, b); }
      this.answers.set(at[2], World.words({ files: [], embeds: [], ...b, content: b.content ?? '' }));
      return ok({ id: '1' });
    }
    if (at[0] === 'applications') { if (at[3]) this.long(b.length > 100 ? 'xx' : '', 1, 'the list of commands'); return ok({}); }
    if (at[0] === 'users') {
      if (at[1] === '@me' && at[2] === 'channels') return ok({ id: `dm${b.recipient_id}` });
      if (at[1] === '@me') return ok({});
      const p = this.people.get(at[1]);
      return p ? ok({ id: p.id, username: p.username }) : no(404, 10013);
    }
    if (at[0] === 'channels' && at[1].startsWith('dm')) {
      const p = this.people.get(at[1].slice(2));
      if (m === 'DELETE') { this.dms.get(p!.username)?.pop(); return done(); }
      if (!p?.here || !p.dms) return no(403, 50007);
      this.checkMessage(b);
      if (this.marks.has(b.nonce)) return ok({ id: this.marks.get(b.nonce) });
      this.dms.set(p.username, [...(this.dms.get(p.username) ?? []), b.content]);
      this.marks.set(b.nonce, this.id());
      return ok({ id: this.marks.get(b.nonce) });
    }
    if (at[0] === 'channels') {
      const r = this.rooms.get(at[1]);
      if (!r) return no(404, 10003);
      if (at.length === 2) {
        if (m === 'DELETE') { this.rooms.delete(r.id); for (const [k, v] of this.voice) if (v === r.id) this.voice.delete(k); return done(); }
        if (m === 'PATCH') { if (b.flags === 2 && [...this.rooms.values()].some((x) => x !== r && x.parent_id === r.parent_id && x.flags === 2)) return no(400, 30047); Object.assign(r, b); }
        return ok(out(r));
      }
      if (at[2] === 'permissions') { r.permission_overwrites = [...r.permission_overwrites.filter((o) => o.id !== at[3]), { id: at[3], ...b }]; return done(); }
      if (at[2] === 'voice-status') return done();
      if (at[2] === 'invites') return ok({ code: 'made-up' });
      if (at[2] === 'threads') {
        if (r.type !== 15) return no(400, 50024);
        this.long(b.name, 100, 'the name of a post');
        const t: Room = { id: this.id(), name: b.name, type: 11, parent_id: r.id, permission_overwrites: r.permission_overwrites, messages: new Map(), owner_id: '900', applied_tags: b.applied_tags ?? [], available_tags: [], archived: false, locked: false, flags: 0 };
        this.rooms.set(t.id, t);
        const p = post(t, b.message);
        t.messages.delete(p.id); t.messages.set(t.id, { ...p, id: t.id });   // the first message has the post's own id
        return ok(out(t));
      }
      if (at[2] === 'messages') {
        if (at[3] === 'bulk-delete') { for (const id of b.messages) r.messages.delete(id); return done(); }
        if (!at[3]) {
          if (m === 'GET') return ok([...r.messages.values()].reverse().slice(0, 100).map(message));
          if (r.type === 15) return no(400, 50008);
          const twice = b.enforce_nonce && r.messages.get(this.marks.get(b.nonce) ?? '');
          if (twice) return ok(message(twice));
          r.archived = false;
          const p = post(r, b);
          if (b.nonce) { this.long(b.nonce, 25, 'a nonce'); this.marks.set(b.nonce, p.id); }
          return ok(message(p));
        }
        const x = r.messages.get(at[3]);
        if (!x) return no(404, 10008);
        if (m === 'DELETE') { r.messages.delete(x.id); return done(); }
        if (m === 'PATCH') { if (r.archived) return no(400, 50083); this.checkMessage(b); this.change(x, b); if (files.length) x.files = files; }
        return ok(message(x));
      }
    }
    if (at[0] === 'guilds') {
      const rest = at.slice(2), here = [...this.people.values()].filter((p) => p.here);
      if (!rest.length) {
        if (m === 'PATCH') return ok({});
        return ok({ id: '1', owner_id: '101', premium_tier: 0, features: [], icon: 'x', splash: null, banner: null, roles: [], stickers: [], approximate_member_count: here.length + this.strangers, approximate_presence_count: 3, premium_subscription_count: 0, incidents_data: this.incidents });
      }
      if (rest[0] === 'incident-actions') { this.incidents = { ...this.incidents, ...b }; return ok(b); }
      if (rest[0] === 'emojis') return ok(this.emojis);
      if (rest[0] === 'widget' || rest[0] === 'welcome-screen') return ok({ enabled: true });
      if (rest[0] === 'roles' && m === 'POST') { this.made.push(b.name); return ok({ ...b, id: this.id() }); }
      if (rest[0] === 'roles' && m === 'PATCH') {
        for (const x of b as unknown as { id: string, position: number }[]) {
          const r = this.ladder.find((y) => y.id === x.id)!;
          if (Math.max(r.position, x.position) >= this.ladder.find((y) => y.id === '900r')!.position) return no(403, 50013);
          r.position = x.position;
        }
        return ok(this.ladder);
      }
      if (rest[0] === 'roles') return ok(this.ladder);
      if (rest[0] === 'channels') {
        if (m === 'GET') return ok([...this.rooms.values()].filter((x) => x.type !== 11).map(out));
        this.long(b.name, 100, 'a channel name');
        if (b.parent_id && !this.rooms.has(b.parent_id)) return no(400, 50035);
        if (b.parent_id && [...this.rooms.values()].filter((x) => x.parent_id === b.parent_id).length >= 50) return no(400, 50035);
        const x: Room = { parent_id: null, permission_overwrites: [], ...b, id: this.id(), messages: new Map(), applied_tags: [], available_tags: [], archived: false, locked: false, flags: 0 };
        this.rooms.set(x.id, x);
        return ok(out(x));
      }
      if (rest[0] === 'voice-states') return this.voice.has(rest[1]) ? ok({ channel_id: this.voice.get(rest[1]) }) : no(404, 10065);
      if (rest[0] === 'bans') {
        const id = rest[1];
        if (m === 'GET') return this.bans.has(id) ? ok({ reason: this.bans.get(id) }) : no(404, 10026);
        if (m === 'PUT') { if (!this.bans.has(id)) this.bans.set(id, c.reason); const p = this.people.get(id); if (p) { p.here = false; p.roles = []; p.until = null; } return done(); }
        return this.bans.delete(id) ? done() : no(404, 10026);
      }
      if (rest[0] === 'members') {
        const p = this.people.get(rest[1]);
        if (!p?.here) return no(404, 10007);
        if (rest[2] === 'roles') { p.roles = p.roles.filter((x) => x !== rest[3]); if (m === 'PUT') p.roles.push(rest[3]); return done(); }
        if (m === 'DELETE') { p.here = false; p.roles = []; return done(); }
        if (m === 'PATCH') { if (p.permissions === ALL) return no(403, 50013); if ('communication_disabled_until' in b) p.until = b.communication_disabled_until; }
        return ok(this.member(p));
      }
      if (rest[0] === 'auto-moderation') {
        const id = rest[2];
        if (m === 'GET') return ok(id ? this.rules.get(id) : [...this.rules.values()]);
        if (m === 'DELETE') return this.rules.delete(id) ? done() : no(404, 10066);
        if (m === 'PATCH' && !this.rules.has(id)) return no(404, 10066);
        if (m === 'POST' && this.rules.size >= 6) return no(400, 30035);
        const words = b.trigger_metadata?.keyword_filter ?? [];
        if (words.length > 1000 || words.some((w: string) => w.length > 60)) return no(400, 50035);
        this.long(b.actions?.[0]?.metadata?.custom_message, 150, "the filter's message");
        const x = { ...b, id: id ?? this.id() };
        this.rules.set(x.id, x);
        return ok(x);
      }
    }
    throw new Error(`the made-up Discord doesn't know ${m} ${c.path}`);
  }
}
