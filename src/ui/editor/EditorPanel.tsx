/** Editor side panel: selection tools, sound of a scratch segment, regeneration, warnings. */
import { tr } from '../../core/i18n';
import { rich } from '../rich';
import { useState } from 'preact/hooks';
import { getAudioEngine } from '../../audio/engine';
import { fragmentFor, playFragment, type UserSample } from '../../audio/scratch';
import { BPM_RANGE } from '../../core/audio/tempo';
import { BUILTIN_LABEL, BUILTIN_SAMPLES } from '../../core/audio/synth';
import type { ScratchSegment, SpinbackChart } from '../../core/chart/types';
import type { FaderDensity } from '../../core/convert/params';
import { lockedCount } from '../../core/editor/ops';
import type { EditorActions } from './EditorScreen';

export interface RegenParams {
  scratchCoverage: number;
  faderDensity: FaderDensity;
  maxNps: number | null;
}

const DENSITY_LABEL: Record<FaderDensity, string> = {
  low: tr('editor.few1Every16Bars'),
  medium: tr('editor.normal1Every8'),
  high: tr('editor.many1Every6Spikes'),
  highSpikes: tr('editor.lots1Every4MoreSpikes'),
};
const SAMPLE_LEN = { min: 60, max: 1000 };

interface Props {
  chart: SpinbackChart;
  selection: ReadonlySet<string>;
  segment: ScratchSegment | null;
  buffer: AudioBuffer;
  userSamples: UserSample[];
  warnings: string[];
  regen: RegenParams;
  onRegen: (r: RegenParams) => void;
  usedAnalysis: boolean;
  /** Map made in Spinback: its tempo can be changed. */
  created: boolean;
  liveScratch: boolean;
  actions: EditorActions;
}

