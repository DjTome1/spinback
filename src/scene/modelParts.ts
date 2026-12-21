/**
 * Parts of a mod model (M21b): the part of a pad that sinks (the node named `cap`) and the head
 * of a note (the first mesh of the file, sized and centred). Works on any three.js object, so it
 * is tested without loading files.
 */
import * as THREE from 'three';

/** The node named `cap` of a pad model: the part that sinks when the pad is held. */
export function capOf(root: THREE.Object3D): THREE.Object3D | null {
  return root.getObjectByName('cap') ?? null;
}

/**
 * The geometry of the first mesh under `root`, in the space of `root`, centred on the origin and
 * `width` wide on its longest side (x or z). Null if there is no mesh.
 */
export function headOf(root: THREE.Object3D, width: number): THREE.BufferGeometry | null {
  root.updateMatrixWorld(true);
  let mesh: THREE.Mesh | null = null;
  root.traverse((o) => {
    if (!mesh && o instanceof THREE.Mesh) mesh = o;
  });
  if (!mesh) return null;
  const m: THREE.Mesh = mesh;
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(m.matrixWorld);
  const geo = m.geometry.clone().applyMatrix4(toRoot);
  geo.computeBoundingBox();
  const box = geo.boundingBox ?? new THREE.Box3();
  const size = box.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.z);
  if (!(span > 0)) return geo;
  const centre = box.getCenter(new THREE.Vector3());
  const k = width / span;
  return geo.translate(-centre.x, -centre.y, -centre.z).scale(k, k, k);
}
