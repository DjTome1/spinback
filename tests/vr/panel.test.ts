import { describe, expect, it } from 'vitest';
import {
  facing,
  hudSlots,
  sightOf,
  slotOutline,
  VR_NEAREST,
  VR_TRACK,
} from '../../src/core/vr/hudLayout';
import { pageDegrees, VR_PAGE, VR_PANEL } from '../../src/core/vr/panel';

const EYES = [1, 1.2, 1.4];

describe('menus in the headset', () => {
  it('keeps the shape of the page', () => {
    expect(VR_PANEL.w / VR_PANEL.h).toBeCloseTo(VR_PAGE.width / VR_PAGE.height);
  });

  it('stands in front of the player, not too close, over the buttons of the track', () => {
    expect(facing(VR_PANEL).yaw).toBeCloseTo(0);
    expect(facing(VR_PANEL).pitch).toBeCloseTo(0);
    const outline = slotOutline(VR_PANEL);
    for (const eye of EYES)
      for (const p of outline) expect(Math.hypot(p.x, p.y - eye, p.z)).toBeGreaterThan(VR_NEAREST);
    expect(Math.min(...outline.map((p) => p.y))).toBeGreaterThan(VR_TRACK.height + 0.1);
  });

  it('is seen whole without turning the head', () => {
    for (const eye of EYES)
      for (const p of slotOutline(VR_PANEL)) {
        const { az, el } = sightOf(p, eye);
        expect(Math.abs(az)).toBeLessThan(25);
        expect(Math.abs(el)).toBeLessThan(35);
      }
  });

  it('has nothing of the interface in front of it', () => {
    for (const side of ['left', 'right'] as const)
      for (const b of Object.values(hudSlots(side, 1.15)))
        if (Math.abs(b.x) - b.w / 2 < VR_PANEL.w / 2) expect(b.z).toBeLessThan(VR_PANEL.z);
  });

  it('has texts big enough to read', () => {
    // The smallest one of the menus is about 13 px; the headset shows ~20 dots for a degree.
    expect(pageDegrees(13)).toBeGreaterThan(0.75);
  });
});
