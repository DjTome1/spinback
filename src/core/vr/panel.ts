/**
 * The menus in the headset (M24e): a page of the app on a curved panel in front of the player,
 * over the console. Pure numbers, looked at from the player's eyes by the tests.
 */
import type { SlotBox } from './hudLayout';

/** Size of the page in CSS pixels, and pixels drawn for each of them (sharp up close). */
export const VR_PAGE = { width: 640, height: 600, density: 2 };

const WIDTH = 0.96;

/** Where it stands, in metres: nearer than the judgement and the score, over the hit line. */
export const VR_PANEL: SlotBox = {
  x: 0,
  y: 1.2,
  z: -1.25,
  w: WIDTH,
  h: (WIDTH * VR_PAGE.height) / VR_PAGE.width,
};

/** How big `px` of the page look on the panel, in degrees. */
export const pageDegrees = (px: number): number =>
  (2 * Math.atan((px * VR_PANEL.w) / VR_PAGE.width / 2 / -VR_PANEL.z) * 180) / Math.PI;
