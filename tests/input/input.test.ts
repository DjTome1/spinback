import { describe, expect, it } from 'vitest';
import { ClockSync } from '../../src/core/input/clockSync';
import { mergeInputs, type InputEvent, type InputSource } from '../../src/input/inputSource';

class FakeSource implements InputSource {
  listener: ((e: InputEvent) => void) | null = null;
  start(l: (e: InputEvent) => void) {
    this.listener = l;
  }
  stop() {
    this.listener = null;
  }
  send(button: InputEvent['button'], down: boolean, time = 0) {
    this.listener?.({ button, down, time });
  }
}

describe('ClockSync', () => {
  it('uses the shortest round trip and never returns a future time', () => {
    const s = new ClockSync();
    expect(s.toPerf(5_000_000, 100)).toBe(100); // not synced yet
    // Rust clock = perf + 1000 ms. A slow sample (rtt 10) misplaces the midpoint by 4 ms.
    s.add({ perfBefore: 0, rustUs: (1000 + 1) * 1000, perfAfter: 10 });
    s.add({ perfBefore: 20, rustUs: (1000 + 20.5) * 1000, perfAfter: 21 });
    expect(s.offsetMs).toBeCloseTo(1000);
    expect(s.bestRttMs).toBe(1);
    expect(s.toPerf((1000 + 50) * 1000, 60)).toBeCloseTo(50);
    expect(s.toPerf((1000 + 80) * 1000, 60)).toBe(60);
  });

  it('forgets samples older than a minute', () => {
    const s = new ClockSync();
    s.add({ perfBefore: 0, rustUs: 500_000, perfAfter: 0.2 });
    s.add({ perfBefore: 70_000, rustUs: 70_600_000, perfAfter: 70_002 });
    expect(s.offsetMs).toBeCloseTo(599);
  });
});

describe('mergeInputs', () => {
  it('reports the first press and the last release across sources', () => {
    const a = new FakeSource();
    const b = new FakeSource();
    const out: string[] = [];
    const m = mergeInputs([a, b]);
    m.start((e) => out.push(`${e.button}${e.down ? '+' : '-'}`));
    a.send('lane0', true);
    b.send('lane0', true);
    a.send('lane0', false);
    b.send('lane0', false);
    b.send('lane1', false); // stray release
    b.send('pause', true);
    expect(out).toEqual(['lane0+', 'lane0-', 'pause+']);
    m.stop();
    expect(a.listener).toBeNull();
  });
});
