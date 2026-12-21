/** The big screen behind the DJ that shows the video of the map, with the look of LED tiles. */
import * as THREE from 'three';
import { FRONT_SCREEN } from '../core/vr/venue';
import { Batch, box, canvasTexture, puck } from './toy';

export interface ScreenPlace {
  y: number;
  z: number;
  /** Size the video fills, cropped (the club's LED wall); without it, a framed screen on posts. */
  fill?: [number, number];
  /** The most a framed screen can take. */
  most?: [number, number];
  /** Looks towards −z: in front of the player in a headset. */
  front?: boolean;
}

/** The screen in front of the player in a headset; `fill` = on a wall, without its frame. */
export const frontScreen = (z: number, fill = false): ScreenPlace => {
  const { y, w, h } = FRONT_SCREEN;
  return { y, z, front: true, most: [w, h], ...(fill ? { fill: [w, h] } : {}) };
};

const MAX_W = 8.9;
const MAX_H = 4.9;
/** LED tiles per unit. */
const DOTS = 9;

export class VideoScreen {
  readonly group = new THREE.Group();
  private readonly picture: THREE.MeshBasicMaterial;
  private readonly tiles: THREE.MeshBasicMaterial;
  private light = 0;

  constructor(
    private readonly video: HTMLVideoElement,
    place: ScreenPlace,
    ground: number,
  ) {
    const aspect = video.videoWidth / Math.max(1, video.videoHeight);
    const [mostW, mostH] = place.most ?? [MAX_W, MAX_H];
    const framedW = Math.min(mostW, mostH * aspect);
    const [w, h] = place.fill ?? [framedW, framedW / aspect];
    if (!place.fill) {
      const b = new Batch();
      b.add(box(w + 0.5, h + 0.5, 0.3, 0.14, 3), 0x1d1428, 0, 0, -0.2);
      const len = place.y + h / 2 - ground;
      for (const s of [-1, 1])
        b.add(puck(0.16, 0.2, len, 12, 0.05), 0x4a3f58, s * (w / 2 + 0.1), h / 2 - len / 2, -0.4);
      this.group.add(b.mesh());
    }

    const map = new THREE.VideoTexture(video);
    map.colorSpace = THREE.SRGBColorSpace;
    // Covers the screen: what sticks out is cropped, the same on both sides.
    const k = w / h / aspect;
    map.repeat.set(Math.min(1, k), Math.min(1, 1 / k));
    map.offset.set((1 - map.repeat.x) / 2, (1 - map.repeat.y) / 2);
    this.picture = new THREE.MeshBasicMaterial({ map, transparent: true, opacity: 0, fog: false });
    this.group.add(new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.picture));

    const grid = canvasTexture(32, 32, (g) => {
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.fillRect(0, 0, 32, 32);
      g.clearRect(3, 3, 26, 26);
    });
    grid.wrapS = grid.wrapT = THREE.RepeatWrapping;
    grid.repeat.set(Math.round(w * DOTS), Math.round(h * DOTS));
    grid.generateMipmaps = true;
    grid.minFilter = THREE.LinearMipmapLinearFilter;
    this.tiles = new THREE.MeshBasicMaterial({
      map: grid,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    const tiles = new THREE.Mesh(new THREE.PlaneGeometry(w, h), this.tiles);
    tiles.position.z = 0.02;
    tiles.renderOrder = 1;
    this.group.add(tiles);
    this.group.position.set(0, place.y, place.z);
    if (place.front) this.group.rotation.y = Math.PI;
  }

  /** The picture fades in and out over what is behind it; it breathes a little with the beat. */
  update(dt: number, on: boolean, punch: number) {
    const ready = on && this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    this.light += ((ready ? 1 : 0) - this.light) * Math.min(1, dt * 6);
    this.picture.opacity = this.tiles.opacity = this.light;
    this.picture.color.setScalar(0.82 + punch * 0.12);
  }
}
