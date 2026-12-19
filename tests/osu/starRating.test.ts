import { describe, expect, it } from 'vitest';
import { maniaStarRating } from '../../src/core/osu/starRating';
import type { OsuNote } from '../../src/core/osu/types';
import { makeMap, randomMap } from '../convert/helpers';

/** `count` notes every `gapMs`, cycling through the columns. */
function stream(count: number, gapMs: number, keys = 4, colOf = (i: number) => i % keys) {
  const notes: OsuNote[] = [];
  for (let i = 0; i < count; i++) notes.push({ time: 1000 + i * gapMs, column: colOf(i) });
  return makeMap(notes, keys);
}

describe('osu!mania star rating', () => {
  it('is 0 without notes and deterministic', () => {
    expect(maniaStarRating(makeMap([], 4))).toBe(0);
    expect(maniaStarRating(makeMap([{ time: 0, column: 0 }], 4))).toBe(0);
    const map = randomMap(3);
    expect(maniaStarRating(map)).toBe(maniaStarRating(map));
  });

  it('grows with density and length', () => {
    const slow = maniaStarRating(stream(200, 500));
    const fast = maniaStarRating(stream(200, 125));
    const faster = maniaStarRating(stream(200, 80));
    expect(slow).toBeLessThan(fast);
    expect(fast).toBeLessThan(faster);
    expect(maniaStarRating(stream(100, 125))).toBeLessThan(fast);
  });

  it('lands in osu!’s usual ranges', () => {
    // 2 notes/s for a minute: an Easy; an 8 notes/s roll: Normal/Hard (classic rolls rate
    // low); 16 notes/s: higher still.
    expect(maniaStarRating(stream(120, 500))).toBeLessThan(2);
    const mid = maniaStarRating(stream(480, 125));
    expect(mid).toBeGreaterThan(1.2);
    expect(mid).toBeLessThan(4);
    const fast = maniaStarRating(stream(960, 62.5));
    expect(fast).toBeGreaterThan(2.5);
    expect(fast).toBeGreaterThan(mid);
  });

  it('rates jacks in one column harder than the same notes spread out', () => {
    const spread = maniaStarRating(stream(300, 150));
    const jack = maniaStarRating(stream(300, 150, 4, () => 1));
    expect(jack).toBeGreaterThan(spread);
  });

  it('gives a bonus to notes played while a hold is down', () => {
    const plain = stream(200, 200, 4, (i) => 1 + (i % 3));
    const held = makeMap([{ time: 900, column: 0, endTime: 1000 + 200 * 200 }, ...plain.notes], 4);
    expect(maniaStarRating(held)).toBeGreaterThan(maniaStarRating(plain));
  });
});
