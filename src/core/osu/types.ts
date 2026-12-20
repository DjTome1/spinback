/** Parsed osu! beatmap (only what Spinback needs). Times are milliseconds from audio start. */

export interface OsuGeneral {
  audioFilename: string;
  audioLeadIn: number;
  previewTime: number;
  /** 0 = std, 1 = taiko, 2 = catch, 3 = mania. */
  mode: number;
}

export interface OsuMetadata {
  title: string;
  titleUnicode: string;
  artist: string;
  artistUnicode: string;
  creator: string;
  /** Difficulty name. */
  version: string;
  beatmapId: number;
  beatmapSetId: number;
  /** Only in the maps made in Spinback (`created.ts`): their stable id. */
  spinbackId?: string;
}

export interface OsuDifficulty {
  /** Mania: CircleSize is the key count. */
  keyCount: number;
  overallDifficulty: number;
  hpDrainRate: number;
}

export interface OsuTimingPoint {
  time: number;
  /** ms per beat for uninherited points; negative slider-velocity multiplier otherwise. */
  beatLength: number;
  meter: number;
  /** true = red line (BPM/meter change). Inherited points only matter for kiai. */
  uninherited: boolean;
  kiai: boolean;
}

export interface OsuNote {
  time: number;
  /** 0-based column, 0..keyCount-1. */
  column: number;
  /** Present for long notes (holds). */
  endTime?: number;
}

export interface OsuBeatmap {
  formatVersion: number;
  general: OsuGeneral;
  metadata: OsuMetadata;
  difficulty: OsuDifficulty;
  /** Background image file name (relative to the beatmap folder), if any. */
  background?: string;
  /** Background video (relative path) and the song time at which it starts (ms). */
  video?: { file: string; start: number };
  timingPoints: OsuTimingPoint[];
  /** Sorted by time, then column. */
  notes: OsuNote[];
  /** Non-fatal problems (malformed lines are skipped, not fatal). */
  warnings: string[];
}
