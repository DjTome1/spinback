/**
 * Maps made in Spinback (M16). They are stored as a `.osu` like any other map, so library,
 * previews, covers, editor and videos need nothing special, with two differences:
 * - `SpinbackId` in [Metadata]: the stable id of the map (the MD5 would change with the title);
 * - no hit objects: the notes are in the charts of the editor, one per profile.
 */
import type { OsuBeatmap } from './types';

export interface CreatedInfo {
  id: string;
  title: string;
  artist: string;
  creator: string;
  audioFile: string;
  cover?: string;
  video?: { file: string; start: number };
  bpm: number;
  /** First downbeat (ms). */
  offsetMs: number;
}

/** `songId` of a created map (same rule as `library.rs`). */
export const createdSongId = (id: string) => `c${id.slice(0, 12)}`;

/** One line, as the format wants. */
const line = (s: string) => s.replace(/\s+/g, ' ').trim();
const ascii = (s: string) =>
  line(s.normalize('NFKD').replace(/[^\x20-\x7e]/g, '')) || line(s) || 'Untitled';

export function createdOsu(m: CreatedInfo): string {
  const title = line(m.title) || 'Untitled';
  const artist = line(m.artist) || 'Unknown';
  return [
    'osu file format v14',
    '',
    '[General]',
    `AudioFilename: ${m.audioFile}`,
    'PreviewTime: -1',
    'Mode: 3',
    '',
    '[Metadata]',
    `Title:${ascii(title)}`,
    `TitleUnicode:${title}`,
    `Artist:${ascii(artist)}`,
    `ArtistUnicode:${artist}`,
    `Creator:${line(m.creator)}`,
    'Version:Spinback',
    'BeatmapID:0',
    'BeatmapSetID:-1',
    `SpinbackId:${m.id}`,
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    'CircleSize:3',
    'OverallDifficulty:8',
    '',
    '[Events]',
    ...(m.cover ? [`0,0,"${m.cover}",0,0`] : []),
    ...(m.video ? [`Video,${Math.round(m.video.start)},"${m.video.file}"`] : []),
    '',
    '[TimingPoints]',
    `${m.offsetMs},${60000 / m.bpm},4,2,0,100,1,0`,
    '',
    '[HitObjects]',
    '',
  ].join('\n');
}

/** What `createdOsu` wrote; null for the maps that were not made here. */
export function createdInfo(map: OsuBeatmap): CreatedInfo | null {
  const id = map.metadata.spinbackId;
  if (!id) return null;
  const red = map.timingPoints.find((t) => t.uninherited);
  return {
    id,
    title: map.metadata.titleUnicode,
    artist: map.metadata.artistUnicode,
    creator: map.metadata.creator,
    audioFile: map.general.audioFilename,
    ...(map.background ? { cover: map.background } : {}),
    ...(map.video ? { video: map.video } : {}),
    // Written as a beat length: undo the rounding of the division.
    bpm: red ? Math.round((60000 / red.beatLength) * 1e6) / 1e6 : 120,
    offsetMs: red?.time ?? 0,
  };
}

/** "Artist - Title.mp3" → its parts; anything else is the title. */
export function namesFromFile(path: string): { title: string; artist: string } {
  const name = (path.split(/[\\/]/).pop() ?? '')
    .replace(/\.[^.]+$/, '')
    .replace(/_/g, ' ')
    // Track number ("03. ", "03 - ") and download leftovers.
    .replace(/^\d{1,3}\s*[.)-]\s+/, '')
    .replace(/\s*[([](official|lyrics?|audio|video|hd|hq|4k|mv)\b[^)\]]*[)\]]/gi, '');
  const parts = line(name).split(/\s+[-–—]\s+/);
  return parts.length > 1
    ? { artist: parts[0]!, title: parts.slice(1).join(' - ') }
    : { artist: '', title: line(name) };
}
