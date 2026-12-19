import { describe, expect, it } from 'vitest';
import { ANALYSIS_VERSION, type AudioAnalysis } from '../../src/core/audio/analysis';
import { buildChart, convertBeatmap } from '../../src/core/convert/convert';
import { paramsFor, PROFILES } from '../../src/core/convert/params';
import { validateChart } from '../../src/core/convert/validate';
import { generateChart } from '../../src/core/generate/generate';
import { beatTimes, validateScratches } from '../../src/core/generate/scratchGen';
import type { OsuNote } from '../../src/core/osu/types';
import { BeatGrid } from '../../src/core/util/beatGrid';
import { fakeMd5, makeMap, randomMap } from '../convert/helpers';

/** 7K, 120 BPM (beat 500 ms, bar 2 s): quarter notes jumping across far columns, plus a
 *  2-beat 1/4 trill on columns 2-3 starting at `trillAt`. */
function mapWithTrill(trillAt: number, bars = 32) {
  const notes: OsuNote[] = [];
  const far = [0, 6, 1, 5, 3];
  for (let i = 0; i < bars * 4; i++) {
    const time = 1000 + i * 500;
    if (time >= trillAt && time < trillAt + 1000) continue;
    notes.push({ time, column: far[i % far.length]! });
  }
  for (let i = 0; i < 8; i++) notes.push({ time: trillAt + i * 125, column: 2 + (i % 2) });
  return makeMap(notes, 7, 120, 1000);
}

function analysisWith(mid: { t: number; s: number }[], high: number[] = []): AudioAnalysis {
  return {
    version: ANALYSIS_VERSION,
    durationMs: 80_000,
    frameMs: 11.6,
    rms: [],
    energy: { low: [], mid: [], high: [] },
    blockMs: 46.4,
    onsets: {
      low: [],
      mid: [...mid].sort((a, b) => a.t - b.t),
      high: high.map((t) => ({ t, s: 1 })),
    },
  };
}

