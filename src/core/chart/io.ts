/** Reading, writing and checking saved charts (`.spinback.json`). */
import { validateChart } from '../convert/validate';
import { validateFader } from '../generate/faderGen';
import { validateScratches } from '../generate/scratchGen';
import { CHART_FORMAT_VERSION, type SpinbackChart } from './types';

const ARRAYS = ['timing', 'notes', 'scratches', 'scratchSegments', 'fader', 'effects', 'euphoria'];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';

/** Parses a saved chart; throws an Italian message if it is not one. */
export function parseChart(text: string): SpinbackChart {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`chart non leggibile: ${String(e)}`, { cause: e });
  }
  if (!isObj(raw)) throw new Error('chart non valido');
  if (raw.formatVersion !== CHART_FORMAT_VERSION)
    throw new Error(`versione del chart non supportata: ${String(raw.formatVersion)}`);
  for (const k of ARRAYS)
    if (!Array.isArray(raw[k])) throw new Error(`chart non valido: manca "${k}"`);
  for (const k of ['source', 'audio', 'meta', 'generator'])
    if (!isObj(raw[k])) throw new Error(`chart non valido: manca "${k}"`);
  const notes = raw.notes as unknown[];
  for (const n of notes)
    if (
      !isObj(n) ||
      typeof n.time !== 'number' ||
      (n.lane !== 0 && n.lane !== 1 && n.lane !== 2) ||
      (n.endTime !== undefined && typeof n.endTime !== 'number')
    )
      throw new Error('chart non valido: nota malformata');
  if (raw.removed !== undefined && !Array.isArray(raw.removed))
    throw new Error('chart non valido: "removed"');
  return raw as unknown as SpinbackChart;
}

export function serializeChart(chart: SpinbackChart): string {
  return JSON.stringify(chart);
}

/**
 * Rule violations of a (possibly hand-edited) chart, in Italian. The editor shows them as
 * warnings: what the user placed by hand is allowed, just pointed out.
 */
export function chartWarnings(chart: SpinbackChart): string[] {
  const params = chart.generator.params;
  return [
    ...validateChart({ notes: chart.notes, params }),
    ...validateScratches(
      chart.notes,
      chart.scratches,
      chart.scratchSegments,
      params.scratchMinIntervalMs,
    ),
    ...validateFader(chart.fader, params, chart.scratchSegments),
  ];
}
