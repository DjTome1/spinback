import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_QUERY,
  matchesQuery,
  MIRRORS,
  PAGE_SIZE,
  parseSets,
  searchUrl,
  type MirrorQuery,
} from '../../src/core/mirror/search';
import { searchSets } from '../../src/mirror/searchService';

const map = (cs: number, stars: number, more: object = {}) => ({
  id: 10 * cs + stars,
  mode: 'mania',
  cs,
  difficulty_rating: stars,
  version: `${cs}K`,
  count_circles: 100,
  count_sliders: 20,
  total_length: 90,
  ...more,
});
const set = (id: number, more: object = {}) => ({
  id,
  title: 'Song',
  title_unicode: '歌',
  artist: 'Band',
  creator: 'someone',
  status: 'ranked',
  bpm: 170,
  play_count: 5,
  favourite_count: 2,
  video: true,
  nsfw: false,
  beatmaps: [map(7, 4.5), map(4, 2)],
  ...more,
});
const q = (patch: Partial<MirrorQuery> = {}): MirrorQuery => ({ ...DEFAULT_QUERY, ...patch });
const params = (url: string) => new URL(url).searchParams;

describe('mirror addresses', () => {
  it('asks osu.direct for everything it can filter and sort', () => {
    const p = params(
      searchUrl('osu.direct', q({ text: ' night ', keys: 7, category: 'medium' }), 50),
    );
    expect(p.get('query')).toBe(
      'night [nsfw = false AND (ranked = 1 OR ranked = 2) AND beatmaps.cs = 7 AND ' +
        'beatmaps.difficulty_rating >= 2.7 AND beatmaps.difficulty_rating < 4]',
    );
    expect([p.get('mode'), p.get('offset'), p.get('sort')]).toEqual(['3', '50', 'play_count:desc']);
    const any = params(searchUrl('osu.direct', q({ status: 'any', sort: 'newest' }), 0));
    expect(any.get('query')).toBe('[nsfw = false]');
    expect(any.get('sort')).toBe('last_updated:desc');
    expect(params(searchUrl('osu.direct', q({ sort: 'relevance' }), 0)).has('sort')).toBe(false);
  });

  it('never lets the words typed become a filter expression', () => {
    for (const m of MIRRORS) {
      const p = params(searchUrl(m, q({ text: '[7K] a&b=c [x' }), 0));
      const text = p.get('query') ?? p.get('q')!;
      expect(text.startsWith('7K a&b=c x')).toBe(true);
      expect(text.split('[').length).toBeLessThanOrEqual(2);
    }
  });

  it('asks catboy.best for words and status', () => {
    const p = params(searchUrl('catboy.best', q({ text: 'x', status: 'loved' }), 100));
    expect([p.get('q'), p.get('m'), p.get('status'), p.get('offset')]).toEqual([
      'x',
      '3',
      '4',
      '100',
    ]);
  });
});

describe('mirror answers', () => {
  it('keeps the osu!mania difficulties, easiest first', () => {
    const [s] = parseSets([
      set(1, {
        beatmaps: [...set(1).beatmaps, map(4, 1, { mode: 'osu' }), map(4, 1, { convert: true })],
      }),
    ]);
    expect(s).toMatchObject({
      id: 1,
      title: '歌',
      artist: 'Band',
      hasVideo: true,
      lengthMs: 90000,
    });
    expect(s!.diffs.map((d) => [d.keyCount, d.category, d.notes])).toEqual([
      [4, 'easy', 120],
      [7, 'hard', 120],
    ]);
  });

  it('leaves out what cannot or should not be offered, and survives nonsense', () => {
    const bad = [
      set(1, { nsfw: true }),
      set(2, { availability: { download_disabled: true } }),
      set(3, { beatmaps: [] }),
      set(-4),
      set(5.5),
      null,
      'x',
      { id: 6 },
    ];
    expect(parseSets(bad)).toEqual([]);
    expect(() => parseSets({ code: 400, message: 'no' })).toThrow();
  });

  it('wants one difficulty with both the keys and the stars', () => {
    const [s] = parseSets([set(1)]);
    expect(matchesQuery(s!, q({ keys: 7, category: 'hard' }))).toBe(true);
    expect(matchesQuery(s!, q({ keys: 7, category: 'easy' }))).toBe(false);
    expect(matchesQuery(s!, q({ keys: 'many' }))).toBe(false);
    expect(matchesQuery(s!, q({ status: 'loved' }))).toBe(false);
    expect(matchesQuery({ ...s!, status: 'approved' }, q())).toBe(true);
    expect(matchesQuery({ ...s!, status: 'graveyard' }, q({ status: 'any' }))).toBe(true);
  });
});

describe('searching', () => {
  afterEach(() => vi.unstubAllGlobals());
  const signal = () => new AbortController().signal;
  const answers = (f: (url: URL) => unknown) => {
    const asked: URL[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(new URL(url));
      const body = f(new URL(url));
      return Promise.resolve(
        typeof body === 'number'
          ? new Response('no', { status: body })
          : new Response(JSON.stringify(body)),
      );
    });
    return asked;
  };
  const page = (from: number, more: object = {}) =>
    Array.from({ length: PAGE_SIZE }, (_, i) => set(from + i, more));

  it('falls back on the spare mirror, and tells when both fail', async () => {
    answers((u) => (u.host === 'osu.direct' ? 503 : [set(1)]));
    expect(await searchSets(q(), 0, signal())).toMatchObject({
      mirror: 'catboy.best',
      next: null,
      sets: [{ id: 1 }],
    });
    answers(() => 500);
    await expect(searchSets(q(), 0, signal())).rejects.toThrow('osu.direct: 500; catboy.best: 500');
  });

  it('goes on when the filters empty a page, but not for ever', async () => {
    const asked = answers((u) => {
      const offset = Number(u.searchParams.get('offset'));
      return page(1 + offset, offset < 100 ? { status: 'wip' } : {});
    });
    const r = await searchSets(q(), 0, signal());
    expect(r.sets).toHaveLength(PAGE_SIZE);
    expect(r.next).toBe(150);
    expect(asked).toHaveLength(3);
    const never = answers(() => page(1, { status: 'wip' }));
    expect((await searchSets(q(), 0, signal())).sets).toEqual([]);
    expect(never.length).toBeLessThanOrEqual(4);
  });

  it('lists once a set found on two pages', async () => {
    answers((u) =>
      u.searchParams.get('offset') === '0' ? page(1).map(() => set(7)) : [set(7), set(8)],
    );
    expect((await searchSets(q(), 0, signal())).sets.map((s) => s.id)).toEqual([7, 8]);
  });

  it('the next page comes from the same mirror', async () => {
    const asked = answers((u) => (u.host === 'osu.direct' ? 500 : [set(9)]));
    await expect(searchSets(q(), 50, signal(), 'osu.direct')).rejects.toThrow('osu.direct: 500');
    expect(asked.map((u) => u.host)).toEqual(['osu.direct']);
  });
});
