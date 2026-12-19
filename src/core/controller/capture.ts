/**
 * Diagnostic HID capture: raw reports recorded while the user performs one
 * action per step. Saved as JSON so the mapping heuristics can be tuned on
 * real data (and captures can become test fixtures).
 */
import type { DeviceId } from './profile';

export const CAPTURE_VERSION = 1;

/** One report: milliseconds since the step started, bytes as a hex string. */
export type CapturedReport = [tMs: number, hex: string];

export interface CaptureStep {
  id: string;
  instruction: string;
  durationMs: number;
  reports: CapturedReport[];
}

export interface HidCapture {
  kind: 'spinback-hid-capture';
  version: typeof CAPTURE_VERSION;
  createdAt: string;
  device: DeviceId;
  steps: CaptureStep[];
}

export function toHex(report: readonly number[]): string {
  return report.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex: string): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

export interface ByteChange {
  byte: number;
  /** Bits that changed at least once relative to the first report. */
  mask: number;
  /** Distinct values seen (sorted, capped). */
  values: number[];
}

const MAX_VALUES = 12;

/** Which bytes/bits changed during a recording, relative to its first report. */
export function changedBytes(reports: readonly (readonly number[])[]): ByteChange[] {
  const first = reports[0];
  if (!first) return [];
  const len = reports.reduce((m, r) => Math.max(m, r.length), 0);
  const out: ByteChange[] = [];
  for (let i = 0; i < len; i++) {
    const ref = first[i] ?? 0;
    let mask = 0;
    const values = new Set<number>();
    for (const r of reports) {
      const v = r[i] ?? 0;
      mask |= v ^ ref;
      values.add(v);
    }
    if (mask)
      out.push({ byte: i, mask, values: [...values].sort((a, b) => a - b).slice(0, MAX_VALUES) });
  }
  return out;
}
