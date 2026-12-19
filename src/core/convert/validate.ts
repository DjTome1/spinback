/** Invariants of a converted chart (used by the property tests and the CLI). */
import { tr } from '../i18n';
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
        tr('convert.orderNoteTLaneAfterT', {
          index: i,
          time: n.time,
          lane: n.lane,
          otherTime: prev.time,
          otherLane: prev.lane,
        }),
      );
    if (n.lane !== 0 && n.lane !== 1 && n.lane !== 2)
      add(tr('convert.invalidLaneAtT', { lane: n.lane, time: n.time }));
    if (n.endTime !== undefined && !(n.endTime > n.time))
      add(tr('convert.holdWithoutALengthAtT', { time: n.time }));
    if (originalTimes && !originalTimes.has(n.time))
      add(tr('convert.timeIsNotInTheOriginal', { time: n.time }));

    if (n.time === chordTime) chordSize++;
    else {
      chordTime = n.time;
      chordSize = 1;
    }
    if (chordSize === params.maxChord + 1)
      add(tr('convert.chordOfMoreThanNotesAt', { maxChord: params.maxChord, time: n.time }));

    const last = lastOnLane[n.lane];
    if (last) {
      if (n.time - last.time < params.minGapSameLaneMs)
        add(
          tr('convert.laneNotesAtAndCloserThan', {
            lane: n.lane,
            time: last.time,
            otherTime: n.time,
            minGapSameLaneMs: params.minGapSameLaneMs,
          }),
        );
      if (last.endTime !== undefined && n.time < last.endTime + params.holdGapMs)
        add(
          tr('convert.laneNoteAtInsideTheHold', {
            lane: n.lane,
            time: n.time,
            otherTime: last.time,
            endTime: last.endTime,
          }),
        );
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
      add(tr('convert.holdsAtOnceAtT', { count: activeEnds.length, time: h.time }));
  }
  return errors;
}
