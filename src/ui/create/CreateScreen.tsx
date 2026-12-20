/**
 * "Create a map": the maps made by the player and the form for a new one. From an audio file
 * the app proposes title, artist, BPM and first beat; the player checks them by ear with a
 * metronome over the song, chooses the profile and what to start from, then the editor opens.
 */
import { tr } from '../../core/i18n';
import { useEffect, useRef, useState } from 'preact/hooks';
import { PROFILES, type Profile } from '../../core/convert/params';
import type { DiffItem } from '../../core/library/songs';
import { createdInfo, namesFromFile, type CreatedInfo } from '../../core/osu/created';
import { parseOsu } from '../../core/osu/parser';
import { usePlayer } from '../../progress/playerStore';
import { formatDuration } from '../format';
import type { PlayRequest } from '../game/loadGame';
import { readOsu } from '../library/libraryApi';
import { useCover } from '../select/covers';
import { PROFILE_LABEL } from '../select/labels';
import { rescanLibrary, useLibrary } from '../select/libraryStore';
import {
  addCreatedFile,
  beginCreated,
  deleteCreated,
  pickFile,
  removeCreatedFile,
  saveCreated,
  type ExtraKind,
  type NewMap,
} from './createdApi';
import { TempoPicker } from './TempoPicker';

type Form =
  | { kind: 'new'; map: NewMap; info: CreatedInfo }
  /** Title, cover… of an existing map; its tempo is changed in the editor, on the grid. */
  | { kind: 'edit'; info: CreatedInfo };
type Start = NonNullable<PlayRequest['start']>;

const CONFIRM_MS = 4000;

