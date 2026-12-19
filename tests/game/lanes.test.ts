import { describe, expect, it } from 'vitest';
import type { PlayFader } from '../../src/core/game/fader';
import {
  LANE_SLIDE_MS,
  lanePath,
  laneShiftAt,
  laneShiftOfFader,
} from '../../src/core/game/highwayMath';

const events: PlayFader[] = [
  { time: 1000, kind: 'move', to: 'L' },
  { time: 2000, kind: 'move', to: 'R' },
  { time: 3000, kind: 'spike', to: 'L', returnTo: 'R', returnTime: 3100 },
  { time: 4000, kind: 'move', to: 'C' },
];
const at = (t: number) => laneShiftAt(lanePath(events), t);

describe('crossfader lanes', () => {
  it('move the green lane out for the left, the blue one for the right, none for the centre', () => {
    expect(at(0)).toEqual({ left: 0, right: 0 });
    expect(at(1000)).toEqual({ left: 1, right: 0 });
    expect(at(1500)).toEqual({ left: 1, right: 0 });
    expect(at(2500)).toEqual({ left: 0, right: 1 });
    expect(at(4000)).toEqual({ left: 0, right: 0 });
    expect(at(99_999)).toEqual({ left: 0, right: 0 });
  });

  it('slide just before the event and are in place on time', () => {
    expect(at(1000 - LANE_SLIDE_MS)).toEqual({ left: 0, right: 0 });
    expect(at(1000 - LANE_SLIDE_MS / 2).left).toBeCloseTo(0.5);
    // From side to side the two lanes cross over together.
    const mid = at(2000 - LANE_SLIDE_MS / 2);
    expect(mid.left + mid.right).toBeCloseTo(1);
  });

  it('draw a spike as a bump that is back on time', () => {
    expect(at(3000)).toEqual({ left: 1, right: 0 });
    expect(at(3045).left).toBeCloseTo(1);
    expect(at(3100)).toEqual({ left: 0, right: 1 });
  });

  it('stay in order when the events are closer than a slide', () => {
    const tight = lanePath([
      { time: 100, kind: 'spike', to: 'R', returnTo: 'C', returnTime: 100 },
      { time: 130, kind: 'move', to: 'L' },
      { time: 150, kind: 'move', to: 'R' },
    ]);
    for (let i = 1; i < tight.length; i++)
      expect(tight[i]!.t).toBeGreaterThanOrEqual(tight[i - 1]!.t);
    for (let t = 0; t < 300; t += 5) {
      const s = laneShiftAt(tight, t);
      expect(Number.isFinite(s.left + s.right)).toBe(true);
    }
    expect(laneShiftAt(tight, 200)).toEqual({ left: 0, right: 1 });
  });

  it('do not move without events, and the fader of the player maps to the same places', () => {
    expect(laneShiftAt(lanePath([]), 500)).toEqual({ left: 0, right: 0 });
    expect(laneShiftOfFader(0)).toEqual({ left: 1, right: 0 });
    expect(laneShiftOfFader(0.5)).toEqual({ left: 0, right: 0 });
    expect(laneShiftOfFader(1)).toEqual({ left: 0, right: 1 });
  });
});
