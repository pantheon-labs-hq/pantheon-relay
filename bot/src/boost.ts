// Server boosts: when the server reaches a level, the bot puts up the art that level unlocks (src/art.ts), and tells the
// moderators. It fills empty places only. What someone set, changed or took away by hand stays as they left it.
// When a level is lost, Discord itself switches the art off and keeps it: the bot removes nothing, and puts back what
// Discord dropped once the level returns.
import { DAY, type Env } from './env';
import { call, DiscordError, staffPost } from './discord';
import { ART } from './art';
import { card } from './look';
import { getState, setState } from './state';
import { failed as failure } from './metrics';

interface Guild {
  premium_tier: number; features: string[]; icon: string | null; splash: string | null; banner: string | null;
  roles: { id: string, icon?: string | null, unicode_emoji?: string | null }[]; stickers?: { name: string }[];
}
/** "put": each piece that went up, with Discord's hash of it; empty means hands off. "wait": failed, not again before. */
interface Memory { level: number; put: Record<string, string>; wait: Record<string, number> }
/** Few at a time: the free plan gives each run little computing time. The rest follows ten minutes later. */
const A_RUN = 5;
const STICKER_SLOTS = [5, 15, 30, 60];

const bytes = async (env: Env, file: string): Promise<ArrayBuffer> => {
  const r = await env.ASSETS.fetch(new URL(file, 'https://assets/boost/'));
  if (!r.ok) throw new Error(`no file boost/${file}`);
  return r.arrayBuffer();
};
const mime = (file: string) => (file.endsWith('.gif') ? 'image/gif' : /\.jpe?g$/.test(file) ? 'image/jpeg' : 'image/png');
const dataUri = async (env: Env, file: string) =>
  `data:${mime(file)};base64,${(new Uint8Array(await bytes(env, file)) as Uint8Array & { toBase64(): string }).toBase64()}`;

export async function boostArt(env: Env, now: number): Promise<void> {
  const g = await call<Guild>(env, 'GET', `/guilds/${env.GUILD_ID}`);
  const before = await getState(env, 'boost');
  const mem: Memory = before ? JSON.parse(before) : { level: 0, put: {}, wait: {} };
  const save = async () => { const s = JSON.stringify(mem); if (s !== before) await setState(env, 'boost', s); };
  const todo: { key: string, what: string, go: () => Promise<string> }[] = [];
  const reason = 'Art for the server\'s boost level';

  /** Whether a piece should go up in a place that now holds `there`. */
  const wanted = (key: string, unlocked: boolean, there: string | null, over?: string): boolean => {
    const mine = mem.put[key];
    if (!unlocked) { if (mine && !there) delete mem.put[key]; return false; }   // Discord dropped it: up again with the level
    if (mine === undefined) return !there || there === over;
    if (mine && !there) mem.put[key] = '';   // taken down by hand
    return false;
  };

  const places = new Set<string>();   // one picture a place in each run: the still banner first, then the moving one over it
  for (const p of ART.pictures) {
    if (!places.has(p.place) && wanted(p.key, g.features.includes(p.feature), g[p.place], p.over ?? (p.after ? mem.put[p.after] : undefined))) {
      places.add(p.place);
      todo.push({ key: p.key, what: p.what, go: async () =>
        (await call<Guild>(env, 'PATCH', `/guilds/${env.GUILD_ID}`, { [p.place]: await dataUri(env, p.file) }, reason))[p.place] ?? '' });
    }
  }
  for (const r of ART.roles) {
    const id = r.role(env), role = g.roles.find((x) => x.id === id);
    if (role && wanted(r.key, g.features.includes('ROLE_ICONS'), role.icon ?? role.unicode_emoji ?? null)) todo.push({ key: r.key, what: r.what, go: async () =>
      (await call<{ icon?: string | null }>(env, 'PATCH', `/guilds/${env.GUILD_ID}/roles/${id}`, { icon: await dataUri(env, r.file) }, reason)).icon ?? '' });
  }
  // A sticker goes up once. When someone deletes it, it stays deleted.
  const have = new Set((g.stickers ?? []).map((s) => s.name));
  let free = g.premium_tier > 0 ? (STICKER_SLOTS[g.premium_tier] ?? 0) - (g.stickers ?? []).length : 0;
  for (const s of ART.stickers) {
    const key = `sticker ${s.name}`;
    if (free <= 0 || s.level > g.premium_tier || mem.put[key] !== undefined || have.has(s.name)) continue;
    free--;
    todo.push({ key, what: `the sticker "${s.name}"`, go: async () => {
      const form = new FormData();
      form.set('name', s.name); form.set('description', s.description); form.set('tags', s.tags);
      form.set('file', new Blob([await bytes(env, s.file)], { type: mime(s.file) }), s.file);
      return (await call<{ id: string }>(env, 'POST', `/guilds/${env.GUILD_ID}/stickers`, form, reason)).id;
    } });
  }

  const done: string[] = [], failed: string[] = [];
  for (const t of todo.filter((x) => (mem.wait[x.key] ?? 0) <= now).slice(0, A_RUN)) {
    try {
      mem.put[t.key] = await t.go();
      delete mem.wait[t.key];
      done.push(t.what);
    } catch (e) {
      await failure(env, 'boost art', e);
      if (e instanceof DiscordError && (e.status === 429 || e.status >= 500)) break;   // later
      if (!(t.key in mem.wait)) failed.push(t.what);   // the moderators hear of it once; it is tried again each day
      mem.wait[t.key] = now + DAY;
    }
    await save();
  }
  const was = mem.level;
  mem.level = g.premium_tier;
  await save();

  const lines: string[] = [];
  if (g.premium_tier < was) lines.push('- **What happens:** Discord switches off what the lost level gave, usually after 3 days', '- **The art:** I took nothing down. It works again when the level returns.');
  if (done.length) lines.push(`- **Now up:** ${done.join(', ')}`);
  if (failed.length) lines.push(`- **Didn't work:** ${failed.join(', ')}. I try again each day. Check that my role has Manage Server, Manage Roles and Create Expressions.`);
  if (g.premium_tier > was && !lines.length) lines.push('Nothing of ours waited for this level.');
  if (lines.length) await staffPost(env, env.CH_MODERATORS, { embeds: [card(
    g.premium_tier === was ? 'Boost art' : `The server is ${g.premium_tier < was ? 'down to' : 'at'} boost level ${g.premium_tier}`, lines.join('\n'))] }, now);
}
