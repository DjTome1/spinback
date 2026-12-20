/** Pieces of the lobbies of a game for two, on this PC and over the network. */
import { tr } from '../../core/i18n';
import { getPreview } from '../../audio/preview';
import { PROFILES, type Profile } from '../../core/convert/params';
import { isPlayable, resolvePlayableProfile } from '../../core/library/mapStats';
import { pickRandom, type DiffItem } from '../../core/library/songs';
import { formatDuration } from '../format';
import { useCover } from '../select/covers';
import { CATEGORY_LABEL, PROFILE_LABEL } from '../select/labels';

/** A song picked at random, with its preview. */
export function randomSong(diffs: readonly DiffItem[]): { id: string; songId: string } | null {
  const d = pickRandom(diffs, 'all');
  if (!d) return null;
  void getPreview().play({
    id: d.id,
    audioFilename: d.audioFilename,
    previewTime: d.previewTime,
    title: d.titleUnicode || d.title,
    artist: d.artistUnicode || d.artist,
  });
  return { id: d.id, songId: d.songId };
}

export function SongCard({ diff, loading }: { diff: DiffItem | null; loading: boolean }) {
  const cover = useCover(diff?.background ? diff.id : null, diff?.background ?? null);
  if (!diff)
    return (
      <div class="duel-song empty">
        <p class="muted">{loading ? '…' : tr('duel.noSongChosenYet')}</p>
      </div>
    );
  return (
    <div class="duel-song">
      <div class="duel-cover" style={cover ? { backgroundImage: `url(${cover})` } : undefined}>
        <span class={`cat-badge cat-${diff.category}`}>{CATEGORY_LABEL[diff.category]}</span>
      </div>
      <div class="kicker">{diff.artistUnicode || diff.artist}</div>
      <h3>{diff.titleUnicode || diff.title}</h3>
      <div class="small muted">
        [{diff.version}] · ★{diff.stats.stars.toFixed(2)} · {Math.round(diff.bpmMain)} BPM ·{' '}
        {formatDuration(diff.lengthMs)}
      </div>
    </div>
  );
}

export function ProfilePicker({
  profile,
  onProfile,
  diff,
}: {
  profile: Profile | 'auto';
  onProfile: (p: Profile | 'auto') => void;
  diff: DiffItem | null;
}) {
  const stats = diff?.stats;
  const resolved = stats ? resolvePlayableProfile(profile, stats) : null;
  return (
    <div class="duel-profiles">
      <span class="label">{tr('select.profile')}</span>
      <div class="seg">
        {(['auto', ...PROFILES] as const).map((p) => {
          const n = p === 'auto' ? null : stats?.notes[p];
          const over = typeof n === 'number' && !isPlayable(n);
          return (
            <button
              key={p}
              class={`${profile === p ? 'active' : ''} ${over ? 'over' : ''}`}
              onClick={() => onProfile(p)}
            >
              {p === 'auto' ? tr('select.auto', { profile: '' }) : PROFILE_LABEL[p]}
              {typeof n === 'number' && <small>{n}</small>}
            </button>
          );
        })}
      </div>
      {stats && (
        <p class={`small ${resolved ? 'muted' : 'warn'}`}>
          {resolved
            ? tr('duel.playsIn', { profile: PROFILE_LABEL[resolved] })
            : tr('select.noChartForThisProfile')}
        </p>
      )}
    </div>
  );
}
