/**
 * Setlists: up to ten songs played one after another, with a short passage between them
 * (`%APPDATA%/Spinback/player/setlists.json`). Pure: the app loads, saves and plays them.
 */
import { PROFILES, type Profile } from '../convert/params';
import type { Attempt } from '../progress/records';

export const SETLISTS_VERSION = 1;
export const MAX_SONGS = 10;
export const NAME_MAX = 40;
/** The passage between a song and the next one. */
export const PASSAGE_S = 15;

export interface SetlistSong {
  /** Difficulty id. */
  id: string;
  songId: string;
  profile: Profile;
  /** As they were when it was added, for when the map is no longer in the library. */
  title: string;
  artist: string;
}

export interface Setlist {
  id: string;
  name: string;
  songs: SetlistSong[];
}

type SongKey = Pick<SetlistSong, 'id' | 'profile'>;

const sameSong = (a: SongKey, b: SongKey) => a.id === b.id && a.profile === b.profile;

export const hasSong = (list: Setlist, song: SongKey) => list.songs.some((s) => sameSong(s, song));

/** Adds a song at the end, or takes it away if it is already there; a full setlist stays as is. */
export function toggleSong(list: Setlist, song: SetlistSong): Setlist {
  if (hasSong(list, song)) return { ...list, songs: list.songs.filter((s) => !sameSong(s, song)) };
  return list.songs.length >= MAX_SONGS ? list : { ...list, songs: [...list.songs, song] };
}

export const removeSong = (list: Setlist, index: number): Setlist => ({
  ...list,
  songs: list.songs.filter((_, i) => i !== index),
});

/** Moves a song up (-1) or down (+1); at the ends nothing changes. */
export function moveSong(list: Setlist, index: number, by: -1 | 1): Setlist {
  const to = index + by;
  const song = list.songs[index];
  if (!song || to < 0 || to >= list.songs.length) return list;
  const songs = list.songs.filter((_, i) => i !== index);
  songs.splice(to, 0, song);
  return { ...list, songs };
}

const text = (v: unknown) => (typeof v === 'string' ? v : '');

function parseSong(raw: unknown): SetlistSong | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<SetlistSong>;
  if (!text(s.id) || !text(s.songId) || !PROFILES.includes(s.profile as Profile)) return null;
  return {
    id: s.id!,
    songId: s.songId!,
    profile: s.profile!,
    title: text(s.title),
    artist: text(s.artist),
  };
}

/** Reads the stored setlists, dropping anything malformed. */
export function parseSetlists(stored: string | null): Setlist[] {
  if (!stored) return [];
  try {
    const lists = (JSON.parse(stored) as { lists?: unknown } | null)?.lists;
    if (!Array.isArray(lists)) return [];
    const out: Setlist[] = [];
    for (const raw of lists as (Partial<Setlist> | null)[]) {
      if (!raw || !text(raw.id) || out.some((l) => l.id === raw.id)) continue;
      let list: Setlist = { id: raw.id!, name: text(raw.name).slice(0, NAME_MAX), songs: [] };
      for (const s of Array.isArray(raw.songs) ? raw.songs : []) {
        const song = parseSong(s);
        if (song && !hasSong(list, song)) list = toggleSong(list, song);
      }
      out.push(list);
    }
    return out;
  } catch {
    return [];
  }
}

export const serializeSetlists = (lists: readonly Setlist[]) =>
  JSON.stringify({ version: SETLISTS_VERSION, lists });

/** A song of the setlist played to its end. */
export interface SongPlay {
  attempt: Attempt;
  newBest: boolean;
}

export interface SetlistTotals {
  played: number;
  score: number;
  /** 0..1, each song counting for its notes. */
  accuracy: number;
  fullCombos: number;
  newRecords: number;
}

/** The whole setlist, from its songs (null = not played). */
export function totalsOf(plays: readonly (SongPlay | null)[]): SetlistTotals {
  const done = plays.filter((p) => p !== null);
  const elements = done.reduce((n, p) => n + p.attempt.elements, 0);
  const hit = done.reduce((n, p) => n + p.attempt.accuracy * p.attempt.elements, 0);
  return {
    played: done.length,
    score: done.reduce((n, p) => n + p.attempt.score, 0),
    accuracy: elements > 0 ? hit / elements : 0,
    fullCombos: done.filter((p) => p.attempt.fullCombo).length,
    newRecords: done.filter((p) => p.newBest).length,
  };
}

interface Outcome {
  xp: number;
  before: unknown;
  after: unknown;
  achievements: unknown[];
  cosmetics: unknown[];
}

/** What several plays in a row did to the player's profile, as if they were one. */
export function joinOutcomes<T extends Outcome>(outcomes: readonly T[]): T | null {
  const first = outcomes[0];
  if (!first) return null;
  return {
    ...first,
    xp: outcomes.reduce((n, o) => n + o.xp, 0),
    after: outcomes[outcomes.length - 1]!.after,
    achievements: outcomes.flatMap((o) => o.achievements),
    cosmetics: outcomes.flatMap((o) => o.cosmetics),
  };
}
