/** Song clock on top of the audio engine (spec §10.1). */
import { SongClockModel } from '../core/game/clock';
import type { AudioEngine } from './engine';

export class SongClock {
  private readonly model: SongClockModel;
  private frozen: number | null = null;

  constructor(
    private readonly engine: AudioEngine,
    songStartContextTime: number,
    offsetMs: number,
  ) {
    this.model = new SongClockModel(songStartContextTime, offsetMs);
  }

  /** Song time (ms) heard at performance time `perfNow`. */
  now(perfNow = performance.now()): number {
    if (!this.engine.running) {
      // Suspended (pause): the audio clock stops, so does the song.
      this.frozen ??= this.model.songTime(this.engine.fallbackContextTime());
      return this.frozen;
    }
    this.frozen = null;
    const ctxTime = SongClockModel.contextTimeAt(
      perfNow,
      this.engine.outputSample(),
      this.engine.fallbackContextTime(),
    );
    return this.model.songTime(ctxTime);
  }

  /** Song time of an input event with a performance.now() timestamp. */
  at(eventPerfTime: number): number {
    const perfNow = performance.now();
    return SongClockModel.atEvent(this.now(perfNow), perfNow, eventPerfTime);
  }
}
