// Tests run inside the Workers runtime on this PC (Miniflare): local D1, R2 and Durable Objects, nothing online.
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

// Test keys only: the seeds of RFC 8032's Ed25519 test vectors 2 and 3 (published test keys, never used live).
const PKCS8 = '302e020100300506032b657004220420';
const seeds = { log: '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb', admin: 'c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7' };
const der = (seed: string) => Buffer.from(PKCS8 + seed, 'hex');
const pubOf = (seed: string) => createPublicKey(createPrivateKey({ key: der(seed), format: 'der', type: 'pkcs8' })).export({ format: 'jwk' }).x as string;

export default defineConfig(async () => ({
  plugins: [cloudflareTest({
    wrangler: { configPath: './wrangler.jsonc' },
    miniflare: {
      bindings: {
        TEST_MIGRATIONS: await readD1Migrations('./migrations'),
        LOG_KEY: der(seeds.log).toString('base64url'),
        TEST_ADMIN_PKCS8: der(seeds.admin).toString('base64url'),
        ADMIN_KEYS: pubOf(seeds.admin),
        IP_SALT: 'test-salt',
        RELAY_HOST: 'relay.test',
        MOD_ORIGIN: 'https://mod.test',
        TILES_READER: '4242 made-up/repo/.github/workflows/tiles.yml@refs/heads/master',
        POSTS_ORIGIN: 'https://posts.test',
        TERMS_DATE: ''   // the tests that need the pages published set their own date
      }
    }
  })],
  test: { include: ['test/**/*.test.ts'], setupFiles: ['./test/setup.ts'] }
}));
