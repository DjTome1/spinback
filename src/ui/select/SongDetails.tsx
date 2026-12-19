/** Right side of the map selection: cover, facts, profile, record, actions and quick options. */
import { useEffect, useState } from 'preact/hooks';
import { getPreview } from '../../audio/preview';
import { PROFILES } from '../../core/convert/params';
import { TIMINGS, TIMING_LABEL, TIMING_WINDOWS } from '../../core/game/judge';
import { SCROLL_SPEED_RANGE, type GameSettings } from '../../core/game/settings';
import {
  chartElements,
  isPlayable,
  MAX_PLAYABLE_NOTES,
  resolvePlayableProfile,
} from '../../core/library/mapStats';
import type { DiffItem, SongGroup } from '../../core/library/songs';
import { recordKey } from '../../core/progress/records';
import { currentRecords } from '../../progress/recordStore';
import { deleteChart } from '../game/chartStore';
import type { PlayRequest } from '../game/loadGame';
import { useSavedChart } from '../game/useSavedChart';
import { formatDuration } from '../format';
import { useCover } from './covers';
import { CATEGORY_LABEL, PROFILE_LABEL } from './labels';

export function usePreviewState() {
  const p = getPreview();
  const [, setTick] = useState(0);
  useEffect(() => p.subscribe(() => setTick((t) => t + 1)), [p]);
  return p;
}

