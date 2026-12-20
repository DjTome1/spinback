/**
 * Crossfader judgement (spec §9.3). The fader value (0..1 after calibration, mirrored for
 * left-handed players) is read as a zone: L < 0.25, R > 0.75, C in between, with 0.05 of
 * hysteresis. A `move` is hit when its zone is reached within the window; afterwards points
 * flow while the fader stays there. A `spike` is hit when the fader reaches its side and
 * comes back in time. Pure: times are song ms.
 */
import type { FaderPos } from '../chart/types';
import type { JudgeEvent, JudgeWindows } from './judge';
import { gradeFor, NoteState, type HitGrade } from './judge';

export const FADER_ZONES = { left: 0.25, right: 0.75, hysteresis: 0.05 };
/** Points while the fader is in the right zone (no multiplier), per SUSTAIN_STEP_MS. */
export const FADER_SUSTAIN_POINTS = 10;
const SUSTAIN_STEP_MS = 500;

export interface PlayFader {
  time: number;
  kind: 'move' | 'spike';
  to: FaderPos;
  returnTo?: FaderPos;
  returnTime?: number;
}

/** Moving a fader takes longer than pressing a button: windows one step wider. */
export function faderWindows(w: JudgeWindows): JudgeWindows {
  return { ...w, perfect: w.great, great: w.good, good: Math.round(w.good * 1.6) };
}

/** Zone of `v` given the previous zone (hysteresis), `null` = no previous reading. */
export function faderZone(prev: FaderPos | null, v: number): FaderPos {
  const { left, right, hysteresis: h } = FADER_ZONES;
  if (prev === 'L' && v < left + h) return 'L';
  if (prev === 'R' && v > right - h) return 'R';
  if (prev === 'C' && v >= left - h && v <= right + h) return 'C';
  return v < left ? 'L' : v > right ? 'R' : 'C';
}

/** Crossfader events → where the fader goes, and when (spikes out and back). */
export function faderSteps(events: readonly PlayFader[]): { t: number; to: FaderPos }[] {
  const steps: { t: number; to: FaderPos }[] = [];
  for (const e of events) {
    steps.push({ t: e.time, to: e.to });
    if (e.kind === 'spike' && e.returnTo !== undefined)
      steps.push({ t: e.returnTime ?? e.time, to: e.returnTo });
  }
  return steps;
}

export const AUTO_FADER = {
  /** After euphoria, the longest the fader keeps playing by itself while the player gets
   * back to the right place. */
  graceMs: 2000,
  /** It is not handed back just before an event. */
  leadMs: 600,
  /** The player is told where to go from this long before the end. */
  warnMs: 1200,
};

/**
 * The fader that plays by itself while euphoria runs (and in demonstrations): every event on
 * its exact time. At the end it goes back to the player once their fader is in the right
 * place, or when the grace runs out.
 */
export class AutoFader {
  active = false;
  private readonly steps: { t: number; to: FaderPos }[];
  private next = 0;
  private zone: FaderPos = 'C';
  /** Where the player has to bring the fader before it is handed back (null = nothing to say). */
  wanted: FaderPos | null = null;

  constructor(private readonly judge: FaderJudge) {
    this.steps = faderSteps(judge.events);
  }

  start() {
    this.active = this.steps.length > 0;
  }

  /** Where it is now. */
  get position(): FaderPos {
    return this.zone;
  }

  /** Plays up to `now`. `until` = when euphoria ends, `mine` = the player's own zone. */
  update(now: number, until: number, mine: FaderPos): JudgeEvent[] {
    const out: JudgeEvent[] = [];
    while (this.next < this.steps.length && this.steps[this.next]!.t <= now) {
      const s = this.steps[this.next++]!;
      this.zone = s.to;
      if (this.active) out.push(...this.judge.setZone(s.t, s.to));
    }
    this.wanted = null;
    if (!this.active) return out;
    // The first time: from the player's position to the chart's.
    if (this.judge.currentZone !== this.zone) out.push(...this.judge.setZone(now, this.zone));
    const right = mine === this.zone;
    const soon = (this.steps[this.next]?.t ?? Infinity) - now < AUTO_FADER.leadMs;
    if (now >= until + AUTO_FADER.graceMs || (now >= until && right && !soon)) {
      this.active = false;
      out.push(...this.judge.setZone(now, mine));
    } else if (!right && now >= until - AUTO_FADER.warnMs) this.wanted = this.zone;
    return out;
  }
}

