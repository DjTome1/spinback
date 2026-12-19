/**
 * Automatic crossfader events (spec §9). `move` events sit on phrase boundaries (8
 * measures, 4 in expert), kiai starts/ends and peaks of the spectral novelty; how many are
 * kept depends on `faderDensity`. Each move goes to a position different from the current
 * one, avoiding long ping-pong patterns. `spike` events (hard/expert, mostly in kiai) sit
 * on strong accents: big chords in the original or strong low-band onsets. Pure and
 * deterministic.
 */
import { tr } from '../i18n';
import { noveltyAt, onsetsIn, type AudioAnalysis } from '../audio/analysis';
import type { FaderEvent, FaderPos, ScratchSegment } from '../chart/types';
import type { ConverterParams, FaderDensity } from '../convert/params';
import type { OsuBeatmap } from '../osu/types';
import { BeatGrid } from '../util/beatGrid';
import type { Rng } from '../util/rng';

export const FADER_GEN_VERSION = '1.0.0';

/** Spec §9.2: at least this much between two events (a spike counts until its return). */
export const FADER_MIN_GAP_MS = 300;
const ROW_TOLERANCE_MS = 2;
/** Novelty compares windows of this many measures on each side of a boundary. */
const NOVELTY_BARS = 2;
/** A novelty peak must exceed the song's median novelty by this factor… */
const NOVELTY_PEAK_FACTOR = 1.6;
/** …and be at least this share of the strongest one, and at least this many dB. */
const NOVELTY_MIN_SHARE = 0.25;
const NOVELTY_MIN_DB = 1.5;
/** Low-band onsets at least this strong count as accents (kick). */
const KICK_STRENGTH = 0.6;
/** A spike returns after 1/4 beat, or 1/2 beat if 1/4 is shorter than this. */
const SPIKE_MIN_RETURN_MS = 120;

interface DensityRule {
  /** One move every this many measures on average. */
  barsPerMove: number;
  /** Phrase length used for the boundaries. */
  phraseBars: number;
  /** Half-phrase boundaries are weak candidates too (enough choice without kiai/analysis). */
  halfPhrases: boolean;
  /** Minimum beats between spikes in kiai and elsewhere (0 = no spikes). */
  spikeBeatsKiai: number;
  spikeBeatsElsewhere: number;
}

export const FADER_DENSITY: Readonly<Record<FaderDensity, DensityRule>> = {
  low: {
    barsPerMove: 16,
    phraseBars: 8,
    halfPhrases: false,
    spikeBeatsKiai: 0,
    spikeBeatsElsewhere: 0,
  },
  medium: {
    barsPerMove: 8,
    phraseBars: 8,
    halfPhrases: false,
    spikeBeatsKiai: 0,
    spikeBeatsElsewhere: 0,
  },
  high: {
    barsPerMove: 6,
    phraseBars: 8,
    halfPhrases: true,
    spikeBeatsKiai: 8,
    spikeBeatsElsewhere: 32,
  },
  highSpikes: {
    barsPerMove: 4,
    phraseBars: 4,
    halfPhrases: true,
    spikeBeatsKiai: 4,
    spikeBeatsElsewhere: 16,
  },
};
/** No fader event in the first measures of the song: time to settle in. */
const START_BARS = 2;

export interface FaderGenInput {
  map: OsuBeatmap;
  params: ConverterParams;
  scratchSegments: readonly ScratchSegment[];
  rng: Rng;
  analysis?: AudioAnalysis | null;
}

/** What the CLI shows for each event. */
export interface FaderInfo {
  id: string;
  time: number;
  kind: 'move' | 'spike';
  from: FaderPos | null;
  to: FaderPos;
  reasons: string[];
}

export interface FaderGenResult {
  events: FaderEvent[];
  info: FaderInfo[];
}

interface Boundary {
  time: number;
  score: number;
  reasons: string[];
}

export function kiaiSpans(map: OsuBeatmap, end: number): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  let open: number | null = null;
  for (const tp of [...map.timingPoints].sort((a, b) => a.time - b.time)) {
    if (tp.kiai && open === null) open = tp.time;
    else if (!tp.kiai && open !== null) {
      out.push({ start: open, end: tp.time });
      open = null;
    }
  }
  if (open !== null) out.push({ start: open, end });
  return out;
}

const round2 = (t: number) => Math.round(t * 100) / 100;

