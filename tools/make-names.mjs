// Writes web/posts/names.json: the English names of what a shared build can hold (weapons, Warframes, companions, mods,
// Arcanes), by game id: node tools/make-names.mjs <folder of the npm package warframe-public-export-plus> [<folder of the game's lists>]
// The second folder is for what is newer than the package: Digital Extremes' own lists (Export*_en.json, from
// https://content.warframe.com/PublicExport/), which only fill in ids the package doesn't have.
// Also writes web/posts/rarities.json: the mods of each rarity, for the border the game gives their cards.
// The names are the game's own (Digital Extremes' Public Export, as that package reads it; MIT licence). The page loads the
// file only when a post with a build is shown. Run it again after a game update that adds items.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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
const rarities = {};
const rare = (id, r) => { if (id.startsWith('/Lotus/') && /^[A-Z]{1,20}$/.test(r ?? '') && !Object.values(rarities).some((l) => l.has(id.slice(7)))) (rarities[r.toLowerCase()] ??= new Set()).add(id.slice(7)); };
for (const [id, x] of Object.entries(read('ExportUpgrades'))) rare(id, x.rarity);
// (The game's own lists hold line breaks inside words, which JSON does not allow.)
const own = (f) => { const at = process.argv[3] && join(process.argv[3], f + '_en.json'); return at && existsSync(at) ? JSON.parse(readFileSync(at, 'utf8').replace(/[\u0000-\u001f]/g, ' '))[f] ?? [] : []; };
for (const f of ['ExportWeapons', 'ExportWarframes', 'ExportSentinels', 'ExportUpgrades', 'ExportRelicArcane']) {
  for (const x of own(f)) {
    const id = String(x.uniqueName ?? ''), name = String(x.name ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    if (!id.startsWith('/Lotus/') || !name || x.relicRewards) continue;   // relics are in the Arcanes' list too
    out[id.slice(7)] ??= name;
    if (f === 'ExportUpgrades') rare(id, x.rarity);
  }
}
const list = Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync(fileURLToPath(new URL('../web/posts/names.json', import.meta.url)), JSON.stringify(list));
writeFileSync(fileURLToPath(new URL('../web/posts/rarities.json', import.meta.url)), JSON.stringify(Object.fromEntries(Object.entries(rarities).sort().map(([r, ids]) => [r, [...ids].sort()]))));
console.log(Object.keys(list).length + ' names');
