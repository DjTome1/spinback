/**
 * Timing judge (spec §11.1). Pure: fed with lane presses/releases and the song time,
 * it returns judgement events. Times in ms of song time.
 */

import { tr } from '../i18n';

export interface JudgeWindows {
  perfect: number;
  great: number;
  good: number;
  /** A hold counts as completed if released at most this long before its end. */
  holdEarlyReleaseMs: number;
  /** Letting go mid-hold breaks it only if the key stays up longer than this. */
  holdRegrabMs: number;
}

/** Timing strictness presets; `normal` = the spec's windows (§11.1). */
export const TIMINGS = ['normal', 'strict', 'pro'] as const;
export type Timing = (typeof TIMINGS)[number];

export const TIMING_WINDOWS: Record<Timing, JudgeWindows> = {
  normal: { perfect: 35, great: 70, good: 110, holdEarlyReleaseMs: 120, holdRegrabMs: 200 },
  strict: { perfect: 30, great: 50, good: 85, holdEarlyReleaseMs: 100, holdRegrabMs: 160 },
  pro: { perfect: 18, great: 38, good: 65, holdEarlyReleaseMs: 80, holdRegrabMs: 120 },
};

export const TIMING_LABEL: Record<Timing, string> = {
  normal: tr('option.normal'),
  strict: tr('option.strict'),
  pro: tr('option.veryStrict'),
};

export const DEFAULT_WINDOWS: JudgeWindows = TIMING_WINDOWS.normal;

export type HitGrade = 'perfect' | 'great' | 'good';
export type Grade = HitGrade | 'miss';

export interface PlayNote {
  time: number;
  lane: number;
  endTime?: number;
}

export type JudgeEvent =
  | {
      kind: 'hit';
      note: number;
      lane: number;
      grade: HitGrade;
      offset: number;
      time: number;
      /** A scratch stroke (`note` indexes the scratches). */
      scratch?: boolean;
      /** A crossfader event (`note` indexes the fader events, lane −1). */
      fader?: boolean;
    }
  /** Not hit in time (for a hold: the whole hold is lost). */
  | {
      kind: 'miss';
      note: number;
      lane: number;
      time: number;
      hold: boolean;
      scratch?: boolean;
      fader?: boolean;
    }
  /** Extra points with no judgement (crossfader kept in the right zone, knob, perfect
   * scratch segment). */
  | { kind: 'bonus'; points: number; time: number; source?: 'fader' | 'effect' | 'scratch' }
  /** `length`: the hold's length in ms (sustain points grow with it). */
  | { kind: 'holdDone'; note: number; lane: number; time: number; length: number }
  /** A platter stroke near a scratch that did not count (no score effect). */
  | {
      kind: 'scratchReject';
      reason: 'direction' | 'button';
      lane: number;
      time: number;
      expected?: 'up' | 'down';
    }
  | { kind: 'holdBreak'; note: number; lane: number; time: number };

export const NoteState = {
  Pending: 0,
  /** Hold head hit, key still down. */
  Holding: 1,
  Done: 2,
  Missed: 3,
  /** Hold released too early. */
  Broken: 4,
} as const;
export type NoteState = (typeof NoteState)[keyof typeof NoteState];

export function gradeFor(offset: number, w: JudgeWindows): Grade {
  const a = Math.abs(offset);
  if (a <= w.perfect) return 'perfect';
  if (a <= w.great) return 'great';
  if (a <= w.good) return 'good';
  return 'miss';
}

export class Judge {
  readonly state: Uint8Array;
  private readonly laneNotes: number[][];
  /** Per lane: position in laneNotes of the first note not yet judged. */
  private readonly next: number[];
  private readonly activeHold: number[];
  /** Per lane: when the active hold's key went up (regrab grace running), or NaN. */
  private readonly releasedAt: number[];
  /** Notes sorted by time with all their indices, for global miss expiry. */
  private expireCursor = 0;

  constructor(
    readonly notes: readonly PlayNote[],
    readonly windows: JudgeWindows = DEFAULT_WINDOWS,
    laneCount = 3,
  ) {
    this.state = new Uint8Array(notes.length);
    this.laneNotes = Array.from({ length: laneCount }, () => []);
    notes.forEach((n, i) => this.laneNotes[n.lane]!.push(i));
    this.next = new Array<number>(laneCount).fill(0);
    this.activeHold = new Array<number>(laneCount).fill(-1);
    this.releasedAt = new Array<number>(laneCount).fill(NaN);
  }

