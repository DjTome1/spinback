import { beforeAll, describe, expect, it } from 'vitest';
import { ANALYSIS_RATE, analyzeAudio, type AudioAnalysis } from '../../src/core/audio/analysis';
import { synthBeatLoop } from '../../src/core/audio/beatLoop';
import { estimateTempo, findBeats } from '../../src/core/audio/tempo';
import { chartWarnings, parseChart, serializeChart } from '../../src/core/chart/io';
import { PROFILES } from '../../src/core/convert/params';
import { addNote, retimeChart } from '../../src/core/editor/ops';
import { draftMap, emptyChart, refreshExtras, withTiming } from '../../src/core/generate/draft';
import { createChart, regenerateChart } from '../../src/core/generate/regenerate';
import {
  chartElements,
  createdStats,
  isPlayable,
  MAX_PLAYABLE_NOTES,
  resolvePlayableProfile,
} from '../../src/core/library/mapStats';
import {
  createdInfo,
  createdOsu,
  namesFromFile,
  type CreatedInfo,
} from '../../src/core/osu/created';
import { parseOsu } from '../../src/core/osu/parser';
import { BeatGrid } from '../../src/core/util/beatGrid';

const ID = '0123456789abcdef0123456789abcdef';
const BPM = 128;
const LEAD_MS = 730;
const source = { osuPath: 'map.osu', osuMd5: ID, audioPath: 'audio.mp3', audioMd5: ID };

const info = (patch: Partial<CreatedInfo> = {}): CreatedInfo => ({
  id: ID,
  title: 'Song',
  artist: 'Band',
  creator: 'me',
  audioFile: 'audio.mp3',
  bpm: BPM,
  offsetMs: LEAD_MS,
  ...patch,
});
const mapOf = (patch: Partial<CreatedInfo> = {}) => parseOsu(createdOsu(info(patch)));

/** A club beat that starts after a silence. */
let analysis: AudioAnalysis;
beforeAll(() => {
  const loop = synthBeatLoop(ANALYSIS_RATE, { bpm: BPM, bars: 40 });
  const lead = Math.round((LEAD_MS / 1000) * ANALYSIS_RATE);
  const mono = new Float32Array(lead + loop.length);
  mono.set(loop, lead);
  analysis = analyzeAudio(mono);
});

describe('tempo of a song', () => {
  /** How much before the sound a beat is written (modulo the grid), as in osu! maps. */
  const lead = (t: number, grid: number) => (((LEAD_MS - t) % grid) + grid) % grid;
  // 22 ms in real music; these synthetic attacks are sharper and are found ~15 ms earlier.
  const LEAD = { min: 15, max: 45 };

  it('finds BPM and beats', () => {
    const beat = 60000 / BPM;
    const kicks = synthBeatLoop(ANALYSIS_RATE, { bpm: BPM, bars: 40, sparse: true });
    const silence = Math.round((LEAD_MS / 1000) * ANALYSIS_RATE);
    const mono = new Float32Array(silence + kicks.length);
    mono.set(kicks, silence);
    const t = estimateTempo(analyzeAudio(mono));
    expect(t.bpm).toBe(BPM);
    expect(lead(t.offsetMs, beat)).toBeGreaterThan(LEAD.min);
    expect(lead(t.offsetMs, beat)).toBeLessThan(LEAD.max);
    expect(t.offsetMs).toBeGreaterThanOrEqual(0);
    expect(t.offsetMs).toBeLessThan(4 * beat);
    expect(t.confidence).toBeGreaterThan(0.6);
  });

  it('with a loud off-beat bass it can be half a beat away, never elsewhere', () => {
    const t = estimateTempo(analysis);
    expect(t.bpm).toBe(BPM);
    expect(lead(t.offsetMs, 30000 / BPM)).toBeGreaterThan(LEAD.min);
    expect(lead(t.offsetMs, 30000 / BPM)).toBeLessThan(LEAD.max);
  });

  it('keeps the beats when only the octave changes', () => {
    const a = findBeats(analysis, BPM).offsetMs;
    const b = findBeats(analysis, BPM * 2).offsetMs;
    const half = 30000 / BPM;
    const off = (((a - b) % half) + half) % half;
    expect(Math.min(off, half - off)).toBeLessThan(5);
  });

  it('gives up quietly on silence', () => {
    const silent = analyzeAudio(new Float32Array(ANALYSIS_RATE * 5));
    expect(estimateTempo(silent)).toEqual({ bpm: 120, offsetMs: 0, confidence: 0 });
    expect(draftMap(mapOf(), silent, 'hard', ID).notes).toEqual([]);
  });
});

