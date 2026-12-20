import { describe, expect, it } from 'vitest';
import {
  ACHIEVEMENTS,
  completionOf,
  evaluate,
  playedDiffs,
  progressOf,
  type AchievementContext,
} from '../../src/core/progress/achievements';
import {
  COSMETIC_KINDS,
  COSMETICS,
  cosmeticsOf,
  equippedOf,
  gameLookOf,
  hexColor,
  isUnlocked,
  newlyUnlocked,
  nextLevelReward,
} from '../../src/core/progress/cosmetics';
import {
  applyPlay,
  cleanName,
  dayKey,
  defaultProfile,
  levelCost,
  levelInfo,
  longestStreak,
  parseProfile,
  profileFromRecords,
  RECENT_PLAYS,
  streak,
  xpForPlay,
  type PlayFacts,
  type PlayerProfile,
} from '../../src/core/progress/player';
import { addAttempt, emptyBook, recordKey, type Attempt } from '../../src/core/progress/records';

const facts = (over: Partial<PlayFacts> = {}): PlayFacts => ({
  date: new Date(2026, 11, 19, 20, 0).toISOString(),
  diffId: 'd1',
  profile: 'medium',
  category: 'medium',
  stars: 3.2,
  title: 'Song',
  artist: 'Artist',
  version: 'Hard',
  score: 50000,
  accuracy: 0.96,
  grade: 'A',
  fullCombo: false,
  maxCombo: 120,
  perfect: 150,
  great: 30,
  good: 10,
  miss: 10,
  scratchesHit: 20,
  holdsDone: 8,
  fadersHit: 5,
  euphoriaUses: 1,
  perfectSegments: 2,
  durationMs: 120000,
  elements: 200,
  beatOwnRecord: false,
  ...over,
});

const ctxOf = (
  profile: PlayerProfile,
  over: Partial<AchievementContext> = {},
): AchievementContext => ({
  profile,
  completion: {
    easy: { done: 0, total: 20 },
    medium: { done: 0, total: 20 },
    hard: { done: 0, total: 20 },
  },
  libraryReady: true,
  distinctMaps: 0,
  tutorialDone: false,
  today: new Date(2026, 11, 19, 20, 0),
  ...over,
});

