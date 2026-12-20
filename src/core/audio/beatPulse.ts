/**
 * Beats and "thump" of the music for the 3D show, from the level of the low frequencies.
 * The level is compared with its own recent range, so it works the same with loud and quiet
 * songs and at any volume (a fixed threshold never fired on songs that are always loud).
 */

/** Below this level (linear) there is no music. */
const SILENCE = 0.0008;
/** How fast the recent range forgets old peaks and old lows (s). */
const PEAK_S = 4;
const FLOOR_S = 2.5;
/** Follower the jumps are measured against (s). */
const SLOW_S = 0.16;
/** A beat jumps over the follower by this share of the recent range. */
const JUMP = 0.2;
const MIN_GAP_S = 0.22;
/** A range smaller than this share of the peak is a steady sound, not a beat. */
const MIN_RANGE = 0.12;
const THUMP_DECAY = 9;
const PUNCH_DECAY = 6;

export class BeatPulse {
  /** Beats so far. */
  beat = 0;
  /** 1 on a beat, then decays. */
  punch = 0;
  /** 0..1, how far the bass pushes the speakers now: jumps up, falls back softly. */
  thump = 0;
  private peak = 0;
  private floor = 0;
  private slow = 0;
  private since = Infinity;
  /** One beat for each jump: ready again once the level has settled. */
  private armed = true;

  /** `level` = linear level of the low frequencies (any scale). */
  update(dt: number, level: number) {
    this.since += dt;
    this.punch *= Math.exp(-dt * PUNCH_DECAY);
    this.thump *= Math.exp(-dt * THUMP_DECAY);
    this.peak = Math.max(level, this.peak * Math.exp(-dt / PEAK_S));
    this.floor =
      level < this.floor
        ? level
        : this.floor + (level - this.floor) * (1 - Math.exp(-dt / FLOOR_S));
    const range = this.peak - this.floor;
    const jump = level - this.slow;
    this.slow += jump * (1 - Math.exp(-dt / SLOW_S));
    if (this.peak < SILENCE || range < this.peak * MIN_RANGE) return;
    this.thump = Math.max(this.thump, Math.min(1, (level - this.floor) / range));
    if (jump < range * JUMP) this.armed = true;
    else if (this.armed && this.since > MIN_GAP_S) {
      this.armed = false;
      this.since = 0;
      this.beat++;
      this.punch = 1;
    }
  }
}
