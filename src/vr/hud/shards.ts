/** Shards of the numbers that burst (M24c): small solid pieces, all in one instanced mesh. */
import * as THREE from 'three';
import { makeShard, shardAt, type BurstKind, type Shard } from '../../core/vr/hudMotion';

const CAPACITY = 420;

interface Live {
  shard: Shard;
  kind: BurstKind;
  since: number;
  color: THREE.Color;
}

export class Shards {
  readonly mesh: THREE.InstancedMesh;
  private live: Live[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();

  constructor() {
    const geo = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
    // Each face with its own brightness, so the pieces look solid without lights.
    const shades = [0.75, 0.55, 1, 0.4, 0.95, 0.5];
    const colors = new Float32Array(geo.attributes.position!.count * 3);
    for (let i = 0; i < colors.length; i++) colors[i] = shades[Math.floor(i / 18)]!;
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.mesh = new THREE.InstancedMesh(
      geo,
      new THREE.MeshBasicMaterial({ vertexColors: true }),
      CAPACITY,
    );
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < CAPACITY; i++) this.mesh.setColorAt(i, white);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  /** `count` pieces out of `points`, which lie on a flat shape `radius` wide on each side. */
  burst(
    kind: BurstKind,
    points: readonly (readonly [number, number])[],
    radius: number,
    count: number,
    colors: readonly number[],
    now: number,
  ) {
    if (points.length === 0) return;
    const palette = colors.map((c) => new THREE.Color(c));
    for (let i = 0; i < count; i++) {
      const [x, y] = points[Math.floor(Math.random() * points.length)]!;
      this.live.push({
        shard: makeShard(kind, x, y, radius, Math.random),
        kind,
        since: now,
        color: palette[i % palette.length]!,
      });
    }
    if (this.live.length > CAPACITY) this.live = this.live.slice(-CAPACITY);
  }

  update(now: number) {
    if (this.live.length === 0) {
      this.mesh.count = 0;
      return;
    }
    this.live = this.live.filter((l) => (now - l.since) / 1000 < l.shard.life);
    this.live.forEach((l, i) => {
      const t = (now - l.since) / 1000;
      const at = shardAt(l.shard, l.kind, t);
      const turn = l.shard.spin * t * Math.PI * 2;
      this.q.setFromEuler(this.e.set(turn, turn * 0.7, turn * 0.4));
      this.m.compose(this.p.set(at.x, at.y, at.z), this.q, this.s.setScalar(at.size));
      this.mesh.setMatrixAt(i, this.m);
      this.mesh.setColorAt(i, l.color);
    });
    this.mesh.count = this.live.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
}