describe('player profile', () => {
  it('applies a play to the statistics, the log and the days', () => {
    const p = applyPlay(defaultProfile(), facts());
    expect(p.stats.plays).toBe(1);
    expect(p.stats.notesHit).toBe(190);
    expect(p.stats.miss).toBe(10);
    expect(p.stats.bestCombo).toBe(120);
    expect(p.stats.plays95).toBe(1);
    expect(p.stats.plays98).toBe(0);
    expect(p.stats.playTimeMs).toBe(120000);
    expect(p.recent).toHaveLength(1);
    expect(p.recent[0]!.title).toBe('Song');
    expect(p.days).toEqual(['2026-12-19']);
    expect(p.xp).toBe(xpForPlay(facts()));
    // Same day again: one day kept.
    expect(applyPlay(p, facts()).days).toEqual(['2026-12-19']);
  });

  it('counts full combos, perfect runs, night plays and records', () => {
    const fc = facts({ fullCombo: true, miss: 0, great: 0, good: 0, perfect: 200, stars: 4.4 });
    const night = new Date(2026, 11, 19, 2, 30);
    const p = applyPlay(
      defaultProfile(),
      { ...fc, date: night.toISOString(), beatOwnRecord: true },
      night,
    );
    expect(p.stats.fullCombos).toBe(1);
    expect(p.stats.perfectRuns).toBe(1);
    expect(p.stats.hardestFcStars).toBe(4.4);
    expect(p.stats.nightPlays).toBe(1);
    expect(p.stats.newBests).toBe(1);
    // Small charts never count as perfect runs or for the accuracy achievements.
    const small = applyPlay(defaultProfile(), { ...fc, elements: 20, accuracy: 1 });
    expect(small.stats.perfectRuns).toBe(0);
    expect(small.stats.plays98).toBe(0);
  });

  it('keeps only the last plays', () => {
    let p = defaultProfile();
    for (let i = 0; i < RECENT_PLAYS + 5; i++) p = applyPlay(p, facts({ score: i }));
    expect(p.recent).toHaveLength(RECENT_PLAYS);
    expect(p.recent.at(-1)!.score).toBe(RECENT_PLAYS + 4);
  });

  it('gives more experience for better and harder plays', () => {
    const base = xpForPlay(facts());
    expect(xpForPlay(facts({ grade: 'S' }))).toBeGreaterThan(base);
    expect(xpForPlay(facts({ fullCombo: true }))).toBeGreaterThan(base);
    expect(xpForPlay(facts({ category: 'hard' }))).toBeGreaterThan(base);
    expect(xpForPlay(facts({ category: 'easy' }))).toBeLessThan(base);
  });

  it('turns experience into levels', () => {
    expect(levelInfo(0)).toEqual({ level: 1, into: 0, need: levelCost(1) });
    expect(levelInfo(levelCost(1) - 1).level).toBe(1);
    expect(levelInfo(levelCost(1)).level).toBe(2);
    const lv5 = levelCost(1) + levelCost(2) + levelCost(3) + levelCost(4);
    expect(levelInfo(lv5 + 10)).toEqual({ level: 5, into: 10, need: levelCost(5) });
  });

  it('counts streaks of days', () => {
    const today = new Date(2026, 11, 19, 12);
    const days = ['2026-12-15', '2026-12-17', '2026-12-18', '2026-12-19'];
    expect(streak(days, today)).toBe(3);
    // Not played yet today: yesterday's streak still holds.
    expect(streak(days.slice(0, 3), today)).toBe(2);
    expect(streak(['2026-12-10'], today)).toBe(0);
    expect(longestStreak(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-05'])).toBe(3);
    expect(dayKey(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('reads stored profiles defensively', () => {
    expect(parseProfile(null).name).toBe('DJ');
    expect(parseProfile('not json').stats.plays).toBe(0);
    const p = applyPlay({ ...defaultProfile(), name: 'Mix' }, facts());
    const back = parseProfile(JSON.stringify(p));
    expect(back.stats).toEqual(p.stats);
    expect(back.recent).toEqual(p.recent);
    expect(back.name).toBe('Mix');
    const broken = parseProfile(
      JSON.stringify({
        name: '   ',
        xp: -5,
        stats: { plays: 'x' },
        recent: [{}],
        achievements: { a: 1 },
      }),
    );
    expect(broken.name).toBe('DJ');
    expect(broken.xp).toBe(0);
    expect(broken.stats.plays).toBe(0);
    expect(broken.recent).toEqual([]);
    expect(broken.achievements).toEqual({});
    expect(cleanName('  a   very  long name that keeps going on  ')).toBe(
      'a very long name that ke',
    );
  });
});

describe('achievements', () => {
  it('have unique ids and sane targets', () => {
    const ids = new Set(ACHIEVEMENTS.map((a) => a.id));
    expect(ids.size).toBe(ACHIEVEMENTS.length);
    expect(ACHIEVEMENTS.length).toBeGreaterThanOrEqual(30);
    const ctx = ctxOf(defaultProfile());
    for (const a of ACHIEVEMENTS) {
      const p = a.progress(ctx);
      expect(p.target, a.id).toBeGreaterThan(0);
      expect(p.value, a.id).toBeLessThan(p.target);
    }
  });

  it('unlock from a first play, with the date', () => {
    const p = applyPlay(defaultProfile(), facts());
    const ctx = ctxOf(p);
    const { profile, unlocked } = evaluate(ctx);
    const ids = unlocked.map((a) => a.id);
    expect(ids).toContain('plays-1');
    expect(ids).toContain('combo-100');
    expect(ids).toContain('acc-95');
    expect(ids).not.toContain('fc-1');
    expect(profile.achievements['plays-1']).toBe(ctx.today.toISOString());
    // Already unlocked: not again.
    expect(evaluate({ ...ctx, profile }).unlocked).toEqual([]);
  });

  it('follow the library completion only when the library is complete', () => {
    const p = defaultProfile();
    const full = {
      easy: { done: 3, total: 3 },
      medium: { done: 0, total: 5 },
      hard: { done: 0, total: 0 },
    };
    expect(
      evaluate(ctxOf(p, { completion: full, libraryReady: false })).unlocked.map((a) => a.id),
    ).not.toContain('clearall-easy');
    const ids = evaluate(ctxOf(p, { completion: full })).unlocked.map((a) => a.id);
    expect(ids).toContain('clearall-easy');
    expect(ids).not.toContain('clearall-hard'); // nothing to clear
  });

  it('report progress capped at the target', () => {
    let p = defaultProfile();
    for (let i = 0; i < 3; i++) p = applyPlay(p, facts());
    const a = ACHIEVEMENTS.find((x) => x.id === 'plays-10')!;
    expect(progressOf(a, ctxOf(p))).toEqual({ value: 3, target: 10 });
    const first = ACHIEVEMENTS.find((x) => x.id === 'plays-1')!;
    expect(progressOf(first, ctxOf(p))).toEqual({ value: 1, target: 1 });
  });

  it('computes completion from the record book', () => {
    const attempt: Attempt = {
      date: '2026-12-19T20:00:00.000Z',
      score: 1,
      accuracy: 0.9,
      maxCombo: 1,
      grade: 'B',
      fullCombo: false,
      perfect: 1,
      great: 0,
      good: 0,
      miss: 0,
      elements: 1,
    };
    let book = emptyBook();
    book = addAttempt(book, recordKey('a', 'easy'), attempt).book;
    book = addAttempt(book, recordKey('a', 'hard'), attempt).book;
    book = addAttempt(book, recordKey('c', 'medium'), attempt).book;
    expect([...playedDiffs(book)].sort()).toEqual(['a', 'c']);
    const comp = completionOf(
      [
        { id: 'a', category: 'easy', playable: ['easy'] },
        { id: 'b', category: 'easy', playable: ['easy'] },
        { id: 'c', category: 'hard', playable: ['hard'] },
        { id: 'd', category: 'hard', playable: [] },
      ],
      book,
    );
    expect(comp).toEqual({
      easy: { done: 1, total: 2 },
      medium: { done: 0, total: 0 },
      hard: { done: 1, total: 1 },
    });
  });
});

describe('cosmetics', () => {
  it('have unique ids, a free default per kind, and valid unlocks', () => {
    expect(new Set(COSMETICS.map((c) => c.id)).size).toBe(COSMETICS.length);
    const achIds = new Set(ACHIEVEMENTS.map((a) => a.id));
    for (const c of COSMETICS)
      if (c.unlock.type === 'achievement') expect(achIds.has(c.unlock.id), c.id).toBe(true);
    for (const { kind } of COSMETIC_KINDS)
      expect(cosmeticsOf(kind)[0]!.unlock.type, kind).toBe('free');
  });

  it('offer a choice from the start for characters, turntables, places, pads and interface', () => {
    for (const kind of ['dj', 'deck', 'location', 'pads', 'hudSkin'] as const)
      expect(
        cosmeticsOf(kind).filter((c) => c.unlock.type === 'free').length,
        kind,
      ).toBeGreaterThan(1);
    expect(new Set(COSMETICS.map((c) => c.kind))).toEqual(
      new Set(COSMETIC_KINDS.map((k) => k.kind)),
    );
  });

  it('fall back to the default when the chosen one is locked', () => {
    const p = { ...defaultProfile(), equipped: { theme: 'theme-gold', avatar: 'av-star' } };
    expect(equippedOf(p, 'theme').id).toBe('theme-neon');
    expect(equippedOf(p, 'avatar').id).toBe('av-star');
    const unlocked = { ...p, achievements: { 'combo-1000': '2026-12-19' } };
    expect(equippedOf(unlocked, 'theme').id).toBe('theme-gold');
  });

  it('unlock by level and achievement', () => {
    const before = defaultProfile();
    const sunset = COSMETICS.find((c) => c.id === 'theme-sunset')!;
    expect(isUnlocked(sunset, before)).toBe(false);
    let xp = 0;
    for (let l = 1; l < 5; l++) xp += levelCost(l);
    const after = { ...before, xp, achievements: { 'fc-1': '2026-12-19' } };
    const ids = newlyUnlocked(before, after).map((c) => c.id);
    expect(ids).toContain('theme-sunset');
    expect(ids).toContain('theme-aqua');
    expect(ids).toContain('venue-sunset');
    expect(ids).not.toContain('note-gem');
  });

  it('tell the next level with a reward, until there is none', () => {
    const levels = COSMETICS.flatMap((c) => (c.unlock.type === 'level' ? [c.unlock.level] : []));
    const last = Math.max(...levels);
    for (let l = 1; l < last; l++) {
      const next = nextLevelReward(l)!;
      expect(next.level).toBe(Math.min(...levels.filter((x) => x > l)));
      expect(next.items.length).toBe(levels.filter((x) => x === next.level).length);
    }
    expect(nextLevelReward(last)).toBeNull();
  });

  it('give the game its look', () => {
    expect(gameLookOf(defaultProfile())).toEqual({
      dj: 'classic',
      deck: 'night',
      location: 'club',
      pads: 'ring',
      hudSkin: 'neon',
      venuePalette: [0xff3da6, 0x3de1ff, 0x8a5cff, 0xffd34a],
      noteShape: 'disc',
      sparkColor: 'lane',
    });
    expect(hexColor('#ff3da6')).toBe(0xff3da6);
  });
});

describe('profile from older records', () => {
  it('rebuilds statistics and experience from the record book', () => {
    const at = (score: number, over: Partial<Attempt> = {}): Attempt => ({
      date: new Date(2026, 11, 18, 21).toISOString(),
      score,
      accuracy: 0.96,
      maxCombo: 150,
      grade: 'A',
      fullCombo: false,
      perfect: 100,
      great: 20,
      good: 5,
      miss: 3,
      elements: 128,
      ...over,
    });
    let book = emptyBook();
    book = addAttempt(book, recordKey('a', 'expert'), at(1000)).book;
    book = addAttempt(
      book,
      recordKey('a', 'expert'),
      at(2000, { fullCombo: true, miss: 0, maxCombo: 300 }),
    ).book;
    book = addAttempt(
      book,
      recordKey('b', 'easy'),
      at(500, { date: new Date(2026, 11, 19, 20).toISOString() }),
    ).book;
    const p = profileFromRecords(book);
    expect(p.stats.plays).toBe(3);
    expect(p.stats.fullCombos).toBe(1);
    expect(p.stats.expertPlays).toBe(2);
    expect(p.stats.bestScore).toBe(2000);
    expect(p.stats.bestCombo).toBe(300);
    expect(p.stats.notesHit).toBe(375);
    expect(p.stats.accuracySum).toBeCloseTo(0.96 * 3);
    expect(p.days).toEqual(['2026-12-18', '2026-12-19']);
    expect(p.xp).toBeGreaterThan(0);
    expect(profileFromRecords(emptyBook()).stats.plays).toBe(0);
  });
});
