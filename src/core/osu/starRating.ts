/**
 * osu!mania star rating of an original map, so the library can group maps by real
 * difficulty (Easy/Medium/Hard). `.osu` files do not store it: osu! computes it.
 *
 * Port of the classic osu!mania difficulty calculator (ppy/osu, MIT licence:
 * `ManiaDifficultyCalculator` + `Strain` skill, the version used before the 2025 rework):
 * - per note, an individual strain in its column (decay 0.125/s, +2) and an overall strain
 *   (decay 0.3/s, +1), both × 1.25 if another column is held past this note; a hold
 *   released awkwardly near others adds up to +1 to the overall strain (sigmoid on the
 *   distance to the closest release, threshold 30 ms);
 * - the strain peak of every 400 ms section, sorted, summed with weights 0.9^i;
 * - stars = sum × 0.018. No mods, rate 1.
 */
import type { OsuBeatmap, OsuNote } from './types';

export const STAR_RATING_VERSION = 1;

const INDIVIDUAL_DECAY_BASE = 0.125;
const OVERALL_DECAY_BASE = 0.3;
const RELEASE_THRESHOLD = 30;
const SECTION_LENGTH = 400;
const DECAY_WEIGHT = 0.9;
const DIFFICULTY_MULTIPLIER = 0.018;

const decay = (value: number, deltaMs: number, base: number) =>
  value * Math.pow(base, deltaMs / 1000);
/** osu!'s Precision.DefinitelyBigger(a, b, 1). */
const definitelyBigger = (a: number, b: number) => a - b > 1;

export function maniaStarRating(map: {
  notes: OsuBeatmap['notes'];
  difficulty: Pick<OsuBeatmap['difficulty'], 'keyCount'>;
}): number {
  const keys = Math.max(1, Math.round(map.difficulty.keyCount));
  // osu! sorts by rounded start time, stably (the parser already orders by time, column).
  const notes: OsuNote[] = map.notes
    .map((n, i) => ({ n, i }))
    .sort((a, b) => Math.round(a.n.time) - Math.round(b.n.time) || a.i - b.i)
    .map((x) => x.n);
  if (notes.length < 2) return 0;

  const startTimes = new Array<number>(keys).fill(0);
  const endTimes = new Array<number>(keys).fill(0);
  const individualStrains = new Array<number>(keys).fill(0);
  let individualStrain = 0;
  let overallStrain = 1;
  let currentStrain = 0;

  const peaks: number[] = [];
  let sectionEnd = Math.ceil(notes[1]!.time / SECTION_LENGTH) * SECTION_LENGTH;
  let sectionPeak = 0;

  // The first object only seeds the previous time, as in osu!.
  for (let k = 1; k < notes.length; k++) {
    const note = notes[k]!;
    const startTime = note.time;
    const endTime = note.endTime ?? note.time;
    const column = Math.max(0, Math.min(keys - 1, note.column));
    const deltaTime = startTime - notes[k - 1]!.time;

    while (startTime > sectionEnd) {
      peaks.push(sectionPeak);
      // Strain decay base is 1 in this skill: the new section starts at the current strain.
      sectionPeak = currentStrain;
      sectionEnd += SECTION_LENGTH;
    }

    let isOverlapping = false;
    let closestEndTime = Math.abs(endTime - startTime);
    let holdFactor = 1;
    let holdAddition = 0;
    for (let i = 0; i < keys; i++) {
      isOverlapping ||=
        definitelyBigger(endTimes[i]!, startTime) && definitelyBigger(endTime, endTimes[i]!);
      if (definitelyBigger(endTimes[i]!, endTime)) holdFactor = 1.25;
      closestEndTime = Math.min(closestEndTime, Math.abs(endTime - endTimes[i]!));
    }
    if (isOverlapping)
      holdAddition = 1 / (1 + Math.exp(0.5 * (RELEASE_THRESHOLD - closestEndTime)));

    individualStrains[column] = decay(
      individualStrains[column]!,
      startTime - startTimes[column]!,
      INDIVIDUAL_DECAY_BASE,
    );
    individualStrains[column] += 2 * holdFactor;
    individualStrain =
      deltaTime <= 1
        ? Math.max(individualStrain, individualStrains[column]!)
        : individualStrains[column]!;

    overallStrain = decay(overallStrain, deltaTime, OVERALL_DECAY_BASE);
    overallStrain += (1 + holdAddition) * holdFactor;

    startTimes[column] = startTime;
    endTimes[column] = endTime;

    currentStrain = individualStrain + overallStrain;
    sectionPeak = Math.max(sectionPeak, currentStrain);
  }
  peaks.push(sectionPeak);

  let difficulty = 0;
  let weight = 1;
  for (const p of peaks.filter((p) => p > 0).sort((a, b) => b - a)) {
    difficulty += p * weight;
    weight *= DECAY_WEIGHT;
  }
  return difficulty * DIFFICULTY_MULTIPLIER;
}