  /** Note index of the hold being held on a lane, or -1. */
  holdingOn(lane: number): number {
    return this.activeHold[lane] ?? -1;
  }

  /** True while a hold on the lane was let go and can still be grabbed again. */
  isReleased(lane: number): boolean {
    return !Number.isNaN(this.releasedAt[lane]!);
  }

  press(lane: number, t: number): JudgeEvent[] {
    const events = this.expire(t);
    const list = this.laneNotes[lane];
    if (!list) return events;
    if (this.activeHold[lane]! >= 0) {
      // Grabbing a hold again within the grace time: it goes on.
      this.releasedAt[lane] = NaN;
      return events;
    }
    const pos = this.next[lane]!;
    const idx = list[pos];
    if (idx === undefined) return events;
    const n = this.notes[idx]!;
    const offset = t - n.time;
    // Too early: a ghost tap, no penalty.
    if (offset < -this.windows.good) return events;
    const grade = gradeFor(offset, this.windows) as HitGrade; // late misses already expired
    this.next[lane] = pos + 1;
    if (n.endTime !== undefined) {
      this.state[idx] = NoteState.Holding;
      this.activeHold[lane] = idx;
    } else this.state[idx] = NoteState.Done;
    events.push({ kind: 'hit', note: idx, lane, grade, offset, time: t });
    return events;
  }

  release(lane: number, t: number): JudgeEvent[] {
    const events = this.expire(t);
    const idx = this.activeHold[lane]!;
    if (idx < 0 || this.isReleased(lane)) return events;
    const end = this.notes[idx]!.endTime!;
    if (t >= end - this.windows.holdEarlyReleaseMs) {
      this.endHold(lane, NoteState.Done, t, events);
    } else {
      // Not broken yet: the player may grab it again (see expire).
      this.releasedAt[lane] = t;
    }
    return events;
  }

  private endHold(lane: number, st: NoteState, time: number, events: JudgeEvent[]) {
    const idx = this.activeHold[lane]!;
    this.activeHold[lane] = -1;
    this.releasedAt[lane] = NaN;
    this.state[idx] = st;
    const n = this.notes[idx]!;
    if (st === NoteState.Done)
      events.push({ kind: 'holdDone', note: idx, lane, time, length: n.endTime! - n.time });
    else events.push({ kind: 'holdBreak', note: idx, lane, time });
  }

  /** Call every frame: misses for notes past the window, completion of held holds. */
  update(t: number): JudgeEvent[] {
    return this.expire(t);
  }

  /** True when every note has been judged. */
  finished(): boolean {
    return this.state.every((s) => s !== NoteState.Pending && s !== NoteState.Holding);
  }

  private expire(t: number): JudgeEvent[] {
    const events: JudgeEvent[] = [];
    for (let lane = 0; lane < this.laneNotes.length; lane++) {
      const idx = this.activeHold[lane]!;
      if (idx < 0) continue;
      const end = this.notes[idx]!.endTime!;
      const releasedAt = this.releasedAt[lane]!;
      if (Number.isNaN(releasedAt)) {
        if (t >= end) this.endHold(lane, NoteState.Done, end, events);
        continue;
      }
      // Let go: broken once the grace runs out, unless it reaches the tolerated end first.
      const graceEnd = releasedAt + this.windows.holdRegrabMs;
      const doneAt = end - this.windows.holdEarlyReleaseMs;
      if (t >= Math.min(graceEnd, doneAt)) {
        if (graceEnd < doneAt) this.endHold(lane, NoteState.Broken, graceEnd, events);
        else this.endHold(lane, NoteState.Done, doneAt, events);
      }
    }
    // Notes are time-sorted: walk them in order so misses come out chronologically.
    while (this.expireCursor < this.notes.length) {
      const i = this.expireCursor;
      const n = this.notes[i]!;
      if (t - n.time <= this.windows.good) break;
      if (this.state[i] === NoteState.Pending) {
        this.state[i] = NoteState.Missed;
        const list = this.laneNotes[n.lane]!;
        if (list[this.next[n.lane]!] === i) this.next[n.lane]!++;
        events.push({
          kind: 'miss',
          note: i,
          lane: n.lane,
          time: n.time + this.windows.good,
          hold: n.endTime !== undefined,
        });
      }
      this.expireCursor++;
    }
    return events;
  }
}
