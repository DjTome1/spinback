/** A set found on the mirrors, and the pieces shared with the list of the downloads. */
import { currentLocale, tr } from '../../core/i18n';
import { coverOf, diffMatches, type MirrorQuery, type MirrorSet } from '../../core/mirror/search';
import { useDownloads, type Download } from '../../mirror/downloads';
import { useHeadset } from '../../vr/headset';
import { formatDuration } from '../format';
import { useSetCover } from '../select/covers';
import { VideoIcon } from '../select/VideoIcon';
import type { Presence } from './usePresence';

const MAX_CHIPS = 6;

const count = (n: number) => n.toLocaleString(currentLocale());
export const megabytes = (bytes: number) =>
  `${count(Math.max(1, Math.round(bytes / (1024 * 1024))))} MB`;

export function SetCard({
  set,
  query,
  presence,
  playing,
  video,
  onPreview,
  onOpen,
}: {
  set: MirrorSet;
  query: MirrorQuery;
  presence: Presence;
  /** Its preview is playing. */
  playing: boolean;
  /** Downloads take the video too. */
  video: boolean;
  onPreview: () => void;
  onOpen: () => void;
}) {
  const downloads = useDownloads();
  const job = downloads.jobOf(set.id);
  const vr = useHeadset();
  const local = useSetCover(vr ? set.id : null);
  // The difficulties asked for come first when they do not all fit.
  const chips = [...set.diffs]
    .sort((a, b) => Number(diffMatches(b, query)) - Number(diffMatches(a, query)))
    .slice(0, MAX_CHIPS)
    .sort((a, b) => a.stars - b.stars);
  const name = `${set.artist} - ${set.title}`;
  return (
    <li class="set-card" data-set={set.id}>
      <div class="set-cover">
        <img
          key={String(vr)}
          src={vr ? (local ?? undefined) : coverOf(set.id)}
          alt=""
          loading="lazy"
          onError={(e) => {
            e.currentTarget.hidden = true;
          }}
        />
        <button class="set-preview" onClick={onPreview} title={tr('download.previewEuphoria')}>
          {playing ? '■' : '▶'}
        </button>
        <span class="set-marks">
          {set.hasVideo && <VideoIcon />}
          <span class="set-status">{set.status}</span>
        </span>
      </div>
      <div class="set-info">
        <b title={name}>{set.title}</b>
        <span class="small">{set.artist}</span>
        <span class="muted small">
          {tr('download.by', { mapper: set.creator })} · {Math.round(set.bpm)} BPM ·{' '}
          {formatDuration(set.lengthMs)}
        </span>
        <span class="muted small">
          ▶ {count(set.plays)} · ♥ {count(set.favourites)}
        </span>
        <span class="set-diffs">
          {chips.map((d) => (
            <i key={d.id} class={`cat-${d.category}`} title={d.version}>
              {d.keyCount}K ★{d.stars.toFixed(1)}
            </i>
          ))}
          {set.diffs.length > chips.length && <i>+{set.diffs.length - chips.length}</i>}
        </span>
      </div>
      {job ? (
        <JobStatus job={job} />
      ) : presence === 'absent' && !downloads.isDone(set.id) ? (
        <button class="primary" onClick={() => downloads.add(set.id, name, video)}>
          {tr('download.download')}
        </button>
      ) : (
        <PlayButton presence={presence} onOpen={onOpen} />
      )}
    </li>
  );
}

/** For a set that is here: the way to its song, or why it cannot be played (yet). */
export function PlayButton({ presence, onOpen }: { presence: Presence; onOpen: () => void }) {
  if (presence === 'playable')
    return (
      <button class="set-play" onClick={onOpen}>
        {tr('download.goToTheSong')}
      </button>
    );
  return (
    <span class="set-note muted small">
      {presence === 'unplayable' ? tr('download.tooManyNotes') : tr('download.addingToTheLibrary')}
    </span>
  );
}

function progressText(job: Download): string {
  if (job.state === 'queued') return tr('download.queued');
  if (job.received === 0) return tr('download.connecting');
  if (job.total === 0) return megabytes(job.received);
  return `${Math.round((job.received / job.total) * 100)}% · ${megabytes(job.total)}`;
}

/** Progress, or the error, of a download, with its buttons. */
export function JobStatus({ job }: { job: Download }) {
  const downloads = useDownloads();
  if (job.state === 'failed')
    return (
      <div class="set-job">
        <span class="error small">{job.error}</span>
        <button onClick={() => downloads.add(job.id, job.name, job.video)}>
          {tr('download.tryAgain')}
        </button>
        <button onClick={() => downloads.cancel(job.id)}>✕</button>
      </div>
    );
  return (
    <div class="set-job">
      <span class="small">{progressText(job)}</span>
      <span class="set-bar">
        <i style={{ width: `${job.total > 0 ? (job.received / job.total) * 100 : 0}%` }} />
      </span>
      <button onClick={() => downloads.cancel(job.id)}>{tr('download.cancel')}</button>
    </div>
  );
}
