/**
 * The player's profile (M12, `%APPDATA%/Spinback/player/profile.json`): name, avatar and
 * title, experience and level, lifetime statistics, achievements unlocked (with their
 * date), equipped cosmetics, the last plays and the days played. Pure: the app loads and
 * saves it, this module only reads and updates it.
 */
import type { Category, Profile } from '../convert/params';
import type { GradeLetter, RecordBook } from './records';

export const PROFILE_VERSION = 1;
export const RECENT_PLAYS = 50;
const DAYS_KEPT = 120;
export const NAME_MAX = 24;

export interface PlayerStats {
  plays: number;
  /** Notes and scratch strokes hit (any grade). */
  notesHit: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  scratchesHit: number;
  holdsDone: number;
  fadersHit: number;
  fullCombos: number;
  /** Plays with every element Perfect (at least `PERFECT_RUN_MIN` elements). */
  perfectRuns: number;
  bestCombo: number;
  bestScore: number;
  /** Sum of the accuracies, for the average. */
  accuracySum: number;
  playTimeMs: number;
  euphoriaUses: number;
  perfectSegments: number;
  /** Own records beaten (a previous best existed). */
  newBests: number;
  expertPlays: number;
  /** Highest star rating finished, and finished with a full combo. */
  hardestStars: number;
  hardestFcStars: number;
  /** Plays at or above 95 % / 98 % accuracy on charts of at least `ACCURACY_MIN_ELEMENTS`. */
  plays95: number;
  plays98: number;
  /** Plays started between midnight and 5 in the morning. */
  nightPlays: number;
}

/** A short log entry per finished play (the profile screen lists the last ones). */
export interface PlayLog {
  date: string;
  diffId: string;
  profile: Profile;
  category: Category;
  stars: number;
  title: string;
  artist: string;
  version: string;
  score: number;
  accuracy: number;
  grade: GradeLetter;
  fullCombo: boolean;
  maxCombo: number;
}

/** Everything a finished play tells the profile. */
export interface PlayFacts extends PlayLog {
  perfect: number;
  great: number;
  good: number;
  miss: number;
  scratchesHit: number;
  holdsDone: number;
  fadersHit: number;
  euphoriaUses: number;
  perfectSegments: number;
  durationMs: number;
  /** Notes + scratch strokes in the chart. */
  elements: number;
  /** A previous record existed and this play beat it. */
  beatOwnRecord: boolean;
}

export interface PlayerProfile {
  version: number;
  name: string;
  createdAt: string;
  xp: number;
  stats: PlayerStats;
  /** Achievement id → ISO date of the unlock. */
  achievements: Record<string, string>;
  /** Cosmetic kind → equipped cosmetic id. */
  equipped: Record<string, string>;
  recent: PlayLog[];
  /** Days with at least one play (YYYY-MM-DD, local time), oldest first. */
  days: string[];
}

export const PERFECT_RUN_MIN = 50;
export const ACCURACY_MIN_ELEMENTS = 100;

export const emptyStats = (): PlayerStats => ({
  plays: 0,
  notesHit: 0,
  perfect: 0,
  great: 0,
  good: 0,
  miss: 0,
  scratchesHit: 0,
  holdsDone: 0,
  fadersHit: 0,
  fullCombos: 0,
  perfectRuns: 0,
  bestCombo: 0,
  bestScore: 0,
  accuracySum: 0,
  playTimeMs: 0,
  euphoriaUses: 0,
  perfectSegments: 0,
  newBests: 0,
  expertPlays: 0,
  hardestStars: 0,
  hardestFcStars: 0,
  plays95: 0,
  plays98: 0,
  nightPlays: 0,
});

export const defaultProfile = (now = new Date()): PlayerProfile => ({
  version: PROFILE_VERSION,
  name: 'DJ',
  createdAt: now.toISOString(),
  xp: 0,
  stats: emptyStats(),
  achievements: {},
  equipped: {},
  recent: [],
  days: [],
});

const num = (v: unknown, def = 0) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : def;
const str = (v: unknown, def: string) => (typeof v === 'string' ? v : def);

export function cleanName(name: string): string {
  const n = name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  return n || 'DJ';
}

