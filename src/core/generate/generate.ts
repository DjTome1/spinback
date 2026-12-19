/** Generators run after the lane conversion: scratches, then the crossfader. */
import type { AudioAnalysis } from '../audio/analysis';
import type {
  ChartNote,
  ChartScratch,
  EffectZone,
  FaderEvent,
  ScratchSegment,
} from '../chart/types';
import type { ConversionResult } from '../convert/convert';
import type { OsuBeatmap } from '../osu/types';
import { createRng } from '../util/rng';
import { generateEffects, generateEuphoria } from './extrasGen';
import { generateFader, type FaderInfo } from './faderGen';
import { generateScratches, type SegmentInfo } from './scratchGen';

export interface GeneratedChart {
  notes: ChartNote[];
  scratches: ChartScratch[];
  scratchSegments: ScratchSegment[];
  scratchInfo: SegmentInfo[];
  /** Fraction of the song covered by scratch segments. */
  scratchCoverage: number;
  /** 3-lane notes replaced by scratch strokes. */
  scratchReplaced: number;
  fader: FaderEvent[];
  faderInfo: FaderInfo[];
  /** Phrases that charge euphoria, and knob effect zones. */
  euphoria: { start: number; end: number }[];
  effects: EffectZone[];
  /** True if the audio analysis was used (otherwise note patterns only). */
  usedAnalysis: boolean;
}

/** Own random stream, so the generators never change the lane conversion. */
export const SCRATCH_SEED_SALT = 0x5c7a7c4b;
export const FADER_SEED_SALT = 0x0fade5ed;

export function generateChart(
  map: OsuBeatmap,
  conversion: ConversionResult,
  analysis?: AudioAnalysis | null,
): GeneratedChart {
  const scratch = generateScratches({
    map,
    notes: conversion.notes,
    params: conversion.params,
    rng: createRng((conversion.seed ^ SCRATCH_SEED_SALT) >>> 0),
    analysis,
  });
  const fader = generateFader({
    map,
    params: conversion.params,
    scratchSegments: scratch.segments,
    rng: createRng((conversion.seed ^ FADER_SEED_SALT) >>> 0),
    analysis,
  });
  const extras = {
    map,
    notes: scratch.notes,
    scratches: scratch.scratches,
    scratchSegments: scratch.segments,
    params: conversion.params,
  };
  return {
    notes: scratch.notes,
    scratches: scratch.scratches,
    scratchSegments: scratch.segments,
    scratchInfo: scratch.info,
    scratchCoverage: scratch.coverage,
    scratchReplaced: scratch.replaced,
    fader: fader.events,
    faderInfo: fader.info,
    euphoria: generateEuphoria(extras),
    effects: generateEffects(extras),
    usedAnalysis: !!analysis,
  };
}
