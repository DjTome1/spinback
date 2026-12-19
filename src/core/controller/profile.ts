/**
 * Controller profile: how to decode the raw HID report of a turntable.
 * Mirrors `src-tauri/src/hid/profile.rs` — keep both in sync (JSON is camelCase).
 * Nothing here is hard-coded for a specific device: every value is discovered
 * by the HID Inspector mapping wizard.
 */

import type { ControllerCalibration } from './calibration';

export const PROFILE_VERSION = 1;

export const BUTTON_IDS = [
  'green',
  'red',
  'blue',
  'euphoria',
  'start',
  'select',
  'ps',
  'up',
  'down',
  'left',
  'right',
] as const;
export type ButtonId = (typeof BUTTON_IDS)[number];

export const AXIS_IDS = ['platter', 'fader', 'knob'] as const;
export type AxisId = (typeof AXIS_IDS)[number];

/** A button is pressed when `(report[byte] & mask) === value`. Covers plain bits, active-low bits and hat-switch values. */
export interface ButtonMapping {
  byte: number;
  mask: number;
  value: number;
}

export type AxisEncoding = 'unsigned' | 'twosComplement';

/**
 * An axis value is read from 1 byte (width 8) or 2 bytes (width 16, little/big endian),
 * masked with `bitMask`, optionally reinterpreted as two's complement.
 * `min`/`center`/`max` are raw values; `max` is the "positive" end (platter forward,
 * fader right, knob max) and may be numerically smaller than `min` (reversed axis).
 */
export interface AxisMapping {
  byte: number;
  width: 8 | 16;
  littleEndian: boolean;
  bitMask: number;
  encoding: AxisEncoding;
  min: number;
  center: number;
  max: number;
  /** Endless control (e.g. effects knob): the raw value wraps from max back to min. */
  wraps?: boolean;
  /**
   * Jitter filter, in raw units (0/absent = off). Changes not larger than this are ignored
   * (hysteresis), and values this close to min/center/max snap onto them (not for `wraps`).
   * Mirrored in the Rust decoder (`AxisMapping::step`).
   */
  deadband?: number;
}

export interface DeviceId {
  vendorId: number;
  productId: number;
  product?: string;
  usagePage?: number;
  usage?: number;
}

export interface ControllerProfile {
  version: typeof PROFILE_VERSION;
  device: DeviceId;
  buttons: Partial<Record<ButtonId, ButtonMapping>>;
  axes: Partial<Record<AxisId, AxisMapping>>;
  createdAt: string;
  /** Measured by the calibration screen (M4); absent = defaults. Opaque to Rust. */
  calibration?: ControllerCalibration;
}

export function isButtonPressed(report: ArrayLike<number>, m: ButtonMapping): boolean {
  const b = report[m.byte];
  return b !== undefined && (b & m.mask) === m.value;
}

function maskBits(mask: number): number {
  let bits = 0;
  while (mask > 0) {
    bits += mask & 1;
    mask >>>= 1;
  }
  return bits;
}

/** Raw (masked, sign-decoded) axis value, or undefined if the report is too short. */
export function readAxisRaw(report: ArrayLike<number>, a: AxisMapping): number | undefined {
  let raw: number;
  if (a.width === 8) {
    const b = report[a.byte];
    if (b === undefined) return undefined;
    raw = b;
  } else {
    const b0 = report[a.byte];
    const b1 = report[a.byte + 1];
    if (b0 === undefined || b1 === undefined) return undefined;
    raw = a.littleEndian ? b0 | (b1 << 8) : (b0 << 8) | b1;
  }
  raw &= a.bitMask;
  if (a.encoding === 'twosComplement') {
    const bits = maskBits(a.bitMask);
    if (raw >= 1 << (bits - 1)) raw -= 1 << bits;
  }
  return raw;
}

/** Signed step between two raw readings of a wrapping axis (shortest way round). */
export function wrapDelta(from: number, to: number, modulo: number): number {
  let d = to - from;
  if (d > modulo / 2) d -= modulo;
  if (d < -modulo / 2) d += modulo;
  return d;
}

