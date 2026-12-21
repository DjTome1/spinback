/** Where the show takes place: one entry for each built-in `LocationId`, and the venues of the mods. */
import { isModKey, type BuiltinLocationId, type LocationId } from '../../core/progress/cosmetics';
import * as THREE from 'three';
import { frontScreen, type ScreenPlace } from '../videoScreen';
import { cloneModel, modModelByKey } from '../modelFiles';
import type { LocationDef, SetBuilder } from '../set';
import { matte, skyDome } from '../toy';
import { club } from './club';
import { desert } from './desert';
import { forest } from './forest';
import { rooftop } from './rooftop';

export const LOCATIONS: Record<BuiltinLocationId, LocationDef> = { club, forest, desert, rooftop };

/** Above this many triangles looking for free places would take too long. */
const MAX_TRIANGLES = 300_000;

/**
 * A mod's venue seen from the DJ's place: a sky and a ground behind the model, wherever it is
 * open, and the crowd where its floor is free (something between the ankles and the heads of
 * the people = no room).
 */
function modAround(set: SetBuilder, model: THREE.Object3D) {
  set.add(skyDome(['#0d0a1c', '#1d1230', '#3a2658', '#4d3270']));
  const ground = set.add(
    new THREE.Mesh(
      new THREE.CircleGeometry(75, 48).rotateX(-Math.PI / 2),
      matte({ color: 0x2c2140, roughness: 0.95 }),
    ),
  );
  // Just under the floor of the model.
  ground.position.y = set.ground - 0.08;
  model.updateMatrixWorld(true);
  let triangles = 0;
  model.traverse((o) => {
    const geo = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (geo) triangles += (geo.index?.count ?? geo.attributes.position?.count ?? 0) / 3;
  });
  const down = new THREE.Vector3(0, -1, 0);
  const ray = new THREE.Raycaster(new THREE.Vector3(), down, 0, 1.9);
  set.crowd({
    free: (x, z) => {
      if (triangles > MAX_TRIANGLES) return true;
      ray.ray.origin.set(x, set.ground + 2.2, z);
      return ray.intersectObject(model, true).length === 0;
    },
  });
}

/**
 * A venue of a mod: its `.glb` is the whole set (it must bring its own floor), with the
 * lights of the club. Until the model has loaded the set is empty.
 */
function modVenue(path: string, screen: ScreenPlace): LocationDef {
  return {
    light: club.light,
    screen,
    frontScreen: frontScreen(20),
    build(set) {
      const scene = cloneModel(path);
      if (scene) {
        scene.position.y = set.ground;
        set.add(scene);
      }
      if (set.round) modAround(set, scene ?? new THREE.Group());
    },
  };
}

/** The venue of a look. A mod that is off (or whose venue is gone) shows the club. */
export function resolveLocation(id: LocationId): LocationDef {
  if (!isModKey(id)) return LOCATIONS[id];
  const model = modModelByKey(id);
  return model?.screen ? modVenue(model.path, model.screen) : club;
}
