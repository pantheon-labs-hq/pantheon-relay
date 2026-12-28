// Writes web/posts/pictures.json and web/posts/pictures-more.json: where Digital Extremes' own server keeps the picture of
// each game thing, by game id: node tools/make-pictures.mjs <folder of the npm package warframe-public-export-plus>
// The first holds what a build or loadout can hold (the same things as names.json), the second everything else that a post
// about an item or a trade can name. The page loads a file only when a post needs it, and builds a picture's address from it
// alone, never from words in a post. Run it again after a game update, together with make-names.mjs: a picture that the game
// changed gets a new address.
// web/posts/glyphs.json holds the glyphs that players wear as profile pictures, in the same form.
// The form: { files: [address after PICTURES in view.js], ids: { id without /Lotus/: place in files } }.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.argv[2];
if (!dir) throw new Error('Name the package\'s folder.');
const read = (f) => JSON.parse(readFileSync(join(dir, f + '.json'), 'utf8')), images = read('ExportImages');
const BUILDS = ['ExportWeapons', 'ExportWarframes', 'ExportSentinels', 'ExportUpgrades', 'ExportArcanes', 'ExportRailjackWeapons'];
const MORE = ['ExportAvionics', 'ExportBundles', 'ExportCustoms', 'ExportDrones', 'ExportFlavour', 'ExportFusionBundles', 'ExportGear', 'ExportKeys', 'ExportRelics', 'ExportResources'];
const ADDRESS = /^\/Lotus\/[A-Za-z0-9_\-./' ]{1,300}\.(png|jpg)!00_[A-Za-z0-9_+-]{1,80}$/;

// Mods' pictures are named .png in the lists and kept as .jpg.
function address(icon) {
  if (typeof icon !== 'string') return '';
  const file = [icon, icon.replace(/\.png$/, '.jpg')].find((f) => images[f]?.contentHash);
  const all = file ? `${file}!${images[file].contentHash}` : '';
  return ADDRESS.test(all) && !all.includes('..') ? all.slice('/Lotus/'.length) : '';
}
const all = new Map();
function write(name, found) {
  const files = [...new Set(found.map((x) => x[1]))].sort(), place = new Map(files.map((f, i) => [f, i]));
  const ids = Object.fromEntries(found.sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, file]) => [id.slice('/Lotus/'.length), place.get(file)]));
  writeFileSync(fileURLToPath(new URL(`../web/posts/${name}.json`, import.meta.url)), JSON.stringify({ files, ids }));
  console.log(`${name}: ${found.length} things, ${files.length} pictures`);
}
function gather(lists, only = () => true) {
  const out = [];
  for (const f of lists) for (const [id, x] of Object.entries(read(f))) {
    const file = id.startsWith('/Lotus/') && only(id) && !all.has(id) ? address(x.icon) : '';
    if (file) { all.set(id, file); out.push([id, file]); }
  }
  return out;
}
write('pictures', gather(BUILDS));
const more = gather(MORE);
// A blueprint shows what it makes, as in the app.
for (const [id, x] of Object.entries(read('ExportRecipes'))) {
  const file = all.has(id) ? '' : all.get(x.resultType);
  if (file) { all.set(id, file); more.push([id, file]); }
}
write('pictures-more', more);
all.clear();
write('glyphs', gather(['ExportFlavour'], (id) => id.includes('/AvatarImages/')));
