// Takes the identities that were deleted since out of a weekly copy, before it is put back (README, "The weekly copy"):
//   node tools/clean-copy.mjs <copy.sql> <marks.txt> <clean.sql>
// marks.txt: the names of the files under gone/ in the bucket pantheon-relay-backups, in any layout. It reads and writes only
// these files. What "Forget me" keeps stays: moderation actions, reports, the send-log entries they hold and the key log.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const KEPT = /^INSERT OR REPLACE INTO (actions|reports|mod_log|sendlog|klog|heads) /;
export function clean(copy, marks) {
  const gone = new Set(marks.match(/\b[0-9a-f]{64}\b/g) ?? []);
  const named = (line) => (line.match(/\b[0-9a-f]{64}\b/g) ?? []).some((fp) => gone.has(createHash('sha256').update(Buffer.from(fp, 'hex')).digest('hex')));
  // A value may hold a line break, so a row ends where the next one begins.
  return copy.split(/^(?=INSERT OR REPLACE INTO )/m).filter((row) => KEPT.test(row) || !named(row)).join('');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [copy, marks, out] = process.argv.slice(2);
  if (!out) { console.error('node tools/clean-copy.mjs <copy.sql> <marks.txt> <clean.sql>'); process.exit(1); }
  const before = readFileSync(copy, 'utf8'), after = clean(before, readFileSync(marks, 'utf8'));
  writeFileSync(out, after, { flag: 'wx' });
  const rows = (s) => (s.match(/^INSERT OR REPLACE INTO /gm) ?? []).length;
  console.log(`${rows(before) - rows(after)} of ${rows(before)} rows taken out.`);
}
