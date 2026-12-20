import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DUEL,
  DUEL_NAME_MAX,
  leadShare,
  normalizeDuel,
  winnerOf,
} from '../../src/core/game/duel';
import { normalizeGameSettings } from '../../src/core/game/settings';

describe('settings of a game for two', () => {
  it('missing or broken values take the defaults', () => {
    expect(normalizeGameSettings({}).duel).toEqual(DEFAULT_DUEL);
    expect(
      normalizeDuel({ devices: 'piano', swapped: 1, names: 'x', profiles: ['hard', 'no'] }),
    ).toEqual({ ...DEFAULT_DUEL, profiles: ['hard', 'auto'] });
  });

  it('good values are kept, long names cut', () => {
    const d = normalizeDuel({
      devices: 'split',
      swapped: true,
      names: ['Ada', 'x'.repeat(40)],
      profiles: ['easy', 'expert'],
    });
    expect(d).toMatchObject({ devices: 'split', swapped: true, profiles: ['easy', 'expert'] });
    expect(d.names[0]).toBe('Ada');
    expect(d.names[1]).toHaveLength(DUEL_NAME_MAX);
  });
});

describe('who is ahead', () => {
  it('the bar leans towards the leader, gently at the start', () => {
    expect(leadShare(0, 0)).toBe(0.5);
    expect(leadShare(100, 0)).toBeGreaterThan(0.45);
    expect(leadShare(50_000, 45_000)).toBeLessThan(0.5);
    expect(leadShare(45_000, 50_000)).toBeCloseTo(1 - leadShare(50_000, 45_000));
    expect(leadShare(100_000, 0)).toBe(0);
    expect(leadShare(0, 100_000)).toBe(1);
  });

  it('names the winner, or a draw', () => {
    expect([winnerOf(2, 1), winnerOf(1, 2), winnerOf(3, 3)]).toEqual([0, 1, null]);
  });
});
