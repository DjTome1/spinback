/**
 * Searching osu!mania sets on the public mirrors. Both answer with osu!'s own API v2 objects;
 * what differs is how much they can filter: osu.direct does it all, catboy.best (the spare one)
 * knows only words and status, so every filter is applied again here (`matchesQuery`). Pure.
 */
import { categoryOf, STAR_BANDS, type Category } from '../convert/params';
import { keysMatch, type CategoryFilter, type KeysFilter } from '../library/songs';

export const MIRRORS = ['osu.direct', 'catboy.best'] as const;
export type MirrorName = (typeof MIRRORS)[number];

export const STATUS_FILTERS = ['ranked', 'loved', 'any'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];
export const MIRROR_SORTS = ['plays', 'favourites', 'newest', 'relevance'] as const;
export type MirrorSort = (typeof MIRROR_SORTS)[number];

export interface MirrorQuery {
  text: string;
  status: StatusFilter;
  keys: KeysFilter;
  category: CategoryFilter;
  sort: MirrorSort;
}

export const DEFAULT_QUERY: MirrorQuery = {
  text: '',
  status: 'ranked',
  keys: 'all',
  category: 'all',
  sort: 'plays',
};

export interface MirrorDiff {
  id: number;
  version: string;
  keyCount: number;
  stars: number;
  category: Category;
  notes: number;
  lengthMs: number;
}

export interface MirrorSet {
  id: number;
  title: string;
  artist: string;
  creator: string;
  /** As osu! names it: ranked, approved, qualified, loved, pending, wip, graveyard. */
  status: string;
  bpm: number;
  plays: number;
  favourites: number;
  hasVideo: boolean;
  lengthMs: number;
  /** Its osu!mania difficulties, easiest first (never empty). */
  diffs: MirrorDiff[];
}

/** Sets asked at a time. */
export const PAGE_SIZE = 50;

const OSU_STATUS: Record<StatusFilter, readonly number[]> = {
  ranked: [1, 2], // ranked and approved
  loved: [4],
  any: [],
};

/** Filter expression of osu.direct (the part in square brackets). */
function directFilter(q: MirrorQuery): string {
  const all = ['nsfw = false'];
  const status = OSU_STATUS[q.status];
  if (status.length) all.push(`(${status.map((s) => `ranked = ${s}`).join(' OR ')})`);
  if (q.keys === 'many') all.push('beatmaps.cs >= 8');
  else if (q.keys !== 'all') all.push(`beatmaps.cs = ${q.keys}`);
  const stars = 'beatmaps.difficulty_rating';
  if (q.category === 'easy') all.push(`${stars} < ${STAR_BANDS.medium}`);
  if (q.category === 'medium')
    all.push(`${stars} >= ${STAR_BANDS.medium}`, `${stars} < ${STAR_BANDS.hard}`);
  if (q.category === 'hard') all.push(`${stars} >= ${STAR_BANDS.hard}`);
  return `[${all.join(' AND ')}]`;
}

const directSort = (q: MirrorQuery): string | null => {
  if (q.sort === 'plays') return 'play_count:desc';
  if (q.sort === 'favourites') return 'favourite_count:desc';
  // Maps never ranked have no ranking date.
  if (q.sort === 'newest') return q.status === 'any' ? 'last_updated:desc' : 'ranked_date:desc';
  return null;
};

/** Words as typed: square brackets would start a filter expression. */
const words = (text: string) => text.replace(/[[\]]/g, ' ').replace(/\s+/g, ' ').trim();

export function searchUrl(mirror: MirrorName, q: MirrorQuery, offset: number): string {
  const p = new URLSearchParams();
  if (mirror === 'osu.direct') {
    p.set('query', `${words(q.text)} ${directFilter(q)}`.trim());
    p.set('mode', '3');
    p.set('amount', String(PAGE_SIZE));
    p.set('offset', String(offset));
    const sort = directSort(q);
    if (sort) p.set('sort', sort);
    return `https://osu.direct/api/v2/search?${p}`;
  }
  p.set('q', words(q.text));
  p.set('m', '3');
  p.set('limit', String(PAGE_SIZE));
  p.set('offset', String(offset));
  const status = OSU_STATUS[q.status][0];
  if (status !== undefined) p.set('status', String(status));
  return `https://catboy.best/api/v2/search?${p}`;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;

function parseDiff(raw: unknown): MirrorDiff | null {
  const o = obj(raw);
  if (o.mode !== 'mania' || o.convert === true) return null;
  const stars = num(o.difficulty_rating);
  return {
    id: num(o.id),
    version: str(o.version),
    keyCount: Math.round(num(o.cs)),
    stars,
    category: categoryOf(stars),
    notes: num(o.count_circles) + num(o.count_sliders),
    lengthMs: num(o.total_length) * 1000,
  };
}

/** The sets of an answer that can be downloaded and have osu!mania difficulties. */
export function parseSets(json: unknown): MirrorSet[] {
  if (!Array.isArray(json)) throw new Error('unexpected answer');
  const out: MirrorSet[] = [];
  for (const raw of json) {
    const o = obj(raw);
    const id = num(o.id);
    if (!Number.isInteger(id) || id <= 0 || o.nsfw === true) continue;
    if (obj(o.availability).download_disabled === true) continue;
    const diffs = (Array.isArray(o.beatmaps) ? o.beatmaps : [])
      .map(parseDiff)
      .filter((d): d is MirrorDiff => !!d)
      .sort((a, b) => a.stars - b.stars);
    if (diffs.length === 0) continue;
    out.push({
      id,
      title: str(o.title_unicode) || str(o.title),
      artist: str(o.artist_unicode) || str(o.artist),
      creator: str(o.creator),
      status: str(o.status),
      bpm: num(o.bpm),
      plays: num(o.play_count),
      favourites: num(o.favourite_count),
      hasVideo: o.video === true,
      lengthMs: Math.max(...diffs.map((d) => d.lengthMs)),
      diffs,
    });
  }
  return out;
}

const STATUS_NAMES: Record<StatusFilter, readonly string[]> = {
  ranked: ['ranked', 'approved'],
  loved: ['loved'],
  any: [],
};

export const diffMatches = (d: MirrorDiff, q: MirrorQuery) =>
  keysMatch(d.keyCount, q.keys) && (q.category === 'all' || d.category === q.category);

/** One osu!mania difficulty must satisfy keys and stars together: the mirrors cannot tell. */
export function matchesQuery(s: MirrorSet, q: MirrorQuery): boolean {
  const names = STATUS_NAMES[q.status];
  return (names.length === 0 || names.includes(s.status)) && s.diffs.some((d) => diffMatches(d, q));
}

/** Pictures and audio previews, from osu!'s own servers. */
export const coverOf = (id: number) => `https://assets.ppy.sh/beatmaps/${id}/covers/card@2x.jpg`;
export const previewOf = (id: number) => `https://b.ppy.sh/preview/${id}.mp3`;
