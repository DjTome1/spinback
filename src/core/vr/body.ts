/**
 * The DJ's body seen from inside (M24f): where the arms go, in the units of the set (origin =
 * foot of the booth, the player looks towards +z, their right is −x). Pure numbers.
 */
import type { Vec3 } from './hudLayout';

export type Side = 'left' | 'right';

/** Direction (along x) of a side of the player. */
export const outwards = (side: Side) => (side === 'left' ? 1 : -1);

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => ({
  x: a.x + b.x * k,
  y: a.y + b.y * k,
  z: a.z + b.z * k,
});
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const size = (a: Vec3) => Math.sqrt(dot(a, a));
const unit = (a: Vec3): Vec3 => {
  const n = size(a) || 1;
  return { x: a.x / n, y: a.y / n, z: a.z / n };
};

export interface Arm {
  elbow: Vec3;
  hand: Vec3;
}

/** How much of the arm's length is used at most: it never locks straight. */
const STRAIGHT = 0.97;

/**
 * An arm from the shoulder to `want`, its elbow down and outwards. Out of its reach the hand
 * stops on the way there, unless the arm can `stretch` (toys: up to this many times as long).
 */
export function bendArm(
  shoulder: Vec3,
  want: Vec3,
  upper: number,
  fore: number,
  side: Side,
  stretch = 1,
): Arm {
  const way = sub(want, shoulder);
  const far = size(way);
  const reach = (upper + fore) * STRAIGHT;
  const k = Math.min(stretch, Math.max(1, far / reach));
  const [a, b] = [upper * k, fore * k];
  const d = Math.max(Math.abs(a - b) * 1.02 + 1e-6, Math.min(far, (a + b) * STRAIGHT));
  const dir = unit(way);
  const hand = add(shoulder, dir, d);
  const along = (a * a - b * b + d * d) / (2 * d);
  const off = Math.sqrt(Math.max(0, a * a - along * along));
  const pole = { x: outwards(side) * 0.75, y: -1, z: -0.15 };
  const bend = unit(add(pole, dir, -dot(pole, dir)));
  return { elbow: add(add(shoulder, dir, along), bend, off), hand };
}

/** How far the body goes along when the player leans, and the most it moves. */
const FOLLOW = { x: 0.75, y: 0.6, z: 0.7 };
const MOST = { x: 0.6, y: 0.45, z: 0.4 };

/** Where the body moves to for eyes at `head` instead of `eye`. It never goes into the desk. */
export function leanOf(head: Vec3, eye: Vec3): Vec3 {
  const of = (k: 'x' | 'y' | 'z') =>
    Math.min(MOST[k], Math.max(-MOST[k], (head[k] - eye[k]) * FOLLOW[k]));
  return { x: of('x'), y: of('y'), z: Math.min(0.12, of('z')) };
}

/**
 * How far the record is turned by the hand that holds it (radians from its rest), after `dt`
 * seconds with the platter at `rate`: it follows the player and then comes back by itself.
 */
export function heldRecord(turn: number, rate: number, dt: number): number {
  const most = 0.6;
  const next = (turn + rate * RECORD_SPEED * dt) * Math.exp(-dt * 5);
  return Math.min(most, Math.max(-most, next));
}
/** As the record under the track (`game/highway.ts`). */
const RECORD_SPEED = 16;

/**
 * Where the crossfader's knob goes along the booth's x (-1..1) for a value 0..1 (0 = left). Its left
 * is the left of who looks: from the crowd on the screen, from the DJ's place (`behind`) in the
 * headset.
 */
export const knobAt = (fader: number, behind: boolean) => (fader * 2 - 1) * (behind ? -1 : 1);
