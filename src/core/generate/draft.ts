/**
 * Draft of a map made from scratch (M16): notes placed where the song has its attacks, as if
 * they were an original map. The usual pipeline then turns them into a chart (lanes, scratches,
 * crossfader, euphoria), and "regenerate around the locks" works the same way.
 *
 * Attacks are snapped to the grid and, two bars at a time, the strongest are kept: how many
 * depends on the profile and on how loud that part is. Lanes follow a pattern per phrase, so
 * the same rhythm is played the same way for a while. Pure and deterministic.
 */
import { BANDS, type AudioAnalysis, type Band } from '../audio/analysis';
import { ONSET_DELAY_MS } from '../audio/tempo';
import type { SpinbackChart, TimingEntry } from '../chart/types';
import { buildChart, convertBeatmap, type ChartSource } from '../convert/convert';
import { paramsFor, type Profile } from '../convert/params';
import { MAX_PLAYABLE_NOTES } from '../library/mapStats';
import type { OsuBeatmap, OsuNote } from '../osu/types';
import { createRng, seedFromMd5, type Rng } from '../util/rng';
import { generateEffects, generateEuphoria } from './extrasGen';
import { SANE_BEAT_MS } from './faderGen';

interface DraftRule {
  /** Notes per second where the song is at its usual loudness. */
  nps: number;
  /** Finest grid (parts of a beat). */
  divisor: 2 | 4;
  /** Share of the strong downbeats played with two notes. */
  chords: number;
}

const RULES: Readonly<Record<Profile, DraftRule>> = {
  easy: { nps: 1.3, divisor: 2, chords: 0 },
  medium: { nps: 2.3, divisor: 2, chords: 0.25 },
  hard: { nps: 3.6, divisor: 4, chords: 0.5 },
  expert: { nps: 5.2, divisor: 4, chords: 0.7 },
};
const BAND_WEIGHT: Record<Band, number> = { low: 1, mid: 1, high: 0.5 };
/** An attack farther than this from a line of the grid is not played. */
const SNAP_MS = 38;
const WINDOW_BARS = 2;
/** The same lanes for the same rhythm during this many bars. */
const PHRASE_BARS = 4;
/** Below this share of the usual loudness a part is silent. */
const SILENCE = 0.08;
/** Room for the scratches, which replace notes with more strokes. */
const MAX_NOTES = Math.round(MAX_PLAYABLE_NOTES * 0.75);
/** A note with nothing after it for this many beats, while the song goes on, becomes a hold. */
const HOLD_GAP_BEATS = 3;

interface Slot {
  /** Index on the finest grid, from the first downbeat. */
  k: number;
  time: number;
  score: number;
}

/** Mean loudness between two times. */
function loudness(a: AudioAnalysis, from: number, to: number): number {
  const i0 = Math.max(0, Math.floor(from / a.frameMs));
  const i1 = Math.min(a.rms.length, Math.ceil(to / a.frameMs));
  let sum = 0;
  for (let i = i0; i < i1; i++) sum += a.rms[i]!;
  return i1 > i0 ? sum / (i1 - i0) : 0;
}

/** Lanes of one phrase: one per line of the bar, never three equal in a row. */
function pattern(rng: Rng, size: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < size; i++) {
    let lane = Math.floor(rng() * 3);
    if (lane === out[i - 1] && (lane === out[i - 2] || rng() < 0.6)) lane = (lane + 1) % 3;
    out.push(lane);
  }
  return out;
}