export function SongDetails({
  song,
  diff,
  settings,
  onSettings,
  onPickDiff,
  onPlay,
  onEdit,
  playRef,
  active,
  onTogglePreview,
}: {
  song: SongGroup;
  diff: DiffItem;
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  onPickDiff: (id: string) => void;
  onPlay: (req: PlayRequest) => void;
  onEdit: (req: PlayRequest) => void;
  playRef: { current: () => void };
  active: boolean;
  onTogglePreview: () => void;
}) {
  const cover = useCover(diff.background ? diff.id : null, diff.background);
  const preview = usePreviewState();
  const resolved = resolvePlayableProfile(settings.profile, diff.stats);
  const editProfile = resolved ?? (settings.profile === 'auto' ? 'easy' : settings.profile);
  const saved = useSavedChart(song.songId, diff.id, resolved, active);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  useEffect(() => setConfirmReset(false), [diff.id, resolved]);

  const elements = saved.chart
    ? chartElements(saved.chart)
    : resolved
      ? diff.stats.notes[resolved]
      : 0;
  const playable = resolved !== null && isPlayable(elements);
  const request: PlayRequest | null = resolved
    ? { id: diff.id, songId: diff.songId, profile: resolved }
    : null;
  playRef.current = () => {
    if (playable && request) onPlay(request);
  };
  const record = resolved ? currentRecords().charts[recordKey(diff.id, resolved)] : undefined;
  const anyRecord = diff.record;
  const previewing = preview.isPlaying(diff.id);

  const reset = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setConfirmReset(false);
    if (resolved) void deleteChart(diff.songId, diff.id, resolved).then(saved.reload);
  };

  return (
    <aside class="song-details">
      <div class="details-cover" style={cover ? { backgroundImage: `url(${cover})` } : undefined}>
        <span class={`cat-badge cat-${diff.category}`}>{CATEGORY_LABEL[diff.category]}</span>
        <span class="stars" title="Difficoltà della mappa originale (stelle di osu!mania)">
          ★ {diff.stats.stars.toFixed(2)}
        </span>
      </div>
      <div class="details-head">
        <div class="kicker">{song.artist}</div>
        <h2>{song.title}</h2>
        <p class="muted small">mappata da {diff.creator || '—'}</p>
      </div>

      <div class="diff-chips" title="←/→ per cambiare difficoltà">
        {song.diffs.map((d) => (
          <button
            key={d.id}
            class={`diff-chip cat-${d.category} ${d.id === diff.id ? 'active' : ''}`}
            onClick={() => onPickDiff(d.id)}
            tabIndex={-1}
          >
            <span class="dname">{d.version}</span>
            <small>
              {d.keyCount}K · ★{d.stats.stars.toFixed(1)}
            </small>
          </button>
        ))}
      </div>

      <dl class="facts-row">
        <div>
          <dt>BPM</dt>
          <dd>{Math.round(diff.bpmMain)}</dd>
        </div>
        <div>
          <dt>Durata</dt>
          <dd>{formatDuration(diff.lengthMs)}</dd>
        </div>
        <div>
          <dt>Note</dt>
          <dd title={`${diff.noteCount} nella mappa originale a ${diff.keyCount} tasti`}>
            {elements || '—'}
          </dd>
        </div>
        <div>
          <dt>Tasti</dt>
          <dd>{diff.keyCount}K</dd>
        </div>
      </dl>

      <div class="profile-picker">
        <span class="label">Profilo</span>
        <div class="seg">
          <button
            class={settings.profile === 'auto' ? 'active' : ''}
            onClick={() => onSettings({ profile: 'auto' })}
            tabIndex={-1}
            title="In base alle stelle della mappa (se entra nel limite di note)"
          >
            Auto{settings.profile === 'auto' && resolved ? ` · ${PROFILE_LABEL[resolved]}` : ''}
          </button>
          {PROFILES.map((p) => {
            const n = diff.stats.notes[p];
            const ok = isPlayable(n);
            return (
              <button
                key={p}
                class={`${settings.profile === p ? 'active' : ''} ${ok ? '' : 'over'}`}
                onClick={() => onSettings({ profile: p })}
                tabIndex={-1}
                title={ok ? `${n} note` : `${n} note: oltre il limite di ${MAX_PLAYABLE_NOTES}`}
              >
                {PROFILE_LABEL[p]}
                <small>{n}</small>
              </button>
            );
          })}
        </div>
        {!resolved && (
          <p class="warn small">
            Con il profilo{' '}
            {settings.profile === 'auto' ? 'scelto' : PROFILE_LABEL[settings.profile]} il chart
            supera {MAX_PLAYABLE_NOTES} note: scegline uno più facile.
          </p>
        )}
        {saved.chart && (
          <p class="small">
            <span class="badge plain">modificato nell’editor</span>
            {!playable && <span class="warn"> · oltre {MAX_PLAYABLE_NOTES} note</span>}
          </p>
        )}
      </div>

      <div class="record-box">
        {record ? (
          <>
            <div class={`record-grade grade-${record.best.grade}`}>{record.best.grade}</div>
            <div class="record-main">
              <div class="record-score">{record.best.score.toLocaleString('it')}</div>
              <div class="small">
                {(record.best.accuracy * 100).toFixed(2)}% · combo {record.best.maxCombo}
                {record.best.fullCombo && <span class="fc-badge">FULL COMBO</span>}
              </div>
              <div class="muted small">
                Record in {resolved && PROFILE_LABEL[resolved]} · giocato {record.plays}{' '}
                {record.plays === 1 ? 'volta' : 'volte'}
              </div>
            </div>
          </>
        ) : (
          <div class="muted small">
            {anyRecord
              ? `Mai giocato in ${resolved ? PROFILE_LABEL[resolved] : 'questo profilo'} · record in ${PROFILE_LABEL[anyRecord.profile]}: ${anyRecord.record.best.score.toLocaleString('it')}`
              : 'Mai giocato: nessun record.'}
          </div>
        )}
      </div>

      <div class="details-actions">
        <button class="primary play big" disabled={!playable} onClick={() => playRef.current()}>
          ▶ Gioca
        </button>
        <button
          class={previewing ? 'active' : ''}
          onClick={onTogglePreview}
          title="Anteprima audio (Spazio, euphoria)"
        >
          {previewing
            ? preview.state === 'loading'
              ? '… Anteprima'
              : '■ Anteprima'
            : '♪ Anteprima'}
        </button>
        <button
          onClick={() => onEdit({ id: diff.id, songId: diff.songId, profile: editProfile })}
          title="Modifica il chart di questo profilo: note, scratch, crossfader e suoni."
        >
          ✎ Editor
        </button>
        {saved.chart && (
          <button class={confirmReset ? 'danger' : ''} onClick={reset}>
            {confirmReset ? 'Sicuro?' : 'Scarta modifiche'}
          </button>
        )}
      </div>
      {preview.track?.id === diff.id && preview.state === 'error' && (
        <p class="error small">Anteprima non disponibile: {preview.error}</p>
      )}

      <button class="link small" onClick={() => setShowOptions(!showOptions)} tabIndex={-1}>
        {showOptions ? '▾' : '▸'} Opzioni di gioco
      </button>
      {showOptions && (
        <div class="quick-options">
          <div class="seg">
            {TIMINGS.map((t) => {
              const w = TIMING_WINDOWS[t];
              return (
                <button
                  key={t}
                  class={settings.timing === t ? 'active' : ''}
                  title={`Perfect ±${w.perfect} ms · Great ±${w.great} ms · Good ±${w.good} ms`}
                  onClick={() => onSettings({ timing: t })}
                >
                  {TIMING_LABEL[t]}
                </button>
              );
            })}
          </div>
          <label>
            Velocità <b>{settings.scrollSpeed}</b>
            <input
              type="range"
              min={SCROLL_SPEED_RANGE.min}
              max={SCROLL_SPEED_RANGE.max}
              step={SCROLL_SPEED_RANGE.step}
              value={settings.scrollSpeed}
              onInput={(e) => onSettings({ scrollSpeed: Number(e.currentTarget.value) })}
            />
          </label>
          <p class="muted small">Le altre opzioni sono nelle Impostazioni.</p>
        </div>
      )}
    </aside>
  );
}
