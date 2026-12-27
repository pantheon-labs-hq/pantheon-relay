// What the voice bot listens for, for the owner's page Voice. The PC makes this from the lists it really uses and sends it
// here, because this repository is public: no word of it may stand in the code, the tests or the change log.
import type { Env } from './env';
import { getState, setState } from './state';

export const HOW = ['words', 'ai', 'words+ai', 'sound', 'count'];
export const LARGEST_LIBRARY = 400_000, MOST_LISTED = 5000;
export interface List { name: string; words: string[] }
export interface Kind { kind: string; catches: string; how: string; after: string; missed: string[]; lists: List[] }
export interface Library { id: string; at: number; missed: string[]; kinds: Kind[] }

const text = (v: unknown, most: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, most);
const list = (v: unknown, most: number): unknown[] => (Array.isArray(v) ? v.slice(0, most) : []);
const texts = (v: unknown, most: number, long: number) => list(v, most).map((x) => text(x, long)).filter(Boolean);

/** The library as it is kept, or null when it can't be read. Kinds that nobody here knows are left out. */
export function readLibrary(v: unknown, known: string[], now: number): Library | null {
  const l = v as Partial<Record<keyof Library, unknown>> | undefined;
  if (!l || !/^[0-9a-f]{16,64}$/.test(String(l.id)) || !Array.isArray(l.kinds)) return null;
  let room = MOST_LISTED;
  const kinds = (list(l.kinds, 40) as (Record<string, unknown> | null)[]).filter((k) => k && known.includes(String(k.kind))).map((k) => ({
    kind: String(k!.kind), catches: text(k!.catches, 400), how: HOW.includes(String(k!.how)) ? String(k!.how) : '', after: text(k!.after, 400), missed: texts(k!.missed, 10, 400),
    lists: (list(k!.lists, 20) as (Record<string, unknown> | null)[]).filter(Boolean).map((x) => {
      const words = texts(x!.words, room, 80);
      room -= words.length;
      return { name: text(x!.name, 80), words };
    })
  }));
  return { id: String(l.id), at: now, missed: texts(l.missed, 10, 400), kinds };
}

/** Which library is here, so that the PC sends its own only when it is another one. */
export const libraryId = (env: Env) => getState(env, 'voice_library_id');
export async function keepLibrary(env: Env, l: Library): Promise<void> {
  await setState(env, 'voice_library', JSON.stringify(l));
  await setState(env, 'voice_library_id', l.id);   // last: a cut in between means that it is sent again
}
export const library = async (env: Env): Promise<Library | null> => JSON.parse((await getState(env, 'voice_library')) ?? 'null') as Library | null;
