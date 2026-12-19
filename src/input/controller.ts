/**
 * The app's single owner of the HID device. In automatic mode it opens the device that
 * matches the saved profile (and reconnects when it is plugged back in), keeps the Rust
 * and browser clocks in sync, and forwards the decoded events to its subscribers (game,
 * menus, calibration). The HID Inspector takes it over in manual mode to open any device.
 * Every open/close goes through one queue, so they never race.
 */
import { tr } from '../core/i18n';
import type { ButtonId, ControllerProfile } from '../core/controller/profile';
import { ClockSync } from '../core/input/clockSync';
import {
  closeDevice,
  listDevices,
  loadProfile,
  nowUs,
  openDevice,
  type HidDeviceInfo,
  type HidMessage,
  type OpenedDevice,
} from './hidBridge';

export type ControllerStatus =
  | 'starting'
  /** No saved profile: the mapping must be done in the HID Inspector. */
  | 'noProfile'
  /** Profile saved, device not plugged in (retrying). */
  | 'searching'
  | 'connected'
  /** The HID Inspector is in control. */
  | 'manual';

export interface ControllerState {
  status: ControllerStatus;
  device: HidDeviceInfo | null;
  profile: ControllerProfile | null;
  error: string | null;
}

const RETRY_MS = 2000;
const RESYNC_MS = 10_000;
const SYNC_SAMPLES = 6;

function pickDevice(list: HidDeviceInfo[], p: ControllerProfile): HidDeviceInfo | undefined {
  const same = list.filter(
    (d) => d.vendorId === p.device.vendorId && d.productId === p.device.productId,
  );
  return (
    same.find((d) => d.usagePage === p.device.usagePage && d.usage === p.device.usage) ?? same[0]
  );
}

export class ControllerService {
  state: ControllerState = { status: 'starting', device: null, profile: null, error: null };
  /** Buttons currently held (decoded events). */
  readonly pressed = new Set<ButtonId>();
  /** Last crossfader position (0..1), null before the first reading. */
  fader: number | null = null;
  private readonly stateListeners = new Set<() => void>();
  private readonly listeners = new Set<(m: HidMessage) => void>();
  private manualHandler: ((m: HidMessage) => void) | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  /** Bumped on every open/close: messages from an older channel are dropped. */
  private generation = 0;
  private rawRequests = 0;
  private openedRaw = false;
  private started = false;
  private readonly sync = new ClockSync();
  private lastSync = -Infinity;

  start(): void {
    if (this.started) return;
    this.started = true;
    window.setInterval(() => this.tick(), RETRY_MS);
    void this.reloadProfile();
  }

  /** Subscribes to every message of the open device; returns the unsubscribe function. */
  subscribe(fn: (m: HidMessage) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onStateChange(fn: () => void): () => void {
    this.stateListeners.add(fn);
    return () => this.stateListeners.delete(fn);
  }

  /** performance.now() time of an event timestamp from Rust. */
  toPerf(tUs: number): number {
    return this.sync.toPerf(tUs, performance.now());
  }

  get syncRttMs(): number {
    return this.sync.bestRttMs;
  }

  /** Asks for raw reports too (calibration); call the returned function when done. */
  wantRaw(): () => void {
    this.rawRequests++;
    if (this.state.status === 'connected' && !this.openedRaw) void this.connect(true);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.rawRequests--;
      // Back to decoded events only (less IPC traffic in game), unless asked again soon.
      window.setTimeout(() => {
        if (this.rawRequests === 0 && this.openedRaw && this.state.status === 'connected')
          void this.connect(true);
      }, 1000);
    };
  }

  async reloadProfile(): Promise<void> {
    try {
      this.setState({ profile: await loadProfile(), error: null });
    } catch (e) {
      this.setState({
        profile: null,
        error: tr('controller.invalidControllerProfile', { error: String(e) }),
      });
    }
    await this.connect(true);
  }

  /** A new profile was saved (wizard or calibration): Rust already uses it. */
  setProfile(profile: ControllerProfile): void {
    this.setState({ profile, error: null });
  }

  // --- HID Inspector (manual mode) ---

  openManual(path: string, handler: (m: HidMessage) => void): Promise<OpenedDevice> {
    return this.serial(async () => {
      this.manualHandler = handler;
      this.setState({ status: 'manual' });
      const res = await this.open(path, true);
      const list = await listDevices().catch(() => []);
      this.setState({ device: list.find((d) => d.path === path) ?? null });
      return res;
    });
  }

  closeManual(): Promise<void> {
    return this.serial(async () => {
      this.generation++;
      await closeDevice();
      this.setState({ device: null });
    });
  }

  /** Leaves manual mode and goes back to the profile's device. */
  endManual(): Promise<void> {
    this.manualHandler = null;
    void this.serial(async () => {
      this.generation++;
      await closeDevice();
      this.setState({ status: 'searching', device: null });
    });
    return this.connect(true);
  }

  // --- internals ---

  private tick() {
    const s = this.state.status;
    if (s === 'searching') void this.connect(false);
    else if (s === 'connected' && performance.now() - this.lastSync > RESYNC_MS) void this.resync();
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private connect(force: boolean): Promise<void> {
    return this.serial(async () => {
      if (this.state.status === 'manual') return;
      const profile = this.state.profile;
      if (!profile) {
        this.setState({ status: 'noProfile', device: null });
        return;
      }
      if (!force && this.state.status === 'connected') return;
      const device = pickDevice(await listDevices().catch(() => []), profile);
      if (!device) {
        this.setState({ status: 'searching', device: null });
        return;
      }
      try {
        await this.open(device.path, this.rawRequests > 0);
        this.setState({ status: 'connected', device, error: null });
        await this.resync();
      } catch (e) {
        this.setState({ status: 'searching', device: null, error: String(e) });
      }
    });
  }

  private async open(path: string, raw: boolean): Promise<OpenedDevice> {
    const gen = ++this.generation;
    this.pressed.clear();
    const res = await openDevice(path, raw, (m) => {
      if (gen === this.generation) this.onMessage(m);
    });
    this.openedRaw = raw;
    return res;
  }

  private async resync() {
    this.lastSync = performance.now();
    for (let i = 0; i < SYNC_SAMPLES; i++) {
      const perfBefore = performance.now();
      const rustUs = await nowUs();
      this.sync.add({ perfBefore, rustUs, perfAfter: performance.now() });
    }
  }

  private onMessage(m: HidMessage) {
    switch (m.type) {
      case 'buttonDown':
        this.pressed.add(m.button);
        break;
      case 'buttonUp':
        this.pressed.delete(m.button);
        break;
      case 'fader':
        this.fader = m.value;
        break;
      case 'error':
      case 'closed':
        if (this.state.status === 'connected') {
          this.pressed.clear();
          this.setState({
            status: 'searching',
            device: null,
            error: m.type === 'error' ? m.message : null,
          });
        }
        break;
    }
    this.manualHandler?.(m);
    for (const fn of this.listeners) fn(m);
  }

  private setState(patch: Partial<ControllerState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.stateListeners) fn();
  }
}

let instance: ControllerService | null = null;

export function getController(): ControllerService {
  instance ??= new ControllerService();
  return instance;
}
