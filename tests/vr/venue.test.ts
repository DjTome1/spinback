import { describe, expect, it } from 'vitest';
import { hudSlots, sightOf, trackPoint, VR_TRACK } from '../../src/core/vr/hudLayout';
import {
  clearOf,
  CROWD_GAP,
  crowdPlaces,
  FRONT_SCREEN,
  STAGE_AREA,
  venueToPlayer,
  VR_VENUE,
  yawToDj,
} from '../../src/core/vr/venue';
import { TRACK_CURVE, TRACK_EDGE } from '../../src/core/game/highwayMath';

const AREA = { x: 16, back: -8, front: 18 };
const seeded = () => {
  let n = 11;
  return () => (n = (n * 16807) % 2147483647) / 2147483647;
};

describe('venue in the headset', () => {
  it('puts the eyes in the place of the DJ, the audience in front', () => {
    const eye = venueToPlayer(VR_VENUE.eye);
    expect(eye.x).toBeCloseTo(0);
    expect(eye.y).toBeCloseTo(1.2);
    expect(eye.z).toBeCloseTo(0);
    expect(venueToPlayer({ x: 0, y: 0, z: 8 }).z).toBeLessThan(-7);
    // The DJ looks towards +z: what is on their right has a negative x in the set.
    expect(venueToPlayer({ x: -1.85, y: 1.2, z: 0 }).x).toBeGreaterThan(1);
  });

  it('has the track between the turntable and the mixer, above both', () => {
    // Inner sides of the two (see `scene/booth.ts`), and the top of the buttons on the record,
    // the highest thing next to the track (the tonearm is on the outer side).
    const gap = Math.min(venueToPlayer({ x: -0.54, y: 0, z: 0 }).x, 0.55 * VR_VENUE.scale);
    expect((TRACK_EDGE + 0.37) * VR_TRACK.scale).toBeLessThan(gap);
    const top = venueToPlayer({ x: 0, y: 1.76, z: 0 }).y;
    for (let z = 0; z > -8; z--)
      expect(trackPoint(0, z, TRACK_CURVE).y - 0.05).toBeGreaterThan(top);
    // And the interface stands above them too.
    const slots = hudSlots('right', 1);
    for (const s of [slots.multiplier, slots.euphoria])
      expect(s.y - s.h / 2).toBeGreaterThan(venueToPlayer({ x: 0, y: 1.72, z: 0 }).y);
  });
});

describe('video of the map in front of the player', () => {
  const { y, h, w } = FRONT_SCREEN;
  const top = (z: number) => sightOf(venueToPlayer({ x: 0, y: y + h / 2, z }), 1.2).el;
  const bottom = (z: number) => sightOf(venueToPlayer({ x: 0, y: y - h / 2, z }), 1.2).el;

  it('is behind the crowd, over their heads, without looking up too much', () => {
    for (const z of [19, 21.5]) {
      expect(venueToPlayer({ x: 0, y, z }).z).toBeLessThan(-15);
      // The people of the last row, with an arm up.
      expect(bottom(z)).toBeGreaterThan(sightOf(venueToPlayer({ x: 0, y: 1.8, z: 18 }), 1.2).el);
      expect(top(z)).toBeLessThan(30);
      expect(sightOf(venueToPlayer({ x: -w / 2, y, z }), 1.2).az).toBeLessThan(25);
    }
  });

  it('is mostly above the panel of the score', () => {
    const { score } = hudSlots('right', 1);
    const over = sightOf({ ...score, y: score.y + score.h / 2 }, 1.2).el;
    for (const z of [19, 21.5]) expect((top(z) - over) / (top(z) - bottom(z))).toBeGreaterThan(0.5);
  });
});

describe('crowd all around', () => {
  const people = crowdPlaces(300, AREA, seeded());

  it('leaves the stage free, stays inside, and nobody stands in somebody else', () => {
    expect(people.length).toBeGreaterThan(200);
    people.forEach((p, i) => {
      const onStage =
        Math.abs(p.x) < STAGE_AREA.x && p.z > STAGE_AREA.back && p.z < STAGE_AREA.front;
      expect(onStage).toBe(false);
      expect(Math.abs(p.x)).toBeLessThanOrEqual(AREA.x);
      expect(p.z).toBeGreaterThanOrEqual(AREA.back);
      expect(p.z).toBeLessThanOrEqual(AREA.front);
      for (const o of people.slice(0, i))
        expect(Math.hypot(o.x - p.x, o.z - p.z)).toBeGreaterThanOrEqual(CROWD_GAP);
    });
  });

  it('has people in every direction, below the eyes and not too close', () => {
    const sectors = new Array<number>(8).fill(0);
    for (const p of people) {
      const at = venueToPlayer({ x: p.x, y: 0.6, z: p.z });
      const { az, el } = sightOf(at, 1.2);
      const i = Math.floor((az + 180) / 45) % 8;
      sectors[i] = sectors[i]! + 1;
      expect(el).toBeLessThan(0);
      expect(Math.hypot(at.x, at.y - 1.2, at.z)).toBeGreaterThan(1.8);
    }
    for (const n of sectors) expect(n).toBeGreaterThan(5);
  });

  it('looks at the DJ', () => {
    expect(yawToDj(0, 10)).toBeCloseTo(0);
    for (const p of people) {
      // Somebody turned by `yaw` looks along (−sin, −cos).
      const dx = VR_VENUE.eye.x - p.x;
      const dz = VR_VENUE.eye.z - p.z;
      const len = Math.hypot(dx, dz);
      expect((-Math.sin(p.yaw) * dx - Math.cos(p.yaw) * dz) / len).toBeCloseTo(1);
    }
  });

  it('keeps away from what is on the ground', () => {
    const free = clearOf([[0, 9, 3]]);
    for (const p of crowdPlaces(300, AREA, seeded(), free))
      expect(Math.hypot(p.x, p.z - 9)).toBeGreaterThan(3);
  });

  it('stops when there is no room', () => {
    expect(crowdPlaces(50, AREA, seeded(), () => false)).toEqual([]);
  });
});
