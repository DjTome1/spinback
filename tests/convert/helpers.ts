import type { OsuBeatmap, OsuNote } from '../../src/core/osu/types';
import { createRng } from '../../src/core/util/rng';

export function makeMap(notes: OsuNote[], keyCount: number, bpm = 120, offset = 0): OsuBeatmap {
  return {
    formatVersion: 14,
    general: { audioFilename: 'a.mp3', audioLeadIn: 0, previewTime: -1, mode: 3 },
    metadata: {
      title: 'T',
      titleUnicode: '',
      artist: 'A',
      artistUnicode: '',
      creator: 'C',
      version: 'D',
      beatmapId: 1,
      beatmapSetId: 1,
    },
    difficulty: { keyCount, overallDifficulty: 8, hpDrainRate: 8 },
    timingPoints: [
      { time: offset, beatLength: 60000 / bpm, meter: 4, uninherited: true, kiai: false },
    ],
    notes: [...notes].sort((a, b) => a.time - b.time || a.column - b.column),
    warnings: [],
  };
}

/** Random but plausible map: notes on a 1/4 (sometimes 1/3) grid, chords, holds, jitter. */
export function randomMap(seed: number): OsuBeatmap {
  const rng = createRng(seed);
  const keyCount = 1 + Math.floor(rng() * 10);
  const bpm = 80 + Math.floor(rng() * 160);
  const beat = 60000 / bpm;
  const notes: OsuNote[] = [];
  const busy = new Array<number>(keyCount).fill(-1);
  const density = 0.2 + rng() * 0.8;
  const holdRate = rng() * 0.5;
  const steps = 200 + Math.floor(rng() * 400);
  for (let s = 0; s < steps; s++) {
    const div = rng() < 0.15 ? 3 : 4;
    const time = Math.round(1000 + (s * beat) / div + (rng() < 0.05 ? rng() * 3 : 0));
    if (rng() > density) continue;
    const chord = 1 + Math.floor(rng() * Math.min(keyCount, 4));
    for (let c = 0; c < chord; c++) {
      const column = Math.floor(rng() * keyCount);
      if (busy[column]! >= time) continue;
      const hold = rng() < holdRate;
      const endTime = hold ? time + Math.round(beat * (0.25 + rng() * 4)) : undefined;
      busy[column] = endTime ?? time;
      notes.push(endTime !== undefined ? { time, column, endTime } : { time, column });
    }
  }
  return makeMap(notes, keyCount, bpm, 1000);
}

/** Fake but stable MD5-like string. */
export const fakeMd5 = (n: number) => n.toString(16).padStart(8, '0') + '0'.repeat(24);