describe('scratch generation', () => {
  it('produces valid charts on random maps, for every profile', () => {
    let segments = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const map = randomMap(seed);
      for (const profile of PROFILES) {
        const conv = convertBeatmap(map, { osuMd5: fakeMd5(seed), profile });
        const gen = generateChart(map, conv);
        const where = `seed ${seed} ${profile}`;
        expect(
          validateScratches(
            gen.notes,
            gen.scratches,
            gen.scratchSegments,
            conv.params.scratchMinIntervalMs,
          ),
          where,
        ).toEqual([]);
        expect(validateChart({ notes: gen.notes, params: conv.params }), where).toEqual([]);
        expect(gen.notes.length + gen.scratchReplaced, where).toBe(conv.notes.length);
        // At least 2 bars between segments.
        const bar = map.timingPoints[0]!.beatLength * 4;
        for (let i = 1; i < gen.scratchSegments.length; i++)
          expect(
            gen.scratchSegments[i]!.start - gen.scratchSegments[i - 1]!.end,
            where,
          ).toBeGreaterThanOrEqual(2 * bar - 5);
        if (profile === 'easy' || profile === 'medium')
          for (const s of gen.scratches) expect(s.dir, where).toBe('any');
        segments += gen.scratchSegments.length;
      }
    }
    expect(segments).toBeGreaterThan(100);
  });

  it('is deterministic', () => {
    const map = randomMap(12);
    const conv = convertBeatmap(map, { osuMd5: fakeMd5(12), profile: 'hard' });
    expect(generateChart(map, conv)).toEqual(generateChart(map, conv));
  });

  it('covers about the target share of a dense song', () => {
    // 1/4 stream on two adjacent columns for 64 bars: candidates everywhere.
    const notes: OsuNote[] = [];
    for (let i = 0; i < 64 * 16; i++) notes.push({ time: 1000 + i * 125, column: i % 2 });
    const map = makeMap(notes, 4, 120, 1000);
    for (const profile of ['hard', 'expert'] as const) {
      const conv = convertBeatmap(map, { osuMd5: fakeMd5(3), profile });
      const gen = generateChart(map, conv);
      const target = paramsFor(profile).scratchCoverage;
      const span = notes[notes.length - 1]!.time - notes[0]!.time;
      expect(gen.scratchCoverage).toBeGreaterThanOrEqual(target);
      expect(gen.scratchCoverage).toBeLessThanOrEqual(target + 2000 / span);
    }
  });

  it('picks the trill and replaces its notes with alternating strokes', () => {
    const trillAt = 1000 + 20 * 2000; // bar 20
    const map = mapWithTrill(trillAt);
    const conv = convertBeatmap(map, { osuMd5: fakeMd5(5), profile: 'expert' });
    const gen = generateChart(map, conv);
    const seg = gen.scratchInfo.find((s) => s.start <= trillAt + 3 && s.end >= trillAt + 997);
    expect(seg).toBeDefined();
    expect(seg!.reasons.join(' ')).toMatch(/trillo/);
    expect(seg!.anchorWhy).toMatch(/senza analisi/);
    const strokes = gen.scratches.filter((s) => s.segmentId === seg!.id);
    expect(strokes.length).toBeGreaterThanOrEqual(6);
    expect(strokes.map((s) => s.dir).slice(0, 4)).toEqual(['up', 'down', 'up', 'down']);
    for (let i = 1; i < strokes.length; i++)
      expect(strokes[i]!.time - strokes[i - 1]!.time).toBeGreaterThanOrEqual(
        conv.params.scratchMinIntervalMs - 0.5,
      );
    expect(gen.notes.some((n) => n.time >= seg!.start && n.time < seg!.end - 3)).toBe(false);
  });

  it('anchors the sound on the strongest mid-band onset before the segment', () => {
    const trillAt = 1000 + 20 * 2000;
    const map = mapWithTrill(trillAt);
    const conv = convertBeatmap(map, { osuMd5: fakeMd5(5), profile: 'expert' });
    const analysis = analysisWith(
      [
        { t: trillAt - 3000, s: 0.5 },
        { t: trillAt - 1500, s: 0.9 },
        { t: trillAt - 6000, s: 1 }, // too early (more than 2 bars before)
      ],
      Array.from({ length: 8 }, (_, i) => trillAt + i * 125),
    );
    const gen = generateChart(map, conv, analysis);
    expect(gen.usedAnalysis).toBe(true);
    const seg = gen.scratchInfo.find((s) => s.start <= trillAt + 3 && s.end >= trillAt + 997)!;
    expect(seg.anchorMs).toBe(trillAt - 1510);
    expect(seg.lengthMs).toBe(500);
    expect(seg.reasons.join(' ')).toMatch(/transienti acuti sul 100%/);
    const segment = gen.scratchSegments.find((s) => s.id === seg.id)!;
    expect(segment.sample).toEqual({ source: 'song', anchorMs: trillAt - 1510, lengthMs: 500 });
  });

  it('puts scratches and segments in the chart file', () => {
    const map = mapWithTrill(1000 + 20 * 2000);
    const conv = convertBeatmap(map, { osuMd5: fakeMd5(5), profile: 'expert' });
    const gen = generateChart(map, conv);
    const src = { osuPath: 'x.osu', osuMd5: fakeMd5(5), audioPath: 'a.mp3', audioMd5: fakeMd5(6) };
    const chart = buildChart(map, conv, src, gen);
    expect(chart.notes).toBe(gen.notes);
    expect(chart.scratches).toBe(gen.scratches);
    expect(chart.scratchSegments).toBe(gen.scratchSegments);
  });

  it('lists beats across BPM changes', () => {
    const grid = new BeatGrid([
      { time: 0, beatLength: 500, meter: 4, uninherited: true },
      { time: 1250, beatLength: 400, meter: 4, uninherited: true },
    ]);
    expect(beatTimes(grid, 0, 2100)).toEqual([0, 500, 1000, 1250, 1650, 2050]);
  });
});
