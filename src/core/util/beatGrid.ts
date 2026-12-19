/**
 * Beat grid built from the uninherited (red) timing points.
 * For any time it gives the beat position, the measure number and the metric strength
 * (downbeat > beat > 1/2 > 1/4 > 1/3 or 1/6 > other), plus quantisation helpers.
 * Every red line starts a new measure, as in osu!.
 */

export interface GridSection {
  /** Start time (ms). */
  time: number;
  /** ms per beat. */
  beatLength: number;
  /** Beats per measure. */
  meter: number;
  /** Global index of the first measure of this section. */
  firstMeasure: number;
  /** Global (fractional) beat index at `time`. */
  firstBeat: number;
}

export const MetricStrength = {
  Other: 0,
  Triplet: 1,
  Quarter: 2,
  Half: 3,
  Beat: 4,
  Downbeat: 5,
} as const;
export type MetricStrength = (typeof MetricStrength)[keyof typeof MetricStrength];

/** Tolerance when deciding whether a time sits on a grid line. */
export const GRID_TOLERANCE_MS = 8;

/** Fallback when a map has no red line: 120 BPM, 4/4, starting at 0. */
const DEFAULT_BEAT_LENGTH = 500;
const DEFAULT_METER = 4;
/** A fractional measure shorter than this (in beats) at the end of a section is not counted. */
const MEASURE_EPSILON_BEATS = 1e-3;

export interface TimingInput {
  time: number;
  beatLength: number;
  meter: number;
  uninherited: boolean;
}

export interface GridPosition {
  section: GridSection;
  /** Beats since the section start (fractional). */
  beatInSection: number;
  /** Global measure index (0-based). */
  measure: number;
  /** Beat inside the measure, fractional, in [0, meter). */
  beatInMeasure: number;
  /** Global fractional beat index. */
  beat: number;
}

export class BeatGrid {
  readonly sections: readonly GridSection[];

  constructor(timing: readonly TimingInput[]) {
    const red = timing
      .filter((t) => t.uninherited && t.beatLength > 0)
      .sort((a, b) => a.time - b.time);
    // Several red lines at the same time: the last one wins (osu! behaviour).
    const dedup: TimingInput[] = [];
    for (const t of red) {
      if (dedup.length && Math.abs(dedup[dedup.length - 1]!.time - t.time) < 1) dedup.pop();
      dedup.push(t);
    }
    if (dedup.length === 0)
      dedup.push({
        time: 0,
        beatLength: DEFAULT_BEAT_LENGTH,
        meter: DEFAULT_METER,
        uninherited: true,
      });

    const sections: GridSection[] = [];
    let measure = 0;
    let beat = 0;
    for (let i = 0; i < dedup.length; i++) {
      const t = dedup[i]!;
      const meter = Math.max(1, Math.round(t.meter)) || DEFAULT_METER;
      sections.push({
        time: t.time,
        beatLength: t.beatLength,
        meter,
        firstMeasure: measure,
        firstBeat: beat,
      });
      const next = dedup[i + 1];
      if (next) {
        const beats = (next.time - t.time) / t.beatLength;
        measure += Math.ceil(beats / meter - MEASURE_EPSILON_BEATS / meter);
        beat += beats;
      }
    }
    this.sections = sections;
  }

  /** Section active at time t (times before the first red line use the first one). */
  sectionAt(t: number): GridSection {
    const s = this.sections;
    let lo = 0;
    let hi = s.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (s[mid]!.time <= t + GRID_TOLERANCE_MS) lo = mid;
      else hi = mid - 1;
    }
    return s[lo]!;
  }

  position(t: number): GridPosition {
    const section = this.sectionAt(t);
    const beatInSection = (t - section.time) / section.beatLength;
    const measureInSection = Math.floor(beatInSection / section.meter);
    let beatInMeasure = beatInSection - measureInSection * section.meter;
    let measure = section.firstMeasure + measureInSection;
    // Snap tiny negative/overflow values caused by the tolerance.
    const tolBeats = GRID_TOLERANCE_MS / section.beatLength;
    if (section.meter - beatInMeasure <= tolBeats) {
      beatInMeasure = 0;
      measure += 1;
    }
    return {
      section,
      beatInSection,
      measure,
      beatInMeasure,
      beat: section.firstBeat + beatInSection,
    };
  }

  bpmAt(t: number): number {
    return 60000 / this.sectionAt(t).beatLength;
  }

  /** True if t is within the tolerance of a 1/divisor grid line of its section. */
  isOnGrid(t: number, divisor: number): boolean {
    const s = this.sectionAt(t);
    const sub = ((t - s.time) / s.beatLength) * divisor;
    const offMs = (Math.abs(sub - Math.round(sub)) * s.beatLength) / divisor;
    return offMs <= GRID_TOLERANCE_MS;
  }

  metricStrength(t: number): MetricStrength {
    const pos = this.position(t);
    const s = pos.section;
    const tolBeats = GRID_TOLERANCE_MS / s.beatLength;
    if (pos.beatInMeasure <= tolBeats) return MetricStrength.Downbeat;
    if (this.isOnGrid(t, 1)) return MetricStrength.Beat;
    if (this.isOnGrid(t, 2)) return MetricStrength.Half;
    if (this.isOnGrid(t, 4)) return MetricStrength.Quarter;
    if (this.isOnGrid(t, 3) || this.isOnGrid(t, 6)) return MetricStrength.Triplet;
    return MetricStrength.Other;
  }

  /** Nearest 1/divisor grid time (within t's section). */
  snap(t: number, divisor: number): number {
    const s = this.sectionAt(t);
    const step = s.beatLength / divisor;
    return s.time + Math.round((t - s.time) / step) * step;
  }

  /** Time of a global measure start (measures before the first section are extrapolated). */
  measureTime(measure: number): number {
    let s = this.sections[0]!;
    for (const sec of this.sections) if (sec.firstMeasure <= measure) s = sec;
    return s.time + (measure - s.firstMeasure) * s.meter * s.beatLength;
  }
}
