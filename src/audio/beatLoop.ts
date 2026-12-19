/** The tutorial's backing beat as an AudioBuffer (synthesised once per length). */
import { synthBeatLoop, type BeatLoopOptions } from '../core/audio/beatLoop';
import { getAudioEngine } from './engine';

const cache = new Map<string, AudioBuffer>();

export function beatLoopBuffer(o: BeatLoopOptions): AudioBuffer {
  const key = `${o.bpm}:${o.bars}:${o.sparse ? 1 : 0}`;
  let buf = cache.get(key);
  if (!buf) {
    const ctx = getAudioEngine().ctx;
    const data = synthBeatLoop(ctx.sampleRate, o);
    buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
    buf.copyToChannel(data, 0);
    cache.set(key, buf);
  }
  return buf;
}
