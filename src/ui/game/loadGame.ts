/**
 * Everything a play (or the editor) needs: the map (extracted if in an .osz), its audio and
 * analysis, and the chart — the one saved by the editor for this profile if there is one,
 * otherwise converted and generated on the fly.
 */
import { getAnalysis } from '../../audio/analysis';
import { getAudioEngine } from '../../audio/engine';
import type { AudioAnalysis } from '../../core/audio/analysis';
import type { SpinbackChart } from '../../core/chart/types';
import { convertBeatmap, type ConversionReport } from '../../core/convert/convert';
import type { Profile } from '../../core/convert/params';
import { paramsFor } from '../../core/convert/params';
import { generateEffects, generateEuphoria } from '../../core/generate/extrasGen';
import { createChart } from '../../core/generate/regenerate';
import {
  chartElements,
  computeMapStats,
  MAX_PLAYABLE_NOTES,
  resolvePlayableProfile,
} from '../../core/library/mapStats';
import { getMapStats } from '../../library/mapStatsService';
import { parseOsu } from '../../core/osu/parser';
import type { OsuBeatmap } from '../../core/osu/types';
import { readOsu, resolveMap } from '../library/libraryApi';
import { readSavedChart } from './chartStore';

export interface PlayRequest {
  /** Difficulty id (MD5 of the .osu). */
  id: string;
  songId: string;
  profile: Profile | 'auto';
}

export interface ChartContext {
  request: PlayRequest;
  map: OsuBeatmap;
  chart: SpinbackChart;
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

/** The profile a request means ('auto' resolved from the original density). */
export function resolveProfile(map: OsuBeatmap, req: PlayRequest): Profile {
  return req.profile === 'auto'
    ? convertBeatmap(map, { osuMd5: req.id }).report.profile
    : req.profile;
}

/** Charts saved before M8 have no euphoria phrases nor effect zones: add them. */
export function withExtras(map: OsuBeatmap, chart: SpinbackChart): SpinbackChart {
  if (chart.euphoria.length > 0 || chart.effects.length > 0) return chart;
  const input = {
    map,
    notes: chart.notes,
    scratches: chart.scratches,
    scratchSegments: chart.scratchSegments,
    params: paramsFor(chart.meta.profile, chart.generator.params),
  };
  return { ...chart, euphoria: generateEuphoria(input), effects: generateEffects(input) };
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
  onStep('Preparazione della mappa…');
  let resolved: Awaited<ReturnType<typeof resolveMap>>;
  let text: string;
  try {
    [resolved, text] = await Promise.all([resolveMap(req.id), readOsu(req.id)]);
  } catch (e) {
    throw new Error(
      `la mappa non si trova o non si legge più (${String(e)}). Se l’hai spostata o cancellata, aggiorna la libreria.`,
      { cause: e },
    );
  }
  let map: OsuBeatmap;
  try {
    map = parseOsu(text);
  } catch (e) {
    throw new Error(`il file .osu è rovinato o non valido: ${(e as Error).message}`, { cause: e });
  }
  if (map.notes.length === 0) throw new Error('la mappa non contiene note');
  if (!map.general.audioFilename) throw new Error('la mappa non indica un file audio');
  let profile: Profile;
  if (forPlay) {
    const stats = getMapStats().get(req.id) ?? computeMapStats(map, req.id);
    const playable = resolvePlayableProfile(req.profile, stats);
    if (!playable)
      throw new Error(
        `con questo profilo il chart supera ${MAX_PLAYABLE_NOTES} note: non è giocabile (scegli un profilo più facile)`,
      );
    profile = playable;
  } else profile = resolveProfile(map, req);
  const audioPath = joinPath(resolved.folder, map.general.audioFilename);
  onStep('Caricamento dell’audio…');
  const { buffer, md5 } = await getAudioEngine().loadFileWithHash(audioPath);
  onStep('Analisi dell’audio…');
  const analysis = await getAnalysis(md5, buffer, (f) =>
    onStep(`Analisi dell’audio… ${Math.round(f * 100)}% (solo la prima volta)`),
  );
  onStep('Conversione a 3 corsie, scratch e crossfader…');
  let warning: string | undefined;
  let saved: SpinbackChart | null = null;
  try {
    saved = await readSavedChart(req.songId, req.id, profile);
  } catch (e) {
    warning = `chart modificato non leggibile, uso quello generato (${String(e)})`;
  }
  const base = {
    request: req,
    map,
    buffer,
    audioPath,
    audioMd5: md5,
    analysis,
    osuPath: resolved.osuPath,
    ...(warning ? { warning } : {}),
  };
  if (saved && forPlay && chartElements(saved) > MAX_PLAYABLE_NOTES)
    throw new Error(
      `il chart modificato nell’editor ha ${chartElements(saved)} note, oltre il limite di ${MAX_PLAYABLE_NOTES}`,
    );
  if (saved) {
    const report = convertBeatmap(map, { osuMd5: req.id, profile }).report;
    return { ...base, chart: withExtras(map, saved), edited: true, report };
  }
  const { chart, conversion } = createChart(
    map,
    { osuPath: resolved.osuPath, osuMd5: req.id, audioPath, audioMd5: md5 },
    { osuMd5: req.id, profile },
    analysis,
  );
  return { ...base, chart, edited: false, report: conversion.report };
}
