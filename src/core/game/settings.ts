/** Game options stored under `game` in settings.json. */
import { PROFILES, type Profile } from '../convert/params';
import { DEFAULT_DUEL, normalizeDuel, type DuelSettings } from './duel';
import { isLanguage, type LanguageChoice } from '../i18n';
import { DEFAULT_HUD, normalizeHud, type HudSettings } from './hudSettings';
import { TIMINGS, type Timing } from './judge';

export interface GameSettings {
  /** Language of the interface; changing it reloads the page. */
  language: LanguageChoice;
  /** Note scroll speed in pixels per second. */
  scrollSpeed: number;
  /** Added to the audio time (spec §10.1); set by calibration (M4) or by hand. */
  audioOffsetMs: number;
  /** Notes are drawn this much ahead of the judged time (visual calibration). */
  visualOffsetMs: number;
  /** Master volume 0..1. */
  volume: number;
  /** Play the song preview when a map is selected in the library. */
  preview: boolean;
  /** KeyboardEvent.code values per lane (green, red, blue). */
  keys: [string[], string[], string[]];
  /** Last chosen conversion profile. */
  profile: Profile | 'auto';
  /** Judgement window preset. */
  timing: Timing;
  // --- scratches (spec §8.3–8.4)
  scratchVolume: number;
  /** Playback rate per unit of platter velocity (sensitivity). */
  scratchGain: number;
  /** Main track attenuation during scratch segments (dB, ≤ 0). */
  scratchDuckDb: number;
  /** Sound scratched: the song's anchor, the built-in samples or the user's samples. */
  scratchSource: ScratchSource;
  /** The platter scratches the last anchor outside segments too (no points). */
  scratchFree: boolean;
  /** Crossfader on L mutes the scratch (transformer cuts). */
  faderCutsScratch: boolean;
  /** Hold the lane button while scratching; 'auto' = on in hard/expert. */
  scratchWithButton: 'auto' | 'on' | 'off';
  /** Euphoria phrases and button (spec §11.1). */
  euphoria: boolean;
  /** Knob effect zones (optional, hard/expert charts). */
  effects: boolean;
  /** AudioContext latency hint (spec §8.4); applies at the next start. */
  audioLatency: AudioLatency;
  // --- menus (M9)
  /** Volume of the song previews and of the menu music, 0..1 (× master volume). */
  previewVolume: number;
  /** A random song plays in the main menu. */
  menuMusic: boolean;
  /** 3D backdrop of the menus: full, lighter, or off (plain background). */
  sceneQuality: SceneQualitySetting;
  /** Last category and sort of the map selection. */
  selectCategory: 'all' | 'easy' | 'medium' | 'hard';
  selectSort: 'title' | 'artist' | 'bpm' | 'difficulty' | 'length' | 'lengthDesc';
  /** Maps shown in the selection: all, osu!'s, or those made in Spinback. */
  selectOrigin: 'all' | 'osu' | 'spinback';
  /** Map selection layout: sleeves in a crate, or a grid of covers. */
  selectView: 'crate' | 'grid';
  /** Maps are downloaded with their video. */
  downloadVideo: boolean;
  // --- in game (M10)
  /** HUD, effects, lane colours, camera, note size. */
  hud: HudSettings;
  /** Game for two: devices, names, profiles. */
  duel: DuelSettings;
  // --- tutorial (M11)
  /** The tutorial was offered once at startup (accepted or not). */
  tutorialPrompted: boolean;
  /** Lessons completed (ids), and whether the whole tutorial was finished. */
  tutorialLessons: string[];
  tutorialDone: boolean;
}

export const SCENE_QUALITIES = ['high', 'low', 'off'] as const;
export type SceneQualitySetting = (typeof SCENE_QUALITIES)[number];
const SELECT_CATEGORIES = ['all', 'easy', 'medium', 'hard'] as const;
const SELECT_ORIGINS = ['all', 'osu', 'spinback'] as const;
const SELECT_SORTS = ['title', 'artist', 'bpm', 'difficulty', 'length', 'lengthDesc'] as const;

export const AUDIO_LATENCIES = ['interactive', 'balanced', 'playback'] as const;
export type AudioLatency = (typeof AUDIO_LATENCIES)[number];
/** Keys the game uses for itself: not available for the lanes. */
export const RESERVED_KEYS = [
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'KeyQ',
  'KeyE',
  'KeyR',
  'F1',
  'F2',
  'F3',
  'F4',
];

export const SCRATCH_SOURCES = ['song', 'builtin', 'user'] as const;
export type ScratchSource = (typeof SCRATCH_SOURCES)[number];
export const SCRATCH_GAIN_RANGE = { min: 0.5, max: 10, step: 0.1 };
export const SCRATCH_DUCK_RANGE = { min: -24, max: 0 };

/** Whether the lane button must be held while scratching, for a profile. */
export function scratchNeedsButton(s: GameSettings, profile: Profile): boolean {
  return s.scratchWithButton === 'auto'
    ? profile === 'hard' || profile === 'expert'
    : s.scratchWithButton === 'on';
}

