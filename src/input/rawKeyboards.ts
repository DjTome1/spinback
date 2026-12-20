/**
 * Two keyboards told apart: Rust reads them one by one (Raw Input), since the browser merges
 * them. `acquire()` starts the reading, the returned function stops it. Each player's keyboard
 * is the one they pressed a key on when asked (kept until the app closes).
 */
import { Channel } from '@tauri-apps/api/core';
import { invoke } from '../native';
import type { InputEvent, InputSource } from './inputSource';
import { KeyHolder, type KeyLayout } from './keyLayouts';
import { RustClock } from './rustClock';
import { codeOfScan } from './scancodes';

interface KeyMessage {
  tUs: number;
  keyboard: number;
  scan: number;
  extended: boolean;
  down: boolean;
}

export interface RawKey {
  keyboard: number;
  /** `KeyboardEvent.code`. */
  code: string;
  down: boolean;
  /** performance.now() time of the key. */
  time: number;
}

/** Closed this long after the last user leaves: the lobby hands over to the game. */
const LINGER_MS = 1500;

export class RawKeyboards {
  /** The keyboard of each player; null = still to be chosen. */
  assigned: [number | null, number | null] = [null, null];
  error: string | null = null;
  private readonly clock = new RustClock();
  private readonly listeners = new Set<(k: RawKey) => void>();
  private readonly changes = new Set<() => void>();
  private users = 0;
  private open = false;
  private queue: Promise<void> = Promise.resolve();

  acquire(): () => void {
    this.users++;
    this.update();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.users--;
      window.setTimeout(() => this.update(), LINGER_MS);
    };
  }

  subscribe(fn: (k: RawKey) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onChange(fn: () => void): () => void {
    this.changes.add(fn);
    return () => this.changes.delete(fn);
  }

  get ready(): boolean {
    return this.assigned.every((k) => k !== null);
  }

  /** Forgets who has which keyboard: the next keys say it again. */
  reassign() {
    this.assigned = [null, null];
    this.changed();
  }

  swap() {
    this.assigned = [this.assigned[1], this.assigned[0]];
    this.changed();
  }

  private update() {
    this.queue = this.queue.then(async () => {
      const want = this.users > 0;
      if (want === this.open) return;
      this.open = want;
      if (!want) return void (await invoke('keyboards_close').catch(() => undefined));
      try {
        await this.clock.resync();
        const channel = new Channel<KeyMessage>();
        channel.onmessage = (m) => this.onKey(m);
        await invoke('keyboards_open', { onKey: channel });
        this.error = null;
      } catch (e) {
        this.open = false;
        this.error = String(e);
      }
      this.changed();
    });
  }

  private onKey(m: KeyMessage) {
    const code = codeOfScan(m.scan, m.extended);
    if (!code) return;
    if (this.clock.stale) void this.clock.resync();
    const key = { keyboard: m.keyboard, code, down: m.down, time: this.clock.toPerf(m.tUs) };
    const free = this.assigned.indexOf(null);
    if (free >= 0 && m.down && !this.assigned.includes(m.keyboard)) {
      this.assigned[free] = m.keyboard;
      this.changed();
    }
    for (const fn of this.listeners) fn(key);
  }

  private changed() {
    for (const fn of this.changes) fn();
  }
}

let instance: RawKeyboards | null = null;

export function getRawKeyboards(): RawKeyboards {
  instance ??= new RawKeyboards();
  return instance;
}

/** The keyboard of one of the two players. */
export class RawKeyboardInput implements InputSource {
  private off: (() => void) | null = null;
  private readonly keys: KeyHolder;

  constructor(
    private readonly player: 0 | 1,
    layout: KeyLayout,
    private readonly source: RawKeyboards = getRawKeyboards(),
  ) {
    this.keys = new KeyHolder(layout);
  }

  start(listener: (e: InputEvent) => void) {
    this.stop();
    const release = this.source.acquire();
    const off = this.source.subscribe((k) => {
      if (k.keyboard !== this.source.assigned[this.player]) return;
      const button = this.keys.feed(k.code, k.down);
      if (button) listener({ button, down: k.down, time: k.time });
    });
    this.off = () => {
      off();
      release();
    };
  }

  stop() {
    this.off?.();
    this.off = null;
    this.keys.clear();
  }
}
