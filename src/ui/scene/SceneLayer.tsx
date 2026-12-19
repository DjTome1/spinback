/** Full-window 3D backdrop behind the menus (one WebGL context for the app's lifetime). */
import { useEffect, useRef } from 'preact/hooks';
import type { SceneQualitySetting } from '../../core/game/settings';
import { BoothScene, type CameraPreset } from '../../scene/boothScene';
import type { ShowLook } from '../../scene/show';

let scene: BoothScene | null = null;

export function SceneLayer({
  active,
  preset,
  quality,
  look,
}: {
  /** False in game and editor: no rendering at all. */
  active: boolean;
  preset: CameraPreset;
  quality: SceneQualitySetting;
  /** The player's DJ, turntable, location and colours. */
  look: ShowLook;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const on = active && quality !== 'off';

  useEffect(() => {
    if (!canvas.current || scene) return;
    try {
      scene = new BoothScene(canvas.current, look);
    } catch (e) {
      console.error('3D backdrop unavailable', e);
    }
    const onResize = () => scene?.resize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (quality !== 'off') scene?.setQuality(quality);
  }, [quality]);
  useEffect(() => scene?.setPreset(preset), [preset]);
  useEffect(() => scene?.setLook(look), [look]);
  useEffect(() => {
    scene?.setActive(on);
    if (on) scene?.resize();
  }, [on]);

  return (
    <div class={`scene-layer ${on ? '' : 'off'}`} aria-hidden="true">
      <canvas ref={canvas} />
      <div class="scene-vignette" />
    </div>
  );
}