export function EditorPanel(p: Props) {
  const { chart, selection, actions } = p;
  const notes = chart.notes.filter((n) => selection.has(n.id)).length;
  const strokes = chart.scratches.filter((x) => selection.has(x.id)).length;
  const segs = chart.scratchSegments.filter((s) => selection.has(s.id)).length;
  const fader = chart.fader.filter((e) => selection.has(e.id)).length;
  const any = selection.size > 0;
  return (
    <aside class="editor-panel">
      <section>
        <h3>{tr('editor.selection')}</h3>
        <p class="small muted">
          {any
            ? [
                notes && tr('editor.notes', { notes }),
                strokes && tr('editor.strokes', { strokes }),
                segs && tr('editor.segments', { segs }),
                fader && tr('editor.crossfader', { fader }),
              ]
                .filter(Boolean)
                .join(' · ')
            : tr('editor.nothingClickAnElementOrDrag')}
        </p>
        <div class="editor-buttons">
          <button disabled={!any} onClick={actions.delete} title={tr('editor.del')}>
            {tr('editor.delete')}
          </button>
          <button disabled={!any} onClick={actions.mirror} title={tr('editor.mGreenBlueLR')}>
            {tr('editor.mirror')}
          </button>
          <button disabled={notes < 2} onClick={actions.toScratch} title="X">
            {tr('editor.notesScratch')}
          </button>
          <button disabled={strokes + segs === 0} onClick={actions.toNotes} title="N">
            {tr('editor.scratchNotes')}
          </button>
          <button
            disabled={strokes === 0}
            onClick={actions.strokeDir}
            title={tr('editor.dUpDownFree')}
          >
            {tr('editor.strokeDirection')}
          </button>
          <button disabled={!any} onClick={actions.copy} title="Ctrl+C">
            {tr('editor.copy')}
          </button>
          <button onClick={actions.paste} title={tr('editor.ctrlVPasteAtTheCursor')}>
            {tr('editor.paste')}
          </button>
          <button
            disabled={!any}
            onClick={actions.unlock}
            title={tr('editor.removesTheLockTheseElementsCan')}
          >
            {tr('editor.unlock')}
          </button>
        </div>
      </section>

      {p.segment && (
        <SegmentSound
          segment={p.segment}
          index={chart.scratchSegments.findIndex((s) => s.id === p.segment!.id)}
          buffer={p.buffer}
          userSamples={p.userSamples}
          live={p.liveScratch}
          onChange={(sample) => actions.setSample(p.segment!.id, sample)}
        />
      )}

      {p.created && <Tempo chart={chart} onChange={actions.retime} />}

      <section>
        <h3>{tr('editor.regenerateAroundTheLocks')}</h3>
        {p.created && <p class="small muted">{tr('editor.hereItFillsWithTheDraft')}</p>}
        <p class="small muted">
          {rich('editor.elementsEditedByHandWhiteDot', {
            profile: chart.meta.profile,
            analysis: p.usedAnalysis
              ? tr('editor.withTheAudioAnalysis')
              : tr('editor.withoutAudioAnalysis'),
          })}
        </p>
        <label class="stack">
          {rich('editor.scratchOfTheSong', {
            scratchCoverage: Math.round(p.regen.scratchCoverage * 100),
          })}
          <input
            type="range"
            min={0}
            max={0.3}
            step={0.01}
            value={p.regen.scratchCoverage}
            onInput={(e) =>
              p.onRegen({ ...p.regen, scratchCoverage: Number(e.currentTarget.value) })
            }
          />
        </label>
        <label class="stack">
          {tr('editor.crossfader2')}
          <select
            value={p.regen.faderDensity}
            onChange={(e) =>
              p.onRegen({ ...p.regen, faderDensity: e.currentTarget.value as FaderDensity })
            }
          >
            {(Object.keys(DENSITY_LABEL) as FaderDensity[]).map((d) => (
              <option key={d} value={d}>
                {DENSITY_LABEL[d]}
              </option>
            ))}
          </select>
        </label>
        <label class="stack" title={tr('editor.maximumNotesPerSecondOver2')}>
          {rich('editor.noteDensity', {
            density:
              p.regen.maxNps === null
                ? tr('editor.noLimit')
                : tr('editor.maxPerSecond', { maxNps: p.regen.maxNps }),
          })}
          <input
            type="range"
            min={2}
            max={21}
            step={1}
            value={p.regen.maxNps ?? 21}
            onInput={(e) => {
              const v = Number(e.currentTarget.value);
              p.onRegen({ ...p.regen, maxNps: v > 20 ? null : v });
            }}
          />
        </label>
        <button class="primary" onClick={actions.regenerate}>
          {tr('editor.regenerate')}
        </button>
      </section>

      <section>
        <h3>{tr('editor.chart')}</h3>
        <p class="small">
          {rich('editor.notesHoldsStrokesInSegments', {
            notes: chart.notes.length,
            holds: chart.notes.filter((n) => n.endTime !== undefined).length,
            strokes: chart.scratches.length,
            segments: chart.scratchSegments.length,
            moves: chart.fader.length,
            phrases: chart.euphoria.length,
            zones: chart.effects.length,
            locked: lockedCount(chart),
          })}
        </p>
        {p.warnings.length > 0 ? (
          <details class="editor-warnings">
            <summary class="small">
              {tr('editor.rulesNotFollowedAllowedBut', {
                count: p.warnings.length >= 20 ? '20+' : p.warnings.length,
              })}
            </summary>
            <ul class="small">
              {p.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </details>
        ) : (
          <p class="small muted">{tr('editor.everyRuleOfTheProfileIs')}</p>
        )}
      </section>

      <details class="editor-help small">
        <summary>{tr('editor.controls')}</summary>
        <ul>
          <li>{rich('editor.select1ClickSelectShiftCtrl')}</li>
          <li>{rich('editor.draw2ClickInALane')}</li>
          <li>{tr('editor.rightClickDeleteAltNoSnapping')}</li>
          <li>{tr('editor.wheelScrollShiftOneBarCtrl')}</li>
          <li>{tr('editor.spacePlayPauseTTestFrom')}</li>
          <li>{tr('editor.clickOnTheRulerOrThe')}</li>
          <li>{tr('editor.lastColumnKiaiOrangeEuphoria')}</li>
        </ul>
      </details>
    </aside>
  );
}

function Tempo({
  chart,
  onChange,
}: {
  chart: SpinbackChart;
  onChange: (timing: { bpm: number; offsetMs: number }) => void;
}) {
  const t = chart.timing[0];
  if (!t) return null;
  const bpm = Math.round((60000 / t.beatLength) * 1000) / 1000;
  const set = (patch: { bpm?: number; offsetMs?: number }) => {
    const next = { bpm, offsetMs: t.time, ...patch };
    if (next.bpm >= BPM_RANGE.min && next.bpm <= BPM_RANGE.max && Number.isFinite(next.offsetMs))
      onChange(next);
  };
  return (
    <section class="editor-tempo">
      <h3>{tr('editor.tempo')}</h3>
      <div class="editor-buttons">
        <label class="inline small">
          BPM{' '}
          <input
            type="number"
            step="any"
            value={bpm}
            onChange={(e) => set({ bpm: Number(e.currentTarget.value) })}
          />
        </label>
        <button onClick={() => set({ bpm: bpm / 2 })}>÷2</button>
        <button onClick={() => set({ bpm: bpm * 2 })}>×2</button>
      </div>
      <div class="editor-buttons">
        <label class="inline small">
          {tr('editor.firstBeatMs')}{' '}
          <input
            type="number"
            step={1}
            value={t.time}
            onChange={(e) => set({ offsetMs: Math.round(Number(e.currentTarget.value)) })}
          />
        </label>
        {[-5, -1, 1, 5].map((d) => (
          <button key={d} onClick={() => set({ offsetMs: t.time + d })}>
            {d > 0 ? `+${d}` : `−${-d}`}
          </button>
        ))}
        <button onClick={() => set({ offsetMs: Math.round(t.time + t.beatLength) })}>
          {tr('editor.oneBeat')}
        </button>
      </div>
      <p class="small muted">{tr('editor.theNotesStayOnTheGrid')}</p>
    </section>
  );
}

function SegmentSound(props: {
  segment: ScratchSegment;
  index: number;
  buffer: AudioBuffer;
  userSamples: UserSample[];
  live: boolean;
  onChange: (sample: ScratchSegment['sample']) => void;
}) {
  const { segment, onChange } = props;
  const sample = segment.sample;
  const [stop, setStop] = useState<(() => void) | null>(null);
  const listen = () => {
    stop?.();
    const f = fragmentFor(sample, props.index, props.buffer, props.userSamples);
    const len = sample.source === 'song' ? sample.lengthMs : 1500;
    setStop(() => playFragment(getAudioEngine(), f, len));
  };
  const setSource = (source: ScratchSegment['sample']['source']) => {
    if (source === sample.source) return;
    if (source === 'song') onChange({ source, anchorMs: Math.round(segment.start), lengthMs: 400 });
    else if (source === 'builtin') onChange({ source, name: BUILTIN_SAMPLES[0] });
    else onChange({ source, name: props.userSamples[0]?.name ?? '' });
  };
  return (
    <section>
      <h3>{tr('editor.soundOfTheSegment')}</h3>
      <div class="seg">
        <button class={sample.source === 'song' ? 'active' : ''} onClick={() => setSource('song')}>
          {tr('editor.song')}
        </button>
        <button
          class={sample.source === 'builtin' ? 'active' : ''}
          onClick={() => setSource('builtin')}
        >
          {tr('editor.builtIn')}
        </button>
        <button
          class={sample.source === 'user' ? 'active' : ''}
          disabled={props.userSamples.length === 0}
          title={
            props.userSamples.length === 0 ? tr('editor.putAudioFilesInAppdataSpinback') : undefined
          }
          onClick={() => setSource('user')}
        >
          {tr('editor.mySample')}
        </button>
      </div>
      {sample.source === 'song' && (
        <>
          <p class="small muted">{tr('editor.dragTheYellowBoxOnThe')}</p>
          <label class="stack">
            {rich('editor.startS', { anchorMs: (sample.anchorMs / 1000).toFixed(3) })}
            <input
              type="number"
              step={1}
              value={sample.anchorMs}
              onChange={(e) => {
                const v = Math.round(Number(e.currentTarget.value));
                if (Number.isFinite(v)) onChange({ ...sample, anchorMs: Math.max(0, v) });
              }}
            />
          </label>
          <label class="stack">
            {rich('editor.lengthMs', { lengthMs: sample.lengthMs })}
            <input
              type="range"
              min={SAMPLE_LEN.min}
              max={SAMPLE_LEN.max}
              step={10}
              value={sample.lengthMs}
              onChange={(e) => onChange({ ...sample, lengthMs: Number(e.currentTarget.value) })}
            />
          </label>
        </>
      )}
      {sample.source === 'builtin' && (
        <select
          value={sample.name}
          onChange={(e) => onChange({ source: 'builtin', name: e.currentTarget.value })}
        >
          {BUILTIN_SAMPLES.map((s) => (
            <option key={s} value={s}>
              {BUILTIN_LABEL[s]}
            </option>
          ))}
        </select>
      )}
      {sample.source === 'user' && (
        <select
          value={sample.name}
          onChange={(e) => onChange({ source: 'user', name: e.currentTarget.value })}
        >
          {props.userSamples.map((u) => (
            <option key={u.name} value={u.name}>
              {u.name}
            </option>
          ))}
        </select>
      )}
      <div class="editor-buttons">
        <button onClick={listen}>{tr('editor.listen')}</button>
      </div>
      <p class="small muted">
        {props.live
          ? tr('editor.spinThePlatterToScratchThis')
          : tr('editor.whilePausedYouCanScratchThe')}
      </p>
    </section>
  );
}
