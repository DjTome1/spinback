/**
 * Parser for osu! stable `.osu` files (format v14, backwards compatible).
 * Pure TypeScript: used by the app, the CLI and the tests.
 * Malformed lines are skipped with a warning; only a missing/invalid header is fatal.
 */
import type {
  OsuBeatmap,
  OsuDifficulty,
  OsuGeneral,
  OsuMetadata,
  OsuNote,
  OsuTimingPoint,
} from './types';

/** osu! shifts every time by +24 ms in files of format v4 and older. */
export const LEGACY_OFFSET_MS = 24;
export const LEGACY_OFFSET_MAX_VERSION = 4;

/** HitObject type bit for mania long notes. */
const TYPE_HOLD = 128;
/** Timing point effects bit for kiai. */
const EFFECT_KIAI = 1;
/** Max warnings kept (a broken file could otherwise produce thousands). */
const MAX_WARNINGS = 50;

export class OsuParseError extends Error {}

/** Id of a map made in Spinback (same rule as `library.rs`). */
export const CREATED_ID_RE = /^[0-9a-f]{32}$/;
const HEADER_RE = /^osu file format v(\d+)/;

function num(v: string | undefined, fallback: number): number {
  if (v === undefined || v.trim() === '') return fallback;
  const n = Number(v.trim());
  return Number.isFinite(n) ? n : fallback;
}

export function parseOsu(text: string): OsuBeatmap {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const first = lines.findIndex((l) => l.trim() !== '');
  const header = first >= 0 ? HEADER_RE.exec(lines[first]!.trim()) : null;
  if (!header) throw new OsuParseError('not an .osu file (missing "osu file format vN" header)');
  const formatVersion = Number(header[1]);

  const warnings: string[] = [];
  const warn = (lineNo: number, msg: string) => {
    if (warnings.length < MAX_WARNINGS) warnings.push(`line ${lineNo}: ${msg}`);
  };

  const kv: Record<string, Record<string, string>> = {};
  const timingPoints: OsuTimingPoint[] = [];
  const notes: OsuNote[] = [];
  let background: string | undefined;
  let video: OsuBeatmap['video'];
  let section = '';
  const hitLines: [number, string][] = [];

  for (let i = first + 1; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (line === '' || line.startsWith('//')) continue;
    const sec = /^\[(\w+)\]$/.exec(line);
    if (sec) {
      section = sec[1]!;
      continue;
    }
    switch (section) {
      case 'General':
      case 'Metadata':
      case 'Difficulty': {
        const idx = line.indexOf(':');
        if (idx < 0) {
          warn(i + 1, `expected "key: value" in [${section}]`);
          break;
        }
        (kv[section] ??= {})[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
        break;
      }
      case 'Events': {
        // Background: 0,0,"file.jpg",x,y
        const m = /^0\s*,\s*0\s*,\s*"?([^",]+)"?/.exec(line);
        if (m && background === undefined) background = m[1]!.trim();
        // Video: Video,start,"file.mp4" (or 1,start,"file.mp4")
        const v = /^(?:Video|1)\s*,\s*(-?[\d.]+)\s*,\s*"?([^",]+)"?/i.exec(line);
        if (v && !video) video = { file: v[2]!.trim(), start: Number(v[1]) || 0 };
        break;
      }
      case 'TimingPoints': {
        const f = line.split(',');
        const time = Number(f[0]);
        const beatLength = Number(f[1]);
        if (f.length < 2 || !Number.isFinite(time) || !Number.isFinite(beatLength)) {
          warn(i + 1, 'malformed timing point');
          break;
        }
        const uninheritedField = f[6] === undefined ? 1 : num(f[6], 1);
        const uninherited = uninheritedField === 1 && beatLength > 0;
        timingPoints.push({
          time,
          beatLength,
          meter: Math.max(1, Math.round(num(f[2], 4))) || 4,
          uninherited,
          kiai: (num(f[7], 0) & EFFECT_KIAI) !== 0,
        });
        break;
      }
      case 'HitObjects':
        hitLines.push([i + 1, line]);
        break;
      default:
        break; // sections we don't need (Editor, Colours, ...)
    }
  }

  const g = kv.General ?? {};
  const general: OsuGeneral = {
    audioFilename: g.AudioFilename ?? '',
    audioLeadIn: num(g.AudioLeadIn, 0),
    previewTime: num(g.PreviewTime, -1),
    mode: num(g.Mode, 0),
  };
  const m = kv.Metadata ?? {};
  const metadata: OsuMetadata = {
    title: m.Title ?? '',
    titleUnicode: m.TitleUnicode || m.Title || '',
    artist: m.Artist ?? '',
    artistUnicode: m.ArtistUnicode || m.Artist || '',
    creator: m.Creator ?? '',
    version: m.Version ?? '',
    beatmapId: num(m.BeatmapID, 0),
    beatmapSetId: num(m.BeatmapSetID, -1),
    ...(CREATED_ID_RE.test(m.SpinbackId ?? '') ? { spinbackId: m.SpinbackId! } : {}),
  };
  const d = kv.Difficulty ?? {};
  const difficulty: OsuDifficulty = {
    keyCount: Math.round(num(d.CircleSize, 4)),
    overallDifficulty: num(d.OverallDifficulty, 5),
    hpDrainRate: num(d.HPDrainRate, 5),
  };
  if (!general.audioFilename) warnings.push('missing AudioFilename');

  const k = Math.max(1, difficulty.keyCount);
  for (const [lineNo, line] of hitLines) {
    const f = line.split(',');
    const x = Number(f[0]);
    const time = Number(f[2]);
    const type = Number(f[3]);
    if (f.length < 4 || !Number.isFinite(x) || !Number.isFinite(time) || !Number.isFinite(type)) {
      warn(lineNo, 'malformed hit object');
      continue;
    }
    const column = Math.min(k - 1, Math.max(0, Math.floor((x * k) / 512)));
    const note: OsuNote = { time, column };
    if (type & TYPE_HOLD) {
      const endTime = Number((f[5] ?? '').split(':')[0]);
      if (!Number.isFinite(endTime)) {
        warn(lineNo, 'hold without a valid end time, kept as a single note');
      } else if (endTime > time) {
        note.endTime = endTime;
      }
    }
    notes.push(note);
  }

  if (formatVersion <= LEGACY_OFFSET_MAX_VERSION) {
    for (const tp of timingPoints) tp.time += LEGACY_OFFSET_MS;
    for (const n of notes) {
      n.time += LEGACY_OFFSET_MS;
      if (n.endTime !== undefined) n.endTime += LEGACY_OFFSET_MS;
    }
    if (general.previewTime >= 0) general.previewTime += LEGACY_OFFSET_MS;
  }

  notes.sort((a, b) => a.time - b.time || a.column - b.column);
  timingPoints.sort((a, b) => a.time - b.time);
  if (!timingPoints.some((t) => t.uninherited)) warnings.push('no uninherited timing point');

  return {
    formatVersion,
    general,
    metadata,
    difficulty,
    background,
    video,
    timingPoints,
    notes,
    warnings,
  };
}