/** Raw value snapped onto min/center/max when within the deadband. */
export function snapRaw(raw: number, a: AxisMapping): number {
  const db = a.deadband ?? 0;
  if (db <= 0 || a.wraps) return raw;
  for (const anchor of [a.min, a.center, a.max]) if (Math.abs(raw - anchor) <= db) return anchor;
  return raw;
}

/**
 * Jitter filter step: given the last emitted (snapped) raw value, returns the new value
 * to emit, or undefined if the change is just noise. Snapping onto an anchor always emits,
 * so the ends and the centre are always reached exactly.
 */
export function filterAxis(
  prev: number | undefined,
  raw: number,
  a: AxisMapping,
): number | undefined {
  const s = snapRaw(raw, a);
  if (prev === undefined) return s;
  if (s === prev) return undefined;
  const db = a.deadband ?? 0;
  if (db <= 0) return s;
  if (!a.wraps && (s === a.min || s === a.center || s === a.max)) return s;
  const d = a.wraps ? wrapDelta(prev, s, a.bitMask + 1) : s - prev;
  return Math.abs(d) <= db ? undefined : s;
}

/**
 * Piecewise-linear normalisation to [-1, 1]: center → 0, max → +1, min → -1.
 * Works for reversed axes (max < center < min).
 */
export function normalizeSigned(
  raw: number,
  a: Pick<AxisMapping, 'min' | 'center' | 'max'>,
): number {
  const d = raw - a.center;
  if (d === 0) return 0;
  const toMax = a.max - a.center;
  const toMin = a.min - a.center;
  let v: number;
  if (toMax !== 0 && Math.sign(d) === Math.sign(toMax)) v = d / toMax;
  else if (toMin !== 0) v = -d / toMin;
  else v = 0;
  return Math.max(-1, Math.min(1, v));
}

/** Same as normalizeSigned, mapped to [0, 1] (min → 0, center → 0.5, max → 1). */
export function normalizeUnit(raw: number, a: Pick<AxisMapping, 'min' | 'center' | 'max'>): number {
  return (normalizeSigned(raw, a) + 1) / 2;
}

function isByteIndex(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < 4096;
}

/** Light structural validation of a profile loaded from disk. Returns a list of problems (empty = ok). */
export function validateProfile(p: unknown): string[] {
  const errors: string[] = [];
  if (typeof p !== 'object' || p === null) return ['profile is not an object'];
  const o = p as Record<string, unknown>;
  if (o.version !== PROFILE_VERSION) errors.push(`unsupported version ${String(o.version)}`);
  const dev = o.device as Record<string, unknown> | undefined;
  if (!dev || typeof dev.vendorId !== 'number' || typeof dev.productId !== 'number')
    errors.push('device.vendorId/productId missing');
  const buttons = (o.buttons ?? {}) as Record<string, unknown>;
  for (const [id, m] of Object.entries(buttons)) {
    if (!(BUTTON_IDS as readonly string[]).includes(id)) errors.push(`unknown button ${id}`);
    const b = m as Partial<ButtonMapping>;
    if (!isByteIndex(b.byte) || typeof b.mask !== 'number' || typeof b.value !== 'number')
      errors.push(`button ${id}: invalid mapping`);
  }
  const axes = (o.axes ?? {}) as Record<string, unknown>;
  for (const [id, m] of Object.entries(axes)) {
    if (!(AXIS_IDS as readonly string[]).includes(id)) errors.push(`unknown axis ${id}`);
    const a = m as Partial<AxisMapping>;
    if (
      !isByteIndex(a.byte) ||
      (a.width !== 8 && a.width !== 16) ||
      typeof a.bitMask !== 'number' ||
      typeof a.min !== 'number' ||
      typeof a.center !== 'number' ||
      typeof a.max !== 'number'
    )
      errors.push(`axis ${id}: invalid mapping`);
  }
  return errors;
}
