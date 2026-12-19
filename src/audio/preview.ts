/**
 * Song previews (map selection, menu music). Separate from the game's song chain:
 * - the audio is read straight from the map folder or from inside the `.osz` (no extraction);
 * - a significant segment (osu!'s PreviewTime, else 40 % into the song) loops with fades;
 * - one preview at a time: a new request cancels a pending load and fades the old one out
 *   before the new one starts (no overlap); stale loads never start late.
 * The menu's jukebox uses the same player in `full` mode: the whole song, with pause, seek
 * and a callback at its end.
 */
import { tr } from '../core/i18n';
import { invoke } from '../native';
import { getAudioEngine } from './engine';

const FADE_IN_S = 1;
const FADE_OUT_S = 0.35;
const LOOP_FADE_S = 1.5;
const SEGMENT_S = 30;
const FALLBACK_SHARE = 0.4;
const CACHE_SIZE = 4;

export interface PreviewTrack {
  /** Difficulty id (its files are read through the library). */
  id: string;
  audioFilename: string;
  previewTime: number;
  title: string;
  artist: string;
}

export type PreviewState = 'idle' | 'loading' | 'playing' | 'paused' | 'error';
/** `loop`: the preview segment, looping. `full`: the whole song once (jukebox). */
export type PreviewMode = 'loop' | 'full';

export interface PlayOptions {
  mode?: PreviewMode;
  /** Full mode: start at the preview point (default) or at the beginning. */
  from?: 'preview' | 'start';
  /** Full mode: called when the song reaches its end. */
  onEnded?: () => void;
}

const PAUSE_FADE_S = 0.12;
const SEEK_FADE_S = 0.05;

type Listener = () => void;

class PreviewPlayer {
  state: PreviewState = 'idle';
  track: PreviewTrack | null = null;
  error: string | null = null;
  mode: PreviewMode = 'loop';
  /** Length of the loaded song, in seconds (0 until loaded). */
  duration = 0;
  private buffer: AudioBuffer | null = null;
  private onEnded: (() => void) | null = null;
  /** Song position `startOffset` played at context time `startedAt`. */
  private startedAt = 0;
  private startOffset = 0;
  private segment = { from: 0, length: 0 };
  private pausedAt = 0;
  private readonly engine = getAudioEngine();
  private readonly bus: GainNode;
  private token = 0;
  private current: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private loopTimer = 0;
  private readonly cache = new Map<string, Promise<AudioBuffer>>();
  private readonly listeners = new Set<Listener>();

