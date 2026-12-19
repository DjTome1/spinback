/** Editor side panel: selection tools, sound of a scratch segment, regeneration, warnings. */
import { useState } from 'preact/hooks';
import { getAudioEngine } from '../../audio/engine';
import { fragmentFor, playFragment, type UserSample } from '../../audio/scratch';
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
  low: 'pochi (1 ogni 16 battute)',
  medium: 'normali (1 ogni 8)',
  high: 'tanti (1 ogni 6) + spike',
  highSpikes: 'tantissimi (1 ogni 4) + più spike',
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
        <h3>Selezione</h3>
        <p class="small muted">
          {any
            ? [
                notes && `${notes} note`,
                strokes && `${strokes} colpi`,
                segs && `${segs} segmenti`,
                fader && `${fader} crossfader`,
              ]
                .filter(Boolean)
                .join(' · ')
            : 'Niente: clicca un elemento o trascina un riquadro (strumento Seleziona).'}
        </p>
        <div class="editor-buttons">
          <button disabled={!any} onClick={actions.delete} title="Canc">
            Elimina
          </button>
          <button disabled={!any} onClick={actions.mirror} title="M: verde ↔ blu, L ↔ R">
            Specchia
          </button>
          <button disabled={notes < 2} onClick={actions.toScratch} title="X">
            Note → scratch
          </button>
          <button disabled={strokes + segs === 0} onClick={actions.toNotes} title="N">
            Scratch → note
          </button>
          <button disabled={strokes === 0} onClick={actions.strokeDir} title="D: su → giù → libero">
            Direzione colpi
          </button>
          <button disabled={!any} onClick={actions.copy} title="Ctrl+C">
            Copia
          </button>
          <button onClick={actions.paste} title="Ctrl+V: incolla al cursore">
            Incolla
          </button>
          <button
            disabled={!any}
            onClick={actions.unlock}
            title="Toglie il blocco: rigenerando, questi elementi possono cambiare di nuovo"
          >
            Sblocca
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

      <section>
        <h3>Rigenera intorno ai blocchi</h3>
        <p class="small muted">
          Gli elementi modificati a mano (pallino bianco) restano dove sono; il resto viene
          rigenerato e si adatta. Profilo <b>{chart.meta.profile}</b>
          {p.usedAnalysis ? ', con l’analisi audio.' : ', senza analisi audio.'}
        </p>
        <label class="stack">
          Scratch: <b>{Math.round(p.regen.scratchCoverage * 100)}%</b> della canzone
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
          Crossfader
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
        <label class="stack" title="Note al secondo al massimo, su finestre di 2 s">
          Densità note:{' '}
          <b>{p.regen.maxNps === null ? 'senza limite' : `max ${p.regen.maxNps} al secondo`}</b>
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
          Rigenera
        </button>
      </section>

      <section>
        <h3>Chart</h3>
        <p class="small">
          {chart.notes.length} note ({chart.notes.filter((n) => n.endTime !== undefined).length}{' '}
          hold) · {chart.scratches.length} colpi in {chart.scratchSegments.length} segmenti ·{' '}
          {chart.fader.length} crossfader · {chart.euphoria.length} frasi euphoria ·{' '}
          {chart.effects.length} zone manopola · <b>{lockedCount(chart)}</b> bloccati
        </p>
        {p.warnings.length > 0 ? (
          <details class="editor-warnings">
            <summary class="small">
              ⚠ {p.warnings.length >= 20 ? '20+' : p.warnings.length} regole non rispettate
              (permesse, ma da controllare)
            </summary>
            <ul class="small">
              {p.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </details>
        ) : (
          <p class="small muted">Tutte le regole del profilo rispettate.</p>
        )}
      </section>

      <details class="editor-help small">
        <summary>Comandi</summary>
        <ul>
          <li>
            <b>Seleziona (1)</b>: clic = seleziona, Maiusc/Ctrl+clic = aggiungi, trascina = sposta
            (anche di corsia), trascina il vuoto = riquadro. Trascina la fine di una hold per
            allungarla.
          </li>
          <li>
            <b>Disegna (2)</b>: clic in una corsia = nota, trascina in su = hold; dentro un segmento
            di scratch = colpo. Nel crossfader: clic = move verso L/C/R, Maiusc+clic = spike.
          </li>
          <li>Tasto destro = elimina. Alt = senza aggancio alla griglia.</li>
          <li>
            Rotella = scorre (Maiusc: di una battuta), Ctrl+rotella o +/− = zoom, ↑/↓ PagSu/PagGiù =
            sposta il cursore, ←/→ = sposta le note selezionate di corsia.
          </li>
          <li>
            Spazio = play/pausa, T = prova da qui, Ctrl+Z/Y = annulla/ripeti, Ctrl+C/X/V, Ctrl+A,
            Ctrl+S, M specchia, X note → scratch, N scratch → note, D direzione, Esc deseleziona.
          </li>
          <li>Clic sul righello o sull’onda = sposta il cursore.</li>
          <li>
            Ultima colonna: kiai (arancio), frasi euphoria (azzurro) e zone della manopola (viola).
            Si rigenerano da sole con il chart.
          </li>
        </ul>
      </details>
    </aside>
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
      <h3>Suono del segmento</h3>
      <div class="seg">
        <button class={sample.source === 'song' ? 'active' : ''} onClick={() => setSource('song')}>
          Canzone
        </button>
        <button
          class={sample.source === 'builtin' ? 'active' : ''}
          onClick={() => setSource('builtin')}
        >
          Integrato
        </button>
        <button
          class={sample.source === 'user' ? 'active' : ''}
          disabled={props.userSamples.length === 0}
          title={
            props.userSamples.length === 0
              ? 'Metti dei file audio in %APPDATA%\\Spinback\\samples'
              : undefined
          }
          onClick={() => setSource('user')}
        >
          Mio campione
        </button>
      </div>
      {sample.source === 'song' && (
        <>
          <p class="small muted">
            Trascina il riquadro giallo sull’onda per scegliere il punto della canzone.
          </p>
          <label class="stack">
            Inizio <b>{(sample.anchorMs / 1000).toFixed(3)} s</b>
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
            Lunghezza <b>{sample.lengthMs} ms</b>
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
        <button onClick={listen}>▶ Ascolta</button>
      </div>
      <p class="small muted">
        {props.live
          ? 'Gira il piatto per scratchare questo suono dal vivo.'
          : 'In pausa puoi scratchare il suono col piatto.'}
      </p>
    </section>
  );
}
