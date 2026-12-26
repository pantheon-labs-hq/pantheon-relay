// The art that waits for server boosts, all in bot/assets/boost. src/boost.ts puts each piece up once its level is there.
import type { Env } from './env';

export interface Picture {
  key: string; what: string; file: string; place: 'icon' | 'splash' | 'banner'; feature: string;
  /** What it may take the place of, besides an empty place: one exact picture (Discord's hash), or an earlier piece here. */
  over?: string; after?: string;
}
export interface RoleIcon { key: string; what: string; file: string; role: (env: Env) => string }
export interface Sticker { file: string; name: string; description: string; tags: string }
export const ART: { pictures: Picture[], roles: RoleIcon[], stickers: Sticker[] } = { pictures: [], roles: [], stickers: [] };
