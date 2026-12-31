// The bot's settings (bot/wrangler.jsonc) and the parts of Discord's interaction object the bot reads.
import type { Near } from './newcomers';
import type { Settings } from './settings';

/** The part of Cloudflare's AI binding that /ask uses. */
export interface Model { run(model: string, input: object, options?: object): Promise<{ choices?: { message?: { content?: string | null } }[] }> }
export interface Env {
  DB: D1Database; ASSETS: Fetcher; AI?: Model;
  /** Where the weekly copies of the database go (src/backup.ts). */
  BACKUPS?: R2Bucket;
  /** The relay's own answers for this bot (class Office in the relay's src/newcomers.ts): counts, never names. */
  RELAY?: { near(after: number): Promise<Near[]> };
  PERSON_BURST?: RateLimit; STAFF_BURST?: RateLimit; SERVER_BURST?: RateLimit;
  APP_ID: string; PUBLIC_KEY: string; GUILD_ID: string;
  ROLE_ADMIN: string; ROLE_MODERATOR: string; ROLE_HELPER: string; ROLE_NEWS: string; ROLE_LIBRARY: string;
  CH_NEWS: string; CH_HELP: string; CH_MODERATORS: string; CH_LOG: string;
  CAT_STAFF: string; CH_CASES: string; CH_TRAINING: string; CH_ADMIN: string; CH_GUIDE_HELPER: string; CH_GUIDE_MODERATOR: string; CH_GUIDE_ADMIN: string; CH_WELCOME: string; CH_STAFF_VOICE: string;
  RELEASES_REPO: string; NOTICE_WITH_VOICE: string; RELAY_INFO: string; CONTACT: string;
  DISCORD_TOKEN?: string;
  /** Ko-fi's own token for its notices, a secret (src/supporters.ts). Without it none are taken. */
  KOFI_TOKEN?: string;
  /** What the owner changed in the dashboard (src/settings.ts). Without it everything has its default. */
  set?: Settings;
  /** Outside requests in this run so far (src/discord.ts). */
  spent?: number;
}
export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, YEAR = 365 * DAY;

export interface User { id: string; username: string; bot?: boolean }
export interface Member { roles: string[]; permissions?: string; user?: User }
export interface Message { id: string; channel_id: string; content: string; author: User; attachments?: unknown[]; timestamp?: string }
export interface Option { name: string; type: number; value?: string | number | boolean; options?: Option[] }
export interface Interaction {
  id: string; application_id: string; type: number; token: string; guild_id?: string; channel_id?: string; channel?: { parent_id?: string | null };
  member?: Member & { user: User };
  message?: { embeds?: object[] };
  data?: {
    name?: string; type?: number; custom_id?: string; target_id?: string; options?: Option[]; values?: string[];
    resolved?: { users?: Record<string, User>; members?: Record<string, Member>; messages?: Record<string, Message> };
    components?: { component?: { custom_id: string; value?: string; values?: string[] } }[];
  };
}
