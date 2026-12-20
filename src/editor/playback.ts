/**
 * Editor playback: the song from any position at 25–100 % speed (pitch changes, spec §11.3),
 * the current position for the timeline, and optional clicks on the notes.
 */
import type { AudioEngine } from '../audio/engine';

const START_DELAY_S = 0.05;
/** Clicks are scheduled this far ahead (song ms at normal speed). */
const CLICK_LOOKAHEAD_MS = 150;

export class EditorPlayback {
  private playing = false;
  private fromMs = 0;
  private when = 0;
  private rate = 1;
  private clickedUntil = 0;
  private readonly stops: (() => void)[] = [];

  constructor(
    private readonly engine: AudioEngine,
    private readonly buffer: AudioBuffer,
  ) {}

  get isPlaying(): boolean {
    return this.playing;
  }

  get durationMs(): number {
    return this.buffer.duration * 1000;
  }

  /** Song position being heard now (ms). */
  position(): number {
    if (!this.playing) return this.fromMs;
    const heard = this.engine.fallbackContextTime() - this.when;
    return this.fromMs + Math.max(0, heard) * 1000 * this.rate;
  }

  async play(fromMs: number, rate: number) {
    await this.engine.resume();
    this.stopClicks();
    this.fromMs = Math.max(0, Math.min(this.durationMs, fromMs));
    this.rate = rate;
    this.when = this.engine.ctx.currentTime + START_DELAY_S;
    this.engine.play(this.buffer, this.when, this.fromMs, rate);
    this.clickedUntil = this.fromMs;
    this.playing = true;
  }

  /** Stops and keeps the position. */
  pause(): number {
    const pos = this.position();
    this.engine.stop();
    this.stopClicks();
    this.playing = false;
    this.fromMs = pos;
    return pos;
  }

  /** Where playback continues from (while stopped). */
  seek(ms: number) {
    this.fromMs = Math.max(0, Math.min(this.durationMs, ms));
  }

  /** Call every frame while playing: schedules a click for each time about to be heard. */
  scheduleClicks(times: readonly number[], accent: (time: number) => boolean = () => false) {
    if (!this.playing) return;
    const until = this.position() + CLICK_LOOKAHEAD_MS * this.rate;
    let lo = 0;
    let hi = times.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (times[m]! < this.clickedUntil) lo = m + 1;
      else hi = m;
    }
    for (let i = lo; i < times.length && times[i]! < until; i++) {
      const at = this.when + (times[i]! - this.fromMs) / 1000 / this.rate;
      if (at >= this.engine.ctx.currentTime)
        this.stops.push(this.engine.click(at, accent(times[i]!)));
    }
    this.clickedUntil = until;
    if (this.stops.length > 64) this.stops.splice(0, this.stops.length - 64);
  }

  /** The times changed: what was already scheduled is wrong. */
  dropClicks() {
    this.stopClicks();
    this.clickedUntil = this.position();
  }

  private stopClicks() {
    for (const stop of this.stops.splice(0)) stop();
  }

  destroy() {
    if (this.playing) this.pause();
  }
}
