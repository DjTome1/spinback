import { describe, expect, it } from 'vitest';
import { modStyleText } from '../../src/core/mods/mods';

describe('mod styles', () => {
  it('is empty without active mods', () => {
    expect(modStyleText([])).toBe('');
  });

  it('puts each mod in its own block, in folder order, with its id in a comment', () => {
    expect(
      modStyleText([
        { id: 'night-theme', css: 'body { color: red; }' },
        { id: 'plain', css: 'p { margin: 0 }' },
      ]),
    ).toBe('/* mod: night-theme */\nbody { color: red; }\n\n/* mod: plain */\np { margin: 0 }\n');
  });
});
