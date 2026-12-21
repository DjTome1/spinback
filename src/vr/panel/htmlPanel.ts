/**
 * A live page of the app on a panel in the headset (M24e). The page is inside a canvas: the
 * browser lays it out and gives it focus and events as always, and we draw it on the canvas
 * (`drawElementImage`), then on the panel, every time it changes. The API is young: where it is
 * missing `canShowPages` is false and the app stays in the window.
 */
import * as THREE from 'three';
import { panelBox, PANEL_RADIUS, VR_PAGE } from '../../core/vr/panel';
import { bentPlane } from '../hud/glyphs';

interface PageCanvas extends HTMLCanvasElement {
  onpaint: (() => void) | null;
  requestPaint(): void;
}
interface PageContext extends CanvasRenderingContext2D {
  drawElementImage(el: Element, x: number, y: number): void;
}

/** What makes the page inside a canvas drawable (`layoutsubtree` alone in older versions). */
const CANVAS_ATTRIBUTES = { content: 'drawable', layoutsubtree: '' };
const PAGE_ATTRIBUTE = 'drawable';

export const canShowPages = (): boolean =>
  typeof CanvasRenderingContext2D !== 'undefined' &&
  'drawElementImage' in CanvasRenderingContext2D.prototype &&
  'requestPaint' in HTMLCanvasElement.prototype;

/** Moves an element without starting it again: focus, scrolling and what it plays stay. */
function moveInto(parent: Element, el: Element, before: Element | null) {
  const p = parent as Element & { moveBefore?: (el: Element, before: Element | null) => void };
  if (p.moveBefore) p.moveBefore(el, before);
  else p.insertBefore(el, before);
}

export class HtmlPanel {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly canvas = document.createElement('canvas') as PageCanvas;
  private texture: THREE.CanvasTexture;
  private shown = true;

  /** Takes `page` from where it is; `dispose` puts it back. */
  constructor(private readonly page: HTMLElement) {
    for (const [k, v] of Object.entries(CANVAS_ATTRIBUTES)) this.canvas.setAttribute(k, v);
    this.canvas.className = 'vr-canvas';
    page.setAttribute(PAGE_ATTRIBUTE, '');
    page.before(this.canvas);
    moveInto(this.canvas, page, null);
    this.texture = this.makeTexture();
    this.mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        map: this.texture,
        transparent: true,
        depthWrite: false,
        fog: false,
      }),
    );
    this.mesh.material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        'diffuseColor *= sRGBTransferEOTF( texture2D( map, vMapUv ) );',
      );
    };
    // Until the first drawing there is nothing to show.
    this.mesh.visible = false;
    this.fit();
    window.addEventListener('resize', this.fit);
    this.canvas.onpaint = this.paint;
    this.canvas.requestPaint();
  }

  private makeTexture() {
    const t = new THREE.CanvasTexture(this.canvas);
    // Not marked as sRGB: for those the browser converts the whole page on the CPU at every
    // drawing (57 ms against 2, measured on an RTX 4080). The shader does it instead.
    t.colorSpace = THREE.NoColorSpace;
    t.anisotropy = 8;
    return t;
  }

  /** The page is as big as the window, as it always is; the panel takes its shape. */
  private readonly fit = () => {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    this.page.style.width = `${width}px`;
    this.page.style.height = `${height}px`;
    this.canvas.width = width * VR_PAGE.density;
    this.canvas.height = height * VR_PAGE.density;
    // A texture cannot change its size.
    this.texture.dispose();
    this.texture = this.makeTexture();
    this.mesh.material.map = this.texture;
    const box = panelBox(width, height);
    this.mesh.geometry.dispose();
    this.mesh.geometry = bentPlane(box.w, box.h, PANEL_RADIUS);
    this.mesh.position.set(box.x, box.y, box.z);
    this.mesh.visible = false;
    this.canvas.requestPaint();
  };

  /** Hidden, the page is not drawn at all. */
  show(on: boolean) {
    if (on === this.shown) return;
    this.shown = on;
    // It appears with its first drawing, not with what it showed before.
    this.mesh.visible = false;
    if (on) this.canvas.requestPaint();
  }

  /** The page can be seen. */
  get ready(): boolean {
    return this.mesh.visible;
  }

  private readonly paint = () => {
    if (!this.shown) return;
    const g = this.canvas.getContext('2d') as PageContext | null;
    if (!g) return;
    try {
      g.reset();
      g.drawElementImage(this.page, 0, 0);
    } catch (e) {
      console.error('page not drawn in the headset', e);
      return;
    }
    this.texture.needsUpdate = true;
    this.mesh.visible = true;
  };

  dispose() {
    window.removeEventListener('resize', this.fit);
    this.canvas.onpaint = null;
    moveInto(this.canvas.parentElement!, this.page, this.canvas);
    this.canvas.remove();
    this.page.removeAttribute(PAGE_ATTRIBUTE);
    this.page.style.width = '';
    this.page.style.height = '';
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.texture.dispose();
  }
}
