// The bot's tests, in the Workers runtime on this PC: a local D1 and a made-up Discord. Nothing goes online.
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
// A signing pair made for this run only: it plays Discord.
const { publicKey, privateKey } = generateKeyPairSync('ed25519');

export default defineConfig(async () => ({
  root: here('.'),
  plugins: [cloudflareTest({
    remoteBindings: false,   // the AI model is played by the tests
    wrangler: { configPath: here('./wrangler.jsonc') },
    miniflare: {
      // Stands in for the relay, with nobody near a limit; test/newcomers.test.ts plays its own.
      workers: [{ name: 'pantheon-relay', modules: true, compatibilityDate: '2026-12-01',
        script: "import { WorkerEntrypoint } from 'cloudflare:workers'; export class Office extends WorkerEntrypoint { near() { return []; } } export default { fetch: () => new Response(null, { status: 404 }) };" }],
      bindings: {
        TEST_MIGRATIONS: await readD1Migrations(here('./migrations')),
        TEST_SIGN_KEY: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
        PUBLIC_KEY: Buffer.from(publicKey.export({ format: 'jwk' }).x as string, 'base64url').toString('hex'),
        DISCORD_TOKEN: 'made-up-token',
        APP_ID: '900', GUILD_ID: '1', ROLE_ADMIN: '13', ROLE_MODERATOR: '12', ROLE_HELPER: '11', ROLE_NEWS: '10', ROLE_LIBRARY: '',
        CH_WELCOME: '19', CH_NEWS: '20', CH_HELP: '23', CH_MODERATORS: '21', CH_LOG: '22',
        CAT_STAFF: '40', CH_CASES: '41', CH_TRAINING: '42', CH_ADMIN: '43', CH_GUIDE_HELPER: '45', CH_GUIDE_MODERATOR: '46', CH_GUIDE_ADMIN: '', CH_STAFF_VOICE: '47'
      }
    }
  })],
  test: { include: ['test/**/*.test.ts'] }
}));
