/** Right side of the map selection: cover, facts, profile, record, actions and quick options. */
import { currentLocale, tr } from '../../core/i18n';
import { rich } from '../rich';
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
import { hasSong, MAX_SONGS } from '../../core/setlist/setlist';
import { deleteChart } from '../game/chartStore';
import type { PlayRequest } from '../game/loadGame';
import { useSavedChart } from '../game/useSavedChart';
import { formatDuration } from '../format';
import { useCover } from './covers';
import { CATEGORY_LABEL, PROFILE_LABEL } from './labels';
import { refreshCharts } from './libraryStore';
import type { Picking } from './SelectScreen';
import { VideoIcon } from './VideoIcon';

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
  picking,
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
  /** For a game for two each player has their own profile, chosen later. */
  picking: Picking | null;
  onEdit: (req: PlayRequest) => void;
  playRef: { current: () => void };
  active: boolean;
  onTogglePreview: () => void;
}) {
  const cover = useCover(diff.background ? diff.id : null, diff.background);
  const preview = usePreviewState();
  const resolved =
    resolvePlayableProfile(settings.profile, diff.stats) ??
    (picking?.for === 'duel' ? resolvePlayableProfile('auto', diff.stats) : null);
  const editProfile =
    resolved ??
    (settings.profile !== 'auto'
      ? settings.profile
      : (diff.stats.created?.profiles.at(-1) ?? 'easy'));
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
  const list = picking?.for === 'setlist' ? picking.list : null;
  const inList =
    list !== null && resolved !== null && hasSong(list, { ...diff, profile: resolved });
  const full = list !== null && !inList && list.songs.length >= MAX_SONGS;
  playRef.current = () => {
    if (playable && request && !full) onPlay(request);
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
    if (resolved)
      void deleteChart(diff.songId, diff.id, resolved).then(() => {
        saved.reload();
        void refreshCharts();
      });
  };

  return (
    <aside class="song-details">
      <div class="details-cover" style={cover ? { backgroundImage: `url(${cover})` } : undefined}>
        <span class={`cat-badge cat-${diff.category}`}>{CATEGORY_LABEL[diff.category]}</span>
        {diff.hasVideo && <VideoIcon />}
        {!diff.created && (
          <span class="stars" title={tr('select.difficultyOfTheOriginalMapOsu')}>
            ★ {diff.stats.stars.toFixed(2)}
          </span>
        )}
      </div>
      <div class="details-head">
        <div class="kicker">{song.artist}</div>
        <h2>{song.title}</h2>
        <p class="muted small">{tr('select.mappedBy', { creator: diff.creator || '—' })}</p>
      </div>

      <div class="diff-chips" title={tr('select.toChangeDifficulty')}>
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
          <dt>{tr('select.length')}</dt>
          <dd>{formatDuration(diff.lengthMs)}</dd>
        </div>
        <div>
          <dt>{tr('select.notes')}</dt>
          <dd
            title={tr('select.inTheOriginalKeyMap', {
              noteCount: diff.noteCount,
              keyCount: diff.keyCount,
            })}
          >
            {elements || '—'}
          </dd>
        </div>
        <div>
          <dt>{tr('select.keys')}</dt>
          <dd>{diff.keyCount}K</dd>
        </div>
      </dl>

      <div class="profile-picker" hidden={picking?.for === 'duel'}>
        <span class="label">{tr('select.profile')}</span>
        <div class="seg">
          <button
            class={settings.profile === 'auto' ? 'active' : ''}
            onClick={() => onSettings({ profile: 'auto' })}
            tabIndex={-1}
            title={tr('select.fromTheStarsOfTheMap')}
          >
            {tr('select.auto', {
              profile:
                settings.profile === 'auto' && resolved ? ` · ${PROFILE_LABEL[resolved]}` : '',
            })}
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
                title={
                  diff.created && n === 0
                    ? tr('select.noChartForThisProfile')
                    : ok
                      ? tr('select.notes2', { count: n })
                      : tr('select.notesOverTheLimitOf', { count: n, limit: MAX_PLAYABLE_NOTES })
                }
              >
                {PROFILE_LABEL[p]}
                <small>{n}</small>
              </button>
            );
          })}
        </div>
        {!resolved && (
          <p class="warn small">
            {diff.created &&
            (settings.profile === 'auto' || diff.stats.notes[settings.profile] === 0)
              ? tr('select.noChartForThisProfile')
              : tr('select.withTheProfileTheChartHas', {
                  profile:
                    settings.profile === 'auto'
                      ? tr('select.chosen')
                      : PROFILE_LABEL[settings.profile],
                  limit: MAX_PLAYABLE_NOTES,
                })}
          </p>
        )}
        {saved.chart && (
          <p class="small">
            <span class="badge plain">
              {diff.created ? tr('select.madeInSpinback') : tr('select.editedInTheEditor')}
            </span>
            {!playable && (
              <span class="warn"> {tr('select.overNotes', { limit: MAX_PLAYABLE_NOTES })}</span>
            )}
          </p>
        )}
      </div>

      <div class="record-box">
        {record ? (
          <>
            <div class={`record-grade grade-${record.best.grade}`}>{record.best.grade}</div>
            <div class="record-main">
              <div class="record-score">{record.best.score.toLocaleString(currentLocale())}</div>
              <div class="small">
                {tr('select.combo', {
                  accuracy: (record.best.accuracy * 100).toFixed(2),
                  maxCombo: record.best.maxCombo,
                })}
                {record.best.fullCombo && <span class="fc-badge">FULL COMBO</span>}
              </div>
              <div class="muted small">
                {tr('select.recordInPlayed', {
                  profile: resolved && PROFILE_LABEL[resolved],
                  plays: record.plays,
                  times: record.plays === 1 ? tr('select.time') : tr('select.times'),
                })}
              </div>
            </div>
          </>
        ) : (
          <div class="muted small">
            {anyRecord
              ? tr('select.neverPlayedInRecordIn', {
                  profile: resolved ? PROFILE_LABEL[resolved] : tr('select.thisProfile'),
                  otherProfile: PROFILE_LABEL[anyRecord.profile],
                  score: anyRecord.record.best.score.toLocaleString(currentLocale()),
                })
              : tr('select.neverPlayedNoRecord')}
          </div>
        )}
      </div>

      <div class="details-actions">
        <button
          class={`play big ${inList ? 'in-setlist' : 'primary'}`}
          disabled={!playable || full}
          onClick={() => playRef.current()}
        >
          {list
            ? tr(inList ? 'setlist.inTheSetlist' : full ? 'setlist.full' : 'setlist.add')
            : tr(picking ? 'duel.useThisSong' : 'select.play')}
        </button>
        <button
          class={previewing ? 'active' : ''}
          onClick={onTogglePreview}
          title={tr('select.audioPreviewSpaceEuphoria')}
        >
          {previewing
            ? preview.state === 'loading'
              ? tr('select.preview')
              : tr('select.stopPreview')
            : tr('select.startPreview')}
        </button>
        <button
          hidden={picking !== null}
          onClick={() => onEdit({ id: diff.id, songId: diff.songId, profile: editProfile })}
          title={tr('select.editTheChartOfThisProfile')}
        >
          {tr('select.editor')}
        </button>
        {saved.chart && !diff.created && (
          <button class={confirmReset ? 'danger' : ''} onClick={reset}>
            {confirmReset ? tr('select.areYouSure') : tr('select.discardChanges')}
          </button>
        )}
      </div>
      {preview.track?.id === diff.id && preview.state === 'error' && (
        <p class="error small">{tr('select.previewNotAvailable', { error: preview.error })}</p>
      )}

      <button class="link small" onClick={() => setShowOptions(!showOptions)} tabIndex={-1}>
        {tr('select.gameOptions', { arrow: showOptions ? '▾' : '▸' })}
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
            {rich('select.speed', { scrollSpeed: settings.scrollSpeed })}
            <input
              type="range"
              min={SCROLL_SPEED_RANGE.min}
              max={SCROLL_SPEED_RANGE.max}
              step={SCROLL_SPEED_RANGE.step}
              value={settings.scrollSpeed}
              onInput={(e) => onSettings({ scrollSpeed: Number(e.currentTarget.value) })}
            />
          </label>
          {diff.hasVideo && (
            <label class="check">
              <input
                type="checkbox"
                checked={settings.hud.video}
                disabled={settings.hud.effects === 'off'}
                onChange={(e) =>
                  onSettings({ hud: { ...settings.hud, video: e.currentTarget.checked } })
                }
              />
              {tr('select.showTheVideo')}
            </label>
          )}
          <p class="muted small">{tr('select.theOtherOptionsAreInSettings')}</p>
        </div>
      )}
    </aside>
  );
}
