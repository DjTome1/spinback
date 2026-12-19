/** The player's record book: loaded once, saved after every finished play. */
import { invoke } from '@tauri-apps/api/core';
import type { Profile } from '../core/convert/params';
import {
  addAttempt,
  emptyBook,
  gradeLetter,
  parseBook,
  recordKey,
  type AddResult,
  type Attempt,
  type RecordBook,
} from '../core/progress/records';
import type { GameResult } from '../game/session';

type Listener = (book: RecordBook) => void;

let book: RecordBook = emptyBook();
let loading: Promise<RecordBook> | null = null;
const listeners = new Set<Listener>();

export function loadRecords(): Promise<RecordBook> {
  loading ??= invoke<string | null>('store_read', { name: 'records' })
    .then((text) => (book = parseBook(text)))
    .catch(() => book);
  return loading;
}

export const currentRecords = () => book;

export function subscribeRecords(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function attemptFromResult(result: GameResult): Attempt {
  const s = result.score;
  return {
    date: new Date().toISOString(),
    score: Math.round(s.score),
    accuracy: s.accuracy,
    maxCombo: s.maxCombo,
    grade: gradeLetter(s.accuracy),
    fullCombo: s.counts.miss === 0 && s.holdsBroken === 0 && s.scratchesMissed === 0,
    perfect: s.counts.perfect,
    great: s.counts.great,
    good: s.counts.good,
    miss: s.counts.miss,
    elements: result.totalNotes + result.totalScratches,
  };
}

/** Records a finished play; returns whether it is a new record (and the old one). */
export async function recordPlay(
  diffId: string,
  profile: Profile,
  attempt: Attempt,
): Promise<AddResult> {
  await loadRecords();
  const res = addAttempt(book, recordKey(diffId, profile), attempt);
  book = res.book;
  for (const fn of listeners) fn(book);
  await invoke('store_write', { name: 'records', contents: JSON.stringify(book) }).catch(
    (e: unknown) => console.error('records not saved', e),
  );
  return res;
}
