// The relay's cost measurements (perf/*.perf.ts): D1 rows read and written and time per route, on made-up data at a
// realistic size. Not part of "npm test"; run with: npx vitest run -c vitest.perf.config.ts
import base from './vitest.config.ts';
import { defineConfig, mergeConfig } from 'vitest/config';

export default defineConfig(async (env) => mergeConfig(await (typeof base === 'function' ? base(env) : base), { test: { include: ['perf/**/*.perf.ts'], testTimeout: 600_000, hookTimeout: 600_000 } }));
