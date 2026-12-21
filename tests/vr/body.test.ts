import { describe, expect, it } from 'vitest';
import { bendArm, heldRecord, knobAt, leanOf, outwards } from '../../src/core/vr/body';
import { sightOf, trackPoint, type Vec3 } from '../../src/core/vr/hudLayout';
import { venueToPlayer, VR_VENUE } from '../../src/core/vr/venue';
import { TRACK_CURVE, TRACK_EDGE } from '../../src/core/game/highwayMath';

const far = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** Shoulders of the built-in DJs in the headset (`scene/djBody.ts`). */
const shoulder = (side: 'left' | 'right') => ({ x: outwards(side) * 0.68, y: 1.91, z: -2.23 });
/** The fader from one end to the other, and the buttons of the record (`scene/booth.ts`). */
const FADER = [1.31, 1.85, 2.39].map((x) => ({ x, y: 1.75, z: -0.75 }));
const RECORD = { x: -1.35, y: 1.75, z: -0.65 };
const [UPPER, FORE] = [0.74, 0.76];

describe('arms of the player', () => {
  it('reach a near point with their own length, the elbow down and outwards', () => {
    for (const side of ['left', 'right'] as const) {
      const from = shoulder(side);
      const want = { x: outwards(side) * 1, y: 1.8, z: -1.3 };
      const arm = bendArm(from, want, UPPER, FORE, side);
      expect(far(arm.hand, want)).toBeLessThan(1e-6);
      expect(far(from, arm.elbow)).toBeCloseTo(UPPER);
      expect(far(arm.elbow, arm.hand)).toBeCloseTo(FORE);
      const middle = { x: (from.x + want.x) / 2, y: (from.y + want.y) / 2 };
      expect(arm.elbow.y).toBeLessThan(middle.y);
      expect((arm.elbow.x - middle.x) * outwards(side)).toBeGreaterThan(0);
    }
  });

  it('stop on the way to a point too far, or stretch a little', () => {
    const from = shoulder('left');
    const want = { x: 9, y: 1.7, z: 3 };
    const arm = bendArm(from, want, UPPER, FORE, 'left');
    expect(far(from, arm.hand)).toBeLessThan(UPPER + FORE);
    expect(far(from, arm.hand) + far(arm.hand, want)).toBeCloseTo(far(from, want));
    const toy = bendArm(from, want, UPPER, FORE, 'left', 1.35);
    expect(far(from, toy.hand)).toBeCloseTo((UPPER + FORE) * 1.35 * 0.97);
  });

  it('have an answer also for a hand on the shoulder', () => {
    const from = shoulder('right');
    const arm = bendArm(from, from, UPPER, FORE, 'right');
    for (const v of [arm.elbow, arm.hand])
      for (const n of [v.x, v.y, v.z]) expect(Number.isFinite(n)).toBe(true);
  });

  it('never pass in front of the lanes', () => {
    const edge = Math.max(
      ...[0, -1, -2, -4].map((z) =>
        Math.abs(sightOf(trackPoint(TRACK_EDGE, z, TRACK_CURVE), 1.2).az),
      ),
    );
    for (const [side, hands] of [
      ['left', FADER],
      ['right', [RECORD]],
    ] as const)
      for (const want of hands) {
        const { elbow, hand } = bendArm(shoulder(side), want, UPPER, FORE, side, 1.35);
        for (const k of [0, 0.25, 0.5, 0.75, 1]) {
          const p = {
            x: elbow.x + (hand.x - elbow.x) * k,
            y: elbow.y + (hand.y - elbow.y) * k,
            z: elbow.z + (hand.z - elbow.z) * k,
          };
          expect(Math.abs(sightOf(venueToPlayer(p), 1.2).az)).toBeGreaterThan(edge + 4);
        }
      }
  });
});

describe('body of the player', () => {
  const { eye } = VR_VENUE;
  it('goes along with the head, but not into the desk nor away', () => {
    expect(leanOf(eye, eye)).toEqual({ x: 0, y: 0, z: 0 });
    const a = leanOf({ x: eye.x + 0.2, y: eye.y + 0.2, z: eye.z - 0.2 }, eye);
    expect(a.x).toBeGreaterThan(0.1);
    expect(a.y).toBeGreaterThan(0.1);
    expect(a.z).toBeLessThan(-0.1);
    const b = leanOf({ x: 9, y: 9, z: 9 }, eye);
    expect(b.x).toBeLessThan(0.7);
    expect(b.z).toBeLessThan(0.2);
  });

  it('turns the record with the platter, then lets it come back', () => {
    let turn = 0;
    for (let i = 0; i < 20; i++) turn = heldRecord(turn, 0.3, 0.011);
    expect(turn).toBeGreaterThan(0.2);
    expect(heldRecord(0.5, 9, 1)).toBeLessThanOrEqual(0.6);
    for (let i = 0; i < 120; i++) turn = heldRecord(turn, 0, 0.011);
    expect(Math.abs(turn)).toBeLessThan(0.01);
  });

  it('moves the crossfader the way of the hand, on the screen and in the headset', () => {
    // The screen looks from the crowd, with +x on its right; the DJ has it on the left.
    expect([0, 0.5, 1].map((v) => knobAt(v, false) + 0)).toEqual([-1, 0, 1]);
    expect([0, 0.5, 1].map((v) => knobAt(v, true) + 0)).toEqual([1, 0, -1]);
  });
});