describe('created map file', () => {
  it('comes back as it was written', () => {
    const full = info({
      title: 'Perché  no?\n[HitObjects]',
      artist: 'Ünïcode — バンド',
      bpm: 173.6,
      offsetMs: -12,
      cover: 'cover.jpg',
      video: { file: 'video.mp4', start: -350 },
    });
    const map = parseOsu(createdOsu(full));
    expect(createdInfo(map)).toEqual({ ...full, title: 'Perché no? [HitObjects]' });
    expect(map.metadata.title).toBe('Perche no? [HitObjects]');
    expect(map.notes).toEqual([]);
    expect(map.difficulty.keyCount).toBe(3);
  });

  it('osu! maps are not mistaken for created ones', () => {
    const text = createdOsu(info());
    expect(createdInfo(parseOsu(text.replace(/SpinbackId:.*/, '')))).toBeNull();
    expect(createdInfo(parseOsu(text.replace(/SpinbackId:.*/, 'SpinbackId:../x')))).toBeNull();
  });

  it('reads artist and title from the file name', () => {
    const names = (f: string) => {
      const { artist, title } = namesFromFile(f);
      return [artist, title];
    };
    expect(names('C:\\Music\\Daft Punk - One More Time (Official Video).mp3')).toEqual([
      'Daft Punk',
      'One More Time',
    ]);
    expect(names('/m/03. A_Song.ogg')).toEqual(['', 'A Song']);
    expect(names('99 Luftballons.mp3')).toEqual(['', '99 Luftballons']);
    expect(names('AC-DC - T.N.T. - Live.flac')).toEqual(['AC-DC', 'T.N.T. - Live']);
  });
});

describe('draft from the audio', () => {
  it('is a playable chart that follows the rules, for every profile', () => {
    const counts: number[] = [];
    for (const profile of PROFILES) {
      const map = draftMap(mapOf(), analysis, profile, ID);
      const { chart } = createChart(map, source, { osuMd5: ID, profile }, analysis);
      expect(chartWarnings(chart)).toEqual([]);
      const n = chartElements(chart);
      expect(isPlayable(n)).toBe(true);
      const grid = new BeatGrid(map.timingPoints);
      for (const note of chart.notes) expect(grid.isOnGrid(note.time, 4)).toBe(true);
      counts.push(n);
    }
    expect([...counts].sort((a, b) => a - b)).toEqual(counts);
  });

  it('stays under the limit in a long and busy song', () => {
    const loop = synthBeatLoop(ANALYSIS_RATE, { bpm: 200, bars: 400 });
    const map = draftMap(mapOf({ bpm: 200, offsetMs: 0 }), analyzeAudio(loop), 'expert', ID);
    const { chart } = createChart(map, source, { osuMd5: ID, profile: 'expert' });
    expect(chartElements(chart)).toBeLessThanOrEqual(MAX_PLAYABLE_NOTES);
    // ~3 s here, several times that on a busy PC or a CI machine.
  }, 30_000);

  it('regenerating keeps what was written by hand', () => {
    const map = draftMap(mapOf(), analysis, 'medium', ID);
    const { chart } = createChart(map, source, { osuMd5: ID, profile: 'medium' }, analysis);
    const mine = addNote(emptyChart(map, source, 'medium'), { time: LEAD_MS + 60, lane: 2 }).chart;
    expect(mine.notes).toHaveLength(1);
    const filled = regenerateChart({ map, chart: mine, osuMd5: ID, profile: 'medium', analysis });
    expect(filled.chart.notes.filter((n) => n.locked)).toMatchObject([
      { time: LEAD_MS + 60, lane: 2 },
    ]);
    expect(filled.chart.notes.length).toBeGreaterThan(chart.notes.length * 0.8);
  });

  it('euphoria phrases follow the notes added later', () => {
    const map = mapOf();
    let chart = emptyChart(map, source, 'easy');
    expect(refreshExtras(map, chart).euphoria).toEqual([]);
    const beat = 60000 / BPM;
    for (let i = 0; i < 200; i++)
      chart = addNote(chart, { time: LEAD_MS + i * beat, lane: 1 }).chart;
    expect(refreshExtras(map, chart).euphoria.length).toBeGreaterThan(0);
  });
});

