/** What is shown beside the panel while a kind of cosmetic is being chosen. */
import type { CosmeticKind } from '../../core/progress/cosmetics';
import type { CameraPreset } from '../../scene/boothScene';

/** A close-up of the menu scene, or the track playing by itself. */
export type CustomizeView = CameraPreset | 'track';

export const CUSTOMIZE_VIEW: Record<CosmeticKind, CustomizeView> = {
  dj: 'custom-dj',
  deck: 'custom-deck',
  location: 'custom-location',
  pads: 'track',
  hudSkin: 'track',
  theme: 'custom-booth',
  venue: 'custom-location',
  noteSkin: 'track',
  hitFx: 'track',
  avatar: 'custom-booth',
  title: 'custom-booth',
  transition: 'custom-booth',
};
