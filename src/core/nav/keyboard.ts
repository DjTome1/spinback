/** The on-screen keyboard: its keys and how the d-pad moves over them. */
import type { Direction } from './spatial';

export type KeyAction = 'shift' | 'space' | 'delete' | 'done';
/** A character, or something to do. */
export type ScreenKey = string | { action: KeyAction };
export type KeyRows = readonly (readonly ScreenKey[])[];

const letters = (s: string): ScreenKey[] => [...s];
const actions = (...a: KeyAction[]): ScreenKey[] => a.map((action) => ({ action }));

export const TEXT_KEYS: KeyRows = [
  letters('1234567890'),
  letters('qwertyuiop'),
  letters("asdfghjkl'"),
  letters('zxcvbnm.-:'),
  actions('shift', 'space', 'delete', 'done'),
];
export const NUMBER_KEYS: KeyRows = [
  letters('789'),
  letters('456'),
  letters('123'),
  letters('-0.'),
  actions('delete', 'done'),
];

export interface KeyPos {
  row: number;
  col: number;
}

/** Left and right go round the row; up and down land on the key above or below. */
export function moveKey(rows: KeyRows, { row, col }: KeyPos, dir: Direction): KeyPos {
  const size = rows[row]!.length;
  if (dir === 'left') return { row, col: (col + size - 1) % size };
  if (dir === 'right') return { row, col: (col + 1) % size };
  const to = (row + (dir === 'down' ? 1 : rows.length - 1)) % rows.length;
  const there = rows[to]!.length;
  return { row: to, col: Math.min(there - 1, Math.floor(((col + 0.5) / size) * there)) };
}

/** Whether a number field can hold this text while it is being written. */
export const isNumberDraft = (s: string): boolean => /^-?\d*\.?\d*$/.test(s);
