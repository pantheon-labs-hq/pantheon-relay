// Every command as Discord is told about it. The bot sends this list itself when it has changed (src/watch.ts).
// Staff commands are shown only to people with View Audit Log, which each staff role holds and players don't.
// That only hides them: whether a person may really use one is decided in src/roles.ts, on every use.
import { HELP } from './text';
import { CHOICES } from './votes';

const VIEW_AUDIT_LOG = String(1 << 7);
const STRING = 3, INTEGER = 4, BOOLEAN = 5, USER = 6, SUB = 1;
const pick = (o: Record<string, string | number>) => Object.entries(o).map(([name, value]) => ({ name, value }));
const user = (description = 'Who') => ({ type: USER, name: 'user', description, required: true });
const reason = { type: STRING, name: 'reason', description: 'Why. The person sees this.', required: true, min_length: 3, max_length: 400 };
const staff = (name: string, description: string, options: object[]) => ({ name, description, options, default_member_permissions: VIEW_AUDIT_LOG, contexts: [0] });
const open = (name: string, description: string, options: object[] = []) => ({ name, description, options, contexts: [0] });

export const REPORT = 'Report to moderators', SUGGEST = 'Suggest for the spotlight';
export const TIMEOUTS: Record<string, number> = { '10 minutes': 10, '1 hour': 60, '1 day': 1440, '1 week': 10080, '4 weeks (the longest)': 40310 };
export const BAN_DAYS: Record<string, number> = { '1 day': 1, '1 week': 7, '30 days': 30, 'For good': 0 };
export const MARKS = ['Answered', 'Planned', 'Fixed', 'Released', 'Closed'];

/** What nominated words can be about, in the words of the voice alerts (src/voice.ts). */
const ABOUT = pick({ 'Insult': 'insult', 'Heated or rude talk': 'rude', 'Threat': 'threat', 'Hate speech': 'hate', 'Sexual talk about a minor': 'minor', 'Private details of a person': 'private_details',
  'Selling or advertising': 'advertising', 'Somebody may want to hurt themselves (voice only)': 'self_harm', 'Something else': 'own_word' });

