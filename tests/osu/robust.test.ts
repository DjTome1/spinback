import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createChart } from '../../src/core/generate/regenerate';
import { OsuParseError, parseOsu } from '../../src/core/osu/parser';
import { createRng } from '../../src/core/util/rng';

const DIR = join(__dirname, '..', 'fixtures', 'osu');
const SOURCE = { osuPath: '', osuMd5: '', audioPath: '', audioMd5: '' };

/** Corrupted copies: lines cut, duplicated, emptied, numbers replaced by junk. */
function mutate(text: string, seed: number): string {
  const rng = createRng(seed);
  const lines = text.split('\n');
  const out: string[] = [];
  for (const line of lines) {
    const r = rng();
    if (r < 0.05) continue;
    if (r < 0.08) out.push(line.slice(0, Math.floor(rng() * line.length)));
    else if (r < 0.1) out.push(line.replace(/\d+/g, () => (rng() < 0.5 ? 'NaN' : '-99999999999')));
    else if (r < 0.11) out.push(line, line);
    else if (r < 0.12) out.push('\u0000￿ garbage ,,,:::|||');
    else out.push(line);
  }
  if (rng() < 0.3) return out.slice(0, Math.floor(rng() * out.length)).join('\n');
  return out.join('\n');
}

describe('corrupted maps', () => {
  it('either fail with a parse error or give a usable chart, never hang', () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith('.osu'));
    let parsed = 0;
    let refused = 0;
    for (const f of files) {
      const text = readFileSync(join(DIR, f), 'utf8');
      for (let seed = 1; seed <= 60; seed++) {
        const bad = mutate(text, seed * 31 + f.length);
        let map;
        try {
          map = parseOsu(bad);
        } catch (e) {
          expect(e, `${f} #${seed}`).toBeInstanceOf(OsuParseError);
          refused++;
          continue;
        }
        parsed++;
        const t0 = performance.now();
        const { chart } = createChart(map, SOURCE, { osuMd5: 'ab'.repeat(16), profile: 'expert' });
        expect(performance.now() - t0, `${f} #${seed}`).toBeLessThan(3000);
        for (const n of chart.notes) {
          expect(Number.isFinite(n.time), `${f} #${seed}`).toBe(true);
          if (n.endTime !== undefined) expect(n.endTime).toBeGreaterThan(n.time);
        }
      }
    }
    expect(parsed).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  });

  it('refuses things that are not maps', () => {
    for (const text of ['', 'hello', '\u0000'.repeat(100), '[HitObjects]\n1,2,3'])
      expect(() => parseOsu(text)).toThrow(OsuParseError);
  });
});
