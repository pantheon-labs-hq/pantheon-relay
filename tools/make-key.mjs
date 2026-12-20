// Makes an Ed25519 key for the relay: the log key (for `wrangler secret put LOG_KEY`) or an admin key.
//   node tools/make-key.mjs log | npx wrangler secret put LOG_KEY
//       the private key goes straight into Cloudflare's secret store and is never shown or saved
//   node tools/make-key.mjs admin <file outside this folder>
//       writes the private key (PKCS#8, base64url) to that file and prints the public key for ADMIN_KEYS
// Nothing here talks to the network.
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, relative, isAbsolute, dirname } from 'node:path';

const [kind, file] = process.argv.slice(2);
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const priv = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
const pub = publicKey.export({ format: 'jwk' }).x;

if (kind === 'log') {
  process.stdout.write(priv);
  process.stderr.write('\nlog key made; its public half (shown in /v1/info once deployed): ' + pub + '\n');
} else if (kind === 'admin' && file) {
  // On Windows a path on another drive (a USB stick) has no relative form: relative() returns it whole.
  const path = resolve(file), rel = relative(resolve('.'), path);
  const inRepo = rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  if (inRepo) { console.error('Refused: keep the admin key outside this repository folder.'); process.exit(1); }
  if (existsSync(path)) { console.error('Refused: that file already exists.'); process.exit(1); }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, priv + '\n', { flag: 'wx' });
  console.log('Admin private key written to ' + path + '. Public key, for ADMIN_KEYS:\n' + pub);
} else {
  console.error('Use: node tools/make-key.mjs log | npx wrangler secret put LOG_KEY\n  or: node tools/make-key.mjs admin <file outside this folder>');
  process.exit(1);
}
