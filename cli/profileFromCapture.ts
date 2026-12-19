/**
 * Builds a controller profile from a diagnostic capture ("Diagnostic log" tab),
 * using the same heuristics as the mapping wizard.
 *
 *   npm run profile:from-capture -- <capture.json> [output.json] [--platter=fast|slow]
 *
 * Without an output path it prints the profile to stdout.
 */
import './language';
import { tr } from '../src/core/i18n';
import { readFileSync, writeFileSync } from 'node:fs';
import { fromHex, type HidCapture } from '../src/core/controller/capture';
import { validateProfile } from '../src/core/controller/profile';
import {
  analyzeRecordings,
  assembleProfile,
  profileWarnings,
  type Recordings,
  type StepId,
} from '../src/core/controller/wizard';

const args = process.argv.slice(2);
const speed = args.find((a) => a.startsWith('--platter='))?.split('=')[1] ?? 'fast';
const [input, output] = args.filter((a) => !a.startsWith('--'));
if (!input) {
  console.error(tr('cli.usageProfile'));
  process.exit(1);
}

const capture = JSON.parse(readFileSync(input, 'utf8')) as HidCapture;
if (capture.kind !== 'spinback-hid-capture')
  throw new Error(tr('cli.notADiagnosticLog', { input }));

/** Capture step id → wizard step id. */
const STEP_MAP: Record<string, StepId> = {
  rest: 'baseline',
  green: 'green',
  red: 'red',
  blue: 'blue',
  euphoria: 'euphoria',
  start: 'start',
  select: 'select',
  ps: 'ps',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  [`platter-fwd-${speed}`]: 'platterFwd',
  [`platter-bwd-${speed}`]: 'platterBwd',
  'fader-left': 'faderL',
  'fader-center': 'faderC',
  'fader-right': 'faderR',
  'knob-sweep': 'knobSweep',
};

const recordings: Recordings = {};
for (const step of capture.steps) {
  const target = STEP_MAP[step.id];
  if (target) recordings[target] = step.reports.map(([, h]) => fromHex(h));
}

const analysis = analyzeRecordings(recordings);
const profile = assembleProfile(capture.device, analysis);
const problems = validateProfile(profile);
if (problems.length) throw new Error(tr('cli.invalidProfile', { problems: problems.join('; ') }));
for (const w of profileWarnings(profile, analysis)) console.error(`⚠ ${w}`);

const json = JSON.stringify(profile, null, 2);
if (output) {
  writeFileSync(output, json);
  console.error(tr('cli.profileWritten', { path: output }));
} else {
  console.log(json);
}
