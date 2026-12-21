/**
 * How the 3D interface moves (M24c): what appears and goes away, as a function of its age, and
 * the shards of the numbers that burst. Pure: the drawing asks where things are now. `push` =
 * metres towards the player.
 */
import type { Vec3 } from './hudLayout';

export interface Pose {
  scale: number;
  push: number;
  opacity: number;
}

const HIDDEN: Pose = { scale: 1, push: 0, opacity: 0 };
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const easeOut = (x: number) => 1 - (1 - clamp01(x)) ** 3;

export const BUMP_MS = 160;
export const JUDGE_MS = 650;
/** A hint is a sentence: it needs more time than a grade. */
export const HINT_MS = 1300;
export const BANNER_MS = 1700;
export const NEED_MS = 2800;
export const NOTICE_MS = 1400;
/** A banner starts this far behind its place. */
export const BANNER_TRAVEL = 1.4;

/** The combo at each hit: it jumps out and goes back. `calm` = effects off. */
export function bump(age: number, calm: boolean): Pose {
  const left = calm || age < 0 ? 0 : 1 - clamp01(age / BUMP_MS);
  return { scale: 1 + 0.16 * left * left, push: 0.07 * left * left, opacity: 1 };
}

/** A grade: out towards the player at once, then it fades where it is. */
export function judgePose(age: number, calm: boolean, duration = JUDGE_MS): Pose {
  if (age < 0 || age >= duration) return HIDDEN;
  const out = calm ? 1 : easeOut(age / 110);
  const pop = calm ? 0 : 1 - clamp01(age / 180);
  return {
    scale: 1 + 0.35 * pop * pop,
    push: calm ? 0 : 0.12 * out,
    opacity: 1 - clamp01((age - duration * 0.5) / (duration * 0.5)),
  };
}

/** A banner: it comes from behind the far end of the track, stays, fades. */
export function bannerPose(age: number, calm: boolean): Pose {
  if (age < 0 || age >= BANNER_MS) return HIDDEN;
  const arrived = calm ? 1 : easeOut(age / 260);
  return {
    scale: 1,
    push: arrived === 1 ? 0 : -BANNER_TRAVEL * (1 - arrived),
    opacity: Math.min(
      clamp01(age / 120),
      1 - clamp01((age - BANNER_MS * 0.78) / (BANNER_MS * 0.22)),
    ),
  };
}

/** A message to read: quickly in, long enough, out. */
export function messagePose(age: number, duration: number): Pose {
  if (age < 0 || age >= duration) return HIDDEN;
  return {
    scale: 1,
    push: 0,
    opacity: Math.min(clamp01(age / 120), 1 - clamp01((age - duration * 0.85) / (duration * 0.15))),
  };
}

/** The number shown while the score rolls up to `target`. */
export function rollScore(shown: number, target: number, dt: number): number {
  const next = shown + (target - shown) * Math.min(1, dt * 14);
  return Math.abs(target - next) < 1 ? target : next;
}

// --- shards --------------------------------------------------------------------------

export type BurstKind = 'explode' | 'shatter' | 'spark';

export interface Shard {
  from: Vec3;
  v: Vec3;
  /** Turns per second and size (metres). */
  spin: number;
  size: number;
  life: number;
}

const BURSTS: Record<
  BurstKind,
  { speed: number; up: number; out: number; gravity: number; life: number; size: number }
> = {
  // A combo milestone: outwards and up.
  explode: { speed: 0.9, up: 0.7, out: 0.55, gravity: -1.3, life: 0.95, size: 0.013 },
  // A broken combo: it falls to pieces.
  shatter: { speed: 0.25, up: 0.05, out: 0.2, gravity: -2.6, life: 0.8, size: 0.014 },
  // A new multiplier.
  spark: { speed: 0.55, up: 0.25, out: 0.25, gravity: -0.9, life: 0.5, size: 0.008 },
};

/**
 * A piece that leaves from (x, y) of a flat shape centred on 0 (`radius` = half its width);
 * z is towards the player. `rnd` = 0..1.
 */
export function makeShard(
  kind: BurstKind,
  x: number,
  y: number,
  radius: number,
  rnd: () => number,
): Shard {
  const b = BURSTS[kind];
  const away = b.speed / Math.max(0.01, radius);
  return {
    from: { x, y, z: 0 },
    v: {
      x: x * away * (0.6 + 0.6 * rnd()) + (rnd() - 0.5) * 0.25,
      y: y * away * (0.6 + 0.6 * rnd()) + b.up * rnd(),
      z: b.out * rnd(),
    },
    spin: (rnd() - 0.5) * 6,
    size: b.size * (0.6 + 0.8 * rnd()),
    life: b.life * (0.6 + 0.4 * rnd()),
  };
}

/** Where a shard is `t` seconds after leaving; `size` shrinks to 0 at the end of its life. */
export function shardAt(s: Shard, kind: BurstKind, t: number): Vec3 & { size: number } {
  const left = 1 - clamp01(t / s.life);
  return {
    x: s.from.x + s.v.x * t,
    y: s.from.y + s.v.y * t + (BURSTS[kind].gravity * t * t) / 2,
    z: s.from.z + s.v.z * t,
    size: s.size * Math.sqrt(left),
  };
}

/** Farthest a shard can come towards the player. */
export const shardReach = (kind: BurstKind) => BURSTS[kind].out * BURSTS[kind].life;
