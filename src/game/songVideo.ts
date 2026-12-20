/** The video of a map, played without sound in step with the song on the venue's screen. */
import { convertFileSrc } from '@tauri-apps/api/core';
import { isPlayableVideo, videoStep } from '../core/game/videoSync';

export interface VideoSource {
  path: string;
  /** Song time at which it starts. */
  startMs: number;
}

const OPEN_TIMEOUT_MS = 4000;
/** A seek takes a while: no second one before this. */
const SEEK_EVERY_MS = 1500;

export class SongVideo {
  visible = false;
  private lastSeek = -Infinity;

  private constructor(
    readonly element: HTMLVideoElement,
    private readonly startMs: number,
  ) {}

  /** Null if the WebView cannot play it: the show goes on without. */
  static async open(src: VideoSource): Promise<SongVideo | null> {
    if (!isPlayableVideo(src.path)) return null;
    const el = document.createElement('video');
    el.muted = true;
    el.playsInline = true;
    el.preload = 'auto';
    // The 3D scene reads its pixels: it needs the asset protocol's CORS headers.
    el.crossOrigin = 'anonymous';
    const ok = await new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => resolve(false), OPEN_TIMEOUT_MS);
      const done = (v: boolean) => {
        window.clearTimeout(timer);
        resolve(v);
      };
      el.addEventListener('loadeddata', () => done(el.videoWidth > 0), { once: true });
      el.addEventListener('error', () => done(false), { once: true });
      el.src = convertFileSrc(src.path);
    });
    const video = new SongVideo(el, src.startMs);
    if (ok) return video;
    console.warn('map video not playable:', src.path, el.error?.message ?? '');
    video.destroy();
    return null;
  }

  /** Call every frame with the song time. */
  sync(songMs: number, playing: boolean) {
    const el = this.element;
    const step = videoStep(songMs, this.startMs, el.currentTime, el.duration);
    this.visible = step.visible;
    if (!playing || !step.visible) {
      if (!el.paused) el.pause();
      return;
    }
    const perf = performance.now();
    if (step.seek !== null && !el.seeking && perf - this.lastSeek > SEEK_EVERY_MS) {
      this.lastSeek = perf;
      el.currentTime = step.seek;
    }
    if (el.playbackRate !== step.rate) el.playbackRate = step.rate;
    // Rejected only when it is paused or destroyed meanwhile.
    if (el.paused) el.play().catch(() => undefined);
  }

  destroy() {
    this.element.pause();
    this.element.removeAttribute('src');
    this.element.load();
  }
}