/** Beats outside this range (15–600 BPM) are SV gimmicks, not music: no events there. */
export const SANE_BEAT_MS = { min: 100, max: 4000 };
const MAX_BARS = 20_000;

/**
 * Measure starts in [from, to], section by section; `index` counts the measures from the
 * section start (mappers put red lines on phrase starts). Gimmick sections (absurd beat
 * lengths, e.g. 1e-100 ms) are skipped, and there are never more than MAX_BARS.
 */
export function measureStarts(
  grid: BeatGrid,
  from: number,
  to: number,
): { time: number; index: number; length: number }[] {
  const out: { time: number; index: number; length: number }[] = [];
  const secs = grid.sections;
  // A red line with the same tempo and meter (SV maps put many) keeps counting measures.
  let base = 0;
  let prev: { beatLength: number; meter: number } | null = null;
  for (let i = 0; i < secs.length && out.length < MAX_BARS; i++) {
    const s = secs[i]!;
    const end = Math.min(to + 1, secs[i + 1]?.time ?? Infinity);
    const sameTempo =
      prev !== null &&
      prev.meter === s.meter &&
      Math.abs(prev.beatLength - s.beatLength) <= s.beatLength * 0.005;
    if (!sameTempo) base = 0;
    prev = s;
    const length = s.beatLength * s.meter;
    const sane = s.beatLength >= SANE_BEAT_MS.min && s.beatLength <= SANE_BEAT_MS.max;
    // Measures this section spans (also before `from`, to keep the count going).
    const count = sane ? Math.max(1, Math.ceil((Math.min(end, to + 1) - s.time - 1) / length)) : 0;
    if (sane && end > from - 1 && s.time <= to) {
      const k0 = Math.max(0, Math.ceil((from - 1 - s.time) / length));
      for (let k = k0; k < count && out.length < MAX_BARS; k++) {
        const t = s.time + k * length;
        if (t >= end - 1) break;
        out.push({ time: t, index: base + k, length });
      }
    }
    base += count;
    if (!sane) prev = null;
  }
  return out;
}

