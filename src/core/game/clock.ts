/**
 * Song clock model (spec §10.1), pure so it can be tested. The audio side feeds it
 * samples linking the audio output time to `performance.now()`; it answers "which song
 * time is being heard at performance time p".
 */

export interface ClockSample {
  /** Audio context time (s) of the sample being output... */
  contextTime: number;
  /** ...at this performance.now() time (ms). */
  performanceTime: number;
}

/** A sample older than this is stale (e.g. right after a resume) and not extrapolated. */
export const STALE_SAMPLE_MS = 100;
/** Small backward steps (sample jitter) are held instead of shown. */
export const MAX_HOLD_BACK_MS = 30;

export class SongClockModel {
  private last = -Infinity;

  /**
   * @param songStartContextTime context time (s) at which song position 0 is output
   * @param offsetMs calibration offset added to the audio time
   */
  constructor(
    readonly songStartContextTime: number,
    readonly offsetMs = 0,
  ) {}

  /** Context time heard at `perfNow`, from a fresh sample or the fallback. */
  static contextTimeAt(
    perfNow: number,
    sample: ClockSample | null,
    fallbackContextTime: number,
  ): number {
    if (sample && sample.contextTime > 0 && perfNow - sample.performanceTime < STALE_SAMPLE_MS)
      return sample.contextTime + (perfNow - sample.performanceTime) / 1000;
    return fallbackContextTime;
  }

  /** Song time (ms) for an output context time, kept monotonic against small jitter. */
  songTime(contextTime: number): number {
    const raw = (contextTime - this.songStartContextTime) * 1000 + this.offsetMs;
    if (raw < this.last && this.last - raw < MAX_HOLD_BACK_MS) return this.last;
    this.last = raw;
    return raw;
  }

  /** Song time of an earlier event, given the song time now (no monotonic hold). */
  static atEvent(nowSongMs: number, perfNow: number, eventPerfTime: number): number {
    return nowSongMs - (perfNow - eventPerfTime);
  }
}
