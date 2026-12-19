/**
 * "Scratch perfetto": a scratch segment whose strokes are all hit gives a bonus (M10, a
 * reward for a sequence played right, like the euphoria phrases). Fed with judge events;
 * pure.
 */
import type { JudgeEvent } from './judge';

export const SEGMENT_BONUS_PER_STROKE = 100;

export class ScratchSegmentBonus {
  /** Strokes still to judge and whether one went wrong, per segment. */
  private readonly left = new Map<string, number>();
  private readonly spoiled = new Set<string>();
  perfectSegments = 0;

  /** `segmentOf[i]` = segment id of scratch stroke i. */
  constructor(private readonly segmentOf: readonly string[]) {
    for (const id of segmentOf) this.left.set(id, (this.left.get(id) ?? 0) + 1);
  }

  /** Returns a bonus event when a segment ends with every stroke hit. */
  onEvent(e: JudgeEvent): JudgeEvent | null {
    if ((e.kind !== 'hit' && e.kind !== 'miss') || !e.scratch) return null;
    const id = this.segmentOf[e.note];
    if (id === undefined) return null;
    if (e.kind === 'miss') this.spoiled.add(id);
    const left = (this.left.get(id) ?? 1) - 1;
    this.left.set(id, left);
    if (left > 0 || this.spoiled.has(id)) return null;
    this.perfectSegments++;
    const strokes = this.segmentOf.filter((s) => s === id).length;
    return {
      kind: 'bonus',
      points: strokes * SEGMENT_BONUS_PER_STROKE,
      time: e.time,
      source: 'scratch',
    };
  }
}
