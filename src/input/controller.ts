/**
 * The owner of a HID device: one service for the turntable of the app and, only while a game
 * for two asks for it, one for the second turntable (same model, same profile). In automatic mode it opens the device that
 * matches the saved profile (and reconnects when it is plugged back in), keeps the Rust
 * and browser clocks in sync, and forwards the decoded events to its subscribers (game,
 * menus, calibration). The HID Inspector takes it over in manual mode to open any device.
 * Every open/close goes through one queue, so they never race.
 */
import { tr } from '../core/i18n';
import type { ButtonId, ControllerProfile } from '../core/controller/profile';
import {
  closeDevice,
  listDevices,
  loadProfile,
  openDevice,
  type HidDeviceInfo,
  type HidMessage,
  type OpenedDevice,
} from './hidBridge';
import { RustClock } from './rustClock';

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
/** A second turntable is closed this long after its last user leaves. */
const LINGER_MS = 1500;

/** `taken` = the device of the other service: two of the same model differ by their path. */
export function pickDevice(
  list: readonly HidDeviceInfo[],
  p: ControllerProfile,
  taken: string | null = null,
): HidDeviceInfo | undefined {
  const same = list.filter(
    (d) => d.vendorId === p.device.vendorId && d.productId === p.device.productId,
  );
  // Another interface of the same turntable must not pass for a second one.
  const exact = same.filter(
    (d) => d.usagePage === p.device.usagePage && d.usage === p.device.usage,
  );
  return (exact.length > 0 ? exact : same).find((d) => d.path !== taken);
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
  /** Shared by the services: while one connects, the other does not choose. */
  private static queue: Promise<unknown> = Promise.resolve();
  /** Bumped on every open/close: messages from an older channel are dropped. */
  private generation = 0;
  private rawRequests = 0;
  private openedRaw = false;
  private started = false;
  private readonly clock = new RustClock();
  private timer = 0;
  private users = 0;

  /** `slot`: 0 = the turntable of the app, 1 = the second player's. */
  constructor(readonly slot: 0 | 1 = 0) {}

  start(): void {
    if (this.started) return;
    this.started = true;
    this.timer = window.setInterval(() => this.tick(), RETRY_MS);
    void this.reloadProfile();
  }

  /** Runs while somebody uses it (second turntable); call the returned function when done. */
  acquire(): () => void {
    this.users++;
    this.start();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.users--;
      window.setTimeout(() => this.users === 0 && this.stop(), LINGER_MS);
    };
  }

  private stop(): void {
    if (!this.started) return;
    this.started = false;
    window.clearInterval(this.timer);
    void this.serial(async () => {
      if (this.started) return;
      this.generation++;
      await closeDevice(this.slot).catch(() => undefined);
      this.pressed.clear();
      this.fader = null;
      this.setState({ status: 'starting', device: null });
    });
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
    return this.clock.toPerf(tUs);
  }

  get syncRttMs(): number {
    return this.clock.rttMs;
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
      await closeDevice(this.slot);
      this.setState({ device: null });
    });
  }

  /** Leaves manual mode and goes back to the profile's device. */
  endManual(): Promise<void> {
    this.manualHandler = null;
    void this.serial(async () => {
      this.generation++;
      await closeDevice(this.slot);
      this.setState({ status: 'searching', device: null });
    });
    return this.connect(true);
  }

  // --- internals ---

  private tick() {
    const s = this.state.status;
    if (s === 'searching') void this.connect(false);
    else if (s === 'connected' && this.clock.stale) void this.clock.resync();
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = ControllerService.queue.then(fn, fn);
    ControllerService.queue = p.catch(() => undefined);
    return p;
  }

  private connect(force: boolean): Promise<void> {
    return this.serial(async () => {
      if (this.state.status === 'manual' || !this.started) return;
      const profile = this.state.profile;
      if (!profile) {
        this.setState({ status: 'noProfile', device: null });
        return;
      }
      if (!force && this.state.status === 'connected') return;
      const taken = services[this.slot === 0 ? 1 : 0]?.state.device?.path;
      const device = pickDevice(await listDevices().catch(() => []), profile, taken);
      if (!device) {
        this.setState({ status: 'searching', device: null });
        return;
      }
      try {
        await this.open(device.path, this.rawRequests > 0);
        this.setState({ status: 'connected', device, error: null });
        await this.clock.resync();
      } catch (e) {
        this.setState({ status: 'searching', device: null, error: String(e) });
      }
    });
  }

  private async open(path: string, raw: boolean): Promise<OpenedDevice> {
    const gen = ++this.generation;
    this.pressed.clear();
    const res = await openDevice(this.slot, path, raw, (m) => {
      if (gen === this.generation) this.onMessage(m);
    });
    this.openedRaw = raw;
    return res;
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

const services: [ControllerService | null, ControllerService | null] = [null, null];

/** The turntable of the app, or the second one (`slot` 1, see `acquire`). */
export function getController(slot: 0 | 1 = 0): ControllerService {
  return (services[slot] ??= new ControllerService(slot));
}
