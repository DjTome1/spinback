import { describe, expect, it } from 'vitest';
import {
  facing,
  hudSlots,
  layoutRow,
  sightOf,
  slotOutline,
  trackPoint,
  VR_HUD_SCALE,
  VR_NEAREST,
  type HudSlot,
  type Vec3,
} from '../../src/core/vr/hudLayout';
import {
  BANNER_MS,
  BANNER_TRAVEL,
  bannerPose,
  bump,
  BUMP_MS,
  JUDGE_MS,
  judgePose,
  makeShard,
  messagePose,
  NEED_MS,
  rollScore,
  shardAt,
  shardReach,
  type BurstKind,
} from '../../src/core/vr/hudMotion';
import { TRACK_CURVE, TRACK_HALF, TRACK_LENGTH } from '../../src/core/game/highwayMath';

type P = { az: number; el: number };
const EYES = [1, 1.1, 1.2, 1.3, 1.4];
const SIDES = ['left', 'right'] as const;
const SCALES = [VR_HUD_SCALE.min, 1, VR_HUD_SCALE.max];
const see = (pts: Vec3[], eye: number): P[] => pts.map((p) => sightOf(p, eye));

function inside(p: P, poly: P[]): boolean {
  let odd = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (
      a.el > p.el !== b.el > p.el &&
      p.az < ((b.az - a.az) * (p.el - a.el)) / (b.el - a.el) + a.az
    )
      odd = !odd;
  }
  return odd;
}

/** The track as seen from the eyes: up its left side and down the right one. */
function trackShape(eye: number): P[] {
  const left: Vec3[] = [];
  const right: Vec3[] = [];
  for (let z = 2; z >= -TRACK_LENGTH - 1; z -= 0.5) {
    left.push(trackPoint(-TRACK_HALF, z, TRACK_CURVE));
    right.unshift(trackPoint(TRACK_HALF, z, TRACK_CURVE));
  }
  return see([...left, ...right], eye);
}

const range = (v: number[]) => [Math.min(...v), Math.max(...v)] as const;
const boxOf = (pts: P[]) => ({ az: range(pts.map((p) => p.az)), el: range(pts.map((p) => p.el)) });

describe('3D interface: places', () => {
  for (const side of SIDES)
    for (const scale of SCALES)
      it(`leaves the track and the other pieces free (${side}, ×${scale})`, () => {
        const slots = Object.entries(hudSlots(side, scale));
        for (const eye of EYES) {
          const track = trackShape(eye);
          const seen = slots.map(([name, b]) => ({ name, pts: see(slotOutline(b), eye) }));
          for (const s of seen) {
            const { az, el } = boxOf(s.pts);
            for (const p of s.pts)
              expect(inside(p, track), `${s.name} on track, ${eye}`).toBe(false);
            for (const p of track)
              expect(
                p.az > az[0] && p.az < az[1] && p.el > el[0] && p.el < el[1],
                `track in ${s.name}, eye ${eye}`,
              ).toBe(false);
          }
          for (let i = 0; i < seen.length; i++)
            for (let j = 0; j < i; j++) {
              const a = boxOf(seen[i]!.pts);
              const b = boxOf(seen[j]!.pts);
              const apart =
                a.az[1] <= b.az[0] ||
                b.az[1] <= a.az[0] ||
                a.el[1] <= b.el[0] ||
                b.el[1] <= a.el[0];
              expect(apart, `${seen[i]!.name} / ${seen[j]!.name}, eye ${eye}`).toBe(true);
            }
        }
      });

  it('is big enough to read and inside the view without turning the head', () => {
    const texts: HudSlot[] = [
      'combo',
      'euphoriaLabel',
      'judge',
      'offset',
      'call',
      'banner',
      'notice',
    ];
    for (const scale of SCALES) {
      const slots = hudSlots('right', scale);
      for (const name of texts) {
        const b = slots[name];
        const dist = Math.hypot(b.x, b.y - 1.2, b.z);
        expect((Math.atan(b.h / dist) * 180) / Math.PI, name).toBeGreaterThan(0.9);
      }
      for (const b of Object.values(slots))
        for (const p of see(slotOutline(b), 1.2)) expect(Math.abs(p.az)).toBeLessThan(35);
    }
  });

  it('swaps the sides and keeps the size within its limits', () => {
    expect(hudSlots('left', 1).combo.x).toBeCloseTo(-hudSlots('right', 1).combo.x);
    expect(hudSlots('right', 9).combo.w).toBe(hudSlots('right', VR_HUD_SCALE.max).combo.w);
  });

  it('faces the eyes', () => {
    const b = hudSlots('right', 1).combo;
    const { yaw, pitch } = facing(b, 1.2);
    // Normal of a plane turned by yaw and pitch.
    const n = {
      x: Math.sin(yaw) * Math.cos(pitch),
      y: -Math.sin(pitch),
      z: Math.cos(yaw) * Math.cos(pitch),
    };
    const to = { x: -b.x, y: 1.2 - b.y, z: -b.z };
    const len = Math.hypot(to.x, to.y, to.z);
    expect((n.x * to.x + n.y * to.y + n.z * to.z) / len).toBeCloseTo(1);
  });
});

