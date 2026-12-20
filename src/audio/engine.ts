/**
 * Web Audio engine (spec §10.1): one AudioContext for the whole app.
 * Chain: song source → "error" low-pass → "fader" low-pass (wrong crossfader zone) →
 * knob filter (effect zones) → duck gain (scratch segments) → song gain → master → output. The scratch voice (`scratch.ts`) joins at the master.
 */
import { tr } from '../core/i18n';
import { comboBreakSample } from '../core/audio/synth';
import { convertFileSrc } from '@tauri-apps/api/core';
import type { ClockSample } from '../core/game/clock';
import { md5Hex } from '../core/util/md5';

export interface LoadedAudio {
  buffer: AudioBuffer;
  /** MD5 of the file bytes (analysis cache key, chart `audio.md5`). */
  md5: string;
}

/** Ducking ramps (spec §8.4: 30 ms). */
const DUCK_RAMP_S = 0.03;

/** The "error" low-pass: closed this far on a miss, then reopened. */
const MUFFLE_HZ = 700;
const OPEN_HZ = 20000;
const MUFFLE_HOLD_S = 0.12;
const MUFFLE_RELEASE_S = 0.12;
const PREVIEW_FADE_S = 0.6;
/** Crossfader in the wrong zone: the song is slightly muffled (spec §9.3). */
const FADER_WRONG_HZ = 1400;
const FADER_RAMP_S = 0.06;
/** Knob effect (spec §11.1): a resonant low-pass swept from open down to this. */
const KNOB_MIN_HZ = 350;
const KNOB_Q = { open: 0.7, closed: 7 };
const KNOB_SMOOTH_S = 0.015;
const BUFFER_CACHE_SIZE = 3;

/** The latency option is needed before settings.json is read: a copy lives in localStorage. */
export const LATENCY_STORAGE_KEY = 'spinback.audioLatency';

function storedLatency(): AudioContextLatencyCategory {
  try {
    const v = window.localStorage.getItem(LATENCY_STORAGE_KEY);
    if (v === 'interactive' || v === 'balanced' || v === 'playback') return v;
  } catch {
    // storage unavailable
  }
  return 'interactive';
}

/** What the 3D show needs to follow the music (the engine itself is one). */
export interface MusicTap {
  readonly analyser: AnalyserNode;
  lowLevel(): number;
}

/** The beats are found below this. */
const LOWS_HZ = 130;

export class AudioEngine implements MusicTap {
  readonly ctx: AudioContext;
  private readonly master: GainNode;
  // The song's own nodes, new for every `play()` (see `buildSongChain`).
  private songGain!: GainNode;
  private duckGain!: GainNode;
  private lowpass!: BiquadFilterNode;
  private faderFilter!: BiquadFilterNode;
  private knobFilter!: BiquadFilterNode;
  /** Taps the master (song, previews, scratch) for visuals that react to the music. */
  readonly analyser: AnalyserNode;
  private readonly lows: AnalyserNode;
  private readonly lowSamples: Float32Array<ArrayBuffer>;
  private knobAmount = 0;
  private faderWrong = false;
  private source: AudioBufferSourceNode | null = null;
  private readonly cache = new Map<string, Promise<LoadedAudio>>();

  constructor() {
    this.ctx = new AudioContext({ latencyHint: storedLatency() });
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.buildSongChain();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.smoothingTimeConstant = 0.75;
    this.master.connect(this.analyser);
    this.lows = this.ctx.createAnalyser();
    this.lows.fftSize = 1024;
    this.lowSamples = new Float32Array(new ArrayBuffer(this.lows.fftSize * 4));
    const low = [0, 1].map(() => {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = LOWS_HZ;
      return f;
    });
    this.master.connect(low[0]!).connect(low[1]!).connect(this.lows);
  }

  /** Level (RMS) of the low frequencies in the last ~20 ms: the analyser's bins saturate. */
  lowLevel(): number {
    this.lows.getFloatTimeDomainData(this.lowSamples);
    let sum = 0;
    for (const v of this.lowSamples) sum += v * v;
    return Math.sqrt(sum / this.lowSamples.length);
  }

