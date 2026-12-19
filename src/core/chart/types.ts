/** Spinback chart format (spec §6). Times in ms from the start of the audio. */
import type { ConverterParams, Profile } from '../convert/params';

export const CHART_FORMAT_VERSION = 1;

/** 0 = green (left), 1 = red (centre), 2 = blue (right). */
export type Lane = 0 | 1 | 2;
export const LANES: readonly Lane[] = [0, 1, 2];

export interface ChartNote {
  id: string;
  time: number;
  lane: Lane;
  endTime?: number;
  locked?: boolean;
}

export interface ChartScratch {
  id: string;
  time: number;
  lane: 0 | 2;
  dir: 'up' | 'down' | 'any';
  sustainEnd?: number;
  segmentId: string;
  locked?: boolean;
}

export interface ScratchSegment {
  id: string;
  start: number;
  end: number;
  sample:
    | { source: 'song'; anchorMs: number; lengthMs: number }
    | { source: 'builtin' | 'user'; name: string };
  locked?: boolean;
}

export type FaderPos = 'L' | 'C' | 'R';

export interface FaderEvent {
  id: string;
  time: number;
  kind: 'move' | 'spike';
  to: FaderPos;
  returnTo?: FaderPos;
  returnTime?: number;
  locked?: boolean;
}

export interface EffectZone {
  id: string;
  start: number;
  end: number;
  locked?: boolean;
}

/**
 * Generated element removed (or moved) by hand in the editor: regenerating must not bring
 * it back. Not in the spec's format; optional, so older charts stay valid.
 */
export type RemovedMark =
  | { kind: 'note'; time: number; lane: Lane }
  | { kind: 'segment'; start: number; end: number }
  | { kind: 'fader'; time: number };

export interface TimingEntry {
  time: number;
  beatLength: number;
  meter: number;
  kiai: boolean;
}

export interface SpinbackChart {
  formatVersion: typeof CHART_FORMAT_VERSION;
  source: { osuPath: string; osuMd5: string; keyCount: number; version: string };
  audio: { path: string; md5: string; offsetMs: number };
  meta: {
    title: string;
    artist: string;
    mapper: string;
    difficultyName: string;
    profile: Profile;
  };
  timing: TimingEntry[];
  notes: ChartNote[];
  scratches: ChartScratch[];
  scratchSegments: ScratchSegment[];
  fader: FaderEvent[];
  effects: EffectZone[];
  euphoria: { start: number; end: number }[];
  generator: { version: string; seed: number; params: ConverterParams };
  removed?: RemovedMark[];
}