const isLog = (l: unknown): l is PlayLog =>
  !!l &&
  typeof l === 'object' &&
  typeof (l as PlayLog).diffId === 'string' &&
  typeof (l as PlayLog).score === 'number' &&
  typeof (l as PlayLog).date === 'string';

/** Reads a stored profile, keeping what is valid and defaulting the rest. */
export function parseProfile(text: string | null): PlayerProfile {
  const d = defaultProfile();
  if (!text) return d;
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    const s = (raw.stats ?? {}) as Record<string, unknown>;
    const stats = emptyStats();
    for (const k of Object.keys(stats) as (keyof PlayerStats)[]) stats[k] = num(s[k]);
    const map = (v: unknown) =>
      Object.fromEntries(
        Object.entries(v && typeof v === 'object' ? v : {}).filter(
          ([, x]) => typeof x === 'string',
        ),
      ) as Record<string, string>;
    return {
      version: PROFILE_VERSION,
      name: cleanName(str(raw.name, d.name)),
      createdAt: str(raw.createdAt, d.createdAt),
      xp: num(raw.xp),
      stats,
      achievements: map(raw.achievements),
      equipped: map(raw.equipped),
      recent: Array.isArray(raw.recent) ? raw.recent.filter(isLog).slice(-RECENT_PLAYS) : [],
      days: Array.isArray(raw.days)
        ? raw.days.filter((x): x is string => typeof x === 'string').slice(-DAYS_KEPT)
        : [],
    };
  } catch {
    return d;
  }
}

// --- experience and levels ---------------------------------------------------------------

const GRADE_XP: Record<GradeLetter, number> = { S: 200, A: 120, B: 70, C: 40, D: 20 };
const CATEGORY_XP: Record<Category, number> = { easy: 1, medium: 1.25, hard: 1.5 };

/** Experience for a play: what was hit, how well, and how hard the map was. */
export function xpForPlay(f: PlayFacts): number {
  const hit = f.perfect + f.great + f.good;
  const base = hit + GRADE_XP[f.grade] + (f.fullCombo ? 150 : 0) + (f.beatOwnRecord ? 50 : 0);
  return Math.round(base * CATEGORY_XP[f.category]);
}

/** Experience needed to go from `level` to the next. */
export const levelCost = (level: number) => 500 + 250 * (level - 1);

export interface LevelInfo {
  level: number;
  /** Experience gathered inside the current level, and needed for the next. */
  into: number;
  need: number;
}

export function levelInfo(xp: number): LevelInfo {
  let level = 1;
  let rest = Math.max(0, Math.floor(xp));
  while (rest >= levelCost(level)) {
    rest -= levelCost(level);
    level++;
  }
  return { level, into: rest, need: levelCost(level) };
}

// --- days and streaks --------------------------------------------------------------------

