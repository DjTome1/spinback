/**
 * Mapping wizard model: the ordered steps ("move only X"), analysis of the
 * recordings and assembly of the final ControllerProfile. UI-independent.
 */
import { tr } from '../i18n';
import {
  axisBytes,
  computeBaseline,
  detectButton,
  detectPlatter,
  detectKnob,
  detectRangeAxis,
  findButtonConflicts,
  type AxisDetection,
  type Baseline,
  type ButtonCandidate,
  type Report,
} from './detect';
import {
  BUTTON_IDS,
  PROFILE_VERSION,
  type ButtonId,
  type ButtonMapping,
  type ControllerProfile,
  type DeviceId,
} from './profile';

export type AxisStepId = 'platterFwd' | 'platterBwd' | 'faderL' | 'faderC' | 'faderR' | 'knobSweep';
export type StepId = 'baseline' | ButtonId | AxisStepId;

export const STEP_ORDER: readonly StepId[] = [
  'baseline',
  ...BUTTON_IDS,
  'platterFwd',
  'platterBwd',
  'faderL',
  'faderC',
  'faderR',
  'knobSweep',
];

/** Steps that may be skipped without blocking the profile. */
export const OPTIONAL_STEPS: ReadonlySet<StepId> = new Set<StepId>(['ps', 'select']);

export type Recordings = Partial<Record<StepId, Report[]>>;

export interface WizardAnalysis {
  baseline: Baseline | null;
  buttons: Partial<Record<ButtonId, ButtonCandidate[]>>;
  platter: AxisDetection | null;
  fader: AxisDetection | null;
  knob: AxisDetection | null;
}

/** Analyses whatever has been recorded so far (missing steps simply yield nothing). */
export function analyzeRecordings(rec: Recordings): WizardAnalysis {
  const out: WizardAnalysis = {
    baseline: null,
    buttons: {},
    platter: null,
    fader: null,
    knob: null,
  };
  if (!rec.baseline?.length) return out;
  const base = computeBaseline(rec.baseline);
  out.baseline = base;
  for (const id of BUTTON_IDS) {
    const r = rec[id];
    if (r?.length) out.buttons[id] = detectButton(base, r);
  }
  const used = new Set<number>();
  if (rec.platterFwd?.length && rec.platterBwd?.length) {
    out.platter = detectPlatter(base, rec.platterFwd, rec.platterBwd);
    if (out.platter) axisBytes(out.platter.mapping).forEach((b) => used.add(b));
  }
  if (rec.faderL?.length && rec.faderR?.length) {
    out.fader = detectRangeAxis(base, rec.faderL, rec.faderR, rec.faderC, used);
    if (out.fader) axisBytes(out.fader.mapping).forEach((b) => used.add(b));
  }
  if (rec.knobSweep?.length) out.knob = detectKnob(base, rec.knobSweep, used);
  return out;
}

/** Index of the chosen candidate for each button (default 0 = best). */
export type ButtonChoices = Partial<Record<ButtonId, number>>;

export function assembleProfile(
  device: DeviceId,
  analysis: WizardAnalysis,
  choices: ButtonChoices = {},
  createdAt = new Date().toISOString(),
): ControllerProfile {
  const buttons: Partial<Record<ButtonId, ButtonMapping>> = {};
  for (const id of BUTTON_IDS) {
    const cands = analysis.buttons[id];
    const c = cands?.[choices[id] ?? 0] ?? cands?.[0];
    if (c) buttons[id] = c.mapping;
  }
  const axes: ControllerProfile['axes'] = {};
  if (analysis.platter) axes.platter = analysis.platter.mapping;
  if (analysis.fader) axes.fader = analysis.fader.mapping;
  if (analysis.knob) axes.knob = analysis.knob.mapping;
  return { version: PROFILE_VERSION, device, buttons, axes, createdAt };
}

/** Problems that should be shown before saving (Italian, user-facing). */
export function profileWarnings(profile: ControllerProfile, analysis: WizardAnalysis): string[] {
  const w: string[] = [];
  for (const id of ['green', 'red', 'blue'] as const)
    if (!profile.buttons[id]) w.push(tr('controller.theButtonIsMissingItIs', { id }));
  if (!profile.axes.platter) w.push(tr('controller.thePlatterIsMissingItIs'));
  if (!profile.axes.fader) w.push(tr('controller.theCrossfaderIsMissing'));
  if (!profile.axes.knob) w.push(tr('controller.theEffectsKnobIsMissing'));
  for (const group of findButtonConflicts(profile))
    w.push(tr('controller.theseButtonsShareTheSame', { group: group.join(', ') }));
  for (const d of [analysis.platter, analysis.fader, analysis.knob]) if (d) w.push(...d.warnings);
  return w;
}
