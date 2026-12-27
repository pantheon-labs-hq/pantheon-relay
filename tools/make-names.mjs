// Writes web/posts/names.json: the English names of what a shared build can hold (weapons, Warframes, companions, mods,
// Arcanes), by game id: node tools/make-names.mjs <folder of the npm package warframe-public-export-plus>
// The names are the game's own (Digital Extremes' Public Export, as that package reads it; MIT licence). The page loads the
// file only when a post with a build is shown. Run it again after a game update that adds items.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.argv[2];
if (!dir) throw new Error('Name the package\'s folder.');
const read = (f) => JSON.parse(readFileSync(join(dir, f + '.json'), 'utf8')), words = read('dict.en'), out = {};
for (const f of ['ExportWeapons', 'ExportWarframes', 'ExportSentinels', 'ExportUpgrades', 'ExportArcanes', 'ExportRailjackWeapons']) {
  for (const [id, x] of Object.entries(read(f))) {
    const name = String(words[x.name] ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (name && !name.startsWith('/')) out[id.replace('/Lotus/', '')] = name;
  }
}
const list = Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync(fileURLToPath(new URL('../web/posts/names.json', import.meta.url)), JSON.stringify(list));
console.log(Object.keys(list).length + ' names');
