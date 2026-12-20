/** Asks the mirrors for a page of results: osu.direct first, catboy.best when it fails. */
import {
  matchesQuery,
  MIRRORS,
  PAGE_SIZE,
  parseSets,
  searchUrl,
  type MirrorName,
  type MirrorQuery,
  type MirrorSet,
} from '../core/mirror/search';

export interface SearchPage {
  mirror: MirrorName;
  sets: MirrorSet[];
  /** Where the next page starts, null at the end of the results. */
  next: number | null;
}

const TIMEOUT_MS = 15000;
/** Filters applied here can empty a page: the next ones are asked too, up to these many. */
const MAX_PAGES = 4;
const ENOUGH = 12;

async function ask(url: string, signal: AbortSignal): Promise<unknown> {
  const answer = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (!answer.ok) throw new Error(String(answer.status));
  return answer.json();
}

async function searchOn(
  mirror: MirrorName,
  query: MirrorQuery,
  offset: number,
  signal: AbortSignal,
): Promise<SearchPage> {
  // The order can shift between two pages: a set already found is not listed twice.
  const sets = new Map<number, MirrorSet>();
  let next: number | null = offset;
  for (let i = 0; i < MAX_PAGES && next !== null && sets.size < ENOUGH; i++) {
    const json = await ask(searchUrl(mirror, query, next), signal);
    for (const s of parseSets(json)) if (matchesQuery(s, query)) sets.set(s.id, s);
    next = Array.isArray(json) && json.length >= PAGE_SIZE ? next + PAGE_SIZE : null;
  }
  return { mirror, sets: [...sets.values()], next };
}

/** `mirror`: the one that gave the first page (the others order the results differently). */
export async function searchSets(
  query: MirrorQuery,
  offset: number,
  signal: AbortSignal,
  mirror?: MirrorName,
): Promise<SearchPage> {
  const errors: string[] = [];
  for (const m of mirror ? [mirror] : MIRRORS) {
    try {
      return await searchOn(m, query, offset, signal);
    } catch (e) {
      if (signal.aborted) throw e;
      errors.push(`${m}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  throw new Error(errors.join('; '));
}