export const DEFAULT_GAME_SETTINGS: GameSettings = {
  language: 'auto',
  scrollSpeed: 1000,
  audioOffsetMs: 0,
  visualOffsetMs: 0,
  volume: 0.8,
  preview: true,
  keys: [
    ['KeyS', 'KeyJ'],
    ['KeyD', 'KeyK'],
    ['KeyF', 'KeyL'],
  ],
  profile: 'auto',
  timing: 'strict',
  scratchVolume: 0.9,
  scratchGain: 3,
  scratchDuckDb: -6,
  scratchSource: 'song',
  scratchFree: false,
  faderCutsScratch: true,
  scratchWithButton: 'auto',
  euphoria: true,
  effects: true,
  audioLatency: 'interactive',
  previewVolume: 0.7,
  menuMusic: true,
  sceneQuality: 'high',
  selectCategory: 'all',
  selectSort: 'title',
  selectOrigin: 'all',
  selectView: 'crate',
  downloadVideo: true,
  hud: DEFAULT_HUD,
  duel: DEFAULT_DUEL,
  tutorialPrompted: false,
  tutorialLessons: [],
  tutorialDone: false,
};

export const SCROLL_SPEED_RANGE = { min: 400, max: 2400, step: 50 };
export const AUDIO_OFFSET_RANGE = { min: -300, max: 300 };

const num = (v: unknown, def: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;

/** Reads possibly missing or malformed stored settings, falling back to the defaults. */
export function normalizeGameSettings(raw: unknown): GameSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_GAME_SETTINGS;
  const keys =
    Array.isArray(o.keys) &&
    o.keys.length === 3 &&
    o.keys.every((k) => Array.isArray(k) && k.every((c) => typeof c === 'string'))
      ? (o.keys as GameSettings['keys'])
      : d.keys;
  return {
    language: isLanguage(o.language) ? o.language : d.language,
    scrollSpeed: num(o.scrollSpeed, d.scrollSpeed, SCROLL_SPEED_RANGE.min, SCROLL_SPEED_RANGE.max),
    audioOffsetMs: num(
      o.audioOffsetMs,
      d.audioOffsetMs,
      AUDIO_OFFSET_RANGE.min,
      AUDIO_OFFSET_RANGE.max,
    ),
    visualOffsetMs: num(
      o.visualOffsetMs,
      d.visualOffsetMs,
      AUDIO_OFFSET_RANGE.min,
      AUDIO_OFFSET_RANGE.max,
    ),
    volume: num(o.volume, d.volume, 0, 1),
    preview: typeof o.preview === 'boolean' ? o.preview : d.preview,
    keys,
    profile:
      o.profile === 'auto' || PROFILES.includes(o.profile as Profile)
        ? (o.profile as Profile | 'auto')
        : d.profile,
    timing: TIMINGS.includes(o.timing as Timing) ? (o.timing as Timing) : d.timing,
    scratchVolume: num(o.scratchVolume, d.scratchVolume, 0, 1),
    scratchGain: num(o.scratchGain, d.scratchGain, SCRATCH_GAIN_RANGE.min, SCRATCH_GAIN_RANGE.max),
    scratchDuckDb: num(
      o.scratchDuckDb,
      d.scratchDuckDb,
      SCRATCH_DUCK_RANGE.min,
      SCRATCH_DUCK_RANGE.max,
    ),
    scratchSource: SCRATCH_SOURCES.includes(o.scratchSource as ScratchSource)
      ? (o.scratchSource as ScratchSource)
      : d.scratchSource,
    scratchFree: typeof o.scratchFree === 'boolean' ? o.scratchFree : d.scratchFree,
    faderCutsScratch:
      typeof o.faderCutsScratch === 'boolean' ? o.faderCutsScratch : d.faderCutsScratch,
    scratchWithButton: (['auto', 'on', 'off'] as const).includes(
      o.scratchWithButton as GameSettings['scratchWithButton'],
    )
      ? (o.scratchWithButton as GameSettings['scratchWithButton'])
      : d.scratchWithButton,
    euphoria: typeof o.euphoria === 'boolean' ? o.euphoria : d.euphoria,
    effects: typeof o.effects === 'boolean' ? o.effects : d.effects,
    audioLatency: AUDIO_LATENCIES.includes(o.audioLatency as AudioLatency)
      ? (o.audioLatency as AudioLatency)
      : d.audioLatency,
    previewVolume: num(o.previewVolume, d.previewVolume, 0, 1),
    menuMusic: typeof o.menuMusic === 'boolean' ? o.menuMusic : d.menuMusic,
    sceneQuality: SCENE_QUALITIES.includes(o.sceneQuality as SceneQualitySetting)
      ? (o.sceneQuality as SceneQualitySetting)
      : d.sceneQuality,
    selectCategory: SELECT_CATEGORIES.includes(o.selectCategory as GameSettings['selectCategory'])
      ? (o.selectCategory as GameSettings['selectCategory'])
      : d.selectCategory,
    selectSort: SELECT_SORTS.includes(o.selectSort as GameSettings['selectSort'])
      ? (o.selectSort as GameSettings['selectSort'])
      : d.selectSort,
    selectOrigin: SELECT_ORIGINS.includes(o.selectOrigin as GameSettings['selectOrigin'])
      ? (o.selectOrigin as GameSettings['selectOrigin'])
      : d.selectOrigin,
    selectView: o.selectView === 'grid' || o.selectView === 'crate' ? o.selectView : d.selectView,
    downloadVideo: typeof o.downloadVideo === 'boolean' ? o.downloadVideo : d.downloadVideo,
    hud: normalizeHud(o.hud),
    duel: normalizeDuel(o.duel),
    tutorialPrompted:
      typeof o.tutorialPrompted === 'boolean' ? o.tutorialPrompted : d.tutorialPrompted,
    tutorialLessons: Array.isArray(o.tutorialLessons)
      ? o.tutorialLessons.filter((x): x is string => typeof x === 'string').slice(0, 64)
      : d.tutorialLessons,
    tutorialDone: typeof o.tutorialDone === 'boolean' ? o.tutorialDone : d.tutorialDone,
  };
}
