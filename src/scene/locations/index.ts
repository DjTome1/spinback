/** Where the show takes place: one entry for each built-in `LocationId`, and the venues of the mods. */
import { isModKey, type BuiltinLocationId, type LocationId } from '../../core/progress/cosmetics';
import type { ScreenPlace } from '../videoScreen';
import { cloneModel, modModelByKey } from '../modelFiles';
import type { LocationDef } from '../set';
import { club } from './club';
import { desert } from './desert';
import { forest } from './forest';
import { rooftop } from './rooftop';

export const LOCATIONS: Record<BuiltinLocationId, LocationDef> = { club, forest, desert, rooftop };

/**
 * A venue of a mod: its `.glb` is the whole set (it must bring its own floor), with the
 * lights of the club. Until the model has loaded the set is empty.
 */
function modVenue(path: string, screen: ScreenPlace): LocationDef {
  return {
    light: club.light,
    screen,
    build(set) {
      const scene = cloneModel(path);
      if (!scene) return;
      scene.position.y = set.ground;
      set.add(scene);
    },
  };
}

/** The venue of a look. A mod that is off (or whose venue is gone) shows the club. */
export function resolveLocation(id: LocationId): LocationDef {
  if (!isModKey(id)) return LOCATIONS[id];
  const model = modModelByKey(id);
  return model?.screen ? modVenue(model.path, model.screen) : club;
}
