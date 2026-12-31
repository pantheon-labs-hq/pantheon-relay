import type { Hub } from './hub';

export interface Env {
  DB: D1Database;
  BLOBS: R2Bucket;
  /** Where the weekly copies of the database go (src/backup.ts). */
  BACKUPS: R2Bucket;
  HUB: DurableObjectNamespace<Hub>;
  RELAY_NAME: string;
  RELAY_HOST: string;
  TERMS_URL: string;
  TERMS_DATE: string;
  CONTACT: string;
  ADMIN_KEYS: string;
  MOD_KEYS: string;
  REPORT_KEY: string;
  MOVED_TO: string;
  MOD_ORIGIN: string;
  TILES_READER: string;
  POSTS_ORIGIN: string;
  PUBLIC_POSTS: string;
  ASSETS: Fetcher;
  HUB_SHARDS: string;
  DAILY_CAP: string;
  LOG_KEY?: string;
  IP_SALT?: string;
}

export const DAY = 24 * 3600 * 1000;
export const VERSION = '0.1.0';
