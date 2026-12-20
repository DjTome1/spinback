/**
 * The map selection's model: difficulties grouped by song, filtered by category, search and
 * completion, and sorted. Pure (no DOM): the screen feeds it the library, the map stats and
 * the record book.
 *
 * - Only difficulties with known stats and at least one profile within the element limit
 *   are listed (rule: more than 1000 notes = not playable).
 * - A song appears in a category if one of its difficulties belongs to it; inside, only
 *   those difficulties are offered.
 */
import type { Category } from '../convert/params';
import { bestOfDifficulty, type ChartRecord, type RecordBook } from '../progress/records';
import { categoryOfStats, playableProfiles, type MapStatsEntry } from './mapStats';
import type { ListItem } from './types';
import type { Profile } from '../convert/params';

export type CategoryFilter = Category | 'all';
/** Where a map comes from; osu! maps stay osu! maps when they are edited. */
export type OriginFilter = 'all' | 'osu' | 'spinback';
export const ORIGIN_FILTERS: readonly OriginFilter[] = ['all', 'osu', 'spinback'];
export type CompletionFilter = 'all' | 'played' | 'unplayed';
/** `length` = shortest first, `lengthDesc` = longest first. */
export type SongSort = 'title' | 'artist' | 'bpm' | 'difficulty' | 'length' | 'lengthDesc';
/** 'all', a key count, or 8+ ('many'). */
export type KeysFilter = 'all' | 4 | 5 | 6 | 7 | 'many';
export const KEYS_FILTERS: readonly KeysFilter[] = ['all', 4, 5, 6, 7, 'many'];

export interface DiffItem extends ListItem {
  stats: MapStatsEntry;
  category: Category;
  /** Empty only for the maps made in Spinback, listed also while they are unfinished. */
  playable: Profile[];
  /** An osu! map with charts changed in the editor. */
  edited: boolean;
  /** Best record over the profiles, if played. */
  record: { profile: Profile; record: ChartRecord } | null;
}

export interface SongGroup {
  songId: string;
  title: string;
  artist: string;
  /** Difficulties offered under the current filters, easiest first. */
  diffs: DiffItem[];
  /** Length of the longest difficulty offered. */
  lengthMs: number;
  /** Any difficulty of the song with a record. */
  played: boolean;
}

export interface SongQuery {
  category: CategoryFilter;
  completion: CompletionFilter;
  search: string;
  sort: SongSort;
  keys?: KeysFilter;
  origin?: OriginFilter;
}

export const keysMatch = (k: number, f: KeysFilter = 'all') =>
  f === 'all' || (f === 'many' ? k >= 8 : k === f);

export const originMatch = (d: { created: boolean }, f: OriginFilter = 'all') =>
  f === 'all' || d.created === (f === 'spinback');

const collator = new Intl.Collator('it', { sensitivity: 'base', numeric: true });

/**
 * Joins library rows with stats and records; drops unknown and unplayable difficulties (not
 * the maps made in Spinback: their author must find them to finish them).
 */
export function playableDiffs(
  items: readonly ListItem[],
  statsOf: (id: string) => MapStatsEntry | null | undefined,
  book: RecordBook,
  isEdited: (id: string) => boolean = () => false,
): DiffItem[] {
  const out: DiffItem[] = [];
  for (const it of items) {
    const stats = statsOf(it.id);
    if (!stats) continue;
    const playable = playableProfiles(stats);
    if (playable.length === 0 && !it.created) continue;
    out.push({
      ...it,
      ...(stats.created
        ? { lengthMs: stats.created.lengthMs, noteCount: Math.max(...Object.values(stats.notes)) }
        : {}),
      stats,
      category: categoryOfStats(stats),
      playable,
      edited: !it.created && isEdited(it.id),
      record: bestOfDifficulty(book, it.id),
    });
  }
  return out;
}

const haystack = (d: DiffItem) =>
  [d.artist, d.artistUnicode, d.title, d.titleUnicode, d.creator, d.version]
    .join('\u0000')
    .toLowerCase();

export function querySongs(diffs: readonly DiffItem[], q: SongQuery): SongGroup[] {
  const terms = q.search.toLowerCase().split(/\s+/).filter(Boolean);
  const bySong = new Map<string, DiffItem[]>();
  for (const d of diffs) {
    if (q.category !== 'all' && d.category !== q.category) continue;
    if (!keysMatch(d.keyCount, q.keys) || !originMatch(d, q.origin)) continue;
    if (q.completion === 'played' && !d.record) continue;
    if (q.completion === 'unplayed' && d.record) continue;
    if (terms.length && !terms.every((t) => haystack(d).includes(t))) continue;
    const list = bySong.get(d.songId);
    if (list) list.push(d);
    else bySong.set(d.songId, [d]);
  }
  const songs: SongGroup[] = [];
  for (const [songId, list] of bySong) {
    list.sort((a, b) => a.stats.stars - b.stats.stars || collator.compare(a.version, b.version));
    const first = list[0]!;
    songs.push({
      songId,
      title: first.titleUnicode || first.title,
      artist: first.artistUnicode || first.artist,
      diffs: list,
      lengthMs: Math.max(...list.map((d) => d.lengthMs)),
      played: list.some((d) => d.record),
    });
  }
  const byTitle = (a: SongGroup, b: SongGroup) =>
    collator.compare(a.title, b.title) || collator.compare(a.artist, b.artist);
  const byArtist = (a: SongGroup, b: SongGroup) =>
    collator.compare(a.artist, b.artist) || byTitle(a, b);
  const cmp: Record<SongSort, (a: SongGroup, b: SongGroup) => number> = {
    title: byTitle,
    artist: byArtist,
    bpm: (a, b) => a.diffs[0]!.bpmMain - b.diffs[0]!.bpmMain || byTitle(a, b),
    length: (a, b) => a.lengthMs - b.lengthMs || byTitle(a, b),
    lengthDesc: (a, b) => b.lengthMs - a.lengthMs || byTitle(a, b),
    difficulty: (a, b) => a.diffs[0]!.stats.stars - b.diffs[0]!.stats.stars || byTitle(a, b),
  };
  return songs.sort(cmp[q.sort]);
}

/** Difficulties per category (for the tab counters). */
export function categoryCounts(diffs: readonly DiffItem[]): Record<CategoryFilter, number> {
  const c: Record<CategoryFilter, number> = { all: diffs.length, easy: 0, medium: 0, hard: 0 };
  for (const d of diffs) c[d.category]++;
  return c;
}

/** A random playable difficulty (Quick Play), optionally within a category. */
export function pickRandom(
  diffs: readonly DiffItem[],
  category: CategoryFilter,
  random: () => number = Math.random,
): DiffItem | null {
  const pool = diffs.filter(
    (d) => d.playable.length > 0 && (category === 'all' || d.category === category),
  );
  if (pool.length === 0) return null;
  return pool[Math.floor(random() * pool.length)] ?? null;
}
