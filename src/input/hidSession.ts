/**
 * Mutable state of the open HID device, fed by Channel messages.
 * UI components read it on animation frames instead of re-rendering per report.
 */
import { localizeNative, tr } from '../core/i18n';
import type { ButtonId } from '../core/controller/profile';
import type { HidMessage } from './hidBridge';

export interface LogEntry {
  tUs: number;
  text: string;
}

const LOG_SIZE = 60;

export class HidSession {
  latest: number[] = [];
  /** performance.now() of the last change of each byte. */
  lastChangeAt: number[] = [];
  everChanged: boolean[] = [];
  reportsPerSec = 0;
  changedPerSec = 0;
  decoding = false;
  error: string | null = null;
  open = false;

  pressed = new Set<ButtonId>();
  platter = 0;
  platterPeak = 0;
  fader: number | null = null;
  knob: number | null = null;
  platterEventsPerSec = 0;
  log: LogEntry[] = [];

  private platterCount = 0;
  private platterWindowStart = performance.now();
  private rawListeners = new Set<(report: number[], tUs: number) => void>();

  reset(): void {
    this.latest = [];
    this.lastChangeAt = [];
    this.everChanged = [];
    this.reportsPerSec = this.changedPerSec = 0;
    this.decoding = false;
    this.error = null;
    this.pressed.clear();
    this.platter = this.platterPeak = 0;
    this.fader = this.knob = null;
    this.log = [];
  }

  onRaw(fn: (report: number[], tUs: number) => void): () => void {
    this.rawListeners.add(fn);
    return () => this.rawListeners.delete(fn);
  }

  private pushLog(tUs: number, text: string): void {
    this.log.unshift({ tUs, text });
    if (this.log.length > LOG_SIZE) this.log.length = LOG_SIZE;
  }

  handle = (m: HidMessage): void => {
    switch (m.type) {
      case 'raw': {
        const now = performance.now();
        for (let i = 0; i < m.data.length; i++) {
          if (this.latest[i] !== m.data[i] && this.latest.length > 0) {
            this.lastChangeAt[i] = now;
            this.everChanged[i] = true;
          }
        }
        this.latest = m.data;
        for (const fn of this.rawListeners) fn(m.data, m.tUs);
        break;
      }
      case 'buttonDown':
        this.pressed.add(m.button);
        this.pushLog(m.tUs, `▼ ${m.button}`);
        break;
      case 'buttonUp':
        this.pressed.delete(m.button);
        this.pushLog(m.tUs, `▲ ${m.button}`);
        break;
      case 'platter': {
        this.platter = m.value;
        if (Math.abs(m.value) > Math.abs(this.platterPeak)) this.platterPeak = m.value;
        this.platterCount++;
        const now = performance.now();
        if (now - this.platterWindowStart >= 1000) {
          this.platterEventsPerSec = Math.round(
            (this.platterCount * 1000) / (now - this.platterWindowStart),
          );
          this.platterCount = 0;
          this.platterWindowStart = now;
        }
        if (m.value !== 0)
          this.pushLog(m.tUs, tr('controller.platter', { value: m.value.toFixed(3) }));
        break;
      }
      case 'fader':
        this.fader = m.value;
        this.pushLog(m.tUs, `fader ${m.value.toFixed(3)}`);
        break;
      case 'knob':
        this.knob = m.value;
        this.pushLog(m.tUs, tr('controller.knob', { value: m.value.toFixed(3) }));
        break;
      case 'stats':
        this.reportsPerSec = m.reportsPerSec;
        this.changedPerSec = m.changedPerSec;
        this.decoding = m.decoding;
        break;
      case 'error':
        this.error = localizeNative(m.message);
        break;
      case 'closed':
        this.open = false;
        break;
    }
  };
}
