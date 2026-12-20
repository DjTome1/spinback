/** Keeps the video of a map in step with the song (pure: `SongVideo` applies it). */

/** Formats the WebView can play; the others (avi, flv, wmv…) are skipped. */
const PLAYABLE = /\.(mp4|m4v|webm|mov)$/i;
export const isPlayableVideo = (file: string) => PLAYABLE.test(file);

/** Up to this far off the video is fine. */
const OK_S = 0.05;
/** Beyond this it jumps; in between it runs a little faster or slower. */
const JUMP_S = 0.5;
const MAX_RATE = 0.15;

export interface VideoStep {
  /** False before its start and after its end. */
  visible: boolean;
  /** Where to jump (s), or null. */
  seek: number | null;
  rate: number;
}

/**
 * @param songMs song time now
 * @param startMs song time at which the video starts (may be negative)
 * @param at where the video is (s)
 */
export function videoStep(
  songMs: number,
  startMs: number,
  at: number,
  duration: number,
): VideoStep {
  const want = (songMs - startMs) / 1000;
  if (want < 0 || !(want < duration)) return { visible: false, seek: null, rate: 1 };
  const off = at - want;
  if (Math.abs(off) > JUMP_S) return { visible: true, seek: want, rate: 1 };
  if (Math.abs(off) < OK_S) return { visible: true, seek: null, rate: 1 };
  return { visible: true, seek: null, rate: 1 - Math.max(-MAX_RATE, Math.min(MAX_RATE, off)) };
}
