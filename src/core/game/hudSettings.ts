/**
 * In-game look and HUD options (M10): what the HUD shows and where, how big, how much
 * eye candy, lane colours, camera, note size, feedback sounds. Stored under `game.hud` in
 * settings.json. None of these touch timing: they only change the drawing.
 */

import { tr } from '../i18n';

export const HUD_EFFECTS = ['full', 'reduced', 'off'] as const;
export type HudEffects = (typeof HUD_EFFECTS)[number];
export const LANE_PALETTES = ['classic', 'vivid', 'colorblind'] as const;
export type LanePalette = (typeof LANE_PALETTES)[number];
export const CAMERA_VIEWS = ['low', 'standard', 'high'] as const;
export type CameraView = (typeof CAMERA_VIEWS)[number];

/** Lane colours (green, red, blue buttons) per palette, as 0xRRGGBB. */
export const PALETTE_COLORS: Record<LanePalette, readonly [number, number, number]> = {
  classic: [0x2fd17a, 0xff4b5c, 0x3d8bff],
  vivid: [0x39ff8f, 0xff2e7e, 0x2ec5ff],
  // Distinguishable with the common colour-vision deficiencies (Okabe–Ito hues).
  colorblind: [0x009e73, 0xe69f00, 0x56b4e9],
};

export const PALETTE_LABEL: Record<LanePalette, string> = {
  classic: tr('option.classic'),
  vivid: tr('option.neon'),
  colorblind: tr('option.colourBlind'),
};
export const EFFECTS_LABEL: Record<HudEffects, string> = {
  full: tr('option.full'),
  reduced: tr('option.reduced'),
  off: tr('option.offPerformance'),
};
export const CAMERA_LABEL: Record<CameraView, string> = {
  low: tr('option.low'),
  standard: tr('option.normal'),
  high: tr('option.high'),
};

export interface HudShow {
  score: boolean;
  accuracy: boolean;
  combo: boolean;
  multiplier: boolean;
  progress: boolean;
  /** "early 12 ms" under the judgement. */
  offsetMs: boolean;
  title: boolean;
  fps: boolean;
  /** Key hints at the bottom. */
  hints: boolean;
}

export const HUD_SHOW_LABEL: Record<keyof HudShow, string> = {
  score: tr('option.score'),
  accuracy: tr('option.accuracy'),
  combo: tr('option.combo'),
  multiplier: tr('option.multiplier'),
  progress: tr('option.songProgress'),
  offsetMs: tr('option.earlyLateInMs'),
  title: tr('option.songTitle'),
  fps: 'FPS',
  hints: tr('option.keyReminder'),
};

export interface HudSettings {
  /** Size of the HUD texts and panels. */
  scale: number;
  /** Side of the score panel (the euphoria meter goes on the other side). */
  side: 'left' | 'right';
  show: HudShow;
  /** Particles, background, light pulses, camera kick. */
  effects: HudEffects;
  /** Combo milestones and special banners. */
  banners: boolean;
  laneColors: LanePalette;
  camera: CameraView;
  /** Note size multiplier. */
  noteSize: number;
  /** A record-scratch sound when a combo of 10+ breaks. */
  feedbackSounds: boolean;
  /** The video of the map on the venue's screen. */
  video: boolean;
}

export const HUD_SCALE_RANGE = { min: 0.75, max: 1.5, step: 0.05 };
export const NOTE_SIZE_RANGE = { min: 0.75, max: 1.3, step: 0.05 };

export const DEFAULT_HUD: HudSettings = {
  scale: 1,
  side: 'right',
  show: {
    score: true,
    accuracy: true,
    combo: true,
    multiplier: true,
    progress: true,
    offsetMs: true,
    title: true,
    fps: false,
    hints: true,
  },
  effects: 'full',
  banners: true,
  laneColors: 'classic',
  camera: 'standard',
  noteSize: 1,
  feedbackSounds: true,
  video: true,
};

const num = (v: unknown, def: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
const pick = <T extends string>(v: unknown, all: readonly T[], def: T): T =>
  all.includes(v as T) ? (v as T) : def;

export function normalizeHud(raw: unknown): HudSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_HUD;
  const s = (o.show && typeof o.show === 'object' ? o.show : {}) as Record<string, unknown>;
  const show = Object.fromEntries(
    (Object.keys(d.show) as (keyof HudShow)[]).map((k) => [k, bool(s[k], d.show[k])]),
  ) as unknown as HudShow;
  return {
    scale: num(o.scale, d.scale, HUD_SCALE_RANGE.min, HUD_SCALE_RANGE.max),
    side: o.side === 'left' ? 'left' : 'right',
    show,
    effects: pick(o.effects, HUD_EFFECTS, d.effects),
    banners: bool(o.banners, d.banners),
    laneColors: pick(o.laneColors, LANE_PALETTES, d.laneColors),
    camera: pick(o.camera, CAMERA_VIEWS, d.camera),
    noteSize: num(o.noteSize, d.noteSize, NOTE_SIZE_RANGE.min, NOTE_SIZE_RANGE.max),
    feedbackSounds: bool(o.feedbackSounds, d.feedbackSounds),
    video: bool(o.video, d.video),
  };
}
