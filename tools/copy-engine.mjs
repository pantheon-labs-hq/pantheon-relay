// Copies the parts of the Pantheon app that the posts page needs, byte for byte, so that the page opens and checks what
// friends send exactly as the app does: node tools/copy-engine.mjs <the app's folder>
// Run it after a release that changed one of them. engine/from.json says which files and their SHA-256 (test/posts.test.ts
// checks them), so an edit made here by hand is noticed: change the app instead.
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FILES = ['social-codes', 'social-envelope', 'social-crypto', 'social-browser', 'share', 'social-profile', 'social-milestones', 'social-posts', 'vocab', 'looks', 'look-code', 'fashion', 'social-cards', 'social-threads', 'trail-map', 'replay-card', 'replay-card-view'];
const PAGE = ['replay-card-view'];   // these are in app/js, the others in app/js/engine
const app = process.argv[2], to = fileURLToPath(new URL('../web/posts/engine/', import.meta.url));
if (!app) throw new Error('Name the app\'s folder.');
const files = {};
for (const f of FILES) {
  const from = join(app, 'app', 'js', PAGE.includes(f) ? '' : 'engine', f + '.js');
  copyFileSync(from, join(to, f + '.js'));
  files[f + '.js'] = createHash('sha256').update(readFileSync(from)).digest('hex');
}
writeFileSync(join(to, 'from.json'), JSON.stringify({ note: 'Copied from the Pantheon app by tools/copy-engine.mjs. Do not edit here.', files }, null, 2) + '\n');
