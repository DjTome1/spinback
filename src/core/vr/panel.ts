/**
 * The app in the headset (M24e): its page on a curved panel in front of the player, over the
 * console. Pure numbers, looked at from the player's eyes by the tests.
 */
import type { SlotBox } from './hudLayout';

/**
 * The size of the page, in CSS pixels, that reads well on the panel (the window is zoomed to
 * come close to it), and the pixels drawn for each of them.
 */
export const VR_PAGE = { width: 1120, height: 700, density: 2 };

/** The panel is a piece of a cylinder around the player. */
export const PANEL_RADIUS = 1.4;
const HEIGHT = 1.25;
/** Metres (along the curve) for a page of the size above, and the most it can take. */
const WIDTH = 1.6;
const MOST = { w: 1.9, h: 1.1 };

/** Zoom of the window for a page close to `VR_PAGE`, from its size without zoom. */
export const pageZoom = (width: number, height: number): number =>
  Math.min(4, Math.max(0.5, Math.min(width / VR_PAGE.width, height / VR_PAGE.height)));

/** Where a page of this size (CSS pixels) stands; `w` is measured along the curve. */
export function panelBox(width: number, height: number): SlotBox {
  const metres = Math.min(WIDTH / VR_PAGE.width, MOST.w / width, MOST.h / height);
  return { x: 0, y: HEIGHT, z: -PANEL_RADIUS, w: width * metres, h: height * metres };
}

/** How big `px` of a page of the right size look on the panel, in degrees. */
export const pageDegrees = (px: number): number =>
  ((px * WIDTH) / VR_PAGE.width / PANEL_RADIUS) * (180 / Math.PI);