export function generateFader(input: FaderGenInput): FaderGenResult {
  const { map, params, rng, analysis } = input;
  const rule = FADER_DENSITY[params.faderDensity];
  const notes = map.notes;
  if (notes.length < 2) return { events: [], info: [] };
  const first = notes[0]!.time;
  const last = notes.reduce((m, n) => Math.max(m, n.endTime ?? n.time), first);
  const grid = new BeatGrid(map.timingPoints);
  const kiai = kiaiSpans(map, last);
  const free = params.profile === 'easy' || params.profile === 'medium';
  const inSegment = (t: number, margin: number) =>
    input.scratchSegments.some((s) => t >= s.start - margin && t <= s.end + margin);

  // --- candidate boundaries (measure starts)
  const bars = measureStarts(grid, first, last);
  if (bars.length === 0) return { events: [], info: [] };
  const nearestBar = (t: number): number => {
    let lo = 0;
    let hi = bars.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (bars[m]!.time < t) lo = m + 1;
      else hi = m;
    }
    return lo > 0 && t - bars[lo - 1]!.time < bars[lo]!.time - t ? lo - 1 : lo;
  };
  const byBar = new Map<number, Boundary>();
  const add = (bar: number, score: number, reason: string) => {
    const b = byBar.get(bar);
    if (b) {
      b.score += score;
      b.reasons.push(reason);
    } else byBar.set(bar, { time: round2(bars[bar]!.time), score, reasons: [reason] });
  };
  const half = rule.phraseBars / 2;
  bars.forEach((b, i) => {
    if (b.index % rule.phraseBars === 0) {
      const big = b.index % (rule.phraseBars * 2) === 0;
      add(
        i,
        big ? 1.2 : 1,
        big ? tr('generate.startOfALongPhrase') : tr('generate.startOfAPhrase'),
      );
    } else if (rule.halfPhrases && half >= 2 && b.index % half === 0)
      add(i, 0.5, tr('generate.middleOfAPhrase'));
  });
  // Kiai changes are not always on a downbeat: nearest measure start.
  for (const k of kiai) {
    if (k.start >= first && k.start <= last)
      add(nearestBar(k.start), 2, tr('generate.startOfTheKiai'));
    if (k.end >= first && k.end < last) add(nearestBar(k.end), 1.5, tr('generate.endOfTheKiai'));
  }
  if (analysis) {
    const values = bars.map((b) => noveltyAt(analysis, b.time, NOVELTY_BARS * b.length));
    const sorted = [...values].sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1] ?? 0;
    const max = sorted[sorted.length - 1] ?? 0;
    const threshold = Math.max(
      NOVELTY_PEAK_FACTOR * median,
      NOVELTY_MIN_SHARE * max,
      NOVELTY_MIN_DB,
    );
    values.forEach((v, i) => {
      if (v < threshold) return;
      if (values.slice(Math.max(0, i - 2), i + 3).some((y) => y > v)) return;
      add(i, 1 + v / max, tr('generate.changeOfEnergyNoveltyDb', { novelty: v.toFixed(1) }));
    });
  }

  // --- choose the moves: best boundaries, spaced, about one every `barsPerMove` measures
  const wanted = Math.max(1, Math.round(bars.length / rule.barsPerMove));
  const minSpacingBars = Math.max(2, Math.floor(rule.barsPerMove / 2));
  const candidates = [...byBar.entries()]
    .map(([m, b]) => ({ m, ...b, key: rng() }))
    .filter((c) => c.m >= START_BARS && !(free && inSegment(c.time, FADER_MIN_GAP_MS)))
    .sort((a, b) => b.score - a.score || a.key - b.key);
  const chosen: typeof candidates = [];
  for (const c of candidates) {
    if (chosen.length >= wanted) break;
    if (
      chosen.some(
        (x) => Math.abs(x.m - c.m) < minSpacingBars || Math.abs(x.time - c.time) < FADER_MIN_GAP_MS,
      )
    )
      continue;
    chosen.push(c);
  }
  chosen.sort((a, b) => a.time - b.time);

  // --- positions: always somewhere else; patterns seen recently are less likely, so the
  // song gets neither a long L-R-L-R ping-pong nor a fixed L-R-C cycle.
  const moves: { time: number; from: FaderPos | null; to: FaderPos; reasons: string[] }[] = [];
  let cur: FaderPos | null = null;
  const history: FaderPos[] = [];
  for (const c of chosen) {
    const options: FaderPos[] = (['L', 'C', 'R'] as const).filter((p) => p !== cur);
    const recent = history.slice(-8).join('');
    const weights = options.map((p) => {
      let w = 1;
      const last2 = history.slice(-2).join('') + p;
      const last1 = history.slice(-1).join('') + p;
      if (last2.length === 3 && recent.slice(0, -2).includes(last2)) w *= 0.3;
      if (last1.length === 2 && recent.slice(-4, -1).includes(last1)) w *= 0.6;
      return w;
    });
    let pick = rng() * weights.reduce((a, b) => a + b, 0);
    let to = options[options.length - 1]!;
    for (let k = 0; k < options.length; k++) {
      pick -= weights[k]!;
      if (pick <= 0) {
        to = options[k]!;
        break;
      }
    }
    moves.push({ time: c.time, from: cur, to, reasons: c.reasons });
    history.push(to);
    cur = to;
  }

  // --- spikes on strong accents
  const spikes: { time: number; returnTime: number; reasons: string[] }[] = [];
  if (rule.spikeBeatsKiai > 0 && !free) {
    const keyCount = Math.max(1, map.difficulty.keyCount);
    // ⌈K/2⌉ (spec), but never below 3 notes: 2-note chords are everywhere in 4K.
    const bigChord = Math.min(keyCount, Math.max(3, Math.ceil(keyCount / 2)));
    const accents = new Map<number, string>();
    let rowStart = 0;
    for (let i = 1; i <= notes.length; i++) {
      if (i < notes.length && notes[i]!.time - notes[rowStart]!.time <= ROW_TOLERANCE_MS) continue;
      const cols = new Set(notes.slice(rowStart, i).map((n) => n.column)).size;
      if (cols >= bigChord)
        accents.set(notes[rowStart]!.time, tr('generate.chordOfNotes', { cols }));
      rowStart = i;
    }
    if (analysis)
      for (const o of onsetsIn(analysis, 'low', first, last))
        if (o.s >= KICK_STRENGTH) {
          const t = grid.snap(o.t, 2);
          if (Math.abs(t - o.t) <= 35 && !accents.has(t))
            accents.set(t, tr('generate.strongKick', { strength: o.s.toFixed(2) }));
        }
    const inKiai = (t: number) => kiai.some((k) => t >= k.start && t < k.end);
    let lastSpike = -Infinity;
    let lastReturn = -Infinity;
    for (const [rawT, why] of [...accents.entries()].sort((a, b) => a[0] - b[0])) {
      const t = round2(rawT);
      const beat = grid.sectionAt(t).beatLength;
      if (beat < SANE_BEAT_MS.min || beat > SANE_BEAT_MS.max) continue;
      const kiaiHere = inKiai(t);
      // Mostly in kiai: elsewhere much sparser.
      const spacing = (kiaiHere ? rule.spikeBeatsKiai : rule.spikeBeatsElsewhere) * beat;
      if (t - lastSpike < spacing - 1 || t - lastReturn < FADER_MIN_GAP_MS) continue;
      if (inSegment(t, FADER_MIN_GAP_MS)) continue;
      const back = beat / 4 >= SPIKE_MIN_RETURN_MS ? beat / 4 : beat / 2;
      const returnTime = round2(t + back);
      const clash = moves.some(
        (m) => m.time > t - FADER_MIN_GAP_MS && m.time < returnTime + FADER_MIN_GAP_MS,
      );
      if (clash) continue;
      // Spikes need a place to come back to: none before the first move.
      if (moves.length === 0 || t < moves[0]!.time + FADER_MIN_GAP_MS) continue;
      spikes.push({
        time: t,
        returnTime,
        reasons: [kiaiHere ? tr('generate.inTheKiai', { why }) : why],
      });
      lastSpike = t;
      lastReturn = returnTime;
    }
  }

  // --- merge into events
  const events: FaderEvent[] = [];
  const info: FaderInfo[] = [];
  let mi = 0;
  let pos: FaderPos | null = null;
  let si = 0;
  let flip = rng() < 0.5;
  while (mi < moves.length || si < spikes.length) {
    const m = moves[mi];
    const s = spikes[si];
    const id = `f${events.length}`;
    if (m && (!s || m.time <= s.time)) {
      events.push({ id, time: m.time, kind: 'move', to: m.to });
      info.push({ id, time: m.time, kind: 'move', from: pos, to: m.to, reasons: m.reasons });
      pos = m.to;
      mi++;
    } else if (s) {
      const from = pos ?? 'C';
      // From a side, flick to the other side; from the centre, alternate.
      const to: FaderPos = from === 'L' ? 'R' : from === 'R' ? 'L' : flip ? 'L' : 'R';
      flip = !flip;
      events.push({
        id,
        time: s.time,
        kind: 'spike',
        to,
        returnTo: from,
        returnTime: s.returnTime,
      });
      info.push({ id, time: s.time, kind: 'spike', from, to, reasons: s.reasons });
      si++;
    }
  }
  return { events, info };
}