  /**
   * New filters and gains, all open. They are never reused between songs: the browser stops
   * updating a node as soon as no sound goes through it, so a filter that was reopening when
   * the song stopped would stay closed for the next one.
   */
  private buildSongChain() {
    this.songGain?.disconnect();
    const filter = () => {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = OPEN_HZ;
      return f;
    };
    this.lowpass = filter();
    this.faderFilter = filter();
    this.knobFilter = filter();
    this.knobFilter.Q.value = KNOB_Q.open;
    this.duckGain = this.ctx.createGain();
    this.songGain = this.ctx.createGain();
    this.faderWrong = false;
    this.knobAmount = 0;
    this.lowpass
      .connect(this.faderFilter)
      .connect(this.knobFilter)
      .connect(this.duckGain)
      .connect(this.songGain)
      .connect(this.master);
  }

  /** Connects another voice (the scratch) to the master. */
  connectToMaster(node: AudioNode) {
    node.connect(this.master);
  }

  /**
   * Lowers the song by `db` during each span (context seconds), with short ramps.
   * Scheduled ahead: the context clock also stops while paused.
   */
  scheduleDucks(spans: readonly { from: number; to: number }[], db: number) {
    this.clearDucks();
    if (db >= 0) return;
    const g = this.duckGain.gain;
    const low = Math.pow(10, db / 20);
    const now = this.ctx.currentTime;
    for (const { from, to } of spans) {
      if (to <= now) continue;
      const a = Math.max(now, from - DUCK_RAMP_S);
      g.setValueAtTime(1, a);
      g.linearRampToValueAtTime(low, Math.max(a, from));
      g.setValueAtTime(low, Math.max(a, to));
      g.linearRampToValueAtTime(1, Math.max(a, to) + DUCK_RAMP_S);
    }
  }

  clearDucks() {
    const g = this.duckGain.gain;
    g.cancelScheduledValues(0);
    g.setValueAtTime(1, this.ctx.currentTime);
  }

  setVolume(v: number) {
    this.master.gain.value = v;
  }

  /** Decodes an audio file from disk (asset protocol); the last few are cached. */
  loadFile(path: string): Promise<AudioBuffer> {
    return this.loadFileWithHash(path).then((a) => a.buffer);
  }

