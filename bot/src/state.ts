// Small facts the bot keeps between runs: the newest release, whether the relay is up, the registered commands.
import type { Env } from './env';

export async function getState(env: Env, k: string): Promise<string | null> {
  return (await env.DB.prepare('SELECT v FROM state WHERE k = ?').bind(k).first<{ v: string }>())?.v ?? null;
}
export async function setState(env: Env, k: string, v: string): Promise<void> {
  await env.DB.prepare('INSERT INTO state (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v').bind(k, v).run();
}
