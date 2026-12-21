/**
 * PMX characters (M22): a MikuMikuDance model (`.pmx`, with its textures in the mod folder),
 * shown as a skinned mesh on its own bones. Without a motion file it dances the way the
 * built-in DJs do: it bounces on the beat, nods, and its arms rest on the decks.
 */
import * as THREE from 'three';
import { Parser, type Pmx } from 'mmd-parser';
import { boneIndex, fitHeight, resolveInside, skinOf } from '../core/mmd/pose';
import type { DjModel } from './dj';

/** A model read from its file, with the textures it names (by name, as the file has them). */
export interface PmxData {
  pmx: Pmx;
  textures: Map<string, THREE.Texture>;
}

/**
 * Reads a `.pmx` and its textures. `urlOf` turns a file path into a URL the page can read; a
 * texture that is missing or outside the mod folder is left out (its material stays plain).
 */
export async function loadPmx(
  pmxPath: string,
  root: string,
  urlOf: (path: string) => string,
): Promise<PmxData> {
  const res = await fetch(urlOf(pmxPath));
  if (!res.ok) throw new Error(`model not found: ${pmxPath}`);
  const pmx = new Parser().parsePmx(await res.arrayBuffer(), true);
  const dir = pmxPath.replace(/[\\/][^\\/]*$/, '');
  const loader = new THREE.TextureLoader();
  const textures = new Map<string, THREE.Texture>();
  await Promise.all(
    [...new Set(pmx.textures)].map(async (name) => {
      const file = resolveInside(root, dir, name);
      if (!file) return;
      try {
        const tex = await loader.loadAsync(urlOf(file));
        // PMX coordinates start at the top of the picture: no flip.
        tex.flipY = false;
        tex.colorSpace = THREE.SRGBColorSpace;
        textures.set(name, tex);
      } catch (e) {
        console.warn('texture not loaded', file, e);
      }
    }),
  );
  return { pmx, textures };
}

/** Direction the upper arm points to when resting: down, a little forward (towards the decks). */
const ARM = new THREE.Vector3(0, -1, 0.3).normalize();
/** Direction of the forearm when resting: forward and a little down. */
const FOREARM = new THREE.Vector3(0, -0.8, 0.6).normalize();

/**
 * Turns `bone` so that its child (`toward`) points in `target`, keeping the rest of the pose.
 * Its parent must already be in its place (updated matrices).
 */
function point(bone: THREE.Bone, toward: THREE.Bone, target: THREE.Vector3): void {
  bone.updateWorldMatrix(true, false);
  const from = bone.getWorldPosition(new THREE.Vector3());
  const to = toward.getWorldPosition(new THREE.Vector3());
  const now = to.sub(from).normalize();
  const parent = bone.parent ?? bone;
  const parentQ = parent.getWorldQuaternion(new THREE.Quaternion());
  const worldQ = bone.getWorldQuaternion(new THREE.Quaternion());
  const turn = new THREE.Quaternion().setFromUnitVectors(now, target);
  bone.quaternion.copy(parentQ.clone().invert().multiply(turn).multiply(worldQ));
  bone.updateWorldMatrix(true, false);
}

/**
 * A character from its data, standing `height` tall (scene units; the built-in DJs are about
 * 2.9). Its bones are the model's own; the skin follows them.
 */