export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Consecutive days played, ending today (or yesterday: today may still come). */
export function streak(days: readonly string[], today: Date): number {
  const set = new Set(days);
  const d = new Date(today);
  if (!set.has(dayKey(d))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (set.has(dayKey(d))) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

/** Longest run of consecutive days ever played (from the days kept). */
export function longestStreak(days: readonly string[]): number {
  const sorted = [...new Set(days)].sort();
  let best = 0;
  let run = 0;
  let prev: Date | null = null;
  for (const k of sorted) {
    const [y, m, dd] = k.split('-').map(Number);
    const cur = new Date(y!, m! - 1, dd!);
    const next = prev ? new Date(prev.getFullYear(), prev.getMonth(), prev.getDate() + 1) : null;
    run = next && dayKey(next) === k ? run + 1 : 1;
    best = Math.max(best, run);
    prev = cur;
  }
  return best;
}

// --- a finished play ---------------------------------------------------------------------

/** The profile after a finished play (statistics, experience, log, days). */
export function applyPlay(p: PlayerProfile, f: PlayFacts, when = new Date(f.date)): PlayerProfile {
  const s = { ...p.stats };
  const hit = f.perfect + f.great + f.good;
  s.plays++;
  s.notesHit += hit;
  s.perfect += f.perfect;
  s.great += f.great;
  s.good += f.good;
  s.miss += f.miss;
  s.scratchesHit += f.scratchesHit;
  s.holdsDone += f.holdsDone;
  s.fadersHit += f.fadersHit;
  if (f.fullCombo) s.fullCombos++;
  if (f.elements >= PERFECT_RUN_MIN && f.fullCombo && f.great === 0 && f.good === 0)
    s.perfectRuns++;
  s.bestCombo = Math.max(s.bestCombo, f.maxCombo);
  s.bestScore = Math.max(s.bestScore, f.score);
  s.accuracySum += f.accuracy;
  s.playTimeMs += Math.max(0, f.durationMs);
  s.euphoriaUses += f.euphoriaUses;
  s.perfectSegments += f.perfectSegments;
  if (f.beatOwnRecord) s.newBests++;
  if (f.profile === 'expert') s.expertPlays++;
  s.hardestStars = Math.max(s.hardestStars, f.stars);
  if (f.fullCombo) s.hardestFcStars = Math.max(s.hardestFcStars, f.stars);
  if (f.elements >= ACCURACY_MIN_ELEMENTS) {
    if (f.accuracy >= 0.95) s.plays95++;
    if (f.accuracy >= 0.98) s.plays98++;
  }
  if (when.getHours() < 5) s.nightPlays++;
  const log: PlayLog = {
    date: f.date,
    diffId: f.diffId,
    profile: f.profile,
    category: f.category,
    stars: f.stars,
    title: f.title,
    artist: f.artist,
    version: f.version,
    score: f.score,
    accuracy: f.accuracy,
    grade: f.grade,
    fullCombo: f.fullCombo,
    maxCombo: f.maxCombo,
  };
  const day = dayKey(when);
  return {
    ...p,
    xp: p.xp + xpForPlay(f),
    stats: s,
    recent: [...p.recent, log].slice(-RECENT_PLAYS),
    days: p.days.includes(day) ? p.days : [...p.days, day].slice(-DAYS_KEPT),
  };
}

export const averageAccuracy = (s: PlayerStats) => (s.plays > 0 ? s.accuracySum / s.plays : 0);

/**
 * A first profile for a player who already has records (plays before M12): statistics and
 * experience rebuilt from the record book. Plays and full combos are exact; grades, notes
 * and accuracy come from the attempts the book keeps (the last ones per chart), with the
 * accuracy average extended to every play.
 */
export function profileFromRecords(book: RecordBook, now = new Date()): PlayerProfile {
  const p = defaultProfile(now);
  const s = p.stats;
  let accSum = 0;
  let accN = 0;
  const days = new Set<string>();
  for (const [key, rec] of Object.entries(book.charts)) {
    const profile = key.slice(key.lastIndexOf(':') + 1);
    s.plays += rec.plays;
    s.fullCombos += rec.fullCombos;
    if (profile === 'expert') s.expertPlays += rec.plays;
    for (const a of rec.recent.length > 0 ? rec.recent : [rec.best]) {
      s.perfect += a.perfect;
      s.great += a.great;
      s.good += a.good;
      s.miss += a.miss;
      s.notesHit += a.perfect + a.great + a.good;
      s.bestCombo = Math.max(s.bestCombo, a.maxCombo);
      s.bestScore = Math.max(s.bestScore, a.score);
      if (a.elements >= PERFECT_RUN_MIN && a.fullCombo && a.great === 0 && a.good === 0)
        s.perfectRuns++;
      if (a.elements >= ACCURACY_MIN_ELEMENTS) {
        if (a.accuracy >= 0.95) s.plays95++;
        if (a.accuracy >= 0.98) s.plays98++;
      }
      accSum += a.accuracy;
      accN++;
      p.xp += a.perfect + a.great + a.good + GRADE_XP[a.grade] + (a.fullCombo ? 150 : 0);
      const d = new Date(a.date);
      if (!Number.isNaN(d.getTime())) days.add(dayKey(d));
    }
  }
  s.accuracySum = accN > 0 ? (accSum / accN) * s.plays : 0;
  p.days = [...days].sort().slice(-DAYS_KEPT);
  return p;
}