describe('3D interface: rows of digits', () => {
  it('are centred, or start or end at 0', () => {
    const c = layoutRow('128', 0.1);
    expect(c.x[1]).toBeCloseTo(0);
    expect(c.width).toBeCloseTo(0.228);
    expect(layoutRow('128', 0.1, Infinity, -1).x[0]).toBeCloseTo(0.038);
    expect(layoutRow('128', 0.1, Infinity, 1).x[2]).toBeCloseTo(-0.038);
  });

  it('get smaller to fit', () => {
    const r = layoutRow('1.234.567', 0.1, 0.3);
    expect(r.width).toBeCloseTo(0.3);
    expect(r.height).toBeLessThan(0.1);
  });
});

describe('3D interface: movements', () => {
  it('end, at rest or invisible', () => {
    expect(bump(BUMP_MS, false)).toEqual({ scale: 1, push: 0, opacity: 1 });
    expect(judgePose(JUDGE_MS, false).opacity).toBe(0);
    expect(bannerPose(BANNER_MS, false).opacity).toBe(0);
    expect(messagePose(NEED_MS, NEED_MS).opacity).toBe(0);
    // Things that never happened.
    expect(judgePose(-1, false).opacity).toBe(0);
    expect(bump(Infinity, false).scale).toBe(1);
  });

  it('bring a banner from afar to its place', () => {
    expect(bannerPose(0, false).push).toBeCloseTo(-BANNER_TRAVEL);
    expect(bannerPose(300, false)).toEqual({ scale: 1, push: 0, opacity: 1 });
  });

  it('stay still with the effects off', () => {
    for (let age = 0; age < 2000; age += 40)
      for (const p of [bump(age, true), judgePose(age, true), bannerPose(age, true)]) {
        expect(p.push).toBe(0);
        expect(p.scale).toBe(1);
      }
  });

  it('never come too close to the eyes', () => {
    const slots = hudSlots('right', 1);
    const dist = (b: Vec3) => Math.hypot(b.x, b.y - 1.2, b.z);
    const push = Math.max(...Array.from({ length: 100 }, (_, i) => judgePose(i * 7, false).push));
    expect(dist(slots.judge) - push).toBeGreaterThan(VR_NEAREST);
    for (const kind of ['explode', 'shatter', 'spark'] as BurstKind[]) {
      expect(dist(slots.combo) - 0.07 - shardReach(kind)).toBeGreaterThan(VR_NEAREST);
      expect(dist(slots.multiplier) - shardReach(kind)).toBeGreaterThan(VR_NEAREST);
      let n = 7;
      const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 200; i++) {
        const s = makeShard(kind, (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.15, 0.15, rnd);
        const end = shardAt(s, kind, s.life);
        expect(end.z).toBeLessThanOrEqual(shardReach(kind));
        expect(end.size).toBe(0);
      }
    }
  });

  it('roll the score up to its value and stop there', () => {
    let v = 0;
    for (let i = 0; i < 200; i++) v = rollScore(v, 12345, 1 / 90);
    expect(v).toBe(12345);
  });
});
