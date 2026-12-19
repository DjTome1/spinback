import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OsuParseError, parseOsu } from '../../src/core/osu/parser';

const fixture = (name: string) => readFileSync(`tests/fixtures/osu/${name}`, 'utf8');

describe('parseOsu', () => {
  it('reads header sections of a 4K map', () => {
    const m = parseOsu(fixture('4k-basic.osu'));
    expect(m.formatVersion).toBe(14);
    expect(m.general).toEqual({
      audioFilename: 'audio.mp3',
      audioLeadIn: 0,
      previewTime: 3000,
      mode: 3,
    });
    expect(m.metadata).toMatchObject({
      title: 'Basic Song',
      titleUnicode: 'ベーシック',
      artist: 'Test Artist',
      creator: 'handmade',
      version: '4K Easy',
      beatmapId: 111,
      beatmapSetId: 222,
    });
    expect(m.difficulty).toEqual({ keyCount: 4, overallDifficulty: 8, hpDrainRate: 7 });
    expect(m.background).toBe('bg image.jpg');
    expect(m.warnings).toEqual([]);
  });

  it('maps x to columns, sorts notes and reads holds', () => {
    const m = parseOsu(fixture('4k-basic.osu'));
    expect(m.notes).toEqual([
      { time: 1000, column: 0 },
      { time: 1500, column: 1 },
      { time: 1500, column: 2 },
      { time: 2000, column: 3 },
      { time: 2500, column: 0, endTime: 3000 },
    ]);
  });

  it('separates red lines from inherited ones and reads kiai', () => {
    const m = parseOsu(fixture('4k-basic.osu'));
    expect(m.timingPoints).toEqual([
      { time: 1000, beatLength: 500, meter: 4, uninherited: true, kiai: false },
      { time: 3000, beatLength: -100, meter: 4, uninherited: false, kiai: true },
      { time: 5000, beatLength: -100, meter: 4, uninherited: false, kiai: false },
    ]);
  });

  it('handles 7K columns, chords and holds', () => {
    const m = parseOsu(fixture('7k-holds.osu'));
    expect(m.difficulty.keyCount).toBe(7);
    expect(m.notes.map((n) => n.column)).toEqual([0, 1, 2, 3, 4, 5, 6, 0, 6]);
    expect(m.notes[3]).toEqual({ time: 400, column: 3, endTime: 1200 });
    // A hold whose end equals its start is a plain note.
    expect(m.notes.find((n) => n.time === 800 && n.column === 5)).toEqual({
      time: 800,
      column: 5,
    });
    expect(m.metadata.beatmapSetId).toBe(-1);
    expect(m.metadata.titleUnicode).toBe('Seven'); // falls back to Title
  });

  it('applies the +24 ms legacy offset to v4 files', () => {
    const m = parseOsu(fixture('v4-old.osu'));
    expect(m.formatVersion).toBe(4);
    expect(m.timingPoints[0]).toMatchObject({ time: 124, beatLength: 500, uninherited: true });
    expect(m.notes).toEqual([
      { time: 124, column: 0 },
      { time: 624, column: 3, endTime: 1124 },
    ]);
    expect(m.general.previewTime).toBe(1024);
  });

  it('skips malformed lines with warnings instead of failing', () => {
    const m = parseOsu(fixture('malformed.osu'));
    expect(m.timingPoints).toHaveLength(1);
    expect(m.notes).toEqual([
      { time: 0, column: 0 },
      { time: 500, column: 1 }, // hold with a broken end time → single note
      { time: 1000, column: 3 }, // x out of range → clamped to the last column
    ]);
    expect(m.warnings.length).toBe(5);
    expect(m.warnings.every((w) => w.startsWith('line '))).toBe(true);
  });

  it('accepts a BOM and CRLF line endings', () => {
    const crlf = '﻿' + fixture('4k-basic.osu').replace(/\n/g, '\r\n');
    expect(parseOsu(crlf).notes).toHaveLength(5);
  });

  it('rejects files without the header', () => {
    expect(() => parseOsu('[General]\nMode: 3')).toThrow(OsuParseError);
    expect(() => parseOsu('')).toThrow(OsuParseError);
  });
});
