/**
 * Knob effect zones (spec §11.1): inside a zone, turning the knob sweeps a filter on the
 * song (one full turn of the reading = closed and open again) and moving it earns bonus
 * points. The knob has no end stop: only movement counts, never the position.
 */
import type { EffectZone } from '../chart/types';
import type { JudgeEvent } from './judge';

export const EFFECT_RULES = {
  /** Bonus check period. */
  windowMs: 250,
  /** Knob travel (0..1 = one wrap of the reading) needed in a window. */
  minTravel: 0.02,
  points: 5,
};

/** Change between two knob readings (0..1) across the wrap 1 → 0. */
export function knobDelta(prev: number, value: number): number {
  let d = value - prev;
  if (d > 0.5) d -= 1;
  if (d < -0.5) d += 1;
  return d;
}

export class EffectJudge {
  /** Knob travel accumulated in the current zone (sets the filter). */
  private pos = 0;
  private zone: EffectZone | null = null;
  private windowStart = 0;
  private windowTravel = 0;
  /** Bonus points earned. */
  bonus = 0;

  constructor(private readonly zones: readonly EffectZone[]) {}

  zoneAt(t: number): EffectZone | null {
    return this.zones.find((z) => t >= z.start && t < z.end) ?? null;
  }

  private enter(t: number) {
    const z = this.zoneAt(t);
    if (z === this.zone) return;
    this.zone = z;
    this.pos = 0;
    this.windowStart = t;
    this.windowTravel = 0;
  }

  /** Knob moved by `delta` at song time t. */
  turn(t: number, delta: number) {
    this.enter(t);
    if (!this.zone) return;
    this.pos += delta;
    this.windowTravel += Math.abs(delta);
  }

  update(now: number): JudgeEvent[] {
    const events: JudgeEvent[] = [];
    if (!Number.isFinite(now)) return events;
    const zone = this.zone;
    if (zone) {
      while (now >= this.windowStart + EFFECT_RULES.windowMs) {
        const end = this.windowStart + EFFECT_RULES.windowMs;
        if (end > zone.end) break;
        if (this.windowTravel >= EFFECT_RULES.minTravel) {
          events.push({ kind: 'bonus', points: EFFECT_RULES.points, time: end, source: 'effect' });
          this.bonus += EFFECT_RULES.points;
        }
        this.windowStart = end;
        this.windowTravel = 0;
      }
    }
    this.enter(now);
    return events;
  }

  /** Filter amount 0 (open) .. 1 (closed) at time t: a triangle over the knob travel. */
  filterAmount(t: number): number {
    if (!this.zone || t < this.zone.start || t >= this.zone.end) return 0;
    const x = ((this.pos % 2) + 2) % 2;
    return 1 - Math.abs(x - 1);
  }

  get inZone(): boolean {
    return this.zone !== null;
  }
}
