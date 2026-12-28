// What a map tile is for: tags (extraction, a Spy vault, where the defense target stands), without the page.
// A tag as the relay keeps it: { kind, mission, label, n, of, at, by }, all but kind left out when empty. kind: a word from an open
// list. mission: the game's code of the mission type it holds for, none for any. label: a letter or number (vault A). n, of: seen in
// n of the missions that had the tile. by: none when players' Pantheons learned it, 'yes' for a person's word, 'no' when a person
// says it is wrong. spots: [[x, y, n], ...], the exact places on the tile, as a door's, the strongest first; n: in how many missions
// it was seen there, 0 for a place a person set or confirmed. On a tag with a person's yes, a spot with n above 0 is still only
// learned. gone: [[x, y], ...], places the owner says are wrong. at: the first spot, all that an older Pantheon sends.
// A decision carries only the tags the owner said something of. A tag with only gone and no by says nothing of the tag itself.
// On this page a spot is { at, n, was }, a wrong place { at, was }; was: the n it was learned with, so that it can be taken back.
// The words are Pantheon's (app/data/tile-tags.json and vocab.json there): copy a change from there, so both pages say the same.
// A kind: its name, and the missions it goes with.
export const KINDS = {'bypass-console': ['Security Bypass console', 'MT_SURVIVAL'], 'bypass-key': ['Security Bypass spot', 'MT_SURVIVAL'], console: ['Console'], 'spy-console': ['Spy data console', 'MT_INTEL'], 'alarm-panel': ['Alarm panel'], crucible: ['Alchemy crucible', 'MT_ALCHEMY'], 'ascension-shaft': ['Ascension shaft', 'MT_ASCENSION'], 'boss-first-objective': ['Before the boss', 'MT_ASSASSINATION'], 'big-room': ['Big room'], 'boss-arena': ['Boss arena', 'MT_ASSASSINATION'], 'capture-room': ['Capture target room', 'MT_CAPTURE'], 'convoy-route': ['Convoy route', 'MT_CONVOY_DEFENSE'], 'coolant-station': ['Coolant station', 'MT_SABOTAGE'], 'deception-console': ['Datamass console', 'MT_SABOTAGE'], 'defense-target': ['Defense target', 'MT_DEFENSE'], conduit: ['Disruption conduit', 'MT_ARTIFACT'], 'dormant-angel': ['Dormant Void Angel'], 'drilling-machine': ['Drilling machine', 'MT_SABOTAGE'], 'engineer-stop': ['Engineer Defense stop', 'MT_MOBILE_DEFENSE'], 'dig-site': ['Excavator dig site', 'MT_EXCAVATE'], exodamper: ['Exodamper', 'MT_ARMAGEDDON'], exolizer: ['Exolizer', 'MT_VOID_CASCADE'], extraction: ['Extraction'], 'faceoff-objective': ['Faceoff objective', 'MT_PVPVE'], 'assault-room': ['Fortress assault room', 'MT_ASSAULT'], 'gas-city-reactor': ['Gas City reactor', 'MT_SABOTAGE'], hallway: ['Hallway'], 'hijack-path': ['Hijack path', 'MT_RETRIEVAL'], 'hijack-start': ['Hijack start', 'MT_RETRIEVAL'], 'salvage-console': ['Infested Salvage console', 'MT_PURIFY'], 'infested-hive': ['Infested hive', 'MT_HIVE', 'MT_SABOTAGE'], 'interception-tower': ['Interception tower', 'MT_TERRITORY'], 'kalymos-stop': ['Legacyte tracking spot', 'MT_ENDLESS_CAPTURE'], 'life-support-tower': ['Life support tower', 'MT_SURVIVAL'], 'little-room': ['Little room'], 'mayhem-goods': ['Mayhem goods', 'MT_MAYHEM'], 'med-booster': ['Med Booster', 'MT_EVACUATION'], 'medallion-spot': ['Medallion spot'], 'mirror-crystal': ['Mirror Defense objective', 'MT_DEFENSE'], 'mobile-defense-terminal': ['Mobile Defense terminal', 'MT_MOBILE_DEFENSE'], 'mote-collector': ['Mote collector', 'MT_ASCENSION'], 'netracell-start': ['Netracell start', 'MT_VAULTS'], 'netracell-console': ['Netracell terminal', 'MT_VAULTS'], 'netracell-vault': ['Netracell vault', 'MT_VAULTS'], 'offering-house': ['Offering house', 'MT_OFFERING'], 'paint-canvas': ['Paint canvas', 'MT_PAINT_FLOOD'], prison: ['Prison block', 'MT_RESCUE'], 'racket-kin': ['Racket Kin room', 'MT_RACKET'], reactor: ['Reactor or ship core', 'MT_SABOTAGE'], 'resource-cache': ['Resource cache spot', 'MT_SABOTAGE', 'MT_EXTERMINATION'], 'pump-room': ['Sealab pump room', 'MT_SABOTAGE'], shrine: ['Shrine', 'MT_OFFERING'], 'shuttle-bay': ['Shuttle bay', 'MT_EVACUATION'], 'side-room': ['Side room'], 'sister-beacon': ['Sister beacon', 'MT_ASCENSION'], 'small-connector': ['Small connector'], start: ['Spawn'], 'spy-vault': ['Spy vault', 'MT_INTEL'], stage: ['Stage to defend', 'MT_DEFENSE'], 'mission-start-console': ['Start terminal', 'MT_SURVIVAL', 'MT_ARTIFACT', 'MT_EVACUATION'], umbilix: ['Techrot Umbilix', 'MT_ENDLESS_CAPTURE'], 'toxin-injector': ['Toxin injector', 'MT_SABOTAGE'], 'toxin-mixer': ['Toxin mixer', 'MT_SABOTAGE'], 'vault-joker': ['Vault Joker', 'MT_INTEL'], 'vault-code-console': ['Vault code console', 'MT_INTEL'], 'vault-door-console': ['Vault door console', 'MT_INTEL'], 'eternal-relic': ['Void Armageddon relic', 'MT_ARMAGEDDON'], 'void-portal': ['Void portal', 'MT_SABOTAGE'], 'void-rupture': ['Void rupture', 'MT_CORRUPTION']};
// What most tiles are, one button each: where players spawn, extraction, or a shape. A tile has one shape at most.
export const SHAPES = ['big-room', 'small-connector', 'hallway', 'little-room'], GENERAL = ['start', 'extraction', ...SHAPES];
export const isShape = (t) => SHAPES.includes(t.kind);
const general = (kind) => (t) => t.kind === kind && !t.mission;
export const isSaid = (tags, kind) => tags.some((t) => general(kind)(t) && t.by === 'yes');
// Says it of the tile, or takes it back. A tag players' maps learned stays, without the owner's word.
export function say(tags, kind) {
  const back = (list) => { for (const t of list) takeBack(tags, t); };
  const had = tags.filter(general(kind));
  if (isSaid(tags, kind)) return back(had.filter((t) => t.by === 'yes'));
  if (SHAPES.includes(kind)) back(tags.filter(isShape));
  if (had.length && !SHAPES.includes(kind)) for (const t of had) t.by = 'yes'; else tags.push(openTag({ kind, by: 'yes' }));
}
export const MISSIONS = {MT_ALCHEMY: 'Alchemy', MT_ARENA: 'Arena', MT_ASCENSION: 'Ascension', MT_ASSASSINATION: 'Assassination', MT_ASSAULT: 'Assault', MT_SALVAGE: 'Ayatan Treasure Hunt', MT_CAPTURE: 'Capture', MT_PVP: 'Conclave', MT_CONVOY_DEFENSE: 'Convoy Defense', MT_SECTOR: 'Dark Sector', MT_COUNTER_INTEL: 'Deception', MT_EVACUATION: 'Defection', MT_DEFENSE: 'Defense', MT_ARTIFACT: 'Disruption', MT_EXCAVATE: 'Excavation', MT_EXTERMINATION: 'Exterminate', MT_PVPVE: 'Faceoff', MT_PAINT_FLOOD: 'Follie\'s Hunt', MT_LANDSCAPE: 'Free Roam', MT_RETRIEVAL: 'Hijack', MT_HIVE: 'Hive', MT_PURIFY: 'Infested Salvage', MT_TERRITORY: 'Interception', MT_JUNCTION: 'Junction', MT_ENDLESS_CAPTURE: 'Legacyte Harvest', MT_MAYHEM: 'Mayhem', MT_MOBILE_DEFENSE: 'Mobile Defense', MT_VAULTS: 'Netracells', MT_NIGHT_WALK: 'Nightwalk', MT_PURSUIT: 'Pursuit', MT_RACKET: 'Racket', MT_RAILJACK: 'Railjack', MT_RESCUE: 'Rescue', MT_HIGHWAY: 'Ringway', MT_RACE: 'Rush', MT_SABOTAGE: 'Sabotage', MT_ENDLESS_EXTERMINATION: 'Sanctuary Onslaught', MT_OFFERING: 'Shrine Defense', MT_INTEL: 'Spy', MT_SURVIVAL: 'Survival', MT_ENDLESS_DUVIRI: 'The Circuit', MT_DESCENT: 'The Descendia', MT_TAU_WAR: 'The Perita Rebellion', MT_ARMAGEDDON: 'Void Armageddon', MT_VOID_CASCADE: 'Void Cascade', MT_CORRUPTION: 'Void Flood'};
export const TAGS_MOST = 16;
const own = (list, key) => (Object.hasOwn(list, key) ? list[key] : key);   // (a word this page doesn't know is shown as it is)
// Two spots nearer than this are one, in map pixels: the weekly program's own measure.
export const SPOT = 12, SPOTS_MOST = 32;
const near = (at, list) => list.find((x) => Math.hypot(x.at[0] - at[0], x.at[1] - at[1]) <= SPOT);
export const openTag = (t) => ({ kind: t.kind, mission: t.mission || '', label: t.label || '', n: t.n || 0, of: t.of || 0, by: t.by || '',
  spots: (t.spots?.length ? t.spots : t.at ? [[...t.at, t.by === 'yes' ? 0 : t.n || 0]] : []).map(([x, y, n]) => ({ at: [x, y], n: n || 0, was: n || 0 })), gone: (t.gone || []).map(([x, y]) => ({ at: [x, y], was: 0 })) });
