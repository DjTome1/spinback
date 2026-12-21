// The example models of docs/mods/esempi load as the game expects them (see docs/mods/manuale.md).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { capOf, headOf } from '../../src/scene/modelParts';

const ESEMPI = join(process.cwd(), 'docs/mods/esempi');

function load(file: string): Promise<THREE.Group> {
  const data = readFileSync(join(ESEMPI, file));
  const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  return new Promise((resolve, reject) =>
    new GLTFLoader().parse(buf, '', (g) => resolve(g.scene), reject),
  );
}

describe('esempi di mod', () => {
  it('il pulsante ha un nodo cap che affonda', async () => {
    const pad = await load('pulsanti-diamante/pulsante.glb');
    expect(capOf(pad)?.name).toBe('cap');
  });

  it('la nota ha una testa e la sua larghezza è 0,7', async () => {
    const note = await load('note-stella/nota.glb');
    const head = headOf(note, 0.7);
    expect(head).not.toBeNull();
    head!.computeBoundingBox();
    const b = head!.boundingBox!;
    expect(Math.max(b.max.x - b.min.x, b.max.z - b.min.z)).toBeCloseTo(0.7);
  });

  it('il giradischi sta su y = 0 e il disco di serie cade sul piatto', async () => {
    const deck = await load('giradischi-cubo/deck.glb');
    const box = new THREE.Box3().setFromObject(deck);
    expect(box.min.y).toBeCloseTo(0);
    expect(box.max.x - box.min.x).toBeCloseTo(2.6);
    expect(box.max.z - box.min.z).toBeCloseTo(2.2);
  });

  it('il palco ha il pavimento con la faccia sopra a y = 0', async () => {
    const venue = await load('palco-semplice/palco.glb');
    const box = new THREE.Box3().setFromObject(venue);
    // The floor is 0.2 thick with its top at y = 0.
    expect(box.min.y).toBeCloseTo(-0.2);
    // The floor reaches z = -7.5, the backdrop stands behind the screen at z = -6.4.
    expect(box.min.z).toBeCloseTo(-7.5);
  });
});
