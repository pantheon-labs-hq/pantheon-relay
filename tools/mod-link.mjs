// Makes a link into the moderation page with the admin key, without Pantheon (a new PC, or the spare key on the USB stick):
//   node tools/mod-link.mjs <admin key file> [relay address]
// The key signs this one request here and is not sent. The link works once, for 10 minutes: open it on the device to add.
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [file, relay = 'https://relay.pantheon-labs-hq.com'] = process.argv.slice(2);
if (!file) { console.error('Use: node tools/mod-link.mjs <admin key file> [relay address]'); process.exit(1); }
const key = createPrivateKey({ key: Buffer.from(readFileSync(file, 'utf8').trim(), 'base64url'), format: 'der', type: 'pkcs8' });
const pub = createPublicKey(key).export({ format: 'jwk' }).x, url = new URL('/v1/admin/door', relay), ms = String(Date.now()), nonce = randomBytes(16), body = '{}';
// The bytes src/auth.ts checks: each part after the first with its length in front.
const lp = (b) => { const n = Buffer.alloc(4); n.writeUInt32BE(b.length); return Buffer.concat([n, b]); };
const parts = ['POST', url.pathname, ms, nonce, createHash('sha256').update(body).digest(), url.host.toLowerCase(), Buffer.from(pub, 'base64url')];
const signed = sign(null, Buffer.concat([Buffer.from('PNADM1'), ...parts.map((p) => lp(Buffer.from(p)))]), key);
const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pnth-admin': ['1', pub, ms, nonce.toString('base64url'), signed.toString('base64url')].join('.') }, body });
const o = await r.json();
if (!r.ok) { console.error(`The relay said no: ${o.message}`); process.exit(1); }
console.log(`Open this once, within 10 minutes, on the device to add:\n${o.url}`);
