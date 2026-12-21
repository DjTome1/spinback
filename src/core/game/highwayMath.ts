/**
 * Pure helpers of the 3D highway and HUD: how far ahead notes are shown, the beat and bar
 * lines, multiplier progress, combo milestones. Kept out of the renderer so they are tested
 * and so the drawing never decides anything about timing.
 */
import type { FaderPos, TimingEntry } from '../chart/types';
import type { PlayFader } from './fader';
import { SCORE_RULES } from './score';

// --- geometry of the track (its own units; the hit line is at z = 0, the far end at −z)
export const LANE_WIDTH = 1;
/** How far a side lane moves out with the crossfader. */
export const LANE_SHIFT = 0.52;
/** Half width of the lanes and, on each side, of the groove a lane moves into. */
export const TRACK_EDGE = 1.5 * LANE_WIDTH + LANE_SHIFT + 0.03;
/** Half width of all there is at the hit line: rails, knob wave and ring too. */
export const TRACK_HALF = TRACK_EDGE + 0.82;
export const TRACK_LENGTH = 16;
/** Curvature beyond the hit line: y and x drop by `c·z²` (z < 0). */
export const TRACK_CURVE = { down: 0.0052, side: 0.003 };

/**
 * Time a note is visible before reaching the line, from the scroll speed setting (which in
 * the 2D highway was pixels per second: 1000 ≈ 0.95 s, the same feel on any window size).
 */
export function lookaheadMs(speed: number): number {
  return 950_000 / Math.max(100, speed);
}

export interface BeatLine {
  time: number;
  /** First beat of a bar. */
  bar: boolean;
}

/** Beat lengths outside this range are "gimmick" sections: no lines there. */
const MIN_BEAT_MS = 100;
const MAX_BEAT_MS = 4000;
const MAX_LINES = 400;

/**
 * Beat and bar lines in [from, to] from the red lines (each restarts the bar count).
 * Before the first red line the first section is extended backwards.
 */
export function beatLines(timing: readonly TimingEntry[], from: number, to: number): BeatLine[] {
  const out: BeatLine[] = [];
  if (timing.length === 0 || to < from) return out;
  for (let i = 0; i < timing.length; i++) {
    const e = timing[i]!;
    const beat = e.beatLength;
    if (!(beat >= MIN_BEAT_MS && beat <= MAX_BEAT_MS)) continue;
    const meter = e.meter > 0 && e.meter < 16 ? Math.round(e.meter) : 4;
    const start = i === 0 ? -Infinity : e.time;
    const end = timing[i + 1]?.time ?? Infinity;
    const lo = Math.max(from, start);
    const hi = Math.min(to, end - 1e-6);
    if (hi < lo) continue;
    let k = Math.ceil((lo - e.time) / beat - 1e-9);
    for (; ; k++) {
      const t = e.time + k * beat;
      if (t > hi) break;
      const m = ((k % meter) + meter) % meter;
      out.push({ time: t, bar: m === 0 });
      if (out.length >= MAX_LINES) return out;
    }
  }
  return out;
}

/** Multiplier step reached and progress to the next one (0..1; 1 at the maximum). */
export function multiplierProgress(combo: number): { step: number; fill: number } {
  const per = SCORE_RULES.comboPerStep;
  const step = Math.min(SCORE_RULES.maxMultiplier, 1 + Math.floor(combo / per));
  const fill = step >= SCORE_RULES.maxMultiplier ? 1 : (combo % per) / per;
  return { step, fill };
}

/** Combo milestones that get a banner. */
export const COMBO_MILESTONES = [50, 100, 200, 300, 400, 500, 750, 1000];

/** The milestone crossed going from `prev` to `next` combo, if any. */
export function comboMilestone(prev: number, next: number): number | null {
  let hit: number | null = null;
  for (const m of COMBO_MILESTONES) if (prev < m && next >= m) hit = m;
  if (hit === null && next > 1000 && Math.floor(next / 500) > Math.floor(prev / 500))
    hit = Math.floor(next / 500) * 500;
  return hit;
}

// --- crossfader lanes ------------------------------------------------------------------

/** How far the side lanes are moved outwards, 0 (beside the middle one) .. 1. */
export interface LaneShift {
  /** Green lane, to the left: the fader is wanted on the left. */
  left: number;
  /** Blue lane, to the right: the fader is wanted on the right. */
  right: number;
}
export interface LanePathPoint extends LaneShift {
  t: number;
}

/** A lane slides to its new place over this time, and is there when the event is due. */
export const LANE_SLIDE_MS = 110;

const shiftOf = (pos: FaderPos): LaneShift => ({
  left: pos === 'L' ? 1 : 0,
  right: pos === 'R' ? 1 : 0,
});

/**
 * Crossfader events → where the side lanes run over the song. A spike is a bump: out for its
 * time, the next position reached when the fader has to be back.
 */
export function lanePath(events: readonly PlayFader[]): LanePathPoint[] {
  const path: LanePathPoint[] = [];
  let cur: FaderPos = 'C';
  const slide = (from: FaderPos, to: FaderPos, at: number, ms: number) => {
    const last = path[path.length - 1]?.t ?? -Infinity;
    path.push({ t: Math.max(last, at - ms), ...shiftOf(from) });
    path.push({ t: Math.max(last, at), ...shiftOf(to) });
  };
  for (const e of events) {
    slide(cur, e.to, e.time, LANE_SLIDE_MS);
    cur = e.to;
    if (e.kind === 'spike' && e.returnTo !== undefined) {
      const back = e.returnTime ?? e.time;
      slide(cur, e.returnTo, back, Math.min(LANE_SLIDE_MS, Math.max(0, back - e.time) / 2));
      cur = e.returnTo;
    }
  }
  return path;
}

/** Where the side lanes are at `t`, with a soft start and end of each slide. */
export function laneShiftAt(path: readonly LanePathPoint[], t: number): LaneShift {
  // First point after `t`.
  let lo = 0;
  let hi = path.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (path[mid]!.t > t) hi = mid;
    else lo = mid + 1;
  }
  const b = path[lo];
  const a = path[lo - 1];
  if (!a) return { left: 0, right: 0 };
  if (!b) return { left: a.left, right: a.right };
  const x = (t - a.t) / (b.t - a.t);
  const k = x * x * (3 - 2 * x);
  return { left: a.left + (b.left - a.left) * k, right: a.right + (b.right - a.right) * k };
}

/** The same for the player's fader (0..1): the lane is fully out a little before the end. */
export function laneShiftOfFader(value: number): LaneShift {
  const out = (v: number) => Math.max(0, Math.min(1, v / 0.35));
  return { left: out(0.5 - value), right: out(value - 0.5) };
}
