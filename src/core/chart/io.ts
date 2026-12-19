/** Reading, writing and checking saved charts (`.spinback.json`). */
import { tr } from '../i18n';
import { validateChart } from '../convert/validate';
import { validateFader } from '../generate/faderGen';
import { validateScratches } from '../generate/scratchGen';
import { CHART_FORMAT_VERSION, type SpinbackChart } from './types';

const ARRAYS = ['timing', 'notes', 'scratches', 'scratchSegments', 'fader', 'effects', 'euphoria'];

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';

/** Parses a saved chart; throws a readable message if it is not one. */
export function parseChart(text: string): SpinbackChart {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(tr('chart.chartCannotBeRead', { error: String(e) }), { cause: e });
  }
  if (!isObj(raw)) throw new Error(tr('chart.invalidChart'));
  if (raw.formatVersion !== CHART_FORMAT_VERSION)
    throw new Error(
      tr('chart.unsupportedChartVersion', { formatVersion: String(raw.formatVersion) }),
    );
  for (const k of ARRAYS)
    if (!Array.isArray(raw[k])) throw new Error(tr('chart.invalidChartIsMissing', { field: k }));
  for (const k of ['source', 'audio', 'meta', 'generator'])
    if (!isObj(raw[k])) throw new Error(tr('chart.invalidChartIsMissing', { field: k }));
  const notes = raw.notes as unknown[];
  for (const n of notes)
    if (
      !isObj(n) ||
      typeof n.time !== 'number' ||
      (n.lane !== 0 && n.lane !== 1 && n.lane !== 2) ||
      (n.endTime !== undefined && typeof n.endTime !== 'number')
    )
      throw new Error(tr('chart.invalidChartMalformedNote'));
  if (raw.removed !== undefined && !Array.isArray(raw.removed))
    throw new Error(tr('chart.invalidChartRemoved'));
  return raw as unknown as SpinbackChart;
}

export function serializeChart(chart: SpinbackChart): string {
  return JSON.stringify(chart);
}

/**
 * Rule violations of a (possibly hand-edited) chart, as texts. The editor shows them as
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
