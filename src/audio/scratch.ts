/**
 * The scratch voice (spec §8.4, §10.1): scrubber worklet → "error" low-pass → fader cut →
 * volume → master. Platter velocities go to the worklet through its MessagePort as soon
 * as they arrive (not from the render loop). Fragments are copies of short pieces: the
 * song anchor (1/2–1 beat plus a little pre-roll) or a built-in/user sample.
 */
import { invoke } from '../native';
import { BUILTIN_SAMPLES, synthSample, type BuiltinSample } from '../core/audio/synth';
import type { ScratchSegment } from '../core/chart/types';
import type { ScratchSource } from '../core/game/settings';
import { defineScrubber, type ScrubberMessage } from '../core/audio/scrubber';
import type { AudioEngine } from './engine';

const PROCESSOR = 'spinback-scratch-scrubber';
/** Audio before the anchor, reachable by pulling the record back. */
const PRE_ROLL_MS = 150;
const POST_ROLL_MS = 60;
const MUFFLE_HZ = 900;
const OPEN_HZ = 20000;
const CUT_RAMP_S = 0.004;

/** The worklet module, built from the self-contained scrubber source (no bundler involved). */
const WORKLET_SOURCE = `
const ScrubberCore = (${defineScrubber.toString()})();
class SpinbackScrubber extends AudioWorkletProcessor {
  constructor() {
    super();
    this.core = new ScrubberCore(sampleRate);
    this.port.onmessage = (e) => this.core.message(e.data);
  }
  process(_inputs, outputs) {
    const out = outputs[0];
    if (out && out[0]) this.core.render(out[0], out[1] || new Float32Array(out[0].length));
    return true;
  }
}
registerProcessor('${PROCESSOR}', SpinbackScrubber);
`;

const modules = new WeakMap<BaseAudioContext, Promise<void>>();

function ensureModule(ctx: BaseAudioContext): Promise<void> {
  let p = modules.get(ctx);
  if (!p) {
    const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'text/javascript' }));
    p = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    modules.set(ctx, p);
  }
  return p;
}

export interface Fragment {
  left: Float32Array;
  right: Float32Array;
  /** Sample where the sound starts. */
  cue: number;
}

/** Copy of the song around an anchor (pre-roll, sound, a little after). */
export function songFragment(buffer: AudioBuffer, anchorMs: number, lengthMs: number): Fragment {
  const sr = buffer.sampleRate;
  const from = Math.max(0, Math.round(((anchorMs - PRE_ROLL_MS) / 1000) * sr));
  const to = Math.min(
    buffer.length,
    Math.round(((anchorMs + lengthMs + POST_ROLL_MS) / 1000) * sr),
  );
  const left = buffer.getChannelData(0).slice(from, Math.max(from + 4, to));
  const right =
    buffer.numberOfChannels > 1
      ? buffer.getChannelData(1).slice(from, from + left.length)
      : left.slice();
  return { left, right, cue: Math.round((anchorMs / 1000) * sr) - from };
}

const builtinCache = new Map<string, Fragment>();

/** A built-in sample with a short silent pre-roll before the cue. */
export function builtinFragment(name: BuiltinSample, sampleRate: number): Fragment {
  const key = `${name}@${sampleRate}`;
  let f = builtinCache.get(key);
  if (!f) {
    const pre = Math.round((sampleRate * PRE_ROLL_MS) / 1000);
    const sound = synthSample(name, sampleRate);
    const left = new Float32Array(pre + sound.length + 8);
    left.set(sound, pre);
    f = { left, right: left, cue: pre };
    builtinCache.set(key, f);
  }
  return f;
}

/** A user sample (whole file) as a fragment. */
export function bufferFragment(buffer: AudioBuffer): Fragment {
  const pre = Math.round((buffer.sampleRate * PRE_ROLL_MS) / 1000);
  const n = Math.min(buffer.length, buffer.sampleRate * 4);
  const left = new Float32Array(pre + n + 8);
  left.set(buffer.getChannelData(0).subarray(0, n), pre);
  let right = left;
  if (buffer.numberOfChannels > 1) {
    right = new Float32Array(left.length);
    right.set(buffer.getChannelData(1).subarray(0, n), pre);
  }
  return { left, right, cue: pre };
}

export { BUILTIN_SAMPLES };

/** A sample of the user's (`%APPDATA%/Spinback/samples`), named by its file name. */
export interface UserSample {
  name: string;
  path: string;
  fragment: Fragment;
}

export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** The user's samples, decoded (unreadable files are skipped). */
export async function loadUserSamples(engine: AudioEngine): Promise<UserSample[]> {
  const paths = await invoke<string[]>('samples_list').catch(() => [] as string[]);
  const loaded = await Promise.all(
    paths.map(async (path) => {
      try {
        return {
          name: fileName(path),
          path,
          fragment: bufferFragment(await engine.loadFile(path)),
        };
      } catch {
        return null;
      }
    }),
  );
  return loaded.filter((u): u is UserSample => u !== null);
}

