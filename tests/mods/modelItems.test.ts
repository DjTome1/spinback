import { afterEach, describe, expect, it } from 'vitest';
import {
  cosmeticById,
  cosmeticsOf,
  isModKey,
  setModCosmetics,
} from '../../src/core/progress/cosmetics';
import type { ModModel } from '../../src/core/mods/mods';

const model = (over: Partial<ModModel>): ModModel => ({
  key: 'mod:pack:deck',
  kind: 'deck',
  name: 'Mio',
  modName: 'Pacchetto',
  path: 'C:/x/deck.glb',
  root: 'C:/x',
  height: null,
  platter: null,
  screen: null,
  ...over,
});

describe('models of the mods in the cosmetics', () => {
  afterEach(() => setModCosmetics([]));

  it('recognises the keys of the mod models', () => {
    expect(isModKey('mod:pack:deck')).toBe(true);
    expect(isModKey('club')).toBe(false);
  });

  it('lists the turntables and venues of the active mods as free items', () => {
    setModCosmetics([
      model({}),
      model({ key: 'mod:pack:stage', kind: 'venue', name: 'Palco', screen: { y: 2, z: -4 } }),
    ]);
    const deck = cosmeticsOf('deck').find((c) => c.id === 'mod:pack:deck');
    expect(deck).toMatchObject({
      name: 'Pacchetto: Mio',
      unlock: { type: 'free' },
      data: { deck: 'mod:pack:deck' },
    });
    const venue = cosmeticById('mod:pack:stage');
    expect(venue).toMatchObject({ kind: 'location', data: { location: 'mod:pack:stage' } });
  });

  it('keeps the built-in items first', () => {
    setModCosmetics([model({})]);
    const decks = cosmeticsOf('deck');
    expect(decks[0]!.id).toBe('deck-night');
    expect(decks.at(-1)!.id).toBe('mod:pack:deck');
  });

  it('drops the items when the mods are off, and ignores unknown kinds', () => {
    setModCosmetics([model({ kind: 'pads' }), model({})]);
    expect(cosmeticsOf('deck').some((c) => c.id.startsWith('mod:'))).toBe(true);
    setModCosmetics([]);
    expect(cosmeticsOf('deck').some((c) => c.id.startsWith('mod:'))).toBe(false);
    expect(cosmeticById('mod:pack:deck')).toBeUndefined();
  });
});
