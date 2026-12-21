/** Colours of the 3D interface for each interface style of the player (`hudSkin`). */
import type { BannerKind } from '../../game/hud';
import type { Grade } from '../../core/game/judge';
import type { HudSkin } from '../../core/progress/cosmetics';

export interface VrPalette {
  /** Score panel: background (null = none), border, texts on it. */
  plate: string | null;
  line: string;
  ink: number;
  ink2: number;
  /** Sides of the score's digits, and the empty part of the progress bar. */
  inkEdge: number;
  rail: number;
  /** Pieces that stand in the air: front and sides of the digits. */
  loose: number;
  edge: number;
  /** Multiplier ×1..×4, then with euphoria. */
  steps: readonly [number, number, number, number, number];
  /** Unlit segments and empty tube. */
  off: number;
  euphoria: number;
  bar: number;
  grades: Record<Grade | 'break', string>;
  banners: Record<BannerKind, string>;
  font: string;
  italic: boolean;
}

const NEON: VrPalette = {
  plate: 'rgba(16, 9, 32, 0.72)',
  line: 'rgba(255, 255, 255, 0.28)',
  ink: 0xffffff,
  ink2: 0xd5cdea,
  inkEdge: 0x3a1f66,
  rail: 0x2a2240,
  loose: 0xffffff,
  edge: 0x3a1f66,
  steps: [0x9a90c0, 0x3ddc84, 0xffd34a, 0xff4fb0, 0x5ff3ff],
  off: 0x2a2240,
  euphoria: 0x2bc4ff,
  bar: 0xff3da6,
  grades: {
    perfect: '#9ff7ff',
    great: '#7dff9a',
    good: '#ffd36b',
    miss: '#ff5d6d',
    break: '#ff5d6d',
  },
  banners: {
    combo: '#ffd34a',
    euphoria: '#5ff3ff',
    ready: '#5ff3ff',
    phrase: '#5ff3ff',
    scratch: '#ffffff',
  },
  font: "Bahnschrift, 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif",
  italic: true,
};

const LCD_LIGHT = '#efffc8';

export const VR_PALETTES: Record<HudSkin, VrPalette> = {
  neon: NEON,
  toy: {
    ...NEON,
    plate: '#fff3dc',
    line: '#4a3350',
    ink: 0x4a3350,
    ink2: 0x7d6482,
    inkEdge: 0xe0b98a,
    rail: 0xe4d0b4,
    loose: 0xfff3dc,
    edge: 0x4a3350,
    steps: [0xcdb9d6, 0x2fc877, 0xff9f2e, 0xff5a9c, 0x35b6e6],
    off: 0x4a3350,
    euphoria: 0x35b6e6,
    bar: 0xff7a5c,
    italic: false,
  },
  minimal: {
    ...NEON,
    plate: null,
    ink2: 0xffffff,
    inkEdge: 0x2b2738,
    edge: 0x2b2738,
    steps: [0xffffff, 0xffffff, 0xffffff, 0xffffff, 0x8af7ff],
    bar: 0xffffff,
    italic: false,
  },
  lcd: {
    ...NEON,
    plate: '#b6cd8c',
    line: '#2b2f33',
    ink: 0x1b2410,
    ink2: 0x3d4f22,
    inkEdge: 0x86a052,
    rail: 0x94ad66,
    loose: 0xd9efac,
    edge: 0x3d4f22,
    steps: [0xa9c07e, 0xc3d69b, 0xd9efac, 0xefffc8, 0xefffc8],
    off: 0x2a331c,
    euphoria: 0xc3d69b,
    bar: 0x1b2410,
    grades: {
      perfect: LCD_LIGHT,
      great: '#d9efac',
      good: '#c3d69b',
      miss: '#ff8d7d',
      break: '#ff8d7d',
    },
    banners: {
      combo: LCD_LIGHT,
      euphoria: LCD_LIGHT,
      ready: LCD_LIGHT,
      phrase: LCD_LIGHT,
      scratch: LCD_LIGHT,
    },
    font: "Consolas, 'Cascadia Mono', 'Courier New', monospace",
    italic: false,
  },
};
