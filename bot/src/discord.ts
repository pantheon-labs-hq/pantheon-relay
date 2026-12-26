// Calls to Discord's API, with the bot's token. Every message the bot writes mentions nobody unless it is told to.
import type { Env } from './env';
import { failed } from './metrics';

const API = 'https://discord.com/api/v10';
export class DiscordError extends Error {
  constructor(public status: number, public code: number) { super(`Discord answered ${status} (${code})`); }
}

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
/** A picture comes along as a file; an embed shows it as attachment://its-name. */
export function post(env: Env, channel: string, m: Out, picture?: Picture): Promise<{ id: string }> {
  if (!picture) return call(env, 'POST', `/channels/${channel}/messages`, shape(m));
  const form = new FormData();
  form.set('payload_json', JSON.stringify({ ...shape(m), attachments: [{ id: 0, filename: picture.name, description: picture.about || undefined }] }));
  form.set('files[0]', picture.file, picture.name);
  return call(env, 'POST', `/channels/${channel}/messages`, form);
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