export function buildCharacter(data: PmxData, height: number): DjModel {
  const { pmx } = data;
  const fit = fitHeight(pmx, height);
  // Every coordinate is scaled and lifted once, before the bones and the skin use them.
  const at = (p: readonly number[]) =>
    new THREE.Vector3(p[0]! * fit.scale, p[1]! * fit.scale + fit.lift, p[2]! * fit.scale);

  const group = new THREE.Group();
  const bones = pmx.bones.map((b) => {
    const bone = new THREE.Bone();
    bone.name = b.name;
    return bone;
  });
  const roots: THREE.Bone[] = [];
  pmx.bones.forEach((b, i) => {
    const bone = bones[i]!;
    const parent = b.parentIndex >= 0 ? bones[b.parentIndex] : undefined;
    if (parent && b.parentIndex !== i) {
      bone.position.copy(at(b.position)).sub(at(pmx.bones[b.parentIndex]!.position));
      parent.add(bone);
    } else {
      bone.position.copy(at(b.position));
      roots.push(bone);
    }
  });

  const n = pmx.vertices.length;
  const position = new Float32Array(n * 3);
  const normal = new Float32Array(n * 3);
  const uv = new Float32Array(n * 2);
  const skinIndex = new Uint16Array(n * 4);
  const skinWeight = new Float32Array(n * 4);
  pmx.vertices.forEach((v, i) => {
    const p = at(v.position);
    position.set([p.x, p.y, p.z], i * 3);
    normal.set(v.normal, i * 3);
    uv.set(v.uv, i * 2);
    const s = skinOf(v);
    skinIndex.set(s.index, i * 4);
    skinWeight.set(s.weight, i * 4);
  });
  const indices = new Uint32Array(pmx.faces.length * 3);
  pmx.faces.forEach((f, i) => indices.set(f.indices, i * 3));

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  // One group of triangles per material, in the order of the file (`faceCount` = triangles).
  let start = 0;
  const materials = pmx.materials.map((m, i) => {
    const count = m.faceCount * 3;
    geometry.addGroup(start, count, i);
    start += count;
    const map =
      m.textureIndex >= 0 ? (data.textures.get(pmx.textures[m.textureIndex] ?? '') ?? null) : null;
    const alpha = m.diffuse[3];
    return new THREE.MeshLambertMaterial({
      color: new THREE.Color(m.diffuse[0], m.diffuse[1], m.diffuse[2]),
      map,
      opacity: alpha,
      transparent: alpha < 1,
      alphaTest: 0.05,
      side: m.flag & 1 ? THREE.DoubleSide : THREE.FrontSide,
    });
  });

  const mesh = new THREE.SkinnedMesh(geometry, materials);
  mesh.castShadow = true;
  for (const r of roots) mesh.add(r);
  group.add(mesh);
  group.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  mesh.bind(skeleton);

  // Arms down to the decks (the model may stand in another pose).
  // The forearm is set here once; only the upper arm swings, in its rest pose.
  const named = (name: string) => boneIndex(pmx, [name]);
  const arms: { bone: THREE.Bone; rest: THREE.Quaternion; phase: number }[] = [];
  [
    { upper: '右腕', elbow: '右ひじ', wrist: '右手首' },
    { upper: '左腕', elbow: '左ひじ', wrist: '左手首' },
  ].forEach(({ upper, elbow, wrist }, side) => {
    const a = named(upper);
    const e = named(elbow);
    const w = named(wrist);
    if (a < 0 || e < 0 || w < 0) return;
    point(bones[a]!, bones[e]!, ARM);
    group.updateMatrixWorld(true);
    point(bones[e]!, bones[w]!, FOREARM);
    group.updateMatrixWorld(true);
    arms.push({ bone: bones[a]!, rest: bones[a]!.quaternion.clone(), phase: side });
  });

  const centre = bones[named('センター')];
  const body = bones[named('上半身')];
  const head = bones[named('頭')];
  const centreY = centre?.position.y ?? 0;
  const work = new THREE.Quaternion();
  const axis = new THREE.Vector3(1, 0, 0);

  return {
    group,
    update(t, punch, energy) {
      if (centre) centre.position.y = centreY + punch * 0.06 * (0.4 + energy);
      if (body) body.rotation.x = punch * 0.04 * (0.4 + energy);
      if (head) {
        head.rotation.x = 0.06 + punch * 0.12 * (0.35 + energy);
        head.rotation.y = Math.sin(t * 0.43) * 0.25;
      }
      arms.forEach((arm) => {
        const swing = Math.sin(t * (2.2 + arm.phase * 0.7)) * 0.12;
        work.setFromAxisAngle(axis, swing);
        arm.bone.quaternion.copy(arm.rest).multiply(work);
      });
    },
  };
}
