/** Invariants of a converted chart (used by the property tests and the CLI). */
import type { ChartNote } from '../chart/types';
import type { ConverterParams } from './params';

export interface ValidationInput {
  notes: readonly Pick<ChartNote, 'time' | 'lane' | 'endTime'>[];
  params: Pick<ConverterParams, 'maxChord' | 'maxHolds' | 'minGapSameLaneMs' | 'holdGapMs'>;
  /** Times of the original notes: the output rhythm must be a subset. */
  originalTimes?: ReadonlySet<number>;
}

const MAX_REPORTED = 20;

export function validateChart({ notes, params, originalTimes }: ValidationInput): string[] {
  const errors: string[] = [];
  const add = (msg: string) => {
    if (errors.length < MAX_REPORTED) errors.push(msg);
  };

  const lastOnLane: (Pick<ChartNote, 'time' | 'endTime'> | undefined)[] = [];
  let chordTime = NaN;
  let chordSize = 0;
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]!;
    const prev = notes[i - 1];
    if (prev && (n.time < prev.time || (n.time === prev.time && n.lane <= prev.lane)))
      add(
        `ordine: nota ${i} (t=${n.time}, corsia ${n.lane}) dopo t=${prev.time}, corsia ${prev.lane}`,
      );
    if (n.lane !== 0 && n.lane !== 1 && n.lane !== 2)
      add(`corsia non valida ${n.lane} a t=${n.time}`);
    if (n.endTime !== undefined && !(n.endTime > n.time)) add(`hold senza durata a t=${n.time}`);
    if (originalTimes && !originalTimes.has(n.time))
      add(`tempo ${n.time} non presente nell'originale`);

    if (n.time === chordTime) chordSize++;
    else {
      chordTime = n.time;
      chordSize = 1;
    }
    if (chordSize === params.maxChord + 1)
      add(`accordo di più di ${params.maxChord} note a t=${n.time}`);

    const last = lastOnLane[n.lane];
    if (last) {
      if (n.time - last.time < params.minGapSameLaneMs)
        add(
          `corsia ${n.lane}: note a ${last.time} e ${n.time} più vicine di ${params.minGapSameLaneMs} ms`,
        );
      if (last.endTime !== undefined && n.time < last.endTime + params.holdGapMs)
        add(`corsia ${n.lane}: nota a ${n.time} dentro la hold ${last.time}–${last.endTime}`);
    }
    lastOnLane[n.lane] = n;
  }

  // Simultaneous holds: sweep in time order keeping the ends of the active ones.
  let activeEnds: number[] = [];
  for (const h of notes) {
    if (h.endTime === undefined) continue;
    activeEnds = activeEnds.filter((end) => end > h.time);
    activeEnds.push(h.endTime);
    if (activeEnds.length > params.maxHolds)
      add(`${activeEnds.length} hold contemporanee a t=${h.time}`);
  }
  return errors;
}
