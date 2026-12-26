// The bot's settings (bot/wrangler.jsonc) and the parts of Discord's interaction object the bot reads.
export interface Env {
  DB: D1Database; ASSETS: Fetcher;
  APP_ID: string; PUBLIC_KEY: string; GUILD_ID: string;
  ROLE_ADMIN: string; ROLE_MODERATOR: string; ROLE_HELPER: string; ROLE_NEWS: string;
  CH_NEWS: string; CH_MODERATORS: string; CH_LOG: string;
  RELEASES_REPO: string; RELAY_INFO: string; CONTACT: string;
  DISCORD_TOKEN?: string;
}
export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, YEAR = 365 * DAY;

export interface User { id: string; username: string; bot?: boolean }
export interface Member { roles: string[]; permissions?: string; user?: User }
export interface Message { id: string; channel_id: string; content: string; author: User; attachments?: unknown[]; timestamp?: string }
export interface Option { name: string; type: number; value?: string | number | boolean; options?: Option[] }
export interface Interaction {
  id: string; application_id: string; type: number; token: string; guild_id?: string; channel_id?: string;
  member?: Member & { user: User };
  message?: { embeds?: object[] };
  data?: {
    name?: string; type?: number; custom_id?: string; target_id?: string; options?: Option[];
    resolved?: { users?: Record<string, User>; members?: Record<string, Member>; messages?: Record<string, Message> };
    components?: { component?: { custom_id: string; value?: string } }[];
  };
}
