import { describe, expect, it } from 'vitest';
import {
  facing,
  hudSlots,
  sightOf,
  VR_NEAREST,
  VR_TRACK,
  type Vec3,
} from '../../src/core/vr/hudLayout';
import { pageDegrees, pageZoom, panelBox, PANEL_RADIUS, VR_PAGE } from '../../src/core/vr/panel';

const EYES = [1, 1.2, 1.4];
/** Windows as they are, without zoom: the smallest, the usual one, full screen, very wide. */
const WINDOWS = [
  [960, 600],
  [1280, 820],
  [1920, 1080],
  [2560, 1440],
  [3440, 1440],
] as const;

/** Points of the edges of the panel for a page of this size. */
function outline(width: number, height: number): Vec3[] {
  const b = panelBox(width, height);
  const out: Vec3[] = [];
  for (let i = -4; i <= 4; i++) {
    const a = ((i / 8) * b.w) / PANEL_RADIUS;
    for (const v of [-0.5, 0, 0.5])
      out.push({
        x: Math.sin(a) * PANEL_RADIUS,
        y: b.y + v * b.h,
        z: b.z + (1 - Math.cos(a)) * PANEL_RADIUS,
      });
  }
  return out;
}

/** The page of a window after the zoom. */
const pageOf = ([w, h]: readonly [number, number]) => {
  const zoom = pageZoom(w, h);
  return [w / zoom, h / zoom] as const;
};

describe('the app in the headset', () => {
  it('zooms every window to a page that fits the smallest layout and reads well', () => {
    for (const win of WINDOWS) {
      const [w, h] = pageOf(win);
      expect(w).toBeGreaterThanOrEqual(VR_PAGE.width - 1);
      expect(h).toBeGreaterThanOrEqual(VR_PAGE.height - 1);
      expect(Math.min(w / VR_PAGE.width, h / VR_PAGE.height)).toBeCloseTo(1);
    }
  });

  it('keeps the shape of the page', () => {
    for (const win of WINDOWS) {
      const [w, h] = pageOf(win);
      const b = panelBox(w, h);
      expect(b.w / b.h).toBeCloseTo(w / h);
    }
  });

  it('goes around the player, not too close, over the buttons of the track', () => {
    expect(facing(panelBox(VR_PAGE.width, VR_PAGE.height)).yaw).toBeCloseTo(0);
    for (const win of WINDOWS)
      for (const p of outline(...pageOf(win))) {
        expect(Math.hypot(p.x, p.z)).toBeCloseTo(PANEL_RADIUS);
        for (const eye of EYES) expect(Math.hypot(p.x, p.y - eye, p.z)).toBeGreaterThan(VR_NEAREST);
        expect(p.y).toBeGreaterThan(VR_TRACK.height + 0.05);
      }
  });

  it('is seen without turning the head', () => {
    for (const win of WINDOWS)
      for (const p of outline(...pageOf(win)))
        for (const eye of EYES) {
          const { az, el } = sightOf(p, eye);
          expect(Math.abs(az)).toBeLessThan(40);
          expect(Math.abs(el)).toBeLessThan(32);
        }
  });

  it('is in front of the interface of the game', () => {
    for (const side of ['left', 'right'] as const)
      for (const b of Object.values(hudSlots(side, 1.15)))
        expect(Math.hypot(b.x, b.z)).toBeGreaterThan(PANEL_RADIUS);
  });

  it('has texts big enough to read', () => {
    // The smallest ones are 0.8 × 17 px (`game.css`); the headset shows ~20–25 dots for a degree.
    expect(pageDegrees(0.8 * 17)).toBeGreaterThan(0.75);
  });
});
