/**
 * Scratch judgement (spec §8.3). A stroke hits, among the pending scratches whose window
 * contains it and that it satisfies (direction, 'any' takes both; with "scratch with
 * button" the lane button held), the one closest in time. A stroke that satisfies none of
 * them never moves on to steal a later scratch: it is rejected, and the reason (wrong
 * direction, button not held) is reported so the game can tell the player.
 *
 * Free scratches (direction 'any', easy and medium): keeping the platter moving is enough
 * (`spin`, after the M10 test: a continuous spin gave only one stroke, so misses). A free
 * scratch is hit by any movement from just before it reaches the line to the end of its
 * window.
 */
import type { JudgeEvent, JudgeWindows } from './judge';
import { gradeFor, NoteState, type HitGrade } from './judge';

export interface PlayScratch {
  time: number;
  lane: 0 | 2;
  dir: 'up' | 'down' | 'any';
}

export type ScratchRejectReason = 'direction' | 'button';

export class ScratchJudge {
  readonly state: Uint8Array;
  /** Rejected strokes by reason (for the results screen). */
  readonly rejects: Record<ScratchRejectReason, number> = { direction: 0, button: 0 };
  private expireCursor = 0;

  constructor(
    readonly scratches: readonly PlayScratch[],
    readonly windows: JudgeWindows,
    readonly requireButton: boolean,
  ) {
    this.state = new Uint8Array(scratches.length);
  }

  /** `dir` +1 = up; `held[lane]` = lane button held at the stroke. */
  stroke(t: number, dir: 1 | -1, held: readonly boolean[]): JudgeEvent[] {
    const events = this.update(t);
    let best = -1;
    let nearest = -1;
    for (let i = this.expireCursor; i < this.scratches.length; i++) {
      const s = this.scratches[i]!;
      const offset = t - s.time;
      if (offset < -this.windows.good) break;
      if (this.state[i] !== NoteState.Pending || offset > this.windows.good) continue;
      if (nearest < 0 || Math.abs(offset) < Math.abs(t - this.scratches[nearest]!.time))
        nearest = i;
      if (s.dir !== 'any' && (s.dir === 'up') !== (dir === 1)) continue;
      if (this.requireButton && !held[s.lane]) continue;
      if (best < 0 || Math.abs(offset) < Math.abs(t - this.scratches[best]!.time)) best = i;
    }
    if (best >= 0) {
      const s = this.scratches[best]!;
      const offset = t - s.time;
      this.state[best] = NoteState.Done;
      const grade = gradeFor(offset, this.windows) as HitGrade;
      events.push({ kind: 'hit', note: best, lane: s.lane, grade, offset, time: t, scratch: true });
    } else if (nearest >= 0) {
      const s = this.scratches[nearest]!;
      const reason: ScratchRejectReason =
        s.dir !== 'any' && (s.dir === 'up') !== (dir === 1) ? 'direction' : 'button';
      this.rejects[reason]++;
      events.push({
        kind: 'scratchReject',
        reason,
        lane: s.lane,
        time: t,
        ...(s.dir !== 'any' ? { expected: s.dir } : {}),
      });
    }
    return events;
  }

  /** The platter is moving at `t` (or a scratch key is held): hits the free scratches that
   * reach the line now. */
  spin(t: number, held: readonly boolean[]): JudgeEvent[] {
    const events = this.update(t);
    for (let i = this.expireCursor; i < this.scratches.length; i++) {
      const s = this.scratches[i]!;
      const offset = t - s.time;
      if (offset < -this.windows.perfect) break;
      if (this.state[i] !== NoteState.Pending || s.dir !== 'any' || offset > this.windows.good)
        continue;
      if (this.requireButton && !held[s.lane]) continue;
      this.state[i] = NoteState.Done;
      const grade = gradeFor(offset, this.windows) as HitGrade;
      events.push({ kind: 'hit', note: i, lane: s.lane, grade, offset, time: t, scratch: true });
    }
    return events;
  }

  update(t: number): JudgeEvent[] {
    const events: JudgeEvent[] = [];
    while (this.expireCursor < this.scratches.length) {
      const i = this.expireCursor;
      const s = this.scratches[i]!;
      if (t - s.time <= this.windows.good) break;
      if (this.state[i] === NoteState.Pending) {
        this.state[i] = NoteState.Missed;
        events.push({
          kind: 'miss',
          note: i,
          lane: s.lane,
          time: s.time + this.windows.good,
          hold: false,
          scratch: true,
        });
      }
      this.expireCursor++;
    }
    return events;
  }

  finished(): boolean {
    return this.expireCursor >= this.scratches.length;
  }
}
