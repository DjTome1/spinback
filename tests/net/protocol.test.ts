import { describe, expect, it } from 'vitest';
import { parseMessage, setIdOf, withPort, type NetMessage } from '../../src/core/net/protocol';

const id = 'a'.repeat(32);
const back = (m: NetMessage) => parseMessage(JSON.stringify(m));

describe('network messages', () => {
  it('arrive as they were sent', () => {
    const all: NetMessage[] = [
      { t: 'hello', protocol: 1, name: 'Ada' },
      { t: 'wait' },
      { t: 'welcome', name: 'Però ♪' },
      { t: 'refuse', reason: 'version' },
      { t: 'song', song: { id, setId: 12, title: 'T', artist: 'A', version: 'V' } },
      { t: 'song', song: null },
      { t: 'state', has: true, profile: 'hard', ready: true },
      {
        t: 'load',
        n: 3,
        rules: { timing: 'strict', euphoria: true, effects: false, scratchWithButton: 'on' },
      },
      { t: 'loaded', n: 3 },
      { t: 'go', n: 3 },
      { t: 'live', n: 3, live: { score: 10, combo: 2, accuracy: 0.5, multiplier: 4 } },
      { t: 'pause', n: 3, on: true },
      {
        t: 'result',
        n: 3,
        result: {
          score: 9000,
          accuracy: 0.97,
          maxCombo: 40,
          counts: { perfect: 1, great: 2, good: 3, miss: 4 },
          holds: [1, 2],
          scratches: [3, 4],
          faders: [5, 6],
          euphoriaUses: 1,
          fullCombo: false,
        },
      },
      { t: 'left', n: 3 },
      { t: 'ping', id: 7 },
      { t: 'pong', id: 7 },
    ];
    for (const m of all) expect(back(m)).toEqual(m);
  });

  it('that make no sense are dropped', () => {
    for (const bad of ['', 'x', '[]', 'null', '3', '{}', '{"t":"format"}', '{"t":"load","n":1}'])
      expect(parseMessage(bad), bad).toBeNull();
    expect(parseMessage('{"t":"result","n":1}')).toBeNull();
  });

  it('cannot carry strange values', () => {
    expect(parseMessage('{"t":"hello","protocol":1,"name":""}')).toMatchObject({ name: 'DJ' });
    const long = parseMessage(
      JSON.stringify({ t: 'hello', name: 'a\u0007\u202e' + 'b'.repeat(99) }),
    );
    expect(long).toMatchObject({ name: 'a' + 'b'.repeat(23) });
    expect(parseMessage('{"t":"live","n":1,"live":{"score":-5,"combo":"x","accuracy":9}}')).toEqual(
      { t: 'live', n: 1, live: { score: 0, combo: 0, accuracy: 1, multiplier: 0 } },
    );
    expect(parseMessage('{"t":"result","n":1,"result":{"holds":7}}')).toMatchObject({
      result: { holds: [0, 0], score: 0, counts: { miss: 0 } },
    });
    expect(parseMessage('{"t":"song","song":{"id":"../x"}}')).toEqual({ t: 'song', song: null });
    expect(parseMessage('{"t":"state","has":1,"profile":"god","ready":"yes"}')).toEqual({
      t: 'state',
      has: false,
      profile: null,
      ready: false,
    });
  });
});

describe('addresses', () => {
  it('get the usual port when they have none', () => {
    expect(withPort(' 192.168.1.5 ')).toBe('192.168.1.5:24872');
    expect(withPort('192.168.1.5:9000')).toBe('192.168.1.5:9000');
    expect(withPort('http://my.home.net/')).toBe('my.home.net:24872');
    expect(withPort('fe80::1')).toBe('[fe80::1]:24872');
    expect(withPort('[fe80::1]')).toBe('[fe80::1]:24872');
    expect(withPort('[fe80::1]:80')).toBe('[fe80::1]:80');
    expect(withPort('  ')).toBe('');
  });

  it('set ids come only from osu! songs', () => {
    expect(setIdOf('157896')).toBe(157896);
    for (const s of ['c91c43a0550d9', '-1', '0', 'f3a2', '1234567890'])
      expect(setIdOf(s)).toBeNull();
  });
});
