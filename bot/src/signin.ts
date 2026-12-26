// Who may open the dashboard: the owner of the Discord server, and nobody else. There is no password. The owner uses
// /dashboard in Discord, which Discord signs, and gets a link that works once and for five minutes. The page trades it
// for a cookie that lasts 12 hours. Both are 256 random bits, and the database holds only their SHA-256.
import type { Env } from './env';
import { call } from './discord';
import { LINK_LASTS, SIGNIN_LASTS } from './settings';

const COOKIE = '__Host-dashboard', CODE = /^[A-Za-z0-9_-]{43}$/;
export const newCode = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
export async function sha(s: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, '0')).join('');
}
const keep = (env: Env, hash: string, kind: string, user: string, until: number) =>
  env.DB.prepare('INSERT INTO signins (hash, kind, user_id, until) VALUES (?, ?, ?, ?)').bind(hash, kind, user, until);

/** Discord itself says who owns the server: neither a role nor the Administrator right is enough. */
export async function owns(env: Env, user: string): Promise<boolean> {
  return (await call<{ owner_id?: string }>(env, 'GET', `/guilds/${env.GUILD_ID}`)).owner_id === user;
}

/** /dashboard: a link for the owner. A new one ends the one before. The code stands after the #, so no server ever logs it. */
export async function link(env: Env, user: string, origin: string, now: number): Promise<string> {
  if (!(await owns(env, user))) return "The dashboard is for the server's owner only.";
  const code = newCode();
  await env.DB.batch([env.DB.prepare("DELETE FROM signins WHERE kind = 'link'"), keep(env, await sha(code), 'link', user, now + LINK_LASTS)]);
  return `[Open the dashboard](<${origin}/dashboard/#${code}>)\n-# This link works once, for 5 minutes. Don't give it to anyone: it opens the bot's settings.`;
}

const cookie = (value: string, seconds: number) => `${COOKIE}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Strict`;
export const NO_COOKIE = cookie('', 0);
/** Trades a link's code for a sign-in and gives back its cookie, or null. The code is used up either way. */
export async function open(env: Env, code: unknown, now: number): Promise<string | null> {
  if (typeof code !== 'string' || !CODE.test(code)) return null;
  // Taken out in one step: two requests with the same code can't both win.
  const row = await env.DB.prepare("DELETE FROM signins WHERE hash = ? AND kind = 'link' RETURNING user_id, until").bind(await sha(code)).first<{ user_id: string, until: number }>();
  if (!row || row.until <= now || !(await owns(env, row.user_id))) return null;
  const token = newCode();
  await keep(env, await sha(token), 'open', row.user_id, now + SIGNIN_LASTS).run();
  return cookie(token, SIGNIN_LASTS / 1000);
}

/** The sign-in a request belongs to, or null. Asked on every request. */
export async function signedIn(env: Env, req: Request, now: number): Promise<{ hash: string, user: string, until: number } | null> {
  const token = (req.headers.get('Cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!token || !CODE.test(token)) return null;
  const hash = await sha(token);
  const row = await env.DB.prepare("SELECT user_id, until FROM signins WHERE hash = ? AND kind = 'open' AND until > ?").bind(hash, now).first<{ user_id: string, until: number }>();
  return row ? { hash, user: row.user_id, until: row.until } : null;
}
export async function signOut(env: Env, hash: string, all: boolean): Promise<void> {
  await (all ? env.DB.prepare('DELETE FROM signins') : env.DB.prepare('DELETE FROM signins WHERE hash = ?').bind(hash)).run();
}
