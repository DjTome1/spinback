import { describe, expect, it } from 'vitest';
import { ANALYSIS_VERSION, noveltyAt, type AudioAnalysis } from '../../src/core/audio/analysis';
import { convertBeatmap } from '../../src/core/convert/convert';
import { paramsFor, PROFILES } from '../../src/core/convert/params';
import { FADER_MIN_GAP_MS, generateFader, validateFader } from '../../src/core/generate/faderGen';
import { generateChart } from '../../src/core/generate/generate';
import type { OsuNote } from '../../src/core/osu/types';
import { createRng } from '../../src/core/util/rng';
import { fakeMd5, makeMap, randomMap } from '../convert/helpers';

/** 4K at 120 BPM (bar 2 s), quarter notes for `bars` measures. 4-note chords on the
 *  off-beats (beats 2 and 4): every 2 measures, and every 2 beats inside the kiai. */
function steadyMap(bars: number, kiai?: { from: number; to: number }) {
  const notes: OsuNote[] = [];
  for (let i = 0; i < bars * 4; i++) {
    const time = 1000 + i * 500;
    const inKiai = kiai && time >= kiai.from && time < kiai.to;
    const chord = inKiai ? i % 2 === 1 : i % 8 === 1;
    if (chord) for (let c = 0; c < 4; c++) notes.push({ time, column: c });
    else notes.push({ time, column: i % 4 });
  }
  const map = makeMap(notes, 4, 120, 1000);
  if (kiai)
    map.timingPoints.push(
      { time: kiai.from, beatLength: -100, meter: 4, uninherited: false, kiai: true },
      { time: kiai.to, beatLength: -100, meter: 4, uninherited: false, kiai: false },
    );
  return map;
}

