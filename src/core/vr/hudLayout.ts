/**
 * Where things stand in the headset (M24): the track in front of the player and the 3D
 * interface around it. Metres, y up, the player at the origin looking towards −z. Nothing
 * follows the head. Pure numbers, so the tests can look at them from the player's eyes: no
 * panel may cover the track or another panel, and every text must be big enough to read.
 */

/** The track: distance and height of its hit line, scale, and how it leans and bends. */
export const VR_TRACK = {
  distance: 1.3,
  height: 0.6,
  scale: 0.16,
  /** The far end leans up towards the player. */
  tilt: (5 * Math.PI) / 180,
  /**
   * Positive: the far end dips away into a downward arch (negative would lift it). It grows
   * with the square of the distance (see `bendScale` in `game/bend.ts`).
   */
  bend: 4.7,
};

/** Height of the eyes of a seated player: the panels face this point. */
export const VR_EYE_HEIGHT = 1.2;
/** Nothing of the interface comes closer to the eyes than this. */
export const VR_NEAREST = 0.8;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type HudSlot =
  | 'combo'
  | 'multiplier'
  | 'euphoria'
  | 'euphoriaLabel'
  | 'judge'
  | 'offset'
  | 'call'
  | 'banner'
  | 'notice'
  | 'score';

/** Centre of a piece of the interface and the most room it takes. */
export interface SlotBox extends Vec3 {
  w: number;
  h: number;
}

/** The options go further on screen, where a panel can grow without meeting another one. */
export const VR_HUD_SCALE = { min: 0.85, max: 1.15 };

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** With the score panel on the right: combo on the left of the track, euphoria on the right. */
const SLOTS: Record<HudSlot, SlotBox> = {
  combo: { x: -0.72, y: 1.02, z: -1.6, w: 0.4, h: 0.15 },
  multiplier: { x: -0.72, y: 0.79, z: -1.5, w: 0.2, h: 0.2 },
  euphoria: { x: 0.68, y: 0.83, z: -1.32, w: 0.1, h: 0.46 },
  euphoriaLabel: { x: 0.7, y: 1.13, z: -1.4, w: 0.36, h: 0.036 },
  judge: { x: 0.65, y: 0.9, z: -2, w: 0.36, h: 0.075 },
  offset: { x: 0.65, y: 0.8, z: -2, w: 0.36, h: 0.045 },
  call: { x: 0, y: 1.0, z: -2.35, w: 0.96, h: 0.1 },
  banner: { x: 0, y: 1.21, z: -2.2, w: 1.1, h: 0.14 },
  notice: { x: 0, y: 1.38, z: -2.5, w: 0.7, h: 0.05 },
  score: { x: 0, y: 1.66, z: -2.6, w: 1.15, h: 0.36 },
};

/** Where each piece stands, for the side and size chosen in the options. */
export function hudSlots(side: 'left' | 'right', scale: number): Record<HudSlot, SlotBox> {
  const s = clamp(scale, VR_HUD_SCALE.min, VR_HUD_SCALE.max);
  const mirror = side === 'left' ? -1 : 1;
  return Object.fromEntries(
    Object.entries(SLOTS).map(([k, b]) => [
      k,
      { x: b.x * mirror || 0, y: b.y, z: b.z, w: b.w * s, h: b.h * s },
    ]),
  ) as Record<HudSlot, SlotBox>;
}

/** Turn (about y, then about x) that makes a piece at `p` face the eyes. */
export function facing(p: Vec3, eyeHeight = VR_EYE_HEIGHT): { yaw: number; pitch: number } {
  const flat = Math.hypot(p.x, p.z);
  return { yaw: Math.atan2(-p.x, -p.z), pitch: -Math.atan2(eyeHeight - p.y, flat) };
}

/** Corners and middles of the edges of a piece that faces the eyes, in the world. */
export function slotOutline(b: SlotBox, eyeHeight = VR_EYE_HEIGHT): Vec3[] {
  const { yaw, pitch } = facing(b, eyeHeight);
  const out: Vec3[] = [];
  for (const u of [-1, 0, 1])
    for (const v of [-1, 0, 1]) {
      if (u === 0 && v === 0) continue;
      const x = (u * b.w) / 2;
      const y = (v * b.h) / 2;
      // Pitch first, then yaw: the order of `rotation.set(pitch, yaw, 0, 'YXZ')`.
      const py = y * Math.cos(pitch);
      const pz = y * Math.sin(pitch);
      out.push({
        x: b.x + x * Math.cos(yaw) + pz * Math.sin(yaw),
        y: b.y + py,
        z: b.z - x * Math.sin(yaw) + pz * Math.cos(yaw),
      });
    }
  return out;
}

/** A point of the track (its own units: x across, z ≤ 0 towards the far end) in the world. */
export function trackPoint(x: number, z: number, curve: { down: number; side: number }): Vec3 {
  const t = VR_TRACK;
  const wz = -t.distance + z * t.scale * Math.cos(t.tilt);
  const wy = t.height - z * t.scale * Math.sin(t.tilt);
  const far = Math.min(wz, 0) ** 2 * t.bend;
  return { x: x * t.scale - curve.side * far, y: wy - curve.down * far, z: wz };
}

/** Where a point is seen from the eyes: degrees to the right and up. */
export function sightOf(p: Vec3, eyeHeight: number): { az: number; el: number } {
  const deg = 180 / Math.PI;
  return {
    az: Math.atan2(p.x, -p.z) * deg,
    el: Math.atan2(p.y - eyeHeight, Math.hypot(p.x, p.z)) * deg,
  };
}

// --- rows of digits ------------------------------------------------------------------

/** Width of a character, in heights of a digit. */
export function glyphAdvance(ch: string): number {
  if (ch === '.' || ch === ',' || ch === ' ') return 0.34;
  if (ch === '%') return 1.1;
  return 0.76;
}

/**
 * Centres of the characters of a row and its width, centred on 0 (`align` −1 = the row starts
 * at 0, 1 = it ends there). A row wider than `maxWidth` is made smaller as a whole.
 */
export function layoutRow(
  text: string,
  height: number,
  maxWidth = Infinity,
  align: -1 | 0 | 1 = 0,
): { x: number[]; width: number; height: number } {
  let full = 0;
  for (const ch of text) full += glyphAdvance(ch) * height;
  const k = full > maxWidth ? maxWidth / full : 1;
  const h = height * k;
  const width = full * k;
  let at = align === 0 ? -width / 2 : align < 0 ? 0 : -width;
  const x: number[] = [];
  for (const ch of text) {
    const w = glyphAdvance(ch) * h;
    x.push(at + w / 2);
    at += w;
  }
  return { x, width, height: h };
}
