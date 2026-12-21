/**
 * What all the materials of the tracks share, so a change reaches them at once: how much the
 * track bends, and where its own coordinates are in the world. On screen the two are the same
 * thing; in a headset the track is small, lifted and tilted (see `Stage.enterVr`).
 */
import * as THREE from 'three';

/** 1 = on screen. In a headset the track is scaled down, so the same bend would be too small. */
export const bendScale = { value: 1 };

/** Track → world and back: the shader finds the lanes in the track's own coordinates. */
export const trackToWorld = { value: new THREE.Matrix4() };
export const worldToTrack = { value: new THREE.Matrix4() };

/** `root` = the scene of the track, after moving it (null = back on screen). */
export function setTrackFrame(root: THREE.Object3D | null) {
  if (root) {
    root.updateMatrixWorld(true);
    trackToWorld.value.copy(root.matrixWorld);
  } else trackToWorld.value.identity();
  worldToTrack.value.copy(trackToWorld.value).invert();
}
