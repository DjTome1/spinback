/**
 * Charts edited in the editor, saved by the Rust side under
 * `%APPDATA%/Spinback/charts/<songId>/<diffId>.<profile>.spinback.json`.
 */
import { invoke } from '../../native';
import { parseChart, serializeChart } from '../../core/chart/io';
import type { SpinbackChart } from '../../core/chart/types';
import type { Profile } from '../../core/convert/params';

export const savedProfiles = (songId: string, diffId: string): Promise<Profile[]> =>
  invoke<Profile[]>('chart_profiles', { songId, diffId });

export interface SavedChartRef {
  songId: string;
  diffId: string;
  profile: Profile;
}

/** Every chart saved by the editor. */
export const listCharts = (): Promise<SavedChartRef[]> => invoke<SavedChartRef[]>('chart_list');

export async function readSavedChart(
  songId: string,
  diffId: string,
  profile: Profile,
): Promise<SpinbackChart | null> {
  const text = await invoke<string | null>('chart_read', { songId, diffId, profile });
  return text === null ? null : parseChart(text);
}

/** Saves the chart under its own profile; returns the file path. */
export const writeChart = (songId: string, diffId: string, chart: SpinbackChart): Promise<string> =>
  invoke<string>('chart_write', {
    songId,
    diffId,
    profile: chart.meta.profile,
    contents: serializeChart(chart),
  });

export const deleteChart = (songId: string, diffId: string, profile: Profile): Promise<void> =>
  invoke('chart_delete', { songId, diffId, profile });
