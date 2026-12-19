/** Web Worker: runs the audio analysis off the main thread (spec §10.2). */
import { analyzeAudio, ANALYSIS_RATE } from '../core/audio/analysis';

export interface AnalysisRequest {
  mono: Float32Array;
}

export type AnalysisReply =
  | { type: 'progress'; fraction: number }
  | { type: 'done'; result: ReturnType<typeof analyzeAudio> }
  | { type: 'error'; message: string };

self.onmessage = (e: MessageEvent<AnalysisRequest>) => {
  const post = (m: AnalysisReply) => self.postMessage(m);
  try {
    const result = analyzeAudio(e.data.mono, ANALYSIS_RATE, (fraction) =>
      post({ type: 'progress', fraction }),
    );
    post({ type: 'done', result });
  } catch (err) {
    post({ type: 'error', message: String(err) });
  }
};