export function closeTag(t) {
  const whole = (x) => x.at.map(Math.round), spots = [...t.spots].sort((a, b) => !b.n - !a.n || b.n - a.n).map((x) => [...whole(x), x.n]);
  return { kind: t.kind, ...(t.mission && { mission: t.mission }), ...(t.label && { label: t.label }), ...(t.n && { n: t.n, of: t.of }), ...(spots.length && { at: spots[0].slice(0, 2), spots }), ...(t.gone.length && { gone: t.gone.map(whole) }), ...(t.by && { by: t.by }) };
}
// Whether the owner said something of it, so that it belongs in a decision.
export const told = (t) => !!t.by || (t.gone.length > 0 && t.n > 0);
// Players' word for a tag, put beside what is there: one tag for each kind, mission and label, with all its spots. What the
// owner said of a place stays, and remembers that players' maps had learned it.
export function meet(tags, t) {
  const had = tags.find((x) => sameTag(x, t));
  if (!had) { tags.push(t); return; }
  if (t.n > had.n) { had.n = t.n; had.of = Math.max(t.of, t.n); }
  had.by ||= t.by;
  for (const x of t.spots) { const own = near(x.at, had.gone) || near(x.at, had.spots); if (own) { own.was = Math.max(own.was, x.was); if (own.n) own.n = Math.max(own.n, x.n); } else if (had.spots.length < SPOTS_MOST) had.spots.push(x); }
  for (const x of t.gone) if (!near(x.at, had.gone) && !near(x.at, had.spots)) had.gone.push(x);
}
export const openTags = (list) => { const tags = []; for (const t of list || []) meet(tags, openTag(t)); return tags; };
// A spot the owner sets: a learned one there is confirmed, and a place called wrong before no longer is.
// False when the tag has no room for another.
export function setSpot(t, at) {
  const had = near(at, t.spots);
  if (!had && t.spots.length >= SPOTS_MOST) return false;
  const gone = near(at, t.gone);
  t.gone = t.gone.filter((x) => !near(at, [x]));
  if (had) Object.assign(had, { at: at.map(Math.round), n: 0 }); else t.spots.push({ at: at.map(Math.round), n: 0, was: gone?.was || 0 });
  t.by = 'yes'; return true;
}
// A spot that isn't there. A learned one is remembered as wrong, or players' maps would bring it back; that says nothing of the tag.
export function dropSpot(t, spot) {
  if (spot.was && t.gone.length >= SPOTS_MOST) return false;
  t.spots.splice(t.spots.indexOf(spot), 1);
  if (spot.was) t.gone.push({ at: spot.at, was: spot.was });
  return true;
}
// To a new place. Only a short way: it is the same spot, set more exactly.
export function moveSpot(t, spot, at) {
  const to = { at: at.map(Math.round), n: 0, was: 0 };
  if (near(at, [spot])) to.was = spot.was; else if (spot.was) { if (t.gone.length >= SPOTS_MOST) return false; t.gone.push({ at: spot.at, was: spot.was }); }
  t.spots[t.spots.indexOf(spot)] = to; t.spots = t.spots.filter((x) => x === to || !near(to.at, [x])); t.gone = t.gone.filter((x) => !near(to.at, [x]));
  t.by = 'yes'; return true;
}
// Everything the owner said of a tag goes: a learned one is as players' maps have it, another one is gone.
export function takeBack(tags, t) {
  if (!t.n) { tags.splice(tags.indexOf(t), 1); return; }
  t.by = ''; t.spots = [...t.spots, ...t.gone].filter((x) => x.was).map((x) => ({ at: x.at, n: x.was, was: x.was })); t.gone = [];
}
// A tag on a tile of several parts: each part gets the spots that lie in it (home: a place's part, -1 for none). A tag without a
// spot is on every part, for the owner to take away where it doesn't belong. A part with only a wrong place gets no yes from it.
export function shared(t, parts, home) {
  return Array.from({ length: parts }, (_, i) => {
    const here = (list) => list.filter((x) => home(x.at) === i).map((x) => ({ ...x })), one = { ...t, spots: here(t.spots), gone: here(t.gone) };
    if (!t.spots.length || one.spots.length) return one;
    return one.gone.length && t.n ? { ...one, by: '' } : null;
  });
}
export const tagName = (t) => (Object.hasOwn(KINDS, t.kind) ? KINDS[t.kind][0] : t.kind[0].toUpperCase() + t.kind.slice(1).replace(/-/g, ' ')) + (t.label ? ` ${t.label}` : '');
export const tagMission = (t) => (t.mission ? own(MISSIONS, t.mission) : 'Any mission');
export const seen = (t) => (!t.n ? '' : t.n === 1 ? 'seen once' : t.n >= 3 && t.n >= 0.8 * t.of ? `always here (${t.n} of ${t.of})` : `possible spot (${t.n} of ${t.of})`);
export const sameTag = (a, b) => a.kind === b.kind && a.mission === b.mission && a.label === b.label;
