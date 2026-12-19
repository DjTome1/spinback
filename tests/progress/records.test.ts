import { describe, expect, it } from 'vitest';
import {
  computeMapStats,
  MAX_PLAYABLE_NOTES,
  playableProfiles,
  resolvePlayableProfile,
  type MapStatsEntry,
} from '../../src/core/library/mapStats';
import {
  addAttempt,
  bestOfDifficulty,
  emptyBook,
  gradeLetter,
  parseBook,
  recordKey,
  RECENT_ATTEMPTS,
  type Attempt,
} from '../../src/core/progress/records';
import { fakeMd5, randomMap } from '../convert/helpers';

const attempt = (score: number, extra: Partial<Attempt> = {}): Attempt => ({
  date: '2026-12-18T10:00:00.000Z',
  score,
  accuracy: 0.9,
  maxCombo: 50,
  grade: 'B',
  fullCombo: false,
  perfect: 10,
  great: 5,
  good: 1,
  miss: 2,
  elements: 18,
  ...extra,
});

describe('records', () => {
  it('keeps the best score, counts plays and recent attempts', () => {
    const key = recordKey('abc', 'hard');
    let r = addAttempt(emptyBook(), key, attempt(1000));
    expect(r.newBest).toBe(true);
    expect(r.previous).toBeNull();
    r = addAttempt(r.book, key, attempt(800, { fullCombo: true }));
    expect(r.newBest).toBe(false);
    expect(r.previous?.score).toBe(1000);
    r = addAttempt(r.book, key, attempt(1500));
    expect(r.newBest).toBe(true);
    const rec = r.book.charts[key]!;
    expect(rec.best.score).toBe(1500);
    expect(rec.plays).toBe(3);
    expect(rec.fullCombos).toBe(1);
    let b = r.book;
    for (let i = 0; i < 20; i++) b = addAttempt(b, key, attempt(i)).book;
    expect(b.charts[key]!.recent).toHaveLength(RECENT_ATTEMPTS);
  });

  it('finds the best profile of a difficulty and survives broken files', () => {
    let b = addAttempt(emptyBook(), recordKey('d', 'easy'), attempt(500)).book;
    b = addAttempt(b, recordKey('d', 'expert'), attempt(900)).book;
    expect(bestOfDifficulty(b, 'd')?.profile).toBe('expert');
    expect(bestOfDifficulty(b, 'other')).toBeNull();
    expect(parseBook(JSON.stringify(b))).toEqual(b);
    expect(parseBook('{not json')).toEqual(emptyBook());
    expect(parseBook(JSON.stringify({ charts: { x: { best: 'bad' } } })).charts).toEqual({});
  });

  it('grades by accuracy', () => {
    expect(gradeLetter(0.99)).toBe('S');
    expect(gradeLetter(0.95)).toBe('A');
    expect(gradeLetter(0.5)).toBe('D');
  });
});

describe('map stats and the 1000-element rule', () => {
  const stats = (stars: number, notes: [number, number, number, number]): MapStatsEntry => ({
    stars,
    notes: { easy: notes[0], medium: notes[1], hard: notes[2], expert: notes[3] },
  });

  it('allows only profiles within the limit', () => {
    const s = stats(4.5, [400, 800, 1200, 1600]);
    expect(playableProfiles(s)).toEqual(['easy', 'medium']);
    expect(resolvePlayableProfile('hard', s)).toBeNull();
    expect(resolvePlayableProfile('medium', s)).toBe('medium');
    // auto: hard by stars, too big → nearest easier that fits.
    expect(resolvePlayableProfile('auto', s)).toBe('medium');
    expect(resolvePlayableProfile('auto', stats(1, [0, 300, 300, 300]))).toBe('medium');
    expect(resolvePlayableProfile('auto', stats(6, [1001, 2000, 3000, 4000]))).toBeNull();
    expect(resolvePlayableProfile('expert', stats(6, [10, 10, 10, MAX_PLAYABLE_NOTES]))).toBe(
      'expert',
    );
  });

  it('counts notes and strokes of the generated charts, deterministically', () => {
    const map = randomMap(5);
    const a = computeMapStats(map, fakeMd5(5));
    expect(a).toEqual(computeMapStats(map, fakeMd5(5)));
    expect(a.notes.easy).toBeLessThanOrEqual(a.notes.expert);
    expect(a.stars).toBeGreaterThan(0);
  });
});