describe('fader generation', () => {
  it('produces valid events on random maps, for every profile', () => {
    let events = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const map = randomMap(seed);
      for (const profile of PROFILES) {
        const conv = convertBeatmap(map, { osuMd5: fakeMd5(seed), profile });
        const gen = generateChart(map, conv);
        const where = `seed ${seed} ${profile}`;
        expect(validateFader(gen.fader, conv.params, gen.scratchSegments), where).toEqual([]);
        if (profile === 'easy' || profile === 'medium')
          expect(
            gen.fader.some((f) => f.kind === 'spike'),
            where,
          ).toBe(false);
        events += gen.fader.length;
      }
    }
    expect(events).toBeGreaterThan(200);
  });

  it('is deterministic and does not change notes or scratches', () => {
    const map = randomMap(9);
    const conv = convertBeatmap(map, { osuMd5: fakeMd5(9), profile: 'expert' });
    const a = generateChart(map, conv);
    expect(generateChart(map, conv)).toEqual(a);
    expect(a.fader.length).toBeGreaterThan(0);
  });

  it('puts moves on phrase boundaries, more of them on harder profiles', () => {
    const map = steadyMap(96);
    const count = (p: (typeof PROFILES)[number]) =>
      generateFader({
        map,
        params: paramsFor(p),
        scratchSegments: [],
        rng: createRng(1),
      }).events.filter((e) => e.kind === 'move');
    const easy = count('easy');
    const medium = count('medium');
    const expert = count('expert');
    expect(easy.length).toBeGreaterThan(2);
    expect(medium.length).toBeGreaterThan(easy.length);
    expect(expert.length).toBeGreaterThan(medium.length);
    // Easy/medium: 8-measure phrases; none in the first 2 measures.
    for (const e of [...easy, ...medium]) expect(((e.time - 1000) / 2000) % 8).toBe(0);
    for (const e of expert) expect(e.time).toBeGreaterThanOrEqual(1000 + 2 * 2000);
  });

  it('never repeats the position and avoids long ping-pong', () => {
    const map = steadyMap(200);
    const ev = generateFader({
      map,
      params: paramsFor('expert'),
      scratchSegments: [],
      rng: createRng(4),
    }).events.filter((e) => e.kind === 'move');
    const seq = ev.map((e) => e.to).join('');
    for (let i = 1; i < seq.length; i++) expect(seq[i]).not.toBe(seq[i - 1]);
    expect(seq).not.toMatch(/(LR){4}|(RL){4}|(LC){4}|(CR){4}|(LRC){3}|(LCR){3}/);
  });

  it('puts spikes on big chords, mostly in kiai, and only in hard/expert', () => {
    const map = steadyMap(64, { from: 1000 + 32 * 2000, to: 1000 + 48 * 2000 });
    const run = (p: 'medium' | 'hard' | 'expert') =>
      generateFader({ map, params: paramsFor(p), scratchSegments: [], rng: createRng(2) }).events;
    expect(run('medium').some((e) => e.kind === 'spike')).toBe(false);
    const spikes = run('expert').filter((e) => e.kind === 'spike');
    const inKiai = spikes.filter((s) => s.time >= 65000 && s.time < 97000);
    // Spikes per measure: kiai (16 measures) much denser than the rest (48).
    expect(inKiai.length / 16).toBeGreaterThan((2 * (spikes.length - inKiai.length)) / 48);
    expect(spikes.length - inKiai.length).toBeGreaterThan(0);
    const chords = new Set(
      map.notes
        .filter((n, _, all) => all.filter((m) => m.time === n.time).length === 4)
        .map((n) => n.time),
    );
    for (const s of spikes) {
      expect(chords.has(s.time)).toBe(true);
      expect(s.returnTime! - s.time).toBe(125); // 1/4 beat at 120 BPM
      expect(s.to).not.toBe(s.returnTo);
    }
    expect(run('hard').filter((e) => e.kind === 'spike').length).toBeLessThan(spikes.length);
    expect(validateFader(run('expert'), paramsFor('expert'), [])).toEqual([]);
  });

  it('keeps easy/medium fader events out of scratch segments', () => {
    const map = steadyMap(64);
    const segs = [
      { id: 's0', start: 16900, end: 17200, sample: { source: 'builtin', name: 'ahh' } },
    ];
    for (const p of ['easy', 'medium'] as const) {
      const ev = generateFader({
        map,
        params: paramsFor(p),
        scratchSegments: segs as never,
        rng: createRng(3),
      }).events;
      for (const e of ev)
        expect(e.time < 16900 - FADER_MIN_GAP_MS || e.time > 17200 + FADER_MIN_GAP_MS).toBe(true);
    }
  });

  it('survives SV-gimmick timing (beat lengths of 1e-100 and 1e100 ms)', () => {
    const map = steadyMap(40);
    map.timingPoints.push(
      { time: 30000, beatLength: 1e-100, meter: 4, uninherited: true, kiai: false },
      { time: 30001, beatLength: 1e100, meter: 4, uninherited: true, kiai: false },
      { time: 30500, beatLength: 500, meter: 4, uninherited: true, kiai: false },
    );
    map.timingPoints.sort((a, b) => a.time - b.time);
    const t0 = performance.now();
    for (const profile of PROFILES) {
      const conv = convertBeatmap(map, { osuMd5: fakeMd5(1), profile });
      const gen = generateChart(map, conv);
      expect(validateFader(gen.fader, conv.params, gen.scratchSegments)).toEqual([]);
    }
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  it('uses novelty peaks from the audio analysis', () => {
    // Quiet for 40 s, then loud: a strong change at 41 s (measure 20).
    const blockMs = 46.4;
    const n = Math.ceil(200_000 / blockMs);
    const level = (i: number) => (i * blockMs < 41_000 ? -60 : -10);
    const energy = {
      low: Array.from({ length: n }, (_, i) => level(i)),
      mid: Array.from({ length: n }, (_, i) => level(i)),
      high: Array.from({ length: n }, (_, i) => level(i) - 5),
    };
    const analysis: AudioAnalysis = {
      version: ANALYSIS_VERSION,
      durationMs: 200_000,
      frameMs: 11.6,
      rms: [],
      onsets: { low: [], mid: [], high: [] },
      energy,
      blockMs,
    };
    expect(noveltyAt(analysis, 41_000, 4000)).toBeGreaterThan(80);
    expect(noveltyAt(analysis, 20_000, 4000)).toBeLessThan(1);
    const info = generateFader({
      map: steadyMap(96),
      params: paramsFor('easy'),
      scratchSegments: [],
      rng: createRng(1),
      analysis,
    }).info;
    const at41 = info.find((i) => i.time === 41_000);
    expect(at41?.reasons.join(' ')).toMatch(/cambio di energia/);
  });
});
