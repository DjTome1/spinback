/**
 * Personal records per difficulty and profile (`%APPDATA%/Spinback/player/records.json`).
 * Every finished play is an attempt; the best one (by score) is the record. Pure: the app
 * loads and saves the book, this module only updates it.
 */
import type { Profile } from '../convert/params';

export const RECORDS_VERSION = 1;
/** Recent attempts kept per chart (to compare them). */
export const RECENT_ATTEMPTS = 10;

export type GradeLetter = 'S' | 'A' | 'B' | 'C' | 'D';

export function gradeLetter(accuracy: number): GradeLetter {
  if (accuracy >= 0.98) return 'S';
  if (accuracy >= 0.94) return 'A';
  if (accuracy >= 0.88) return 'B';
  if (accuracy >= 0.8) return 'C';
  return 'D';
}

export interface Attempt {
  /** ISO date-time. */
  date: string;
  score: number;
  /** 0..1 */
  accuracy: number;
  maxCombo: number;
  grade: GradeLetter;
  /** No miss, no broken hold, no missed scratch. */
  fullCombo: boolean;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  /** Elements in the chart (notes + scratch strokes). */
  elements: number;
}

export interface ChartRecord {
  best: Attempt;
  plays: number;
  fullCombos: number;
  recent: Attempt[];
}

export interface RecordBook {
  version: number;
  charts: Record<string, ChartRecord>;
}

export const emptyBook = (): RecordBook => ({ version: RECORDS_VERSION, charts: {} });

export const recordKey = (diffId: string, profile: Profile) => `${diffId}:${profile}`;

const isAttempt = (a: unknown): a is Attempt =>
  !!a &&
  typeof a === 'object' &&
  typeof (a as Attempt).score === 'number' &&
  typeof (a as Attempt).accuracy === 'number';

/** Reads a stored book, dropping anything malformed. */
export function parseBook(text: string | null): RecordBook {
  if (!text) return emptyBook();
  try {
    const raw = JSON.parse(text) as Partial<RecordBook>;
    const book = emptyBook();
    for (const [key, r] of Object.entries(raw.charts ?? {})) {
      if (!r || !isAttempt(r.best)) continue;
      book.charts[key] = {
        best: r.best,
        plays: Number(r.plays) || 1,
        fullCombos: Number(r.fullCombos) || 0,
        recent: Array.isArray(r.recent) ? r.recent.filter(isAttempt).slice(-RECENT_ATTEMPTS) : [],
      };
    }
    return book;
  } catch {
    return emptyBook();
  }
}

export interface AddResult {
  book: RecordBook;
  newBest: boolean;
  /** The record before this attempt, if any. */
  previous: Attempt | null;
}

export function addAttempt(book: RecordBook, key: string, attempt: Attempt): AddResult {
  const old = book.charts[key];
  const newBest = !old || attempt.score > old.best.score;
  const record: ChartRecord = {
    best: newBest ? attempt : old.best,
    plays: (old?.plays ?? 0) + 1,
    fullCombos: (old?.fullCombos ?? 0) + (attempt.fullCombo ? 1 : 0),
    recent: [...(old?.recent ?? []), attempt].slice(-RECENT_ATTEMPTS),
  };
  return {
    book: { ...book, charts: { ...book.charts, [key]: record } },
    newBest,
    previous: old?.best ?? null,
  };
}

/** The best record of a difficulty over all its profiles (for the selection list). */
export function bestOfDifficulty(
  book: RecordBook,
  diffId: string,
): { profile: Profile; record: ChartRecord } | null {
  let best: { profile: Profile; record: ChartRecord } | null = null;
  for (const profile of ['easy', 'medium', 'hard', 'expert'] as const) {
    const r = book.charts[recordKey(diffId, profile)];
    if (r && (!best || r.best.score > best.record.best.score)) best = { profile, record: r };
  }
  return best;
}