  constructor() {
    this.bus = this.engine.ctx.createGain();
    this.engine.connectToMaster(this.bus);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(state: PreviewState, error: string | null = null) {
    this.state = state;
    this.error = error;
    for (const fn of this.listeners) fn();
  }

  setVolume(v: number) {
    this.bus.gain.setTargetAtTime(Math.max(0, Math.min(1, v)), this.engine.ctx.currentTime, 0.05);
  }

  isPlaying(id: string): boolean {
    return this.track?.id === id && (this.state === 'playing' || this.state === 'loading');
  }

  /** Current position in the song, in seconds. */
  position(): number {
    if (this.state === 'paused') return this.pausedAt;
    if (this.state !== 'playing') return 0;
    const p = this.startOffset + (this.engine.ctx.currentTime - this.startedAt);
    return Math.max(0, Math.min(this.duration, p));
  }

  private load(track: PreviewTrack): Promise<AudioBuffer> {
    const key = `${track.id}/${track.audioFilename}`;
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const p = invoke<ArrayBuffer>('library_read_file', { id: track.id, name: track.audioFilename })
      .then((bytes) => this.engine.ctx.decodeAudioData(bytes))
      .catch((e: unknown) => {
        this.cache.delete(key);
        throw e instanceof Error ? e : new Error(String(e));
      });
    this.cache.set(key, p);
    while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    return p;
  }

  /** Starts the preview of `track` (replacing any other). */
  async play(track: PreviewTrack, options: PlayOptions = {}): Promise<void> {
    const token = ++this.token;
    this.track = track;
    this.mode = options.mode ?? 'loop';
    this.onEnded = options.onEnded ?? null;
    this.buffer = null;
    this.duration = 0;
    const fadeDone = this.fadeOutCurrent(FADE_OUT_S);
    if (!track.audioFilename) {
      this.set('error', tr('audio.theMapDoesNotNameAn'));
      return;
    }
    this.set('loading');
    let buffer: AudioBuffer;
    try {
      buffer = await this.load(track);
      await this.engine.resume();
      await fadeDone;
    } catch (e) {
      if (token === this.token) this.set('error', String(e instanceof Error ? e.message : e));
      return;
    }
    if (token !== this.token) return;
    const duration = buffer.duration;
    this.buffer = buffer;
    this.duration = duration;
    const from = Math.min(
      Math.max(0, duration - 5),
      track.previewTime >= 0 ? track.previewTime / 1000 : duration * FALLBACK_SHARE,
    );
    if (this.mode === 'full') {
      const start = options.from === 'start' ? 0 : from;
      this.startFull(token, buffer, start, start > 0.5 ? FADE_IN_S : 0.02);
    } else {
      const length = Math.max(3, Math.min(SEGMENT_S, duration - from));
      this.segment = { from, length };
      this.startSegment(token, buffer, from, length);
    }
    this.set('playing');
  }

  /** Full mode: plays from `from` to the end, then calls `onEnded`. */
  private startFull(token: number, buffer: AudioBuffer, from: number, fadeIn: number) {
    const ctx = this.engine.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    src.connect(gain).connect(this.bus);
    const t = ctx.currentTime + 0.02;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(1, t + fadeIn);
    src.start(t, from);
    this.startedAt = t;
    this.startOffset = from;
    this.current = { src, gain };
    src.onended = () => {
      // Stopped on purpose (pause, seek, another song) → `current` was already replaced.
      if (token !== this.token || this.current?.src !== src) return;
      this.current = null;
      src.disconnect();
      if (this.onEnded) this.onEnded();
      else this.set('idle');
    };
  }

  /** Pauses (the position is kept). */
  pause() {
    if (this.state !== 'playing') return;
    this.pausedAt = this.position();
    void this.fadeOutCurrent(PAUSE_FADE_S);
    this.set('paused');
  }

  /** Resumes after `pause`. */
  resume() {
    if (this.state !== 'paused' || !this.buffer) return;
    void this.engine.resume();
    if (this.mode === 'full') this.startFull(this.token, this.buffer, this.pausedAt, PAUSE_FADE_S);
    else this.startSegment(this.token, this.buffer, this.segment.from, this.segment.length);
    this.set('playing');
  }

  /** Full mode: jumps to `seconds`. */
  seek(seconds: number) {
    if (this.mode !== 'full' || !this.buffer) return;
    const to = Math.max(0, Math.min(this.duration - 0.25, seconds));
    if (this.state === 'paused') {
      this.pausedAt = to;
      this.set('paused');
    } else if (this.state === 'playing') {
      void this.fadeOutCurrent(SEEK_FADE_S);
      this.startFull(this.token, this.buffer, to, SEEK_FADE_S);
      this.set('playing');
    }
  }

  private startSegment(token: number, buffer: AudioBuffer, from: number, length: number) {
    if (token !== this.token) return;
    const ctx = this.engine.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    src.connect(gain).connect(this.bus);
    const t = ctx.currentTime + 0.02;
    const fadeOut = Math.min(LOOP_FADE_S, length / 3);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(1, t + Math.min(FADE_IN_S, length / 3));
    gain.gain.setValueAtTime(1, t + length - fadeOut);
    gain.gain.linearRampToValueAtTime(0, t + length);
    src.start(t, from, length + 0.05);
    this.startedAt = t;
    this.startOffset = from;
    this.current = { src, gain };
    window.clearTimeout(this.loopTimer);
    this.loopTimer = window.setTimeout(
      () => this.startSegment(token, buffer, from, length),
      (length + 0.3) * 1000,
    );
  }

  /** Fades the playing preview out; resolves when it is silent. */
  private fadeOutCurrent(seconds: number): Promise<void> {
    window.clearTimeout(this.loopTimer);
    const cur = this.current;
    this.current = null;
    if (!cur) return Promise.resolve();
    const t = this.engine.ctx.currentTime;
    const g = cur.gain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + seconds);
    return new Promise((resolve) =>
      window.setTimeout(() => {
        try {
          cur.src.stop();
        } catch {
          // already stopped
        }
        cur.src.disconnect();
        resolve();
      }, seconds * 1000),
    );
  }

  /** Stops (with a short fade, or at once with 0). */
  stop(fade = FADE_OUT_S) {
    this.token++;
    void this.fadeOutCurrent(fade);
    this.track = null;
    this.buffer = null;
    this.onEnded = null;
    this.set('idle');
  }
}

let player: PreviewPlayer | null = null;

export function getPreview(): PreviewPlayer {
  player ??= new PreviewPlayer();
  return player;
}
