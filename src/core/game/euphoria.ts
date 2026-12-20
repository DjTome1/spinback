/**
 * Euphoria (spec §11.1): playing a whole highlighted phrase without a miss charges the
 * meter; the Euphoria button doubles the multiplier. Changed after the M10 test (the user
 * never managed to fill it): it can start from half a meter and lasts in proportion to it
 * (a full meter = 32 beats, 8 bars), and the phrase's notes are drawn white until a miss
 * spoils it (`isLive`).
 */
import type { JudgeEvent } from './judge';

export const EUPHORIA_RULES = {
  /** Meter gained per phrase completed (4 phrases = full). */
  perPhrase: 0.25,
  /** Least meter the button accepts. */
  minMeter: 0.5,
  /** Beats of euphoria for a full meter (less meter, proportionally less). */
  beatsFull: 32,
  factor: 2,
  /** A phrase is settled this long after its end (late hits still count). */
  settleMs: 300,
};

interface PhraseState {
  start: number;
  end: number;
  hits: number;
  broken: boolean;
  settled: boolean;
}

export interface PhraseResult {
  start: number;
  end: number;
  charged: boolean;
}

export class EuphoriaMeter {
  /** 0..1 */
  meter = 0;
  activations = 0;
  phrasesCharged = 0;
  private activeFrom = -Infinity;
  private activeUntil = -Infinity;
  /** Meter the running euphoria started with: the level drains from there. */
  private startMeter = 0;
  private readonly phrases: PhraseState[];

  constructor(phrases: readonly { start: number; end: number }[]) {
    this.phrases = phrases.map((p) => ({ ...p, hits: 0, broken: false, settled: false }));
  }

  private phraseAt(t: number): PhraseState | undefined {
    return this.phrases.find((p) => t >= p.start && t < p.end);
  }

  /** Feeds judge events: hits count, a miss or a broken hold spoils the phrase. */
  onEvent(e: JudgeEvent) {
    if (e.kind === 'hit') {
      const p = this.phraseAt(e.time - e.offset);
      if (p) p.hits++;
    } else if (e.kind === 'miss' || e.kind === 'holdBreak') {
      const p = this.phraseAt(e.time);
      if (p) p.broken = true;
    }
  }

  /** Settles the phrases that ended; returns them (charged or not). */
  update(now: number): PhraseResult[] {
    const out: PhraseResult[] = [];
    for (const p of this.phrases) {
      if (p.settled || now < p.end + EUPHORIA_RULES.settleMs) continue;
      p.settled = true;
      const charged = !p.broken && p.hits > 0;
      if (charged) {
        this.meter = Math.min(1, this.meter + EUPHORIA_RULES.perPhrase);
        this.phrasesCharged++;
      }
      out.push({ start: p.start, end: p.end, charged });
    }
    return out;
  }

  /** Enough meter for the button. */
  get ready(): boolean {
    return this.meter >= EUPHORIA_RULES.minMeter - 1e-9;
  }

  /** Is `t` inside a phrase that can still charge the meter (drawn white)? */
  isLive(t: number): boolean {
    const p = this.phraseAt(t);
    return !!p && !p.broken && !p.settled;
  }

  isActive(now: number): boolean {
    return now >= this.activeFrom && now < this.activeUntil;
  }

  /** Song time the last euphoria ends (or ended) at; −Infinity = never used. */
  get until(): number {
    return this.activeUntil;
  }

  /** Clean phrases still needed before the button works. */
  get phrasesMissing(): number {
    const { minMeter, perPhrase } = EUPHORIA_RULES;
    return Math.max(0, Math.ceil((minMeter - this.meter) / perPhrase - 1e-9));
  }

  /** What the meter shows, 0..1: while running it empties from the level it started at,
   * over what the phrases played in the meantime have charged. */
  level(now: number): number {
    return Math.min(1, this.startMeter * this.remaining(now) + this.meter);
  }

  /** Euphoria button: starts if there is enough meter and it is not running. */
  activate(now: number, beatLength: number): boolean {
    if (!this.ready || this.isActive(now)) return false;
    this.activeFrom = now;
    this.activeUntil = now + this.meter * EUPHORIA_RULES.beatsFull * beatLength;
    this.startMeter = this.meter;
    this.meter = 0;
    this.activations++;
    return true;
  }

  /** Remaining share of the running euphoria (0 when off). */
  remaining(now: number): number {
    if (!this.isActive(now)) return 0;
    return (this.activeUntil - now) / (this.activeUntil - this.activeFrom);
  }

  factor(now: number): number {
    return this.isActive(now) ? EUPHORIA_RULES.factor : 1;
  }
}
