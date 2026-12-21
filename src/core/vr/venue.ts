/**
 * The venue around the player in the headset (M24d). The player takes the DJ's place: behind
 * the booth, looking over it at the crowd, with people on every side. The set keeps its own
 * units (origin = foot of the booth, +z = the audience); what is scaled are the distances
 * between the player's eyes and the set. Pure numbers.
 */
import { VR_EYE_HEIGHT, type Vec3 } from './hudLayout';

export const VR_VENUE = {
  /** Metres for each unit of the set. */
  scale: 0.75,
  /** Where the eyes of a seated player are in the set: those of the DJ. */
  eye: { x: 0, y: 2.7, z: -2.05 },
};

/** Height in the set of the floor of the player's room. */
export const VENUE_FLOOR = VR_VENUE.eye.y - VR_EYE_HEIGHT / VR_VENUE.scale;

/** A point of the set in metres from the player, who looks towards −z. */
export function venueToPlayer(p: Vec3): Vec3 {
  const { scale, eye } = VR_VENUE;
  return {
    x: (eye.x - p.x) * scale,
    y: (p.y - VENUE_FLOOR) * scale,
    z: (eye.z - p.z) * scale,
  };
}

/**
 * The video of the map in the headset: the screen of the location is behind the booth, so there
 * is another one in front of the player, over the heads of the crowd (`z` is up to the
 * location). Most of it is above the panel of the score.
 */
export const FRONT_SCREEN = { y: 9.2, w: 14, h: 7.9 };

// --- the crowd -----------------------------------------------------------------------

/** The stage with its steps, and a little room around it. */
export const STAGE_AREA = { x: 8.3, back: -4.7, front: 4.8 };
/** Least distance between two people. */
export const CROWD_GAP = 0.85;

export interface CrowdArea {
  /** Half width, and the ends towards the back (−z) and the front (+z). */
  x: number;
  back: number;
  front: number;
}

export interface CrowdPlace {
  x: number;
  z: number;
  /** Turn about y: everyone looks at the DJ. */
  yaw: number;
}

/** Turn of somebody at (x, z) who looks at the DJ (at 0 they look towards −z). */
export const yawToDj = (x: number, z: number) => Math.atan2(x - VR_VENUE.eye.x, z - VR_VENUE.eye.z);

/**
 * People all around the stage, closer together near it. `free` = nothing stands at a point.
 * Fewer than `count` if there is no room.
 */
export function crowdPlaces(
  count: number,
  area: CrowdArea,
  rand: () => number,
  free: (x: number, z: number) => boolean = () => true,
): CrowdPlace[] {
  const out: CrowdPlace[] = [];
  const s = STAGE_AREA;
  for (let tries = 0; tries < count * 40 && out.length < count; tries++) {
    const x = (rand() * 2 - 1) * area.x;
    const z = area.back + rand() * (area.front - area.back);
    const keep = rand();
    // How far from the edge of the stage: 0 = right under it.
    const dx = Math.max(0, Math.abs(x) - s.x);
    const dz = Math.max(0, s.back - z, z - s.front);
    if (dx === 0 && dz === 0) continue;
    if (keep > Math.exp(-Math.hypot(dx, dz) / 7) || !free(x, z)) continue;
    if (out.some((p) => Math.hypot(p.x - x, p.z - z) < CROWD_GAP)) continue;
    out.push({ x, z, yaw: yawToDj(x, z) });
  }
  return out;
}

/** `free` for round things: `[x, z, radius]`. */
export const clearOf =
  (blocks: readonly (readonly [number, number, number])[]) => (x: number, z: number) =>
    blocks.every(([bx, bz, r]) => Math.hypot(x - bx, z - bz) > r + 0.4);
