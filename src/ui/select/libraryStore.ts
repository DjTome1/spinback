/**
 * App-wide library state: the cached index at once, then an incremental scan, then the map
 * statistics pass (stars, chart sizes). Screens read it with `useLibrary()`; the playable
 * list (`diffs`) is rebuilt at most a few times per second while stats come in.
 */
import { useEffect, useState } from 'preact/hooks';
import { playableDiffs, type DiffItem } from '../../core/library/songs';
import type { ListItem, ScanStats } from '../../core/library/types';
import { getMapStats, type StatsProgress } from '../../library/mapStatsService';
import { currentRecords, loadRecords, subscribeRecords } from '../../progress/recordStore';
import { loadLibrary, loadSettings, scanLibrary, type ScanProgress } from '../library/libraryApi';

export interface LibraryState {
  folders: string[];
  items: ListItem[];
  diffs: DiffItem[];
  scanning: boolean;
  scanProgress: ScanProgress | null;
  scanStats: ScanStats | null;
  stats: StatsProgress;
  error: string | null;
  loaded: boolean;
}

let state: LibraryState = {
  folders: [],
  items: [],
  diffs: [],
  scanning: false,
  scanProgress: null,
  scanStats: null,
  stats: { done: 0, total: 0, running: false },
  error: null,
  loaded: false,
};
const listeners = new Set<() => void>();
let started = false;
let rebuildTimer = 0;
const REBUILD_MS = 400;

function set(patch: Partial<LibraryState>) {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}

function rebuild() {
  const stats = getMapStats();
  set({ diffs: playableDiffs(state.items, (id) => stats.get(id), currentRecords()) });
}

function scheduleRebuild() {
  if (rebuildTimer) return;
  rebuildTimer = window.setTimeout(() => {
    rebuildTimer = 0;
    rebuild();
  }, REBUILD_MS);
}

async function computeStats() {
  const ids = state.items.map((i) => i.id);
  await getMapStats().ensure(ids);
  rebuild();
}

/** Scans the map folders again (after a change in Settings, or on request). */
export async function rescanLibrary(): Promise<void> {
  if (state.scanning) return;
  set({ scanning: true, error: null, scanProgress: null });
  try {
    const settings = await loadSettings();
    set({ folders: settings.mapFolders });
    if (settings.mapFolders.length === 0) {
      set({ items: [], diffs: [], scanStats: null });
      return;
    }
    const view = await scanLibrary((p) => set({ scanProgress: p }));
    set({ items: view.items, scanStats: view.stats });
    rebuild();
    void computeStats();
  } catch (e) {
    set({ error: String(e) });
  } finally {
    set({ scanning: false });
  }
}

export function startLibrary() {
  if (started) return;
  started = true;
  const stats = getMapStats();
  stats.subscribe(() => {
    set({ stats: { ...stats.progress } });
    scheduleRebuild();
  });
  subscribeRecords(() => rebuild());
  void (async () => {
    try {
      const [settings, cached] = await Promise.all([loadSettings(), loadLibrary(), loadRecords()]);
      set({ folders: settings.mapFolders, items: cached.items, loaded: true });
      void computeStats();
      if (settings.mapFolders.length > 0) await rescanLibrary();
    } catch (e) {
      set({ error: String(e), loaded: true });
    }
  })();
}

export function useLibrary(): LibraryState {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((t) => t + 1);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return state;
}

export const libraryState = () => state;

export function subscribeLibrary(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
