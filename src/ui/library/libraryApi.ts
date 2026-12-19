/** Typed wrappers around the Rust library/settings commands. */
import { tr } from '../../core/i18n';
import { Channel } from '@tauri-apps/api/core';
import { invoke } from '../../native';
import { open } from '@tauri-apps/plugin-dialog';
import type { BeatmapEntry, LibraryView, ResolvedMap } from '../../core/library/types';

export interface Settings {
  mapFolders: string[];
  [key: string]: unknown;
}

export interface ScanProgress {
  done: number;
  total: number;
}

export const loadSettings = (): Promise<Settings> => invoke('settings_load');

export const setMapFolders = (folders: string[]): Promise<Settings> =>
  invoke('settings_set_map_folders', { folders });

export const loadLibrary = (): Promise<LibraryView> => invoke('library_load');

export function scanLibrary(onProgress: (p: ScanProgress) => void): Promise<LibraryView> {
  const channel = new Channel<ScanProgress>();
  channel.onmessage = onProgress;
  return invoke('library_scan', { onProgress: channel });
}

export const libraryEntry = (id: string): Promise<BeatmapEntry> => invoke('library_entry', { id });

export const readOsu = (id: string): Promise<string> => invoke('library_read_osu', { id });

export const resolveMap = (id: string): Promise<ResolvedMap> => invoke('library_resolve', { id });

/** Native folder picker; returns the chosen folders (empty if cancelled). */
export async function pickFolders(): Promise<string[]> {
  const res = await open({
    directory: true,
    multiple: true,
    title: tr('select.chooseTheMapFolders'),
  });
  if (!res) return [];
  return Array.isArray(res) ? res : [res];
}
