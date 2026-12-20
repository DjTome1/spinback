import { describe, expect, it } from 'vitest';
import type { ControllerProfile } from '../../src/core/controller/profile';
import { DEFAULT_GAME_SETTINGS, RESERVED_KEYS } from '../../src/core/game/settings';
import { pickDevice } from '../../src/input/controller';
import type { HidDeviceInfo } from '../../src/input/hidBridge';
import { fullLayout, KeyHolder, keysOf, LEFT_HALF, RIGHT_HALF } from '../../src/input/keyLayouts';
import type { GameButton } from '../../src/input/inputSource';
import { codeOfScan } from '../../src/input/scancodes';

const BUTTONS: GameButton[] = [
  'lane0',
  'lane1',
  'lane2',
  'scratchUp',
  'scratchDown',
  'faderLeft',
  'faderRight',
  'euphoria',
  'knobLeft',
  'knobRight',
];

describe('keys of a shared keyboard', () => {
  it('both halves have every button and no key in common', () => {
    for (const half of [LEFT_HALF, RIGHT_HALF])
      for (const b of BUTTONS) expect(keysOf(half, b), b).toHaveLength(1);
    const left = new Set(LEFT_HALF.keys());
    expect([...RIGHT_HALF.keys()].filter((k) => left.has(k))).toEqual([]);
  });

  it('the pause, volume and speed keys stay free', () => {
    const own = ['Escape', 'F1', 'F2', 'F3', 'F4'];
    expect(own.filter((k) => LEFT_HALF.has(k) || RIGHT_HALF.has(k))).toEqual([]);
  });

  it('one player has the lanes of the settings and the fixed keys', () => {
    const full = fullLayout(DEFAULT_GAME_SETTINGS.keys);
    expect(keysOf(full, 'lane1')).toEqual(['KeyD', 'KeyK']);
    for (const b of BUTTONS) expect(keysOf(full, b).length, b).toBeGreaterThan(0);
    // What the layout uses besides the lanes cannot be chosen for a lane.
    const lanes = new Set(DEFAULT_GAME_SETTINGS.keys.flat());
    const fixed = [...full.keys()].filter((k) => !lanes.has(k));
    expect(fixed.filter((k) => !RESERVED_KEYS.includes(k))).toEqual([]);
  });
});

describe('KeyHolder', () => {
  it('counts the keys of a button and drops the auto-repeat', () => {
    const h = new KeyHolder(fullLayout(DEFAULT_GAME_SETTINGS.keys));
    expect(h.feed('KeyS', true)).toBe('lane0');
    expect(h.feed('KeyS', true)).toBeNull();
    expect(h.feed('KeyJ', true)).toBeNull();
    expect(h.feed('KeyS', false)).toBeNull();
    expect(h.feed('KeyJ', false)).toBe('lane0');
    expect(h.feed('KeyJ', false)).toBeNull();
    expect(h.feed('KeyZ', true)).toBeNull();
  });

  it('releases everything at once', () => {
    const h = new KeyHolder(LEFT_HALF);
    h.feed('KeyF', true);
    h.feed('KeyW', true);
    h.feed('KeyW', false);
    expect(h.clear()).toEqual(['lane0']);
    expect(h.feed('KeyF', true)).toBe('lane0');
  });
});

describe('codeOfScan', () => {
  it('knows every key of the game', () => {
    const known = new Set<string | null>();
    for (const extended of [false, true])
      for (let scan = 0; scan < 0x80; scan++) known.add(codeOfScan(scan, extended));
    const used = [...LEFT_HALF.keys(), ...RIGHT_HALF.keys(), ...DEFAULT_GAME_SETTINGS.keys.flat()];
    expect([...used, ...RESERVED_KEYS].filter((k) => !known.has(k))).toEqual([]);
  });

  it('tells the arrows from the numeric pad', () => {
    expect(codeOfScan(0x1e, false)).toBe('KeyA');
    expect(codeOfScan(0x27, false)).toBe('Semicolon');
    expect(codeOfScan(0x2c, false)).toBe('KeyZ');
    expect(codeOfScan(0x39, false)).toBe('Space');
    expect(codeOfScan(0x48, false)).toBe('Numpad8');
    expect(codeOfScan(0x48, true)).toBe('ArrowUp');
    expect(codeOfScan(0x50, true)).toBe('ArrowDown');
    expect(codeOfScan(0x53, true)).toBe('Delete');
    expect(codeOfScan(0x1c, true)).toBe('NumpadEnter');
    expect(codeOfScan(0x7f, false)).toBeNull();
  });
});

describe('pickDevice', () => {
  const device = (path: string, usage = 5, productId = 2): HidDeviceInfo => ({
    path,
    vendorId: 1,
    productId,
    product: null,
    manufacturer: null,
    serial: null,
    usagePage: 1,
    usage,
    interfaceNumber: 0,
  });
  const profile = {
    device: { vendorId: 1, productId: 2, usagePage: 1, usage: 5 },
  } as ControllerProfile;

  it('gives two turntables of the same model to the two players', () => {
    const list = [device('other', 5, 9), device('a'), device('b')];
    const first = pickDevice(list, profile);
    expect(first?.path).toBe('a');
    expect(pickDevice(list, profile, 'a')?.path).toBe('b');
    expect(pickDevice([device('a')], profile, 'a')).toBeUndefined();
    // Two interfaces of one turntable are not two turntables.
    expect(pickDevice([device('a'), device('a2', 6)], profile, 'a')).toBeUndefined();
    expect(pickDevice([device('a2', 6)], profile)?.path).toBe('a2');
  });
});
