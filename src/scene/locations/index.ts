/** Where the show takes place: one entry for each `LocationId` of the cosmetics. */
import type { LocationId } from '../../core/progress/cosmetics';
import type { LocationDef } from '../set';
import { club } from './club';
import { desert } from './desert';
import { forest } from './forest';
import { rooftop } from './rooftop';

export const LOCATIONS: Record<LocationId, LocationDef> = { club, forest, desert, rooftop };
