// Calls to Discord's API, with the bot's token. Every message the bot writes mentions nobody unless it is told to.
import type { Env } from './env';
import { failed } from './metrics';

const API = 'https://discord.com/api/v10';
export class DiscordError extends Error {
  constructor(public status: number, public code: number) { super(`Discord answered ${status} (${code})`); }
}

/** Whether this is a clear no: nothing happened. After no answer, or a failure on Discord's side, it may have happened all the same. */
export const clearNo = (e: unknown): e is DiscordError => e instanceof DiscordError && e.status < 500;

/**
 * Cloudflare's free plan allows 50 requests to the outside in one run. What the bot does by itself stops before that and goes
 * on at the next run, instead of being cut off in the middle of something.
 */
const ENOUGH = 38;
export const spend = (env: Env): void => { env.spent = (env.spent ?? 0) + 1; };
export const enough = (env: Env, most = ENOUGH): boolean => (env.spent ?? 0) >= most;

export async function call<T = unknown>(env: Env, method: string, path: string, body?: unknown, reason?: string): Promise<T> {
  const headers: Record<string, string> = {
    'User-Agent': 'DiscordBot (https://github.com/pantheon-labs-hq/pantheon-relay, 1)',
    Authorization: `Bot ${env.DISCORD_TOKEN ?? ''}`
  };
  const form = body instanceof FormData;   // a file; its Content-Type is set by fetch
  if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
  // Shown in the server's own audit log, which takes 512 characters.
  if (reason) headers['X-Audit-Log-Reason'] = encodeURIComponent([...reason].slice(0, 480).join(''));
  for (let again = false; ; again = true) {
    spend(env);
    const r = await fetch(API + path, { method, headers, body: form ? body : body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    if (r.ok) return (r.status === 204 ? undefined : await r.json()) as T;
    const e = await r.json<{ code?: number, retry_after?: number }>().catch(() => ({} as { code?: number, retry_after?: number }));
    if (r.status === 429 && !again && (e.retry_after ?? 99) <= 5) {
      await new Promise((ok) => setTimeout(ok, (e.retry_after ?? 1) * 1000));
      continue;
    }
    throw new DiscordError(r.status, e.code ?? 0);
  }
}

/** When something was made: Discord's ids hold the time. */
export const madeAt = (id: string): number => Number(BigInt(id) >> 22n) + 1420070400000;

export interface Out { content?: string; embeds?: object[]; components?: object[]; users?: string[]; roles?: string[]; everyone?: boolean }
export const shape = ({ users = [], roles = [], everyone, ...m }: Out) => ({ ...m, allowed_mentions: { ...(everyone && { parse: ['everyone'] }), users, roles } });

export interface Picture { name: string; about: string; file: Blob }
/**
 * Sends a message, and once more when it is unclear whether it arrived. Both carry the same mark (nonce), by which Discord
 * knows the second one: it gives back the first message instead of posting it twice.
 */
export async function sendMessage(env: Env, channel: string, m: object | FormData): Promise<{ id: string }> {
  const mark = { nonce: crypto.randomUUID().replace(/-/g, '').slice(0, 25), enforce_nonce: true };
  if (m instanceof FormData) m.set('payload_json', JSON.stringify({ ...JSON.parse(m.get('payload_json') as string), ...mark }));
  const go = () => call<{ id: string }>(env, 'POST', `/channels/${channel}/messages`, m instanceof FormData ? m : { ...m, ...mark });
  try { return await go(); } catch (e) { if (clearNo(e)) throw e; return go(); }
}
/** A picture comes along as a file; an embed shows it as attachment://its-name. */
export function post(env: Env, channel: string, m: Out, picture?: Picture): Promise<{ id: string }> {
  if (!picture) return sendMessage(env, channel, shape(m));
  const form = new FormData();
  form.set('payload_json', JSON.stringify({ ...shape(m), attachments: [{ id: 0, filename: picture.name, description: picture.about || undefined }] }));
  form.set('files[0]', picture.file, picture.name);
  return sendMessage(env, channel, form);
}

/** Writes into a staff channel and remembers the message, so that it is deleted after a year. Never throws. */
export async function staffPost(env: Env, channel: string, m: Out, now: number): Promise<boolean> {
  if (!channel) return false;
  try {
    const { id } = await post(env, channel, m);
    await env.DB.prepare('INSERT INTO posts (message_id, channel_id, at) VALUES (?, ?, ?)').bind(id, channel, now).run();
    return true;
  } catch (e) { await failed(env, 'staff channel', e); return false; }
}

/** A direct message; undefined when the person takes none (they may have closed them). */
export async function dm(env: Env, user: string, content: string): Promise<{ id: string, channel: string } | undefined> {
  try {
    const { id: channel } = await call<{ id: string }>(env, 'POST', '/users/@me/channels', { recipient_id: user });
    return { id: (await post(env, channel, { content })).id, channel };
  } catch { return undefined; }
}

/** The answer to an interaction, seen only by the person who asked. */
export const say = (content: string): object => ({ type: 4, data: { ...shape({ content }), flags: 64 } });
export const show = (embed: object, components?: object[]): object => ({ type: 4, data: { ...shape({ embeds: [embed], components }), flags: 64 } });

/** Fills in the "thinking" answer. The interaction's own token is the permission here, not the bot's. */
export const finish = (env: Env, token: string, m: string | Out): Promise<unknown> =>
  call(env, 'PATCH', `/webhooks/${env.APP_ID}/${token}/messages/@original`, shape(typeof m === 'string' ? { content: m } : m));
