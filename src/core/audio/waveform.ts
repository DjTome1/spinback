/** Waveform overview for the editor: peak level per fixed-length bucket. */

export interface Waveform {
  /** Bucket length in ms. */
  bucketMs: number;
  /** Peak |sample| per bucket, 0..1 (channels mixed). */
  peaks: Float32Array;
}

export const WAVEFORM_BUCKET_MS = 5;

export function computeWaveform(
  channels: readonly Float32Array[],
  sampleRate: number,
  bucketMs = WAVEFORM_BUCKET_MS,
): Waveform {
  const len = channels[0]?.length ?? 0;
  const per = Math.max(1, Math.round((sampleRate * bucketMs) / 1000));
  const peaks = new Float32Array(Math.ceil(len / per));
  for (const ch of channels) {
    for (let b = 0; b < peaks.length; b++) {
      let peak = peaks[b]!;
      const end = Math.min(len, (b + 1) * per);
      for (let i = b * per; i < end; i++) {
        const v = Math.abs(ch[i]!);
        if (v > peak) peak = v;
      }
      peaks[b] = peak;
    }
  }
  return { bucketMs: (per * 1000) / sampleRate, peaks };
}

/** Highest peak between two times (ms). */
export function peakBetween(w: Waveform, from: number, to: number): number {
  const a = Math.max(0, Math.floor(from / w.bucketMs));
  const b = Math.min(w.peaks.length - 1, Math.floor(to / w.bucketMs));
  let peak = 0;
  for (let i = a; i <= b; i++) peak = Math.max(peak, w.peaks[i]!);
  return peak;
}
