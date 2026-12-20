/**
 * App-wide library state: the cached index at once, then an incremental scan, then the map
 * statistics pass (stars, chart sizes). Screens read it with `useLibrary()`; the playable
 * list (`diffs`) is rebuilt at most a few times per second while stats come in.
 */
import { useEffect, useState } from 'preact/hooks';
import type { SpinbackChart } from '../../core/chart/types';
import { createdStats, type MapStatsEntry } from '../../core/library/mapStats';
import { playableDiffs, type DiffItem } from '../../core/library/songs';
import type { ListItem, ScanStats } from '../../core/library/types';
import { getMapStats, type StatsProgress } from '../../library/mapStatsService';
import { currentRecords, loadRecords, subscribeRecords } from '../../progress/recordStore';
import { listCharts, readSavedChart } from '../game/chartStore';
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
/** Difficulties with charts saved by the editor. */
let edited = new Set<string>();
let scanAgain = false;
let scan: Promise<void> | null = null;

function set(patch: Partial<LibraryState>) {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}

function rebuild() {
  const stats = getMapStats();
  set({
    diffs: playableDiffs(
      state.items,
      (id) => stats.get(id),
      currentRecords(),
      (id) => edited.has(id),
    ),
  });
}

function scheduleRebuild() {
  if (rebuildTimer) return;
  rebuildTimer = window.setTimeout(() => {
    rebuildTimer = 0;
    rebuild();
  }, REBUILD_MS);
}

async function computeStats() {
  const ids = state.items.filter((i) => !i.created).map((i) => i.id);
  await getMapStats().ensure(ids);
  rebuild();
}

/**
 * Reads again which charts exist and the stats of the maps made in Spinback, which depend on
 * them. After every change in the editor; cheap (a list of files and a few small ones).
 */
export async function refreshCharts(): Promise<void> {
  try {
    const list = await listCharts();
    edited = new Set(list.map((c) => c.diffId));
    const own = new Map<string, MapStatsEntry>();
    for (const item of state.items) {
      if (!item.created) continue;
      const charts: SpinbackChart[] = [];
      for (const ref of list) {
        if (ref.diffId !== item.id) continue;
        // A broken file is reported when it is opened, not here.
        const chart = await readSavedChart(item.songId, item.id, ref.profile).catch(() => null);
        if (chart) charts.push(chart);
      }
      own.set(item.id, createdStats(charts));
    }
    getMapStats().setCreated(own);
  } catch (e) {
    console.warn('saved charts not read:', e);
  }
  rebuild();
}

/**
 * Scans the map folders again (after a change in Settings, a new map, or on request). Asked
 * during a scan, it runs once more at the end: the first one may have missed the change.
 */
export function rescanLibrary(): Promise<void> {
  if (scan) {
    scanAgain = true;
    return scan;
  }
  scan = (async () => {
    do {
      scanAgain = false;
      await scanOnce();
    } while (scanAgain);
  })().finally(() => {
    scan = null;
  });
  return scan;
}

async function scanOnce(): Promise<void> {
  set({ scanning: true, error: null, scanProgress: null });
  try {
    const settings = await loadSettings();
    set({ folders: settings.mapFolders });
    const view = await scanLibrary((p) => set({ scanProgress: p }));
    set({ items: view.items, scanStats: view.stats });
    await refreshCharts();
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
      await refreshCharts();
      void computeStats();
      await rescanLibrary();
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