export function draftNotes(
  map: OsuBeatmap,
  a: AudioAnalysis,
  profile: Profile,
  seedHex: string,
): OsuNote[] {
  const red = map.timingPoints.find((t) => t.uninherited);
  if (!red || red.beatLength < SANE_BEAT_MS.min || red.beatLength > SANE_BEAT_MS.max) return [];
  const rule = RULES[profile];
  const beat = red.beatLength;
  const step = beat / rule.divisor;
  const bar = rule.divisor * 4;
  const rng = createRng(seedFromMd5(seedHex));

  const slots = new Map<number, Slot>();
  for (const band of BANDS)
    for (const o of a.onsets[band]) {
      const t = o.t - ONSET_DELAY_MS;
      const k = Math.round((t - red.time) / step);
      const time = red.time + k * step;
      if (time < 0 || Math.abs(t - time) > SNAP_MS) continue;
      const inBeat = ((k % rule.divisor) + rule.divisor) % rule.divisor;
      const metric =
        inBeat === 0 ? (k % bar === 0 ? 1.5 : 1.3) : inBeat * 2 === rule.divisor ? 1 : 0.7;
      const s = slots.get(k) ?? { k, time, score: 0 };
      s.score += Math.sqrt(o.s) * BAND_WEIGHT[band] * metric;
      slots.set(k, s);
    }

  // The strongest attacks of every window; louder parts get more.
  const usual = loudness(a, 0, a.durationMs);
  if (usual <= 0) return [];
  const windows = new Map<number, Slot[]>();
  for (const s of slots.values()) {
    const w = Math.floor(s.k / (bar * WINDOW_BARS));
    const list = windows.get(w);
    if (list) list.push(s);
    else windows.set(w, [s]);
  }
  const windowMs = beat * 4 * WINDOW_BARS;
  const plan = [...windows.entries()].map(([w, list]) => {
    const from = red.time + w * windowMs;
    const level = loudness(a, Math.max(0, from), from + windowMs) / usual;
    return {
      list: list.sort((x, y) => y.score - x.score || x.k - y.k),
      wanted:
        level < SILENCE ? 0 : (rule.nps * windowMs * Math.min(1.25, Math.max(0.35, level))) / 1000,
    };
  });
  const total = plan.reduce((n, p) => n + Math.min(p.wanted, p.list.length), 0);
  const fit = Math.min(1, MAX_NOTES / Math.max(1, total));
  const kept = plan
    .flatMap((p) => p.list.slice(0, Math.round(p.wanted * fit)))
    .sort((x, y) => x.k - y.k);

  const notes: OsuNote[] = [];
  let phrase = NaN;
  let lanes: number[] = [];
  const strong = [...kept].map((s) => s.score).sort((x, y) => x - y)[
    Math.floor(kept.length * 0.7)
  ]!;
  kept.forEach((s, i) => {
    const p = Math.floor(s.k / (bar * PHRASE_BARS));
    if (p !== phrase) {
      phrase = p;
      lanes = pattern(rng, bar);
    }
    const at = ((s.k % bar) + bar) % bar;
    const lane = lanes[at]!;
    const note: OsuNote = { time: s.time, column: lane };
    const next = kept[i + 1]?.time ?? a.durationMs;
    if (
      next - s.time >= HOLD_GAP_BEATS * beat &&
      loudness(a, s.time + beat, next - beat / 2) > 0.5 * loudness(a, s.time, s.time + beat)
    )
      note.endTime = Math.min(s.time + 4 * beat, next - beat / 2);
    notes.push(note);
    const chord = rng() < rule.chords;
    if (chord && at === 0 && s.score >= strong && note.endTime === undefined)
      notes.push({ time: s.time, column: (lane + 1 + Math.floor(rng() * 2)) % 3 });
  });
  return notes.sort((x, y) => x.time - y.time || x.column - y.column);
}

/** The map as the generators want it: with the draft in place of the original notes. */
export const draftMap = (
  map: OsuBeatmap,
  a: AudioAnalysis | null,
  profile: Profile,
  seedHex: string,
): OsuBeatmap => ({ ...map, notes: a ? draftNotes(map, a, profile, seedHex) : [] });

/** The same map with the tempo of a chart (the editor can correct it). */
export const withTiming = (map: OsuBeatmap, timing: readonly TimingEntry[]): OsuBeatmap => ({
  ...map,
  timingPoints: timing.map((t) => ({ ...t, uninherited: true })),
});

/** A chart with nothing in it, to write by hand from the first note. */
export function emptyChart(map: OsuBeatmap, source: ChartSource, profile: Profile): SpinbackChart {
  const bare = { ...map, notes: [] };
  return buildChart(bare, convertBeatmap(bare, { osuMd5: source.osuMd5, profile }), source);
}

/** Euphoria phrases and knob zones follow the notes, which change at every edit. */
export function refreshExtras(map: OsuBeatmap, chart: SpinbackChart): SpinbackChart {
  const input = {
    map,
    notes: chart.notes,
    scratches: chart.scratches,
    scratchSegments: chart.scratchSegments,
    params: paramsFor(chart.meta.profile, chart.generator.params),
  };
  return { ...chart, euphoria: generateEuphoria(input), effects: generateEffects(input) };
}
