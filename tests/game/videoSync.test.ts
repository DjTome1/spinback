import { describe, expect, it } from 'vitest';
import { isPlayableVideo, videoStep } from '../../src/core/game/videoSync';
import { parseOsu } from '../../src/core/osu/parser';

describe('map video', () => {
  it('reads the video and its start from the [Events] section', () => {
    const map = (events: string) =>
      parseOsu(
        `osu file format v14\n[General]\nAudioFilename: a.mp3\nMode: 3\n[Difficulty]\nCircleSize:4\n[Events]\n${events}\n[TimingPoints]\n0,500,4,1,0,100,1,0\n[HitObjects]\n64,192,0,1,0,0:0:0:0:\n`,
      );
    const m = map('//Background and Video events\nVideo,-450,"My video.mp4"\n0,0,"bg.jpg",0,0');
    expect(m.video).toEqual({ file: 'My video.mp4', start: -450 });
    expect(m.background).toBe('bg.jpg');
    expect(map('1,120,"v.avi"').video).toEqual({ file: 'v.avi', start: 120 });
    expect(map('0,0,"bg.jpg",0,0').video).toBeUndefined();
  });

  it('skips the formats the WebView cannot play', () => {
    expect(isPlayableVideo('a/b.MP4')).toBe(true);
    expect(isPlayableVideo('b.avi')).toBe(false);
    expect(isPlayableVideo('b.flv')).toBe(false);
  });

  it('is shown only between its start and its end', () => {
    expect(videoStep(400, 500, 0, 60).visible).toBe(false);
    expect(videoStep(61_000, 500, 60, 60).visible).toBe(false);
    expect(videoStep(1000, 500, 0.5, 60)).toEqual({ visible: true, seek: null, rate: 1 });
    expect(videoStep(1000, 500, 0, NaN).visible).toBe(false);
  });

  it('jumps when far off and adjusts its speed when slightly off', () => {
    expect(videoStep(10_000, -1000, 0, 60).seek).toBeCloseTo(11);
    const late = videoStep(10_000, 0, 9.8, 60);
    expect(late.seek).toBeNull();
    expect(late.rate).toBeGreaterThan(1);
    expect(videoStep(10_000, 0, 10.2, 60).rate).toBeLessThan(1);
  });
});
