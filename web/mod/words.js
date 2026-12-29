// The moderation page's words and rules, without the page: what a report says, the steps, and the statement of reasons
// each step sends the player. Pantheon's own Moderation tab had these first (app/js/engine/social-moderation.js).
export const LANES = [['child', 'Child safety'], ['urgent', 'Threats and personal information'], ['normal', 'Everything else']];
export const REASONS = { harassment: 'Harassment or hate', sexual: 'Sexual content', threats: 'Threats', spam: 'Spam or a scam', impersonation: 'Pretending to be someone else',
  rmt: 'Real-money trading or account selling', cheating: 'Cheats or exploits offered', personal_info: 'Personal information about someone', child_safety: 'Child safety', other: 'Something else' };
export const RULES = [
  ['Rule 1 (be decent)', 'Rule 1: be decent (no harassment, hate, threats or slurs)'],
  ['Rule 2 (nothing that puts children at risk)', 'Rule 2: no sexual content, nothing that puts children at risk'],
  ['Rule 3 (no scams, real-money trading or cheats)', 'Rule 3: no scams, real-money trading, cheats or exploits'],
  ['Rule 4 (no personal information, no pretending)', 'Rule 4: no one else\'s personal information, no pretending to be someone else'],
  ['Rule 5 (no spam)', 'Rule 5: keep it about Warframe and friends; no spam'],
  ['The age rule (18 or older)', 'The age rule: players must be 18 or older']];
const RULE_FOR = { sexual: 1, child_safety: 1, rmt: 2, cheating: 2, personal_info: 3, impersonation: 3, spam: 4 };
export const ruleFor = (reason) => RULES[RULE_FOR[reason] ?? 0][0];
export const CLOSED = { actioned: 'Acted on', dismissed: 'Nothing broke the rules', abuse: 'Abuse of reports', open: 'Open' };
export const STEPS = {
  warn: { label: 'Warn', title: 'Warn this player', send: 'Send the warning' },
  limit: { label: 'Limit', title: 'Limit this player', send: 'Limit', days: [7, 30] },
  ban: { label: 'Ban', title: 'Ban this player', send: 'Ban', days: [7, 30, 0] },
  remove: { label: 'Remove the post', title: 'Remove this public post', send: 'Remove the post' },
  unban: { label: 'Lift', title: 'Lift the ban, limit or warning', send: 'Lift it' }
};

// A report's note, as Pantheon writes it ("About a post. It said: "...". The reporter's words."), in its three parts.
export function readNote(note) {
  const t = String(note || ''), m = /^About (a friend request|a squad post|a friend|a player|a post|a public post|a comment(?: \([^)]*\))?)\.\s*(?:It said: "([\s\S]*?)"\.(?=\s|$)\s*)?([\s\S]*)$/.exec(t);
  return m ? { what: m[1].replace(/ \(.*/, ''), said: m[2] || '', own: m[3] || '' } : { what: '', said: '', own: t };
}
export const span = (ms) => {
  const n = (x, w) => `${x} ${w}${x === 1 ? '' : 's'}`, m = Math.max(0, Math.round(ms / 6e4));
  return m < 1 ? 'less than a minute' : m < 60 ? n(m, 'minute') : m < 2880 ? n(Math.round(m / 60), 'hour') : n(Math.round(m / 1440), 'day');
};
// The statement of reasons the player gets (what, which rule, how long). The relay adds where to appeal.
export function notice(step, rule, days) {
  const of = `for breaking ${rule} of the Pantheon friends rules`, by = days ? ` It ends by itself after ${days} days.` : '';
  if (step === 'remove') return `A public post of yours was removed ${of}. Nothing else changes now. If it happens again, the next step is a warning or a limit.`;
  if (step === 'warn') return `This is a warning ${of}. Nothing else changes now; a warning lasts 90 days. If it happens again, the next step is a limit.`;
  if (step === 'limit') return `Your identity is limited for ${days} days ${of}: your friend requests wait in the "Filtered" list of the players you send them to.${by}`;
  if (step === 'ban') return `Your identity is banned from the relay ${days ? `for ${days} days` : 'for good'} ${of}: it cannot send, share or be found by name${days ? ' until then' : ''}.${by}`;
  return 'A ban, limit or warning on your identity has been lifted: you are in good standing again.';
}
export const STANDING = { good: ['In good standing', 'good'], warned: ['Warned', 'look'], limited: ['Limited', 'look'], banned: ['Banned', 'bad'] };
export const DID = { warn: 'Warned', limit: 'Limited', ban: 'Banned', unban: 'Lifted', remove: 'Removed a public post' };
export const LOGGED = { remove: 'Removed a public post', signin: 'Signed in', door: 'Sign-in link made', device: 'New device added', look: 'Looked up a player', traffic: 'Looked at traffic', grant: 'Decided on a player\'s daily limit', warn: 'Warned a player', limit: 'Limited a player', ban: 'Banned a player', unban: 'Lifted a ban, limit or warning',
  erase: 'Erased a player under 18', close: 'Closed a report', reopen: 'Opened a report again', staff: 'Changed who has access', errors: 'Marked error reports', tilesets: 'Changed the map tilesets', reviews: 'Sent decisions on map tiles to players' };

