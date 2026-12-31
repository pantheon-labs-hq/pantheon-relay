// Who may do what. The staff roles hold no kick, ban or timeout permission in Discord itself: these run through the
// bot, which checks the ladder here, asks for a reason and writes each one down.
import type { Env, Member } from './env';

export const PLAYER = 0, HELPER = 1, MODERATOR = 2, ADMIN = 3, OWNER = 4;
export const RANK_NAMES = ['Player', 'Helper', 'Moderator', 'Admin', 'Owner'];
const ADMINISTRATOR = 1n << 3n;

/** The rung a member stands on. The server's owner (and anyone with Administrator) holds every permission bit. */
export function rank(env: Env, m: Member | undefined): number {
  if (!m) return PLAYER;
  if ((BigInt(m.permissions ?? '0') & ADMINISTRATOR) !== 0n) return OWNER;
  const has = (id: string) => id !== '' && m.roles.includes(id);
  return has(env.ROLE_ADMIN) ? ADMIN : has(env.ROLE_MODERATOR) ? MODERATOR : has(env.ROLE_HELPER) ? HELPER : PLAYER;
}

/** The lowest rung for each staff command. A command that is not here is for everyone. */
export const NEEDS: Record<string, number> = {
  warn: HELPER, timeout: HELPER, history: HELPER, mark: HELPER, sop: HELPER, rights: HELPER, training: HELPER, case: HELPER, meeting: HELPER,
  untimeout: MODERATOR, kick: MODERATOR, ban: MODERATOR, unban: MODERATOR, clear: MODERATOR, pardon: MODERATOR, known: MODERATOR, nominate: MODERATOR, thank: MODERATOR, credits: MODERATOR,
  role: ADMIN, vote: ADMIN,
  dashboard: OWNER   // and there Discord itself is asked who the owner is (src/signin.ts)
};

/** Why this staff member can't act on that person, or null when they can. Nobody acts on their own rung or above. */
export function refusal(env: Env, me: { id: string, rank: number }, them: { id: string, member?: Member }): string | null {
  if (them.id === me.id) return "You can't do that to yourself.";
  if (them.id === env.APP_ID) return "I can't do that to myself.";
  const theirs = rank(env, them.member);
  return theirs >= me.rank ? `That person is ${theirs === OWNER ? 'the owner' : `${theirs === ADMIN ? 'an' : 'a'} ${RANK_NAMES[theirs]}`}. You can only act on people below your own role.` : null;
}
