import { describe, expect, it } from 'vitest';
import type { Attempt } from '../../src/core/progress/records';
import {
  hasSong,
  joinOutcomes,
  MAX_SONGS,
  moveSong,
  NAME_MAX,
  parseSetlists,
  removeSong,
  serializeSetlists,
  toggleSong,
  totalsOf,
  type Setlist,
  type SetlistSong,
  type SongPlay,
} from '../../src/core/setlist/setlist';

const song = (id: string, profile: SetlistSong['profile'] = 'hard'): SetlistSong => ({
  id,
  songId: `s${id}`,
  profile,
  title: `Title ${id}`,
  artist: 'Artist',
});
const listOf = (...ids: string[]): Setlist => ({
  id: 'l',
  name: 'Mine',
  songs: ids.map((i) => song(i)),
});
const ids = (l: Setlist) => l.songs.map((s) => s.id).join('');

const play = (score: number, accuracy: number, elements: number, extra = {}): SongPlay => ({
  attempt: { score, accuracy, elements, fullCombo: false, grade: 'B', ...extra } as Attempt,
  newBest: false,
});

describe('setlists', () => {
  it('adds a song once for each profile, and takes it away the second time', () => {
    let l = toggleSong(listOf('a'), song('b'));
    expect(ids(l)).toBe('ab');
    l = toggleSong(l, song('b', 'easy'));
    expect(ids(l)).toBe('abb');
    expect(hasSong(l, { id: 'b', profile: 'expert' })).toBe(false);
    l = toggleSong(l, song('b'));
    expect(l.songs.map((s) => s.profile)).toEqual(['hard', 'easy']);
  });

  it('holds ten songs and no more', () => {
    let l = listOf();
    for (let i = 0; i < 14; i++) l = toggleSong(l, song(String(i)));
    expect(MAX_SONGS).toBe(10);
    expect(l.songs).toHaveLength(MAX_SONGS);
    // A full one can still lose a song.
    expect(toggleSong(l, song('3')).songs).toHaveLength(MAX_SONGS - 1);
  });

  it('moves and removes songs', () => {
    const l = listOf('a', 'b', 'c');
    expect(ids(moveSong(l, 0, 1))).toBe('bac');
    expect(ids(moveSong(l, 2, -1))).toBe('acb');
    expect(moveSong(l, 0, -1)).toBe(l);
    expect(moveSong(l, 2, 1)).toBe(l);
    expect(moveSong(l, 9, -1)).toBe(l);
    expect(ids(removeSong(l, 1))).toBe('ac');
    expect(ids(l)).toBe('abc');
  });

  it('comes back from the file as it was, without what is broken', () => {
    const lists = [listOf('a', 'b'), { ...listOf('c'), id: 'm' }];
    expect(parseSetlists(serializeSetlists(lists))).toEqual(lists);
    for (const bad of [null, '', '{', 'null', '[]', '{"lists":3}'])
      expect(parseSetlists(bad)).toEqual([]);
    const many = Array.from({ length: 15 }, (_, i) => song(String(i)));
    const text = JSON.stringify({
      lists: [
        null,
        { name: 'no id' },
        {
          id: 'x',
          name: 'n'.repeat(99),
          songs: [null, { id: 'a' }, { ...song('b'), profile: 'no' }],
        },
        { id: 'x', name: 'again' },
        { id: 'y', name: 7, songs: [song('a'), song('a'), ...many] },
      ],
    });
    const [x, y, ...rest] = parseSetlists(text);
    expect(rest).toHaveLength(0);
    expect(x).toEqual({ id: 'x', name: 'n'.repeat(NAME_MAX), songs: [] });
    expect(y!.name).toBe('');
    expect(y!.songs).toHaveLength(MAX_SONGS);
    expect(y!.songs.filter((s) => s.id === 'a')).toHaveLength(1);
  });

  it('adds up the songs that were played', () => {
    const t = totalsOf([
      play(1000, 1, 100, { fullCombo: true }),
      null,
      { ...play(500, 0.8, 300), newBest: true },
    ]);
    expect(t).toMatchObject({ played: 2, score: 1500, fullCombos: 1, newRecords: 1 });
    expect(t.accuracy).toBeCloseTo(0.85);
    expect(totalsOf([null, null])).toMatchObject({ played: 0, score: 0, accuracy: 0 });
  });

  it('joins what the songs did to the profile', () => {
    const o = (xp: number, from: number, to: number, a: string[]) => ({
      xp,
      before: { level: from },
      after: { level: to },
      achievements: a,
      cosmetics: [],
    });
    expect(joinOutcomes([])).toBeNull();
    expect(joinOutcomes([o(100, 1, 2, ['x']), o(50, 2, 2, []), o(70, 2, 4, ['y'])])).toEqual(
      o(220, 1, 4, ['x', 'y']),
    );
  });
});