export const COMMANDS = [
  open('ask', 'Ask anything about Pantheon, in your own words', [{ type: STRING, name: 'question', description: 'Your question', required: true, min_length: 2, max_length: 200 }]),
  open('help', 'Common questions about Pantheon', [{ type: STRING, name: 'about', description: 'What about?', required: true, choices: Object.entries(HELP).map(([value, h]) => ({ name: h.name, value })) }]),
  open('report', 'Report a problem in Pantheon, privately'),
  open('idea', 'Share an idea for Pantheon, privately'),
  open('status', 'The newest version, known problems, and whether the server is up'),
  open('notify', 'Be mentioned when a new version is out, or stop that'),
  open('ticket', 'Talk to the staff in a private room'),
  open('credit', 'What you helped Pantheon with, and whether update posts name you'),
  { name: REPORT, type: 3, contexts: [0] },
  { name: REPORT, type: 2, contexts: [0] },
  { name: SUGGEST, type: 3, contexts: [0] },

  staff('warn', 'Warn someone', [user(), reason]),
  staff('timeout', 'Stop someone from writing for a while (Helpers: up to 1 hour)', [user(), { type: INTEGER, name: 'length', description: 'For how long', required: true, choices: pick(TIMEOUTS) }, reason]),
  staff('untimeout', 'End a timeout early', [user(), reason]),
  staff('kick', 'Remove someone; they can come back with an invite', [user(), reason]),
  staff('ban', 'Ban someone; for good takes a second Moderator or Admin', [user('Who (an id works for someone who already left)'), { type: INTEGER, name: 'length', description: 'For how long', required: true, choices: pick(BAN_DAYS) }, reason,
    { type: INTEGER, name: 'delete', description: 'Also delete what they wrote in the last...', choices: pick({ 'Hour': 3600, 'Day': 86400, 'Week': 604800 }) },
    { type: BOOLEAN, name: 'emergency', description: 'For good, at once; the others look at it afterwards' }]),
  staff('unban', 'Lift a ban', [user("The person's id"), reason]),
  staff('clear', 'Delete recent messages in this channel', [{ type: INTEGER, name: 'count', description: 'How many of the last 100 messages', required: true, min_value: 1, max_value: 100 }, { type: USER, name: 'user', description: 'Only messages of this person' }]),
  staff('history', 'What the staff did about someone in the last year', [user()]),
  staff('pardon', 'Strike out a warning given by mistake', [{ type: INTEGER, name: 'case', description: 'The case number', required: true, min_value: 1 }, reason]),
  staff('mark', 'Mark this help or idea post and tell its author', [{ type: STRING, name: 'as', description: 'What it is now', required: true, choices: MARKS.map((m) => ({ name: m, value: m })) }]),
  staff('case', 'Open a post about a difficult case, to decide together', [user(), { type: STRING, name: 'reason', description: 'What it is about. Only the staff see this.', required: true, min_length: 3, max_length: 1000 }]),
  staff('sop', "The staff's handbook: ask it something, or pick a section", [{ type: STRING, name: 'question', description: 'Your question; leave it out to see all sections', max_length: 200 }]),
  staff('rights', 'What each staff role may do', []),
  staff('training', 'Practise with made-up cases', []),
  staff('meeting', 'Start a staff meeting that the voice bot writes down and sums up', [{ type: USER, name: 'leader', description: 'Who leads it; left out, the one with the highest role' }]),
  staff('nominate', 'Nominate words that the bots missed for the library', [
    { type: STRING, name: 'words', description: 'The word or phrase, as it was said or written', required: true, min_length: 2, max_length: 60 },
    { type: STRING, name: 'kind', description: 'What it is', required: true, choices: ABOUT },
    { type: STRING, name: 'where', description: 'Where it was missed', required: true, choices: [{ name: 'Voice', value: 'voice' }, { name: 'Written chat', value: 'chat' }, { name: 'Both', value: 'both' }] },
    { type: STRING, name: 'reason', description: 'Why it belongs there. Please name nobody.', required: true, min_length: 3, max_length: 300 }]),
  staff('thank', 'Thank a player who helped: gives a role, and asks for a name for the update post', [user(),
    { type: STRING, name: 'kind', description: 'How they helped', required: true, choices: pick({ 'An idea (Idea maker)': 'idea', 'Found a bug (Bug hunter)': 'bug', 'Maps (Map maker)': 'map' }) },
    { type: STRING, name: 'what', description: 'With what, in a few words. The person sees this, and others may too.', required: true, min_length: 3, max_length: 150 }]),
  staff('credits', 'Who is still to be named in an update post', [{ type: STRING, name: 'used', description: 'The numbers that are in a post now', max_length: 200 }]),
  staff('vote', 'Let everyone vote on a small next feature, in the news channel', [
    { type: STRING, name: 'question', description: 'The question', required: true, min_length: 5, max_length: 300 },
    ...CHOICES.map((name, n) => ({ type: STRING, name, description: `The ${name} choice`, required: n < 2, min_length: 1, max_length: 55 })),
    { type: INTEGER, name: 'days', description: 'For how many days; left out, a week', min_value: 1, max_value: 14 }]),
  staff('known', 'The known problems /status shows', [
    { type: SUB, name: 'add', description: 'Add one', options: [{ type: STRING, name: 'text', description: 'In one line', required: true, min_length: 5, max_length: 200 }] },
    { type: SUB, name: 'remove', description: 'Remove one', options: [{ type: INTEGER, name: 'number', description: 'Its number in /status', required: true, min_value: 1 }] }]),
  staff('dashboard', 'The bot\'s settings and numbers (owner only)', []),
  staff('role', 'Give or take a staff role', ['give', 'take'].map((name) => ({ type: SUB, name, description: `${name === 'give' ? 'Give' : 'Take'} a staff role`, options: [user(), { type: STRING, name: 'role', description: 'Which', required: true, choices: pick({ Helper: 'helper', Moderator: 'moderator' }) }] })))
];
