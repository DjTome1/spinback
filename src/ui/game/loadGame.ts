/**
 * Everything a play (or the editor) needs: the map (extracted if in an .osz), its audio and
 * analysis, and the chart — the one saved by the editor for this profile if there is one,
 * otherwise converted and generated on the fly.
 */
import { tr } from '../../core/i18n';
import { getAnalysis } from '../../audio/analysis';
import { getAudioEngine } from '../../audio/engine';
import type { AudioAnalysis } from '../../core/audio/analysis';
import type { SpinbackChart } from '../../core/chart/types';
import { convertBeatmap, type ConversionReport } from '../../core/convert/convert';
import type { Profile } from '../../core/convert/params';
import { draftMap, emptyChart, refreshExtras } from '../../core/generate/draft';
import { createChart } from '../../core/generate/regenerate';
import {
  chartElements,
  computeMapStats,
  MAX_PLAYABLE_NOTES,
  resolvePlayableProfile,
} from '../../core/library/mapStats';
import { getMapStats } from '../../library/mapStatsService';
import { retimeChart } from '../../core/editor/ops';
import { createdInfo } from '../../core/osu/created';
import { parseOsu } from '../../core/osu/parser';
import type { OsuBeatmap } from '../../core/osu/types';
import { readOsu, resolveMap } from '../library/libraryApi';
import { readSavedChart } from './chartStore';

export interface PlayRequest {
  /** Difficulty id (MD5 of the .osu). */
  id: string;
  songId: string;
  profile: Profile | 'auto';
  /** Editor, map just created: what to start from (saved at once). */
  start?: 'draft' | 'empty';
  /** The chart as generated, without the changes of the editor (network: the same for both). */
  original?: boolean;
}

export interface ChartContext {
  request: PlayRequest;
  map: OsuBeatmap;
  chart: SpinbackChart;
  /** The map was made in Spinback: its notes are only in the charts. */
  created: boolean;
  /** The chart comes from the editor (saved file). */
  edited: boolean;
  /** Why a saved chart could not be used, if so. */
  warning?: string;
  report: ConversionReport;
  buffer: AudioBuffer;
  audioPath: string;
  audioMd5: string;
  analysis: AudioAnalysis | null;
  osuPath: string;
}

export interface LoadedGame extends ChartContext {
  /** Editor test: play from here. */
  startMs?: number;
}

export function joinPath(folder: string, file: string): string {
  const sep = folder.includes('\\') ? '\\' : '/';
  return folder.replace(/[\\/]+$/, '') + sep + file.replace(/[\\/]/g, sep);
}

export const dirOf = (path: string) => path.replace(/[\\/][^\\/]*$/, '');

/** The profile a request means ('auto' resolved from the original density). */
export function resolveProfile(map: OsuBeatmap, req: PlayRequest): Profile {
  return req.profile === 'auto'
    ? convertBeatmap(map, { osuMd5: req.id }).report.profile
    : req.profile;
}

/** Charts saved before M8 have no euphoria phrases nor effect zones: add them. */
export function withExtras(map: OsuBeatmap, chart: SpinbackChart): SpinbackChart {
  return chart.euphoria.length > 0 || chart.effects.length > 0 ? chart : refreshExtras(map, chart);
}

/**
 * `forPlay` applies the playability rule (at most MAX_PLAYABLE_NOTES elements): a play never
 * starts on a bigger chart, whatever the entry point. The editor opens any profile.
 */
export async function loadChartContext(
  req: PlayRequest,
  onStep: (step: string) => void,
  { forPlay = true }: { forPlay?: boolean } = {},
): Promise<ChartContext> {
  onStep(tr('game.preparingTheMap'));
  let resolved: Awaited<ReturnType<typeof resolveMap>>;
  let text: string;
  try {
    [resolved, text] = await Promise.all([resolveMap(req.id), readOsu(req.id)]);
  } catch (e) {
    throw new Error(tr('game.theMapCannotBeFoundOr', { error: String(e) }), { cause: e });
  }
  let map: OsuBeatmap;
  try {
    map = parseOsu(text);
  } catch (e) {
    throw new Error(tr('game.theOsuFileIsDamagedOr', { message: (e as Error).message }), {
      cause: e,
    });
  }
  const own = createdInfo(map);
  if (map.notes.length === 0 && !own) throw new Error(tr('game.theMapHasNoNotes'));
  if (!map.general.audioFilename) throw new Error(tr('game.theMapDoesNotNameAn'));
  let profile: Profile;
  if (forPlay) {
    const stats = getMapStats().get(req.id) ?? (own ? null : computeMapStats(map, req.id));
    const playable = stats && resolvePlayableProfile(req.profile, stats);
    if (!playable)
      throw new Error(tr('game.withThisProfileTheChartHas', { limit: MAX_PLAYABLE_NOTES }));
    profile = playable;
  } else if (own) profile = req.profile === 'auto' ? 'medium' : req.profile;
  else profile = resolveProfile(map, req);
  const audioPath = joinPath(resolved.folder, map.general.audioFilename);
  onStep(tr('game.loadingTheAudio'));
  const { buffer, md5 } = await getAudioEngine().loadFileWithHash(audioPath);
  onStep(tr('game.analysingTheAudio'));
  const analysis = await getAnalysis(md5, buffer, (f) =>
    onStep(tr('game.analysingTheAudioFirstTimeOnly', { percent: Math.round(f * 100) })),
  );
  onStep(tr('game.convertingTo3LanesScratchesAnd'));
  let warning: string | undefined;
  let saved: SpinbackChart | null = null;
  try {
    if (!req.original) saved = await readSavedChart(req.songId, req.id, profile);
  } catch (e) {
    warning = tr('game.theEditedChartCannotBeRead', { error: String(e) });
  }
  // A created map has no notes of its own: the generators work on the draft from the audio.
  if (own) map = draftMap(map, analysis, profile, req.id);
  const base = {
    request: req,
    map,
    created: own !== null,
    buffer,
    audioPath,
    audioMd5: md5,
    analysis,
    osuPath: resolved.osuPath,
    ...(warning ? { warning } : {}),
  };
  if (saved && forPlay && chartElements(saved) > MAX_PLAYABLE_NOTES)
    throw new Error(
      tr('game.theChartEditedInTheEditor', {
        chartElements: chartElements(saved),
        limit: MAX_PLAYABLE_NOTES,
      }),
    );
  if (saved) {
    const report = convertBeatmap(map, { osuMd5: req.id, profile }).report;
    // The tempo may have been corrected while editing another profile.
    const chart = own ? refreshExtras(map, retimeChart(saved, own)) : withExtras(map, saved);
    return { ...base, chart, edited: true, report };
  }
  if (own && forPlay) throw new Error(tr('game.theMapHasNoNotes'));
  const source = { osuPath: resolved.osuPath, osuMd5: req.id, audioPath, audioMd5: md5 };
  if (own && req.start === 'empty') {
    const report = convertBeatmap(map, { osuMd5: req.id, profile }).report;
    return { ...base, chart: emptyChart(map, source, profile), edited: false, report };
  }
  const { chart, conversion } = createChart(map, source, { osuMd5: req.id, profile }, analysis);
  return { ...base, chart, edited: false, report: conversion.report };
}
