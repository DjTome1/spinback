/** Game for two: who plays with what, and who is ahead. */
import { PROFILES, type Profile } from '../convert/params';

/**
 * What the two play with: two turntables, a turntable and a keyboard, one keyboard split in
 * two halves, or two keyboards.
 */
export const DUEL_DEVICES = ['turntables', 'mixed', 'split', 'keyboards'] as const;
export type DuelDevices = (typeof DUEL_DEVICES)[number];

export interface DuelSettings {
  devices: DuelDevices;
  /** The left player has the second device of the pair (turntable 2, keyboard, right half). */
  swapped: boolean;
  /** Empty = the player's own name, or "Player 2". */
  names: [string, string];
  profiles: [Profile | 'auto', Profile | 'auto'];
}

export const DEFAULT_DUEL: DuelSettings = {
  devices: 'mixed',
  swapped: false,
  names: ['', ''],
  profiles: ['auto', 'auto'],
};

export const DUEL_NAME_MAX = 16;

/** Reads possibly missing or malformed stored settings. */
export function normalizeDuel(raw: unknown): DuelSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const pair = <T>(v: unknown, one: (x: unknown) => T): [T, T] => {
    const a: unknown[] = Array.isArray(v) ? v : [];
    return [one(a[0]), one(a[1])];
  };
  return {
    devices: DUEL_DEVICES.includes(o.devices as DuelDevices)
      ? (o.devices as DuelDevices)
      : DEFAULT_DUEL.devices,
    swapped: o.swapped === true,
    names: pair(o.names, (x) => (typeof x === 'string' ? x.slice(0, DUEL_NAME_MAX) : '')),
    profiles: pair(o.profiles, (x) => (PROFILES.includes(x as Profile) ? (x as Profile) : 'auto')),
  };
}

/** Gap (as a share of the leader's score) that brings the bar to its end. */
const FULL_GAP = 0.3;
/** Scores below this count as this: the first notes must not swing the bar. */
const MIN_BASE = 5000;

/** Where the lead bar stands: 0 = all to the first player, 0.5 = even, 1 = to the second. */
export function leadShare(a: number, b: number): number {
  const gap = (b - a) / Math.max(MIN_BASE, a, b);
  return 0.5 + Math.max(-0.5, Math.min(0.5, gap / FULL_GAP / 2));
}

/** 0 or 1 = the player with more points, null = a draw. */
export const winnerOf = (a: number, b: number): 0 | 1 | null => (a === b ? null : a > b ? 0 : 1);
