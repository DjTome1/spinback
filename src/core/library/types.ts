/** Library data as sent by the Rust side (`src-tauri/src/library.rs`, camelCase JSON). */

export interface ListItem {
  id: string;
  /** Made in Spinback. */
  created: boolean;
  songId: string;
  title: string;
  titleUnicode: string;
  artist: string;
  artistUnicode: string;
  creator: string;
  version: string;
  keyCount: number;
  bpmMain: number;
  noteCount: number;
  lengthMs: number;
  /** Only inside an .osz (extracted on demand). */
  inArchive: boolean;
  /** Background image (cover) and audio file names, relative to the map folder. */
  background: string | null;
  /** It has a video the app can play (shown on the venue's screen). */
  hasVideo: boolean;
  audioFilename: string;
  previewTime: number;
}

export interface ScanStats {
  roots: string[];
  missingRoots: string[];
  osuFiles: number;
  oszFiles: number;
  fromCache: number;
  parsed: number;
  mania: number;
  nonMania: number;
  duplicates: number;
  errors: string[];
  elapsedMs: number;
}

export interface LibraryView {
  items: ListItem[];
  stats: ScanStats;
}

export type MapSource =
  { kind: 'folder'; osuPath: string } | { kind: 'osz'; oszPath: string; entry: string };

export interface BeatmapEntry extends Omit<ListItem, 'inArchive'> {
  source: MapSource;
  formatVersion: number;
  beatmapId: number;
  beatmapSetId: number;
  overallDifficulty: number;
  hpDrainRate: number;
  bpmMin: number;
  bpmMax: number;
  holdCount: number;
}

export interface ResolvedMap {
  folder: string;
  osuPath: string;
  extracted: boolean;
}
