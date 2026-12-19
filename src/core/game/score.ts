/** Score, combo, multiplier and accuracy (spec §11.1). */
import type { Grade, JudgeEvent } from './judge';

export const SCORE_RULES = {
  points: { perfect: 100, great: 70, good: 40 },
  holdPoints: 50,
  /** Sustain: a completed hold also gives this much per second of its length (M10). */
  holdPointsPerSecond: 100,
  /** Accuracy weight of each grade (osu!-like 300/200/100). */
  accuracy: { perfect: 1, great: 2 / 3, good: 1 / 3, miss: 0 },
  comboPerStep: 10,
  maxMultiplier: 4,
};

export interface HitRecord {
  time: number;
  /** Press time minus note time (negative = early); null for a miss. */
  offset: number | null;
}

export class Score {
  score = 0;
  combo = 0;
  maxCombo = 0;
  counts: Record<Grade, number> = { perfect: 0, great: 0, good: 0, miss: 0 };
  holdsDone = 0;
  holdsBroken = 0;
  scratchesHit = 0;
  scratchesMissed = 0;
  fadersHit = 0;
  fadersMissed = 0;
  /** Points from keeping the crossfader in the right zone. */
  faderBonus = 0;
  /** Points from turning the knob in effect zones. */
  effectBonus = 0;
  /** Points from scratch segments played without a miss. */
  scratchBonus = 0;
  /** 2 while euphoria runs (doubles the multiplier). */
  euphoriaFactor = 1;
  /** One per note head (hit or missed), in event order: for the results graph. */
  readonly hits: HitRecord[] = [];
  private accSum = 0;
  private judged = 0;

  get multiplier(): number {
    return (
      Math.min(SCORE_RULES.maxMultiplier, 1 + Math.floor(this.combo / SCORE_RULES.comboPerStep)) *
      this.euphoriaFactor
    );
  }

  /** Accuracy in 0..1 (1 before any judgement). */
  get accuracy(): number {
    return this.judged ? this.accSum / this.judged : 1;
  }

  apply(e: JudgeEvent): void {
    switch (e.kind) {
      case 'hit':
        this.score += SCORE_RULES.points[e.grade] * this.multiplier;
        this.counts[e.grade]++;
        this.addJudgement(SCORE_RULES.accuracy[e.grade]);
        this.bump();
        this.hits.push({ time: e.time - e.offset, offset: e.offset });
        if (e.scratch) this.scratchesHit++;
        if (e.fader) this.fadersHit++;
        break;
      case 'miss':
        this.counts.miss++;
        this.addJudgement(0);
        if (e.hold) {
          this.holdsBroken++;
          this.addJudgement(0);
        }
        this.combo = 0;
        this.hits.push({ time: e.time, offset: null });
        if (e.scratch) this.scratchesMissed++;
        if (e.fader) this.fadersMissed++;
        break;
      case 'holdDone':
        this.score +=
          Math.round(SCORE_RULES.holdPoints + (SCORE_RULES.holdPointsPerSecond * e.length) / 1000) *
          this.multiplier;
        this.holdsDone++;
        this.addJudgement(1);
        this.bump();
        break;
      case 'bonus':
        this.score += e.points;
        if (e.source === 'effect') this.effectBonus += e.points;
        else if (e.source === 'scratch') this.scratchBonus += e.points;
        else this.faderBonus += e.points;
        break;
      case 'holdBreak':
        this.holdsBroken++;
        this.addJudgement(0);
        this.combo = 0;
        break;
    }
  }

  private addJudgement(weight: number) {
    this.accSum += weight;
    this.judged++;
  }

  private bump() {
    this.combo++;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
  }
}

/** Mean and standard deviation of the hit offsets (for the results and calibration hints). */
export function offsetStats(hits: readonly HitRecord[]): { mean: number; sd: number; n: number } {
  const offs = hits.flatMap((h) => (h.offset === null ? [] : [h.offset]));
  const n = offs.length;
  if (!n) return { mean: 0, sd: 0, n };
  const mean = offs.reduce((s, o) => s + o, 0) / n;
  const sd = Math.sqrt(offs.reduce((s, o) => s + (o - mean) ** 2, 0) / n);
  return { mean, sd, n };
}
