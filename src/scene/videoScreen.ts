/** The big screen behind the DJ that shows the video of the map, with the look of LED tiles. */
import * as THREE from 'three';
import { Batch, box, canvasTexture, puck } from './toy';

export interface ScreenPlace {
  y: number;
  z: number;
  /** A frame on two posts; the club has its LED wall there already. */
  frame: boolean;
}

const MAX_W = 8.9;
const MAX_H = 4.9;
/** LED tiles per unit. */
const DOTS = 9;

export class VideoScreen {
  readonly group = new THREE.Group();
  private readonly picture: THREE.MeshBasicMaterial;

  constructor(
    private readonly video: HTMLVideoElement,
    place: ScreenPlace,
    ground: number,
  ) {
    const aspect = video.videoWidth / Math.max(1, video.videoHeight);
    const w = Math.min(MAX_W, MAX_H * aspect);
    const h = w / aspect;
    const b = new Batch();
    b.add(box(w + 0.5, h + 0.5, 0.3, 0.14, 3), 0x1d1428, 0, 0, -0.2);
    if (place.frame)
      for (const s of [-1, 1]) {
        const len = place.y + h / 2 - ground;
        b.add(puck(0.16, 0.2, len, 12, 0.05), 0x4a3f58, s * (w / 2 + 0.1), h / 2 - len / 2, -0.4);
      }
    this.group.add(b.mesh());

    const map = new THREE.VideoTexture(video);
    map.colorSpace = THREE.SRGBColorSpace;
    this.picture = new THREE.MeshBasicMaterial({ map, color: 0x000000, fog: false });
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
    const tiles = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: grid, transparent: true, depthWrite: false, fog: false }),
    );
    tiles.position.z = 0.02;
    this.group.add(tiles);
    this.group.position.set(0, place.y, place.z);
  }

  /** The picture fades in and out; it breathes a little with the beat. */
  update(dt: number, on: boolean, punch: number) {
    const ready = on && this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    const want = ready ? 0.82 + punch * 0.12 : 0;
    const c = this.picture.color;
    c.setScalar(c.r + (want - c.r) * Math.min(1, dt * 6));
  }
}
