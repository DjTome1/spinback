/**
 * A live page of the app on a panel in the headset (M24e). The page is inside a canvas: the
 * browser lays it out and gives it focus and events as always, and we draw it on the canvas
 * (`drawElementImage`), then on the panel, every time it changes. The API is young: where it is
 * missing `canShowPages` is false and the menus stay in the window.
 */
import * as THREE from 'three';
import { facing } from '../../core/vr/hudLayout';
import { VR_PANEL } from '../../core/vr/panel';
import { bentPlane } from '../hud/glyphs';

interface PageCanvas extends HTMLCanvasElement {
  onpaint: (() => void) | null;
  requestPaint(): void;
}
interface PageContext extends CanvasRenderingContext2D {
  drawElementImage(el: Element, x: number, y: number): void;
}

/** What makes the page inside a canvas drawable (`layoutsubtree` alone in older versions). */
export const PAGE_CANVAS_PROPS: object = { content: 'drawable', layoutsubtree: 'true' };
export const PAGE_PROPS: object = { drawable: 'true' };

export const canShowPages = (): boolean =>
  typeof CanvasRenderingContext2D !== 'undefined' &&
  'drawElementImage' in CanvasRenderingContext2D.prototype &&
  'requestPaint' in HTMLCanvasElement.prototype;

export class HtmlPanel {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly canvas: PageCanvas;
  private readonly texture: THREE.CanvasTexture;

  /** `canvas` = the one the page is in (its first child). */
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas as PageCanvas;
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.mesh = new THREE.Mesh(
      bentPlane(VR_PANEL.w, VR_PANEL.h, -VR_PANEL.z),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, fog: false }),
    );
    const { yaw, pitch } = facing(VR_PANEL);
    this.mesh.position.set(VR_PANEL.x, VR_PANEL.y, VR_PANEL.z);
    this.mesh.rotation.set(pitch, yaw, 0, 'YXZ');
    // Over the glows of the interface, which do not write their depth.
    this.mesh.renderOrder = 10;
    // Until the first drawing there is nothing to show.
    this.mesh.visible = false;
    this.canvas.onpaint = this.paint;
    this.canvas.requestPaint();
  }

  /** The page is on the panel. */
  get ready(): boolean {
    return this.mesh.visible;
  }

  private readonly paint = () => {
    const g = this.canvas.getContext('2d') as PageContext | null;
    const page = this.canvas.firstElementChild;
    if (!g || !page) return;
    try {
      g.reset();
      g.drawElementImage(page, 0, 0);
    } catch (e) {
      console.error('menu not drawn in the headset', e);
      return;
    }
    this.texture.needsUpdate = true;
    this.mesh.visible = true;
  };

  dispose() {
    this.canvas.onpaint = null;
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }
}