/** Fader invariants (spec §9.2); messages, empty = valid. */
export function validateFader(
  events: readonly FaderEvent[],
  params: ConverterParams,
  scratchSegments: readonly ScratchSegment[],
): string[] {
  const errors: string[] = [];
  const free = params.profile === 'easy' || params.profile === 'medium';
  let pos: FaderPos | null = null;
  let busyUntil = -Infinity;
  for (const e of events) {
    if (e.time < busyUntil + FADER_MIN_GAP_MS - 0.5)
      errors.push(tr('generate.lessThanMsAfterThePrevious', { id: e.id, min: FADER_MIN_GAP_MS }));
    if (e.kind === 'move') {
      if (e.to === pos) errors.push(tr('generate.moveToThePositionItIs', { id: e.id }));
      pos = e.to;
      busyUntil = e.time;
    } else {
      if (free) errors.push(tr('generate.spikeIn', { id: e.id, profile: params.profile }));
      if (e.returnTime === undefined || e.returnTime <= e.time || !e.returnTo)
        errors.push(tr('generate.spikeWithoutAValidReturn', { id: e.id }));
      if (e.returnTo !== pos) errors.push(tr('generate.theSpikeDoesNotReturnTo', { id: e.id }));
      if (e.to === e.returnTo)
        errors.push(tr('generate.spikeTowardsTheCurrentPosition', { id: e.id }));
      busyUntil = e.returnTime ?? e.time;
    }
    if (free && scratchSegments.some((s) => e.time >= s.start && e.time <= s.end))
      errors.push(
        tr('generate.crossfaderEventInsideAScratch', { id: e.id, profile: params.profile }),
      );
  }
  return errors.slice(0, 20);
}
