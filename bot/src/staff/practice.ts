// In the training channel the staff commands only say what they would do. Nobody is touched, told or looked up, and
// nothing is written down.
import type { Env } from '../env';
import { BAN_DAYS, TIMEOUTS } from '../commands';
import type { Ask } from '../moderation';
import { limit } from '../settings';
import { HELPER, OWNER, refusal } from '../roles';

const label = (list: Record<string, number>, n: number) => (Object.keys(list).find((k) => list[k] === n) ?? String(n)).toLowerCase();
/** Commands that read or teach work as usual there. */
export const AS_USUAL = new Set(['sop', 'rights', 'training', 'dashboard']);

export function practice(env: Env, name: string, a: Ask): string {
  const them = a.target?.name ?? 'them', reason = a.get<string>('reason'), length = a.get<number>('length') ?? 0;
  const would = (): string => {
    // Practising on yourself is fine: you play someone below you.
    const no = a.target && a.target.id !== a.me.id && !['clear', 'history'].includes(name) ? refusal(env, { id: a.me.id, rank: a.rank }, a.target) : null;
    if (no) return `I would refuse: ${no}`;
    switch (name) {
      case 'warn': return `I would warn ${them}, tell them why by direct message, and write a case.`;
      case 'timeout': return a.rank === HELPER && length > limit(env, 'HELPER_TIMEOUT') ? `I would refuse: a Helper can time someone out for up to ${limit(env, 'HELPER_TIMEOUT')} minutes.` : `${them} could not write for ${label(TIMEOUTS, length)}. I would tell them why and write a case.`;
      case 'untimeout': return `${them} could write again. I would tell them and write a case.`;
      case 'kick': return `I would remove ${them} from the server. They could come back with an invite.`;
      case 'ban':
        if (length) return `I would ban ${them} for ${label(BAN_DAYS, length)}, and lift the ban by myself after that.`;
        if (a.rank === OWNER) return `I would ban ${them} for good.`;
        return a.get<boolean>('emergency') ? `I would ban ${them} for good at once, and ask another Moderator or Admin to look at it afterwards.`
          : `I would time ${them} out for a day and ask in the moderators' channel. A second Moderator or Admin has to agree before the ban.`;
      case 'unban': return `I would lift the ban, so that ${them} can join again.`;
      case 'clear': return `I would delete up to ${a.get<number>('count')} of the last 100 messages in the channel${a.target ? `, only those of ${them}` : ''}.`;
      case 'history': return `I would show you the warnings, timeouts, kicks and bans of ${them} in the last year. Made-up example:\n**12** warning, 3 days ago: Kept posting spam`;
      case 'pardon': return `I would strike out case ${a.get<number>('case')}, if it is a warning that isn't about you, and tell the person.`;
      case 'case': return `I would open a post about ${them} in the cases forum, with what the staff did about them before.`;
      case 'mark': return `I would mark the post as ${a.get<string>('as')} and tell its author. For real, use it inside a help or ideas post.`;
      case 'known': return 'I would change the list of known problems that /status shows.';
      case 'thank': return `I would give ${them} a role for helping, thank them, and ask for a name for the update post.`;
      case 'credits': return 'I would list who is still to be named in an update post.';
      case 'vote': return 'I would start a vote in the news channel.';
      case 'role': return `I would ${a.sub} ${them} the ${a.get<string>('role') === 'moderator' ? 'Moderator' : 'Helper'} role.`.replace('take', 'take from');
      default: return 'I would run it.';
    }
  };
  return `**Training, nothing happened.** ${would()}${reason ? `\n**Reason they would see:** ${reason.replace(/\s+/g, ' ').trim()}` : ''}`;
}