export function CreateScreen({ onEdit }: { onEdit: (req: PlayRequest) => void }) {
  const lib = useLibrary();
  const player = usePlayer();
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const own = lib.diffs.filter((d) => d.created);
  // A new map not created yet must not leave its files behind when the screen closes.
  const pending = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (pending.current) void deleteCreated(pending.current).catch(() => {});
    },
    [],
  );

  const run = async (text: string, f: () => Promise<void>) => {
    setBusy(text);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const start = () =>
    run(tr('create.copyingTheSong'), async () => {
      const path = await pickFile('audio', tr('create.chooseTheSong'));
      if (!path) return;
      const map = await beginCreated(path);
      pending.current = map.id;
      const info: CreatedInfo = {
        id: map.id,
        ...namesFromFile(path),
        creator: player.name,
        audioFile: map.audioFile,
        bpm: 120,
        offsetMs: 0,
      };
      setForm({ kind: 'new', map, info });
    });
  const close = () => {
    const id = pending.current;
    pending.current = null;
    setForm(null);
    setError(null);
    if (id) void deleteCreated(id).catch(() => {});
    // Cover and video of an existing map change at once, also if the rest is cancelled.
    else void rescanLibrary();
  };
  const create = (info: CreatedInfo, songId: string, profile: Profile, from: Start) =>
    run(tr('create.creatingTheMap'), async () => {
      await saveCreated(info);
      pending.current = null;
      await rescanLibrary();
      onEdit({ id: info.id, songId, profile, start: from });
    });
  const update = (info: CreatedInfo) =>
    run(tr('create.saving'), async () => {
      await saveCreated(info);
      await rescanLibrary();
      setForm(null);
    });
  const openInfo = (d: DiffItem) =>
    run(tr('create.loading'), async () => {
      const info = createdInfo(parseOsu(await readOsu(d.id)));
      if (info) setForm({ kind: 'edit', info });
    });
  const remove = (d: DiffItem) =>
    run(tr('create.deleting'), async () => {
      await deleteCreated(d.id);
      await rescanLibrary();
    });

  return (
    <div
      class="create-screen settings-screen"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !form || busy) return;
        e.preventDefault();
        close();
      }}
    >
      {error && <p class="error">{error}</p>}
      {form ? (
        <MapForm
          key={form.info.id}
          form={form}
          busy={busy}
          onError={setError}
          onCancel={close}
          onCreate={create}
          onUpdate={update}
        />
      ) : (
        <>
          <section class="create-start">
            <div>
              <h2>{tr('create.aMapFromYourMusic')}</h2>
              <p class="muted">{tr('create.pickASongTheAppFinds')}</p>
            </div>
            <button class="primary big" disabled={!!busy} onClick={() => void start()}>
              {tr('create.newMap')}
            </button>
          </section>
          <section>
            <h2>{tr('create.yourMaps')}</h2>
            {busy && <p class="muted">{busy}</p>}
            {own.length === 0 ? (
              <p class="muted">{tr('create.noneYet')}</p>
            ) : (
              <ul class="own-maps">
                {own.map((d) => (
                  <OwnMap
                    key={d.id}
                    diff={d}
                    disabled={!!busy}
                    onEdit={(profile) => onEdit({ id: d.id, songId: d.songId, profile })}
                    onInfo={() => void openInfo(d)}
                    onDelete={() => void remove(d)}
                  />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function OwnMap({
  diff,
  disabled,
  onEdit,
  onInfo,
  onDelete,
}: {
  diff: DiffItem;
  disabled: boolean;
  onEdit: (profile: Profile) => void;
  onInfo: () => void;
  onDelete: () => void;
}) {
  const cover = useCover(diff.background ? diff.id : null, diff.background);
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
        <b>{diff.titleUnicode || diff.title}</b>
        <span class="muted small">
          {diff.artistUnicode || diff.artist} · {Math.round(diff.bpmMain)} BPM ·{' '}
          {formatDuration(diff.lengthMs)}
        </span>
      </div>
      <div class="own-actions">
        {/* One chart per profile: the ones already made show their notes. */}
        <div class="seg" title={tr('create.openTheEditorForAProfile')}>
          {PROFILES.map((p) => {
            const made = diff.stats.created?.profiles.includes(p);
            return (
              <button
                key={p}
                class={made ? 'active' : ''}
                disabled={disabled}
                onClick={() => onEdit(p)}
              >
                {PROFILE_LABEL[p]} <small>{made ? diff.stats.notes[p] : '+'}</small>
              </button>
            );
          })}
        </div>
        <button disabled={disabled} onClick={onInfo}>
          {tr('create.details')}
        </button>
        <button
          class={confirm ? 'danger' : ''}
          disabled={disabled}
          onClick={() => (confirm ? onDelete() : setConfirm(true))}
        >
          {confirm ? tr('create.deleteForGood') : tr('create.delete')}
        </button>
      </div>
    </li>
  );
}

function MapForm({
  form,
  busy,
  onError,
  onCancel,
  onCreate,
  onUpdate,
}: {
  form: Form;
  busy: string | null;
  onError: (e: string | null) => void;
  onCancel: () => void;
  onCreate: (info: CreatedInfo, songId: string, profile: Profile, from: Start) => Promise<void>;
  onUpdate: (info: CreatedInfo) => Promise<void>;
}) {
  const [info, setInfo] = useState(form.info);
  const [profile, setProfile] = useState<Profile>('medium');
  const [from, setFrom] = useState<Start>('draft');
  const [ready, setReady] = useState(form.kind === 'edit');
  const [copying, setCopying] = useState(false);
  const patch = (p: Partial<CreatedInfo>) => setInfo((i) => ({ ...i, ...p }));

  /**
   * The files are replaced at once: for a map that already exists its `map.osu` must follow,
   * or cancelling would leave it with the name of a file that is gone.
   */
  const stored = useRef(form.info);
  const setExtra = async (kind: ExtraKind, file: string | null) => {
    const change = (i: CreatedInfo): CreatedInfo => {
      const next = { ...i };
      if (kind === 'cover') {
        if (file) next.cover = file;
        else delete next.cover;
      } else if (file) next.video = { file, start: i.video?.start ?? 0 };
      else delete next.video;
      return next;
    };
    setInfo(change);
    stored.current = change(stored.current);
    if (form.kind === 'edit') await saveCreated(stored.current);
  };
  const addExtra = async (kind: ExtraKind) => {
    setCopying(true);
    onError(null);
    try {
      const title = kind === 'cover' ? tr('create.chooseTheCover') : tr('create.chooseTheVideo');
      const path = await pickFile(kind, title);
      if (!path) return;
      const file = await addCreatedFile(info.id, kind, path);
      await setExtra(kind, file);
    } catch (e) {
      onError(String(e));
    } finally {
      setCopying(false);
    }
  };
  const removeExtra = (kind: ExtraKind) =>
    void setExtra(kind, null)
      .then(() => removeCreatedFile(info.id, kind))
      .catch((e) => onError(String(e)));
  const valid = info.title.trim() !== '' && ready && !copying && !busy;
  const submit = () => {
    if (!valid) return;
    if (form.kind === 'new') void onCreate(info, form.map.songId, profile, from);
    else void onUpdate(info);
  };

  return (
    <form
      class="create-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <section>
        <h2>{form.kind === 'new' ? tr('create.theSong') : tr('create.details')}</h2>
        <div class="settings-grid">
          <label>
            {tr('create.title')}
            <input
              type="text"
              required
              value={info.title}
              onInput={(e) => patch({ title: e.currentTarget.value })}
            />
          </label>
          <label>
            {tr('create.artist')}
            <input
              type="text"
              value={info.artist}
              onInput={(e) => patch({ artist: e.currentTarget.value })}
            />
          </label>
          <label>
            {tr('create.mapper')}
            <input
              type="text"
              value={info.creator}
              onInput={(e) => patch({ creator: e.currentTarget.value })}
            />
          </label>
        </div>
        <div class="create-extras">
          <Extra
            label={tr('create.cover')}
            file={info.cover}
            disabled={copying}
            onPick={() => void addExtra('cover')}
            onRemove={() => removeExtra('cover')}
          />
          <Extra
            label={tr('create.video')}
            file={info.video?.file}
            disabled={copying}
            onPick={() => void addExtra('video')}
            onRemove={() => removeExtra('video')}
          />
          {info.video && (
            <label class="small">
              {tr('create.videoStartsAt')}{' '}
              <input
                type="number"
                step={10}
                value={info.video.start}
                onChange={(e) => {
                  const start = Math.round(Number(e.currentTarget.value)) || 0;
                  if (info.video) patch({ video: { file: info.video.file, start } });
                }}
              />
            </label>
          )}
        </div>
      </section>

      {form.kind === 'new' && (
        <>
          <TempoPicker
            folder={form.map.folder}
            file={form.map.audioFile}
            bpm={info.bpm}
            offsetMs={info.offsetMs}
            onChange={patch}
            onReady={() => setReady(true)}
          />
          <section>
            <h2>{tr('create.theFirstChart')}</h2>
            <div class="create-extras">
              <span class="label">{tr('create.profile')}</span>
              <div class="seg">
                {PROFILES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    class={profile === p ? 'active' : ''}
                    onClick={() => setProfile(p)}
                  >
                    {PROFILE_LABEL[p]}
                  </button>
                ))}
              </div>
              <span class="label">{tr('create.startFrom')}</span>
              <div class="seg">
                {(['draft', 'empty'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    class={from === s ? 'active' : ''}
                    onClick={() => setFrom(s)}
                  >
                    {s === 'draft' ? tr('create.aDraft') : tr('create.empty')}
                  </button>
                ))}
              </div>
            </div>
            <p class="muted small">
              {from === 'draft'
                ? tr('create.theDraftFollowsTheSong')
                : tr('create.anEmptyChartToWriteBy')}
            </p>
          </section>
        </>
      )}
      <div class="create-actions">
        <button type="submit" class="primary big" disabled={!valid}>
          {busy ?? (form.kind === 'new' ? tr('create.createAndOpenTheEditor') : tr('create.save'))}
        </button>
        <button type="button" disabled={!!busy} onClick={onCancel}>
          {tr('create.cancel')}
        </button>
      </div>
    </form>
  );
}

function Extra({
  label,
  file,
  disabled,
  onPick,
  onRemove,
}: {
  label: string;
  file: string | undefined;
  disabled: boolean;
  onPick: () => void;
  onRemove: () => void;
}) {
  return (
    <div class="create-extra">
      <span class="label">{label}</span>
      {file && <span class="small">✔ {file}</span>}
      <button type="button" disabled={disabled} onClick={onPick}>
        {file ? tr('create.change') : tr('create.add')}
      </button>
      {file && (
        <button type="button" class="link small" disabled={disabled} onClick={onRemove}>
          {tr('create.remove')}
        </button>
      )}
    </div>
  );
}
