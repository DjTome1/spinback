/**
 * Audio analysis with a disk cache (`%APPDATA%/Spinback/cache/analysis/<md5>-v<n>.json`).
 * The analysis is optional: on any failure the generators use the note patterns only.
 */
import { tr } from '../core/i18n';
import { invoke } from '../native';
import {
  ANALYSIS_VERSION,
  downmixResample,
  isAnalysis,
  type AudioAnalysis,
} from '../core/audio/analysis';
import type { AnalysisReply } from './analysisWorker';

const memory = new Map<string, AudioAnalysis>();

const cacheKey = (audioMd5: string) => `${audioMd5}-v${ANALYSIS_VERSION}`;

async function readCache(key: string): Promise<AudioAnalysis | null> {
  try {
    const text = await invoke<string | null>('cache_read', { kind: 'analysis', key });
    const parsed: unknown = text ? JSON.parse(text) : null;
    return isAnalysis(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function runWorker(mono: Float32Array, onProgress: (f: number) => void): Promise<AudioAnalysis> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./analysisWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<AnalysisReply>) => {
      const m = e.data;
      if (m.type === 'progress') onProgress(m.fraction);
      else {
        worker.terminate();
        if (m.type === 'done') resolve(m.result);
        else reject(new Error(m.message));
      }
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || tr('audio.analysisWorkerError')));
    };
    worker.postMessage({ mono }, [mono.buffer]);
  });
}

/** Cached analysis, or a new one (with progress 0..1). Null if it cannot be done. */
export async function getAnalysis(
  audioMd5: string,
  buffer: AudioBuffer,
  onProgress: (fraction: number) => void = () => {},
): Promise<AudioAnalysis | null> {
  const key = cacheKey(audioMd5);
  const hit = memory.get(key) ?? (await readCache(key));
  if (hit) {
    memory.set(key, hit);
    return hit;
  }
  try {
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
      buffer.getChannelData(i),
    );
    const mono = downmixResample(channels, buffer.sampleRate);
    const result = await runWorker(mono, onProgress);
    memory.set(key, result);
    void invoke('cache_write', {
      kind: 'analysis',
      key,
      contents: JSON.stringify(result),
    }).catch((e) => console.warn('analysis not cached:', e));
    return result;
  } catch (e) {
    console.warn('audio analysis failed:', e);
    return null;
  }
}

/** Already analysed (memory or disk), without computing. */
export async function cachedAnalysis(audioMd5: string): Promise<AudioAnalysis | null> {
  const key = cacheKey(audioMd5);
  const hit = memory.get(key) ?? (await readCache(key));
  if (hit) memory.set(key, hit);
  return hit;
}
