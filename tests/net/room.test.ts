import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Performance } from '../../src/core/game/duel';
import type { NetRules, NetSong } from '../../src/core/net/protocol';
import { Room, type Wire, type WireEvent } from '../../src/net/room';

type On = (e: WireEvent) => void;

/** Two ends of a cable, with a delay; `cut` = nothing gets through, and nobody is told. */
class Cable {
  host: On | null = null;
  guest: On | null = null;
  cut = false;
  delay = 10;
  private later(fn: () => void) {
    setTimeout(() => !this.cut && fn(), this.delay);
  }
  private hangUp() {
    const { host, guest } = this;
    this.guest = null;
    this.later(() => {
      if (guest) host?.({ type: 'disconnected' });
    });
    this.later(() => guest?.({ type: 'disconnected' }));
  }
  end(side: 'host' | 'guest'): Wire {
    return {
      host: (port, _name, on) => {
        this.host = on;
        return Promise.resolve(port || 5000);
      },
      join: (_address, on) => {
        if (!this.host || this.guest) return Promise.reject(new Error('nobody'));
        this.guest = on;
        on({ type: 'connected', address: 'h' });
        this.host({ type: 'connected', address: 'g' });
        return Promise.resolve();
      },
      send: (text) => {
        this.later(() => (side === 'host' ? this.guest : this.host)?.({ type: 'line', text }));
        return Promise.resolve();
      },
      drop: () => {
        this.hangUp();
        return Promise.resolve();
      },
      close: () => {
        const other = side === 'host' ? this.guest : this.host;
        if (side === 'host') this.host = null;
        this.guest = null;
        this.later(() => other?.({ type: 'disconnected' }));
        return Promise.resolve();
      },
    };
  }
}

const song = (c = 'a'): NetSong => ({
  id: c.repeat(32),
  setId: 1,
  title: 'T',
  artist: 'A',
  version: 'V',
});
const rules: NetRules = {
  timing: 'strict',
  euphoria: true,
  effects: true,
  scratchWithButton: 'auto',
};
const result = (score: number): Performance => ({
  score,
  accuracy: 1,
  maxCombo: 1,
  counts: { perfect: 1, great: 0, good: 0, miss: 0 },
  holds: [0, 0],
  scratches: [0, 0],
  faders: [0, 0],
  euphoriaUses: 0,
  fullCombo: true,
});

let cable: Cable;
let host: Room;
let guest: Room;
const pass = (ms = 50) => vi.advanceTimersByTimeAsync(ms);

async function together() {
  await host.host(0, 'Ada');
  await guest.join('h', 'Bob');
  await pass();
  host.answer(true);
  await pass();
}
async function ready() {
  await together();
  host.setSong(song());
  host.setMe(true, 'hard');
  await pass();
  guest.setMe(true, 'easy');
  guest.setReady(true);
  await pass();
}

beforeEach(() => {
  vi.useFakeTimers();
  cable = new Cable();
  host = new Room(cable.end('host'), () => Date.now());
  guest = new Room(cable.end('guest'), () => Date.now());
});
afterEach(() => {
  host.close();
  guest.close();
  vi.useRealTimers();
});

