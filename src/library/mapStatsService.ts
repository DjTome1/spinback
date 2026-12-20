/**
 * Map statistics for the whole library (stars, category, chart size per profile), computed
 * once by a pool of Web Workers and cached in `%APPDATA%/Spinback/cache/mapstats/`.
 * New or changed difficulties (new MD5 = new id) are computed in the background; the
 * selection screen listens to the progress and shows maps as they become known.
 */
import { tr } from '../core/i18n';
import { invoke } from '../native';
import { MAP_STATS_VERSION, type MapStatsEntry } from '../core/library/mapStats';
import type { StatsReply, StatsRequest } from './statsWorker';

const CACHE_KEY = `stats-v${MAP_STATS_VERSION}`.replace(/[^A-Za-z0-9_-]/g, '_');
/** Difficulties per worker message (and per Rust read). */
const BATCH = 40;
const SAVE_EVERY_MS = 15000;

export interface StatsProgress {
  done: number;
  total: number;
  running: boolean;
}

type Listener = () => void;

class MapStatsService {
  /** id → stats, or null when the difficulty cannot be read/parsed. */
  readonly stats = new Map<string, MapStatsEntry | null>();
  /** Maps made in Spinback: from their charts, never cached (they change while editing). */
  private created = new Map<string, MapStatsEntry>();
  progress: StatsProgress = { done: 0, total: 0, running: false };
  private loaded: Promise<void> | null = null;
  private listeners = new Set<Listener>();
  private queue: string[] = [];
  private dirty = false;
  private lastSave = 0;
  private generation = 0;

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }

  get(id: string): MapStatsEntry | null | undefined {
    return this.created.get(id) ?? this.stats.get(id);
  }

  setCreated(stats: Map<string, MapStatsEntry>) {
    this.created = stats;
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const text = await invoke<string | null>('cache_read', {
          kind: 'mapstats',
          key: CACHE_KEY,
        });
        const parsed = text ? (JSON.parse(text) as Record<string, MapStatsEntry | null>) : {};
        for (const [id, s] of Object.entries(parsed)) this.stats.set(id, s);
      } catch {
        // a broken cache is simply recomputed
      }
    })();
    return this.loaded;
  }

  private async save() {
    if (!this.dirty) return;
    this.dirty = false;
    this.lastSave = performance.now();
    const obj: Record<string, MapStatsEntry | null> = {};
    for (const [id, s] of this.stats) obj[id] = s;
    try {
      await invoke('cache_write', {
        kind: 'mapstats',
        key: CACHE_KEY,
        contents: JSON.stringify(obj),
      });
    } catch {
      this.dirty = true;
    }
  }

  /** Makes sure every id has stats: loads the cache, then computes the missing ones. */
  async ensure(ids: readonly string[]): Promise<void> {
    await this.load();
    const missing = ids.filter((id) => !this.stats.has(id));
    const gen = ++this.generation;
    this.queue = missing;
    this.progress = { done: 0, total: missing.length, running: missing.length > 0 };
    this.emit();
    if (missing.length === 0) return;

    const workers = Math.max(1, Math.min(12, (navigator.hardwareConcurrency || 4) - 2));
    await Promise.all(Array.from({ length: workers }, () => this.runWorker(gen)));
    if (gen !== this.generation) return;
    this.progress = { ...this.progress, running: false };
    await this.save();
    this.emit();
  }

  private async runWorker(gen: number) {
    const worker = new Worker(new URL('./statsWorker.ts', import.meta.url), { type: 'module' });
    try {
      while (gen === this.generation && this.queue.length > 0) {
        const ids = this.queue.splice(0, BATCH);
        let texts: (string | null)[];
        try {
          texts = await invoke<(string | null)[]>('library_read_osu_batch', { ids });
        } catch {
          texts = ids.map(() => null);
        }
        const reply = await new Promise<StatsReply>((resolve, reject) => {
          worker.onmessage = (e: MessageEvent<StatsReply>) => resolve(e.data);
          worker.onerror = (e) => reject(new Error(e.message || tr('app.workerError')));
          const req: StatsRequest = { items: ids.map((id, i) => ({ id, text: texts[i] ?? null })) };
          worker.postMessage(req);
        }).catch(() => ({ results: ids.map((id) => ({ id, stats: null })) }));
        if (gen !== this.generation) return;
        for (const r of reply.results) this.stats.set(r.id, r.stats);
        this.dirty = true;
        this.progress = { ...this.progress, done: this.progress.done + ids.length };
        this.emit();
        if (performance.now() - this.lastSave > SAVE_EVERY_MS) void this.save();
      }
    } finally {
      worker.terminate();
    }
  }
}

let service: MapStatsService | null = null;

export function getMapStats(): MapStatsService {
  service ??= new MapStatsService();
  return service;
}