export class FaderJudge {
  readonly state: Uint8Array;
  readonly windows: JudgeWindows;
  private readonly moves: number[] = [];
  private cursor = 0;
  private zone: FaderPos = 'C';
  private zoneSince = -Infinity;
  /** Current spike: when its side was reached, and with which offset. */
  private reached: { at: number; offset: number } | null = null;
  private lastT: number | null = null;
  private sustainMs = 0;

  constructor(
    readonly events: readonly PlayFader[],
    windows: JudgeWindows,
  ) {
    this.windows = faderWindows(windows);
    this.state = new Uint8Array(events.length);
    events.forEach((e, i) => {
      if (e.kind === 'move') this.moves.push(i);
    });
  }

  get currentZone(): FaderPos {
    return this.zone;
  }

  /** The fader entered `zone` at song time `t`. */
  setZone(t: number, zone: FaderPos): JudgeEvent[] {
    const events = this.advance(t);
    if (zone !== this.zone) {
      this.zone = zone;
      this.zoneSince = t;
    }
    this.evaluate(t, events);
    return events;
  }

  update(t: number): JudgeEvent[] {
    const events = this.advance(t);
    this.evaluate(t, events);
    return events;
  }

  /** Zone the fader should be in at `t` (null = free: before the first move, around events). */
  required(t: number): FaderPos | null {
    const good = this.windows.good;
    // Last move at or before t (binary search on the moves).
    let lo = 0;
    let hi = this.moves.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.events[this.moves[m]!]!.time <= t) lo = m + 1;
      else hi = m;
    }
    if (lo === 0) return null;
    const i = this.moves[lo - 1]!;
    const move = this.events[i]!;
    if (t < move.time + good && this.state[i] !== NoteState.Done) return null;
    // Free around the next event (moving towards it) and during spikes.
    for (let j = i + 1; j < this.events.length; j++) {
      const e = this.events[j]!;
      if (e.time - good > t) break;
      if (e.kind === 'move') return null;
      if (t <= (e.returnTime ?? e.time) + good) return null;
    }
    return move.to;
  }

  /** True when the fader sits in the wrong zone (the song gets muffled). */
  isWrong(t: number): boolean {
    const r = this.required(t);
    return r !== null && r !== this.zone;
  }

  finished(): boolean {
    return this.cursor >= this.events.length;
  }

  /** Sustain points up to t (time spent in the required zone). */
  private advance(t: number): JudgeEvent[] {
    const events: JudgeEvent[] = [];
    const from = this.lastT;
    // update(Infinity) closes the song: no sustain over an infinite span.
    if (from !== null && t > from && Number.isFinite(t)) {
      const r = this.required((from + t) / 2);
      if (r !== null && r === this.zone) {
        this.sustainMs += t - from;
        while (this.sustainMs >= SUSTAIN_STEP_MS) {
          this.sustainMs -= SUSTAIN_STEP_MS;
          events.push({ kind: 'bonus', points: FADER_SUSTAIN_POINTS, time: t });
        }
      }
    }
    if ((from === null || t > from) && Number.isFinite(t)) this.lastT = t;
    return events;
  }

  private evaluate(t: number, out: JudgeEvent[]) {
    const { good } = this.windows;
    while (this.cursor < this.events.length) {
      const i = this.cursor;
      const e = this.events[i]!;
      const open = e.time - good;
      if (e.kind === 'move' || !this.reached) {
        if (this.zone === e.to && t >= open && this.zoneSince <= t) {
          const offset = Math.max(this.zoneSince, open) - e.time;
          if (e.kind === 'move') {
            this.hit(i, offset, t, out);
            continue;
          }
          this.reached = { at: Math.max(this.zoneSince, open), offset };
        } else if (t > e.time + good) {
          this.miss(i, e.time + good, out);
          continue;
        } else return;
      }
      // Spike, side reached: wait for the return.
      const back = (e.returnTime ?? e.time) + good;
      if (this.zone === e.returnTo && this.zoneSince >= this.reached!.at) {
        this.hit(i, this.reached!.offset, t, out);
        continue;
      }
      if (t > back) {
        this.miss(i, back, out);
        continue;
      }
      return;
    }
  }

  private hit(i: number, offset: number, t: number, out: JudgeEvent[]) {
    this.state[i] = NoteState.Done;
    const grade = gradeFor(offset, this.windows) as HitGrade;
    out.push({ kind: 'hit', note: i, lane: -1, grade, offset, time: t, fader: true });
    this.reached = null;
    this.cursor++;
  }

  private miss(i: number, time: number, out: JudgeEvent[]) {
    this.state[i] = NoteState.Missed;
    out.push({ kind: 'miss', note: i, lane: -1, time, hold: false, fader: true });
    this.reached = null;
    this.cursor++;
  }
}
