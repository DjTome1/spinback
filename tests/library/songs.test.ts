import { describe, expect, it } from 'vitest';
import type { MapStatsEntry } from '../../src/core/library/mapStats';
import {
  categoryCounts,
  pickRandom,
  playableDiffs,
  querySongs,
  type SongQuery,
} from '../../src/core/library/songs';
import type { ListItem } from '../../src/core/library/types';
import { addAttempt, emptyBook, recordKey } from '../../src/core/progress/records';

const item = (id: string, songId: string, title: string, artist: string, bpm = 120): ListItem => ({
  id,
  created: false,
  songId,
  title,
  titleUnicode: '',
  artist,
  artistUnicode: '',
  creator: 'mapper',
  version: `diff ${id}`,
  keyCount: 4,
  bpmMain: bpm,
  noteCount: 500,
  lengthMs: 120000,
  inArchive: false,
  hasVideo: false,
  background: null,
  audioFilename: 'a.mp3',
  previewTime: -1,
});

const st = (stars: number, notes = 500): MapStatsEntry => ({
  stars,
  notes: { easy: notes / 2, medium: notes, hard: notes, expert: notes * 2 },
});

const items = [
  item('a1', 's1', 'Zeta', 'Band B', 180),
  item('a2', 's1', 'Zeta', 'Band B', 180),
  item('b1', 's2', 'Alpha', 'Band C', 100),
  item('c1', 's3', 'Mid', 'Band A', 140),
  item('d1', 's4', 'Huge', 'Band D'),
  item('e1', 's5', 'Unknown', 'Band E'),
];
const stats: Record<string, MapStatsEntry | null> = {
  a1: st(1.5),
  a2: st(4.5),
  b1: st(3),
  c1: st(2),
  d1: st(5, 4000), // every profile over 1000
  e1: null,
};
const base: SongQuery = { category: 'all', completion: 'all', search: '', sort: 'title' };

describe('song selection model', () => {
  const book = addAttempt(emptyBook(), recordKey('b1', 'medium'), {
    date: '',
    score: 1,
    accuracy: 1,
    maxCombo: 1,
    grade: 'S',
    fullCombo: true,
    perfect: 1,
    great: 0,
    good: 0,
    miss: 0,
    elements: 1,
  }).book;
  const diffs = playableDiffs(items, (id) => stats[id], book);

  it('drops unknown and unplayable difficulties', () => {
    expect(diffs.map((d) => d.id).sort()).toEqual(['a1', 'a2', 'b1', 'c1']);
    expect(categoryCounts(diffs)).toEqual({ all: 4, easy: 2, medium: 1, hard: 1 });
  });

  it('sorts by length, both ways, on the longest difficulty offered', () => {
    const ms: Record<string, number> = { a1: 60_000, a2: 200_000, b1: 90_000, c1: 150_000 };
    const timed = diffs.map((d) => ({ ...d, lengthMs: ms[d.id]! }));
    const titles = (q: Partial<SongQuery>) =>
      querySongs(timed, { ...base, ...q }).map((s) => s.title);
    expect(titles({ sort: 'length' })).toEqual(['Alpha', 'Mid', 'Zeta']);
    expect(titles({ sort: 'lengthDesc' })).toEqual(['Zeta', 'Mid', 'Alpha']);
    // Only the short difficulty of Zeta is easy.
    expect(titles({ sort: 'length', category: 'easy' })).toEqual(['Zeta', 'Mid']);
  });

  it('groups by song, filters by category and sorts', () => {
    const all = querySongs(diffs, base);
    expect(all.map((s) => s.title)).toEqual(['Alpha', 'Mid', 'Zeta']);
    expect(all[2]!.diffs.map((d) => d.id)).toEqual(['a1', 'a2']);
    const hard = querySongs(diffs, { ...base, category: 'hard' });
    expect(hard.map((s) => s.songId)).toEqual(['s1']);
    expect(hard[0]!.diffs.map((d) => d.id)).toEqual(['a2']);
    expect(querySongs(diffs, { ...base, sort: 'artist' }).map((s) => s.artist)).toEqual([
      'Band A',
      'Band B',
      'Band C',
    ]);
    expect(querySongs(diffs, { ...base, sort: 'bpm' }).map((s) => s.title)).toEqual([
      'Alpha',
      'Mid',
      'Zeta',
    ]);
    expect(querySongs(diffs, { ...base, sort: 'difficulty' }).map((s) => s.title)).toEqual([
      'Zeta',
      'Mid',
      'Alpha',
    ]);
  });

  it('searches and filters by completion', () => {
    expect(querySongs(diffs, { ...base, search: 'alp band' }).map((s) => s.title)).toEqual([
      'Alpha',
    ]);
    expect(querySongs(diffs, { ...base, completion: 'played' }).map((s) => s.title)).toEqual([
      'Alpha',
    ]);
    expect(querySongs(diffs, { ...base, completion: 'unplayed' })).toHaveLength(2);
    expect(querySongs(diffs, { ...base, keys: 7 })).toHaveLength(0);
    expect(querySongs(diffs, { ...base, keys: 4 })).toHaveLength(3);
    expect(diffs.find((d) => d.id === 'b1')!.record?.profile).toBe('medium');
  });

  it('filters by origin: edited osu! maps stay osu! maps', () => {
    const own = { ...item('own', 'c1', 'Mine', 'Me'), created: true };
    const empty: MapStatsEntry = {
      stars: 0,
      notes: { easy: 0, medium: 0, hard: 0, expert: 0 },
      created: { category: 'medium', lengthMs: 0, profiles: ['medium'] },
    };
    const all = playableDiffs(
      [...items, own],
      (id) => (id === 'own' ? empty : stats[id]),
      book,
      (id) => id === 'b1' || id === 'own',
    );
    const ids = (q: Partial<SongQuery>) =>
      querySongs(all, { ...base, ...q }).flatMap((s) => s.diffs.map((d) => d.id));
    expect(ids({ origin: 'spinback' })).toEqual(['own']);
    expect(ids({ origin: 'osu' }).sort()).toEqual(['a1', 'a2', 'b1', 'c1']);
    expect(ids({})).toHaveLength(5);
    expect(all.filter((d) => d.edited).map((d) => d.id)).toEqual(['b1']);
    // Unfinished: its author finds it, a random play does not.
    expect(all.find((d) => d.id === 'own')).toMatchObject({ category: 'medium', playable: [] });
    expect(pickRandom(all, 'medium', () => 0.99)?.id).toBe('b1');
  });

  it('picks random playable maps within a category', () => {
    expect(pickRandom(diffs, 'medium', () => 0)?.id).toBe('b1');
    expect(pickRandom([], 'all')).toBeNull();
  });
});
