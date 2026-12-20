/** The queue and the sets already downloaded, with the space they take. */
import { tr } from '../../core/i18n';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { useDownloads, type DownloadedSet } from '../../mirror/downloads';
import { useCover } from '../select/covers';
import { useLibrary } from '../select/libraryStore';
import { JobStatus, megabytes, PlayButton } from './SetCard';
import { usePresence, type Presence } from './usePresence';

const CONFIRM_MS = 4000;

export function MyDownloads({ onOpen }: { onOpen: (id: number) => void }) {
  const downloads = useDownloads();
  const presence = usePresence(useMemo(() => downloads.done.map((d) => d.id), [downloads.done]));
  const [error, setError] = useState<string | null>(null);
  const total = downloads.done.reduce((n, d) => n + d.bytes, 0);
  const remove = (id: number) => {
    setError(null);
    downloads
      .remove(id)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  return (
    <>
      {error && <p class="error">{error}</p>}
      {downloads.jobs.length > 0 && (
        <ul class="own-maps">
          {downloads.jobs.map((j) => (
            <li key={j.id}>
              <div class="own-info">
                <b>{j.name}</b>
              </div>
              <JobStatus job={j} />
            </li>
          ))}
        </ul>
      )}
      {downloads.done.length > 0 ? (
        <>
          <p class="muted small">{tr('download.spaceTaken', { size: megabytes(total) })}</p>
          <ul class="own-maps">
            {downloads.done.map((d) => (
              <DownloadedRow
                key={d.id}
                item={d}
                presence={presence(d.id)}
                onOpen={() => onOpen(d.id)}
                onDelete={() => remove(d.id)}
              />
            ))}
          </ul>
        </>
      ) : (
        downloads.jobs.length === 0 && <p class="muted">{tr('download.nothingDownloadedYet')}</p>
      )}
    </>
  );
}

function DownloadedRow({
  item,
  presence,
  onOpen,
  onDelete,
}: {
  item: DownloadedSet;
  presence: Presence;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const lib = useLibrary();
  const map = useMemo(
    () => lib.items.find((i) => i.songId === String(item.id)),
    [lib.items, item.id],
  );
  const cover = useCover(map?.background ? map.id : null, map?.background ?? null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!confirm) return;
    const t = window.setTimeout(() => setConfirm(false), CONFIRM_MS);
    return () => window.clearTimeout(t);
  }, [confirm]);
  return (
    <li>
      <span class="own-cover" style={cover ? { backgroundImage: `url(${cover})` } : undefined} />
      <div class="own-info">
        <b>{map ? map.titleUnicode || map.title : item.id}</b>
        <span class="muted small">
          {map && `${map.artistUnicode || map.artist} · `}
          {megabytes(item.bytes)}
        </span>
      </div>
      <div class="own-actions">
        <PlayButton presence={presence} onOpen={onOpen} />
        <button onClick={() => (confirm ? onDelete() : setConfirm(true))}>
          {confirm ? tr('download.deleteForGood') : tr('download.delete')}
        </button>
      </div>
    </li>
  );
}
