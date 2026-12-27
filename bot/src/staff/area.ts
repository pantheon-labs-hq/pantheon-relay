// The staff's own part of the server: which channels belong to it, and since when the bot may write about people there.
import type { Env, Interaction } from '../env';
import { getState } from '../state';

export interface Place { channel?: string; parent?: string }
export const placeOf = (i: Interaction): Place => ({ channel: i.channel_id, parent: i.channel?.parent_id ?? undefined });
const among = (p: Place, ids: string[]) => ids.some((id) => id !== '' && (id === p.channel || id === p.parent));

/** A channel of the staff's, or a post or thread in one. */
export const staffArea = (env: Env, p: Place): boolean => among(p, [env.CAT_STAFF, env.CH_CASES, env.CH_TRAINING, env.CH_ADMIN, env.CH_MODERATORS]);
/** Where /clear deletes nothing: the staff's channels, whose lines are a record, and those that only the bot and the owner write in. */
export const keptWhole = (env: Env, p: Place): boolean => staffArea(env, p) || among(p, [env.CH_LOG, env.CH_NEWS, env.CH_WELCOME]);
export const training = (env: Env, p: Place): boolean => among(p, [env.CH_TRAINING]);
export const ELSEWHERE = 'Use this in one of the staff channels.';

/** Case posts and ban requests hold more about a person than notice 7 says: they start with the notice that names them. */
export const NOTICE_WITH_STAFF = 8;
export const noticed = async (env: Env, version = NOTICE_WITH_STAFF): Promise<boolean> => Number((await getState(env, 'notice')) ?? 0) >= version;