const isBuiltin = (name: string): name is BuiltinSample =>
  (BUILTIN_SAMPLES as readonly string[]).includes(name);

/**
 * The fragment a segment scratches. `mode` is the game option: 'song' follows the chart
 * (the song anchor, or the built-in/user sample chosen in the editor), 'builtin' and 'user'
 * replace every segment's sound, cycling through the samples.
 */
export function fragmentFor(
  sample: ScratchSegment['sample'],
  index: number,
  song: AudioBuffer,
  user: readonly UserSample[],
  mode: ScratchSource = 'song',
): Fragment {
  const rate = song.sampleRate;
  const cycleBuiltin = () =>
    builtinFragment(BUILTIN_SAMPLES[index % BUILTIN_SAMPLES.length]!, rate);
  if (mode === 'builtin') return cycleBuiltin();
  if (mode === 'user')
    return user.length > 0 ? user[index % user.length]!.fragment : cycleBuiltin();
  if (sample.source === 'song') return songFragment(song, sample.anchorMs, sample.lengthMs);
  if (sample.source === 'builtin')
    return isBuiltin(sample.name) ? builtinFragment(sample.name, rate) : cycleBuiltin();
  return user.find((u) => u.name === sample.name)?.fragment ?? cycleBuiltin();
}

/** Plays a fragment once from its cue (editor "ascolta"); returns a stop function. */
export function playFragment(engine: AudioEngine, f: Fragment, maxMs = 1500): () => void {
  const ctx = engine.ctx;
  const n = Math.max(
    1,
    Math.min(f.left.length - f.cue, Math.round((maxMs / 1000) * ctx.sampleRate)),
  );
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  buf.copyToChannel(f.left.slice(f.cue, f.cue + n), 0);
  buf.copyToChannel(f.right.slice(f.cue, f.cue + n), 1);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  engine.connectToMaster(src);
  src.start();
  return () => {
    try {
      src.stop();
    } catch {
      /* already ended */
    }
  };
}

export class ScratchVoice {
  private readonly filter: BiquadFilterNode;
  private readonly cut: GainNode;
  private readonly volume: GainNode;
  private readonly out: StereoPannerNode;
  private cutOpen = true;
  private selected: string | null = null;
  private readonly loaded = new Set<string>();

  private constructor(
    private readonly engine: AudioEngine,
    private readonly node: AudioWorkletNode,
    pan: number,
  ) {
    const ctx = engine.ctx;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = OPEN_HZ;
    this.cut = ctx.createGain();
    this.volume = ctx.createGain();
    node.connect(this.filter).connect(this.cut).connect(this.volume);
    this.out = ctx.createStereoPanner();
    this.out.pan.value = pan;
    engine.connectToMaster(this.volume.connect(this.out));
  }

  /** `pan` −1..1: in a game for two each scratch comes from its player's side. */
  static async create(engine: AudioEngine, pan = 0): Promise<ScratchVoice> {
    await ensureModule(engine.ctx);
    const node = new AudioWorkletNode(engine.ctx, PROCESSOR, {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
    return new ScratchVoice(engine, node, pan);
  }

  private post(m: ScrubberMessage, transfer: Transferable[] = []) {
    this.node.port.postMessage(m, transfer);
  }

  has(id: string): boolean {
    return this.loaded.has(id);
  }

  /** Sends a fragment (a copy: the caller keeps its arrays). */
  load(id: string, f: Fragment) {
    const left = f.left.slice();
    const right = f.right === f.left ? left.slice() : f.right.slice();
    this.post({ type: 'fragment', id, left, right, cue: f.cue }, [left.buffer, right.buffer]);
    this.loaded.add(id);
  }

  /** Fragment to scratch, or null for silence. */
  select(id: string | null) {
    if (id === this.selected) return;
    this.selected = id;
    this.post({ type: 'select', id });
  }

  get current(): string | null {
    return this.selected;
  }

  /** Playback rate (1 = normal forwards, negative = backwards). */
  setRate(rate: number) {
    this.post({ type: 'rate', rate });
  }

  setVolume(v: number) {
    this.volume.gain.value = v;
  }

  /** Crossfader cut: false mutes the scratch. */
  setCut(open: boolean) {
    if (open === this.cutOpen) return;
    this.cutOpen = open;
    const g = this.cut.gain;
    const t = this.engine.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(open ? 1 : 0, t + CUT_RAMP_S);
  }

  /** Missed scratch: the scrubber still plays, muffled for a moment. */
  muffle() {
    const f = this.filter.frequency;
    const t = this.engine.ctx.currentTime;
    f.cancelScheduledValues(t);
    f.setValueAtTime(MUFFLE_HZ, t);
    f.setValueAtTime(MUFFLE_HZ, t + 0.15);
    f.exponentialRampToValueAtTime(OPEN_HZ, t + 0.3);
  }

  destroy() {
    this.post({ type: 'clear' });
    this.node.port.close();
    this.node.disconnect();
    this.volume.disconnect();
    this.out.disconnect();
  }
}