// A tileset's name is the planet and the game's folder ("KuvaFortress_Grineer"). Folders with another name in the game:
const FOLDERS = { Infestation: 'Infested Ship', EntratiLab: 'Albrecht\'s Laboratories', TauPrequel: 'Albrecht\'s Laboratories', Vania: 'H\u00f6llvania', TauFornax: 'Fornax', TauHighMoon: 'Perita', Zariman: 'Zariman Ten Zero', KuvaPath: 'Icebind' };
const apart = (s) => s.replace(/([a-z])(?=[A-Z])/g, '$1 ').replace(/_/g, ' ');
export function tileset(name) {
  const m = /^([A-Za-z0-9]+)_(.+)$/.exec(name), folder = m ? m[2] : name;
  return { place: m ? apart(m[1]).replace(/^Hollvania$/, 'H\u00f6llvania').replace(/^Albrechts Labs$/, 'Albrecht\'s Labs') : 'No planet', kind: FOLDERS[folder] || apart(folder) };
}

// What a room's code begins with, in words, as Pantheon has them (its app/data/labels.json, "rooms"; the longest beginning
// counts, and what follows is added). A code without words is not shown.
const ROOMS = {ConCorner: 'Corner passage', ConStraight: 'Straight passage', ConJunction: 'Junction', CapRoom: 'End room', ObjSpyVault: 'Spy vault', ObjTwinsBossArena: 'The Twins\' arena', Obj: 'Objective room', StreamingGarage: 'Garage', StreamingLandmark: 'Way to the landmark', Landmark: 'Landmark', Int: 'Room', TailorshopCorridor: 'Tailor shop corridor', InfHubChamberB: 'Second chamber', InfHubRearChamberExpansionStaircase: 'Rear chamber staircase', InfHubRearTransitionRoom: 'Rear passage room', InfHubStreamingConnector: 'Connecting passage', CapEW: 'End room, east to west', CapNS: 'End room, north to south', SafeCapEW: 'Safe end room, east to west', SafeCapNS: 'Safe end room, north to south', ConCross: 'Crossing', ConNSJunction: 'Junction, north to south', DeadEndEW: 'Dead end, east to west', DeadEndNS: 'Dead end, north to south', HubElevatorSpawn: 'Elevator to the hub', HubCasino: 'Lastbloom Lounge', HubDocks: 'Manifold 90-BF', HubJunkyard: 'Elder Rustgarden', RingwayDocksToCasino: 'Ringway, Manifold 90-BF to Lastbloom Lounge'};
export function roomName(code) {
  const c = String(code || '').split('/').pop(), key = Object.keys(ROOMS).filter((k) => c.startsWith(k) && !/^[a-z]/.test(c.slice(k.length))).sort((a, b) => b.length - a.length)[0];
  if (!key) return '';
  const rest = (c.slice(key.length).match(/[A-Z]+(?![a-z])|[A-Z][a-z]*|\d+/g) || []).join(' ');
  return ROOMS[key] + (rest ? `, ${rest}` : '');
}
