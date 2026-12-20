import { describe, expect, it } from 'vitest';
import { isNumberDraft, moveKey, NUMBER_KEYS, TEXT_KEYS } from '../../src/core/nav/keyboard';
import { nearestBox, nextBox, type Box } from '../../src/core/nav/spatial';

const at = (left: number, top: number, w = 100, h = 30): Box => ({
  left,
  top,
  right: left + w,
  bottom: top + h,
});

describe('nextBox', () => {
  // Two columns, three rows; the last row has only the left one.
  const grid = [at(0, 0), at(120, 0), at(0, 40), at(120, 40), at(0, 80)];

  it('follows the d-pad on a grid', () => {
    expect(nextBox(grid[0]!, grid, 'right')).toBe(1);
    expect(nextBox(grid[0]!, grid, 'down')).toBe(2);
    expect(nextBox(grid[3]!, grid, 'left')).toBe(2);
    expect(nextBox(grid[3]!, grid, 'up')).toBe(1);
  });

  it('reaches a control that is not exactly below', () => {
    expect(nextBox(grid[3]!, grid, 'down')).toBe(4);
  });

  it('stops at the edges, and never changes row with left and right', () => {
    expect(nextBox(grid[0]!, grid, 'up')).toBe(-1);
    expect(nextBox(grid[4]!, grid, 'right')).toBe(-1);
    expect(nextBox(grid[0]!, grid, 'left')).toBe(-1);
  });

  it('stays in its column instead of jumping to a slightly nearer one far away', () => {
    expect(nextBox(at(0, 0), [at(600, 40), at(0, 70)], 'down')).toBe(1);
  });

  it('goes to the neighbour, not past it, when buttons touch or overlap', () => {
    const seg = [at(0, 0), at(99, 0), at(198, 0)];
    expect(nextBox(seg[0]!, seg, 'right')).toBe(1);
    expect(nextBox(seg[2]!, seg, 'left')).toBe(1);
  });

  it('never picks the control it starts from', () => {
    for (const dir of ['up', 'down', 'left', 'right'] as const)
      expect(nextBox(grid[2]!, [grid[2]!], dir)).toBe(-1);
  });
});

describe('nearestBox', () => {
  it('finds what took the place of a control that is gone', () => {
    expect(nearestBox(at(0, 42), [at(0, 0), at(5, 40), at(0, 200)])).toBe(1);
    expect(nearestBox(at(0, 0), [])).toBe(-1);
  });
});

describe('on-screen keyboard', () => {
  it('goes round the rows', () => {
    expect(moveKey(TEXT_KEYS, { row: 0, col: 0 }, 'left')).toEqual({ row: 0, col: 9 });
    expect(moveKey(TEXT_KEYS, { row: 1, col: 9 }, 'right')).toEqual({ row: 1, col: 0 });
    expect(moveKey(TEXT_KEYS, { row: 0, col: 9 }, 'up')).toEqual({ row: 4, col: 3 });
    expect(moveKey(TEXT_KEYS, { row: 4, col: 0 }, 'up')).toEqual({ row: 3, col: 1 });
  });

  it('reaches every key', () => {
    for (const rows of [TEXT_KEYS, NUMBER_KEYS]) {
      const seen = new Set<string>();
      const todo = [{ row: 0, col: 0 }];
      while (todo.length) {
        const p = todo.pop()!;
        if (seen.has(`${p.row},${p.col}`)) continue;
        seen.add(`${p.row},${p.col}`);
        for (const d of ['up', 'down', 'left', 'right'] as const) todo.push(moveKey(rows, p, d));
      }
      expect(seen.size).toBe(rows.reduce((n, r) => n + r.length, 0));
    }
  });

  it('keeps letters and stray signs out of the numbers', () => {
    expect(['', '-', '-12', '1.5', '120'].every(isNumberDraft)).toBe(true);
    expect(['1-', '1.2.3', 'a'].some(isNumberDraft)).toBe(false);
  });
});