  loadFileWithHash(path: string): Promise<LoadedAudio> {
    const hit = this.cache.get(path);
    if (hit) {
      this.cache.delete(path);
      this.cache.set(path, hit);
      return hit;
    }
    const p = (async () => {
      const name = path.split(/[\\/]/).pop() ?? path;
      let res: Response;
      try {
        res = await fetch(convertFileSrc(path));
      } catch (e) {
        throw new Error(tr('audio.audioFileCannotBeRead', { name }), { cause: e });
      }
      if (res.status === 404) throw new Error(tr('audio.audioFileMissingIn', { name, path }));
      if (!res.ok)
        throw new Error(tr('audio.audioFileCannotBeReadError', { status: res.status, path }));
      const bytes = await res.arrayBuffer();
      if (bytes.byteLength === 0) throw new Error(tr('audio.emptyAudioFile', { name }));
      const md5 = md5Hex(new Uint8Array(bytes));
      // decodeAudioData detaches `bytes`: hash first.
      try {
        return { buffer: await this.ctx.decodeAudioData(bytes), md5 };
      } catch (e) {
        throw new Error(tr('audio.theAudioFileCannotBeDecoded', { name }), { cause: e });
      }
    })();
    p.catch(() => this.cache.delete(path));
    this.cache.set(path, p);
    while (this.cache.size > BUFFER_CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    return p;
  }

  /**
   * Plays `buffer` so that song position `fromMs` is output at context time `when`
   * (negative `fromMs` = silence first). Replaces whatever was playing. `rate` < 1 plays
   * slower (and lower: the editor accepts the pitch change, spec §11.3).
   */
  play(buffer: AudioBuffer, when: number, fromMs = 0, rate = 1) {
    this.stop();
    this.buildSongChain();
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    src.connect(this.lowpass);
    const start = when + Math.max(0, -fromMs) / 1000 / rate;
    src.start(start, Math.max(0, fromMs) / 1000);
    this.source = src;
  }

  stop() {
    this.clearDucks();
    this.setFaderWrong(false);
    this.setKnobFilter(0);
    if (!this.source) return;
    try {
      this.source.stop();
    } catch {
      // never started
    }
    this.source.disconnect();
    this.source = null;
  }

  /** Song preview: fades in from `fromMs`. */
  preview(buffer: AudioBuffer, fromMs: number) {
    this.play(buffer, this.ctx.currentTime + 0.02, fromMs);
    const t = this.ctx.currentTime;
    this.songGain.gain.setValueAtTime(0, t);
    this.songGain.gain.linearRampToValueAtTime(1, t + PREVIEW_FADE_S);
  }

  /** Fades out and stops. */
  fadeOut(seconds = PREVIEW_FADE_S) {
    const src = this.source;
    if (!src) return;
    const t = this.ctx.currentTime;
    this.songGain.gain.cancelScheduledValues(t);
    this.songGain.gain.setValueAtTime(this.songGain.gain.value, t);
    this.songGain.gain.linearRampToValueAtTime(0, t + seconds);
    window.setTimeout(() => {
      if (this.source === src) this.stop();
    }, seconds * 1000);
  }

  /** Crossfader in the wrong zone: keeps the song slightly muffled until set back. */
  setFaderWrong(wrong: boolean) {
    if (wrong === this.faderWrong) return;
    this.faderWrong = wrong;
    const f = this.faderFilter.frequency;
    const t = this.ctx.currentTime;
    f.cancelScheduledValues(t);
    f.setValueAtTime(f.value, t);
    f.exponentialRampToValueAtTime(wrong ? FADER_WRONG_HZ : OPEN_HZ, t + FADER_RAMP_S);
  }

  /** Knob effect zone: 0 = open, 1 = closed (resonant sweep). */
  setKnobFilter(amount: number) {
    const a = Math.max(0, Math.min(1, amount));
    if (Math.abs(a - this.knobAmount) < 0.002) return;
    this.knobAmount = a;
    const t = this.ctx.currentTime;
    const hz = OPEN_HZ * Math.pow(KNOB_MIN_HZ / OPEN_HZ, a);
    this.knobFilter.frequency.setTargetAtTime(hz, t, KNOB_SMOOTH_S);
    this.knobFilter.Q.setTargetAtTime(
      KNOB_Q.open + (KNOB_Q.closed - KNOB_Q.open) * a,
      t,
      KNOB_SMOOTH_S,
    );
  }

  /** Short muffled "error" sound on the song. */
  muffle() {
    const f = this.lowpass.frequency;
    const t = this.ctx.currentTime;
    f.cancelScheduledValues(t);
    f.setValueAtTime(MUFFLE_HZ, t);
    f.setValueAtTime(MUFFLE_HZ, t + MUFFLE_HOLD_S);
    f.exponentialRampToValueAtTime(OPEN_HZ, t + MUFFLE_HOLD_S + MUFFLE_RELEASE_S);
  }

  private breakBuffer: AudioBuffer | null = null;

  /** Feedback sound for a broken combo, straight on the master (not muffled). */
  comboBreakCue(gain = 0.55) {
    if (!this.breakBuffer) {
      const data = comboBreakSample(this.ctx.sampleRate);
      this.breakBuffer = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
      this.breakBuffer.getChannelData(0).set(data);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = this.breakBuffer;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.master);
    src.start();
  }

  private clickBuffers: AudioBuffer[] | null = null;

  /** Metronome click at context time `when` (accent = higher pitch); returns a stop function. */
  click(when: number, accent = false): () => void {
    this.clickBuffers ??= [1000, 1600].map((freq) => {
      const sr = this.ctx.sampleRate;
      const b = this.ctx.createBuffer(1, Math.round(sr * 0.05), sr);
      const d = b.getChannelData(0);
      // Sharp attack, fast decay: the onset is the beat.
      for (let i = 0; i < d.length; i++)
        d[i] = Math.sin((2 * Math.PI * freq * i) / sr) * Math.exp(-i / (sr * 0.008)) * 0.9;
      return b;
    });
    const src = this.ctx.createBufferSource();
    src.buffer = this.clickBuffers[accent ? 1 : 0]!;
    src.connect(this.master);
    src.start(when);
    return () => {
      try {
        src.stop();
      } catch {
        /* already ended */
      }
    };
  }

  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  async suspend() {
    if (this.ctx.state === 'running') await this.ctx.suspend();
  }

  get running(): boolean {
    return this.ctx.state === 'running';
  }

  /** Link between output audio time and performance.now(), if the browser gives one. */
  outputSample(): ClockSample | null {
    const ts = this.ctx.getOutputTimestamp?.();
    if (!ts || ts.contextTime === undefined || ts.performanceTime === undefined) return null;
    return { contextTime: ts.contextTime, performanceTime: ts.performanceTime };
  }

  /** Context time being heard now, without an output timestamp. */
  fallbackContextTime(): number {
    return this.ctx.currentTime - (this.ctx.outputLatency || this.ctx.baseLatency || 0);
  }
}

let engine: AudioEngine | null = null;

export function getAudioEngine(): AudioEngine {
  engine ??= new AudioEngine();
  return engine;
}
