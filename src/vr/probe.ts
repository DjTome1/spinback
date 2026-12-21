/**
 * VR probe (M24a): does this window expose WebXR, is an immersive headset available, and can a
 * short VR session show a scene. It is a check, not the VR mode: nothing else depends on it.
 */
import * as THREE from 'three';

export type VrSupport =
  | { kind: 'none' } // no navigator.xr in this window
  | { kind: 'no-headset' } // WebXR exists, but no immersive-vr session is supported
  | { kind: 'ready' };

type XrLike = {
  isSessionSupported(mode: string): Promise<boolean>;
  requestSession(mode: string, init?: object): Promise<XrSessionLike>;
};
type XrSessionLike = {
  addEventListener(type: 'end', fn: () => void): void;
  end(): Promise<void>;
};

function xrOf(): XrLike | null {
  return ((navigator as unknown as { xr?: XrLike }).xr ?? null) as XrLike | null;
}

export async function vrSupport(): Promise<VrSupport> {
  const xr = xrOf();
  if (!xr) return { kind: 'none' };
  try {
    return (await xr.isSessionSupported('immersive-vr'))
      ? { kind: 'ready' }
      : { kind: 'no-headset' };
  } catch {
    return { kind: 'no-headset' };
  }
}

/**
 * Three.js 0.187 opens a session with a projection layer (antialiased, with a depth texture). With
 * the runtimes tested (Meta Air Link, Virtual Desktop) that path never draws and the page freezes.
 * Hiding `createProjectionLayer` makes Three.js use the older XRWebGLLayer, which works. Call it
 * before the renderer is made. Without WebXR it does nothing.
 */
export function useLegacyWebXRLayer(): void {
  const binding = (globalThis as { XRWebGLBinding?: { prototype: object } }).XRWebGLBinding;
  if (binding && 'createProjectionLayer' in binding.prototype) {
    delete (binding.prototype as { createProjectionLayer?: unknown }).createProjectionLayer;
  }
}

/**
 * A short VR session with a few coloured shapes around the player. It ends by itself after
 * `seconds` (the headset is the only view), or when the headset ends it. Resolves when it is over.
 */
export async function runVrProbe(canvas: HTMLCanvasElement, seconds = 20): Promise<void> {
  const xr = xrOf();
  if (!xr) throw new Error('no WebXR');
  useLegacyWebXRLayer();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.xr.enabled = true;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x14102a);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x443355, 1.8));
  const colors = [0xff3da6, 0x3de1ff, 0x8a5cff, 0xffd877];
  // Around the player, at arm's length and at the back, so a turn of the head shows them.
  colors.forEach((c, i) => {
    const a = (i / colors.length) * Math.PI * 2;
    const cube = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.4, 0.4),
      new THREE.MeshStandardMaterial({ color: c }),
    );
    cube.position.set(Math.cos(a) * 1.6, 1.4, Math.sin(a) * 1.6 - 1.2);
    scene.add(cube);
  });

  const session = await xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] });
  await renderer.xr.setSession(session as unknown as XRSession);
  const spin: THREE.Object3D[] = scene.children.filter((o) => o instanceof THREE.Mesh);
  await new Promise<void>((resolve) => {
    const done = () => {
      renderer.setAnimationLoop(null);
      renderer.dispose();
      resolve();
    };
    session.addEventListener('end', done);
    window.setTimeout(() => void session.end(), seconds * 1000);
    renderer.setAnimationLoop((t) => {
      spin.forEach((o, i) => (o.rotation.y = t / 1000 + i));
      renderer.render(scene, renderer.xr.getCamera());
    });
  });
}