describe('correcting the tempo', () => {
  const beat = 60000 / BPM;
  const at = (beats: number) => LEAD_MS + beats * beat;
  const chart = () => {
    let c = emptyChart(mapOf(), source, 'hard');
    c = addNote(c, { time: at(4), lane: 0, endTime: at(6) }).chart;
    return addNote(c, { time: at(64.5), lane: 2 }).chart;
  };
  const times = (c: ReturnType<typeof chart>) =>
    c.notes.flatMap((n) => [n.time, ...(n.endTime !== undefined ? [n.endTime] : [])]);

  it('carries the notes with a small correction', () => {
    const c = retimeChart(chart(), { bpm: 128.5, offsetMs: LEAD_MS + 20 });
    const grid = new BeatGrid(withTiming(mapOf(), c.timing).timingPoints);
    for (const t of times(c)) expect(Math.abs(grid.snap(t, 2) - t)).toBeLessThan(0.05);
    expect(c.notes[0]!.time).toBeCloseTo(LEAD_MS + 20 + (4 * 60000) / 128.5, 1);
  });

  it('leaves them in place for half or double time and for whole beats', () => {
    const before = times(chart());
    for (const t of [
      { bpm: BPM * 2, offsetMs: LEAD_MS },
      { bpm: BPM / 2, offsetMs: LEAD_MS },
      { bpm: BPM, offsetMs: LEAD_MS + beat },
      { bpm: BPM, offsetMs: LEAD_MS + beat / 2 },
    ])
      times(retimeChart(chart(), t)).forEach((x, i) => expect(x).toBeCloseTo(before[i]!, 1));
  });

  it('is the same chart when nothing changes', () => {
    const c = parseChart(serializeChart(chart()));
    expect(retimeChart(c, createdInfo(mapOf())!)).toBe(c);
  });
});

describe('stats of a created map', () => {
  const chart = (profile: (typeof PROFILES)[number]) =>
    createChart(draftMap(mapOf(), analysis, profile, ID), source, { osuMd5: ID, profile }, analysis)
      .chart;

  it('come from its charts', () => {
    const s = createdStats([chart('hard'), chart('easy')]);
    expect(s.created).toMatchObject({ category: 'hard', profiles: ['easy', 'hard'] });
    expect(s.notes).toMatchObject({ medium: 0, expert: 0 });
    expect(s.notes.hard).toBeGreaterThan(s.notes.easy);
    expect(s.stars).toBeGreaterThan(0);
    expect(s.created!.lengthMs).toBeGreaterThan(60_000);
    expect(['easy', 'hard']).toContain(resolvePlayableProfile('auto', s));
    expect(resolvePlayableProfile('medium', s)).toBeNull();
  });

  it('a map without charts, or with an empty one, is not playable', () => {
    expect(resolvePlayableProfile('auto', createdStats([]))).toBeNull();
    const s = createdStats([emptyChart(mapOf(), source, 'medium')]);
    expect(s.created).toEqual({ category: 'medium', lengthMs: 0, profiles: ['medium'] });
    expect(resolvePlayableProfile('auto', s)).toBeNull();
  });
});
