import { beforeEach } from 'vitest';
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { forgetLimitsCache, resetLoadCache } from '../src/limits';
import { dropSessionCache } from '../src/auth';

await applyD1Migrations((env as unknown as { DB: D1Database }).DB, (env as unknown as { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] }).TEST_MIGRATIONS);
beforeEach(() => { forgetLimitsCache(); resetLoadCache(); dropSessionCache(); });