describe('room', () => {
  it('lets a guest in only when the host says yes', async () => {
    await host.host(0, 'Ada');
    expect([host.status, host.port]).toEqual(['hosting', 5000]);
    await guest.join('h', 'Bob');
    await pass();
    expect([host.status, host.rival.name, guest.status]).toEqual(['asked', 'Bob', 'asking']);
    host.answer(true);
    await pass();
    expect([host.status, guest.status, guest.rival.name]).toEqual(['together', 'together', 'Ada']);
  });

  it('refuses, and is free for the next one', async () => {
    await host.host(0, 'Ada');
    await guest.join('h', 'Bob');
    await pass();
    host.answer(false);
    await pass(1000);
    expect([guest.status, guest.problem]).toEqual(['closed', 'refused']);
    expect(host.status).toBe('hosting');
    await guest.join('h', 'Bob');
    await pass(1000);
    expect(host.status).toBe('asked');
  });

  it('tells why there is no connection', async () => {
    await guest.join('h', 'Bob');
    expect([guest.status, guest.problem]).toEqual(['closed', { message: 'nobody' }]);
  });

  it('starts only with the song on both sides and the guest ready', async () => {
    await together();
    expect(host.canStart).toBe(false);
    host.setSong(song());
    host.setMe(true, 'hard');
    await pass();
    expect(guest.song).toEqual(song());
    guest.setReady(true);
    expect(guest.me.ready).toBe(false); // it does not have the song yet
    guest.setMe(true, 'easy');
    guest.setReady(true);
    await pass();
    expect(host.rival).toEqual({ name: 'Bob', has: true, profile: 'easy', ready: true });
    expect(host.canStart).toBe(true);
    host.setSong(song('b'));
    expect(host.canStart).toBe(false);
    await pass();
    expect([guest.me.has, guest.me.ready]).toEqual([false, false]);
  });

  it('an answer about the song before does not count for the new one', async () => {
    await together();
    host.setSong(song());
    host.setMe(true, 'hard');
    await pass();
    // On its way while the host changes song.
    guest.setMe(true, 'easy');
    guest.setReady(true);
    host.setSong(song('b'));
    await pass();
    expect([host.rival.has, host.rival.ready, host.canStart]).toEqual([false, false, false]);
  });

  it('plays a whole game and then another', async () => {
    await ready();
    for (const n of [1, 2]) {
      host.start(rules);
      await pass();
      expect(guest.game).toMatchObject({ n, rules, rival: { name: 'Ada', profile: 'hard' } });
      const go: string[] = [];
      void guest.loaded(n).then((g) => go.push('guest ' + g));
      await pass();
      expect(go).toEqual([]);
      void host.loaded(n).then((g) => go.push('host ' + g));
      await pass();
      expect(go).toEqual(['host true', 'guest true']);
      guest.sendLive(n, { score: 5, combo: 1, accuracy: 1, multiplier: 1 });
      host.setPaused(n, true);
      await pass();
      expect(host.game?.rival.live?.score).toBe(5);
      expect(guest.game?.paused).toBe(true);
      guest.setPaused(n, false);
      await pass();
      expect(host.game?.paused).toBe(false);
      host.finish(n, result(10));
      guest.finish(n, result(20));
      await pass();
      expect(host.game?.rival.result?.score).toBe(20);
      expect(guest.game?.rival.result?.score).toBe(10);
      expect(host.canStart).toBe(false); // the guest has to say ready again
      guest.setReady(true);
      await pass();
    }
  });

  it('a guest who is not ready is not dragged into a game', async () => {
    await ready();
    guest.setReady(false);
    host.start(rules);
    await pass();
    expect(guest.game).toBeNull();
    expect(host.game?.rival.gone).toBe(true);
    expect(await host.loaded(1)).toBe(false);
  });

  it('who waits for the start is freed when the other leaves', async () => {
    await ready();
    host.start(rules);
    await pass();
    const go = host.loaded(1);
    guest.leaveGame(1);
    await pass();
    expect(await go).toBe(false);
    expect([host.status, guest.status]).toEqual(['together', 'together']);
  });

  it('goes on alone when the connection is lost', async () => {
    await ready();
    host.start(rules);
    await pass();
    void host.loaded(1);
    void guest.loaded(1);
    await pass();
    host.setPaused(1, true);
    await pass();
    cable.cut = true;
    await pass(20000);
    expect([host.status, host.game?.rival.gone, host.game?.paused]).toEqual([
      'hosting',
      true,
      false,
    ]);
    expect([guest.status, guest.problem, guest.game?.rival.gone]).toEqual(['closed', 'lost', true]);
    guest.finish(1, result(3));
    expect(guest.game?.mine.result?.score).toBe(3);
  });

  it('stays open while both only wait', async () => {
    await together();
    await pass(120000);
    expect([host.status, guest.status]).toEqual(['together', 'together']);
    expect(host.ping).toBe(20);
  });

  it('closing tells the other', async () => {
    await together();
    host.close();
    await pass();
    expect([guest.status, guest.problem]).toEqual(['closed', 'lost']);
  });
});
