/**
 * Downloads from the mirrors, app-wide: they go on while other screens are open. Two at a time;
 * every finished set enters the library with a scan, which waits while a game is on screen.
 */
import { Channel } from '@tauri-apps/api/core';
import { useEffect, useState } from 'preact/hooks';
import { invoke } from '../native';

const PARALLEL = 2;

export interface Download {
  id: number;
  /** "Artist - Title", for the list. */
  name: string;
  video: boolean;
  state: 'queued' | 'running' | 'failed';
  received: number;
  /** 0 = not known. */
  total: number;
  error: string | null;
}

export interface DownloadedSet {
  id: number;
  bytes: number;
}

class Downloads {
  /** Queued, running and failed ones; a finished one moves to `done`. */
  jobs: readonly Download[] = [];
  done: readonly DownloadedSet[] = [];
  private rescan: () => Promise<void> = () => Promise.resolve();
  private held = false;
  private scanWanted = false;
  private readonly cancelled = new Set<number>();
  private readonly listeners = new Set<() => void>();

  /** Reads what is already there; `rescan` brings new files into the library. */
  start(rescan: () => Promise<void>) {
    this.rescan = rescan;
    void this.refresh();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  private emit() {
    for (const fn of this.listeners) fn();
  }

  jobOf = (id: number) => this.jobs.find((j) => j.id === id) ?? null;
  isDone = (id: number) => this.done.some((d) => d.id === id);
  get active(): number {
    return this.jobs.filter((j) => j.state !== 'failed').length;
  }

  private async refresh() {
    try {
      this.done = await invoke<DownloadedSet[]>('mirror_list');
      this.emit();
    } catch (e) {
      console.warn('downloads not listed:', e);
    }
  }

  private patch(id: number, p: Partial<Download>) {
    this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, ...p } : j));
    this.emit();
  }
  private drop(id: number) {
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this.emit();
  }

  /** Adds a set to the queue, or tries again one that failed. */
  add(id: number, name: string, video: boolean) {
    const old = this.jobOf(id);
    if (old && old.state !== 'failed') return;
    this.jobs = [
      ...this.jobs.filter((j) => j.id !== id),
      { id, name, video, state: 'queued', received: 0, total: 0, error: null },
    ];
    this.emit();
    this.pump();
  }

  /** Stops a download, takes it off the queue or forgets a failed one. */
  cancel(id: number) {
    if (this.jobOf(id)?.state === 'running') {
      this.cancelled.add(id);
      void invoke('mirror_cancel', { id });
    } else this.drop(id);
  }

  async remove(id: number): Promise<void> {
    await invoke('mirror_delete', { id });
    await this.refresh();
    this.scan();
  }

  private pump() {
    const running = this.jobs.filter((j) => j.state === 'running').length;
    for (const job of this.jobs.filter((j) => j.state === 'queued').slice(0, PARALLEL - running))
      void this.run(job);
  }

  private async run({ id, video }: Download) {
    this.patch(id, { state: 'running' });
    const onProgress = new Channel<{ received: number; total: number }>();
    onProgress.onmessage = (p) => {
      if (this.jobOf(id)?.state === 'running') this.patch(id, p);
    };
    try {
      await invoke('mirror_download', { id, video, onProgress });
      await this.refresh();
      this.drop(id);
      this.scan();
    } catch (e) {
      if (this.cancelled.has(id)) this.drop(id);
      else this.patch(id, { state: 'failed', error: e instanceof Error ? e.message : String(e) });
    } finally {
      this.cancelled.delete(id);
      this.pump();
    }
  }

  private scan() {
    if (this.held) this.scanWanted = true;
    else void this.rescan();
  }

  /** While a game or the editor is open the library is left alone (a scan takes the CPU). */
  hold(held: boolean) {
    this.held = held;
    if (held || !this.scanWanted) return;
    this.scanWanted = false;
    void this.rescan();
  }
}

const downloads = new Downloads();
export const getDownloads = () => downloads;

export function useDownloads(): Downloads {
  const [, setTick] = useState(0);
  useEffect(() => downloads.subscribe(() => setTick((t) => t + 1)), []);
  return downloads;
}
