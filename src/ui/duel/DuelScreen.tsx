/**
 * Lobby of a game for two: what the players use, who they are, the song and a profile each (a
 * handicap: the same song, easier or harder). What a player presses lights up on their card,
 * so everybody can find their keys before starting.
 */
import { tr } from '../../core/i18n';
import { rich } from '../rich';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { getPreview } from '../../audio/preview';
import { PROFILES, type Profile } from '../../core/convert/params';
import { DUEL_DEVICES, DUEL_NAME_MAX, type DuelDevices } from '../../core/game/duel';
import type { GameSettings } from '../../core/game/settings';
import { isPlayable, resolvePlayableProfile } from '../../core/library/mapStats';
import { pickRandom, type DiffItem } from '../../core/library/songs';
import { getRawKeyboards } from '../../input/rawKeyboards';
import type { GameButton } from '../../input/inputSource';
import { keysOf, type KeyLayout } from '../../input/keyLayouts';
import { usePlayer } from '../../progress/playerStore';
import { formatDuration } from '../format';
import type { PlayRequest } from '../game/loadGame';
import { keyLabel } from '../keyLabel';
import { useCover } from '../select/covers';
import { CATEGORY_LABEL, PROFILE_LABEL } from '../select/labels';
import { useLibrary } from '../select/libraryStore';
import { layoutOf, makeDevice, slotsOf, useDuelHardware, useSlotStates } from './duelDevices';
import type { SlotState } from './duelDevices';

/** A song chosen for two. */
export interface DuelSong {
  id: string;
  songId: string;
}

/** Everything the game needs: the same song, a profile and a name for each player. */
export interface DuelRequest {
  plays: [PlayRequest, PlayRequest];
  names: [string, string];
}

const DEVICES: Record<DuelDevices, { icons: [string, string]; label: string; hint: string }> = {
  turntables: {
    icons: ['◉', '◉'],
    label: tr('duel.twoTurntables'),
    hint: tr('duel.theSameModelOneEach'),
  },
  mixed: {
    icons: ['◉', '⌨'],
    label: tr('duel.turntableAndKeyboard'),
    hint: tr('duel.oneEachYouCanSwap'),
  },
  split: {
    icons: ['⌨', ''],
    label: tr('duel.oneKeyboard'),
    hint: tr('duel.halfEach'),
  },
  keyboards: {
    icons: ['⌨', '⌨'],
    label: tr('duel.twoKeyboards'),
    hint: tr('duel.oneEach'),
  },
};

const LANES: [GameButton, string][] = [
  ['lane0', 'g'],
  ['lane1', 'r'],
  ['lane2', 'b'],
];
/** Platter speed that lights the scratch arrows. */
const PLATTER_ON = 0.08;

export function DuelScreen({
  settings,
  onSettings,
  song,
  onSong,
  onPickSong,
  onPlay,
}: {
  settings: GameSettings;
  onSettings: (patch: Partial<GameSettings>) => void;
  song: DuelSong | null;
  onSong: (song: DuelSong) => void;
  /** Opens the song selection, which comes back here. */
  onPickSong: () => void;
  onPlay: (req: DuelRequest) => void;
}) {
  const { duel } = settings;
  const lib = useLibrary();
  const player = usePlayer();
  const diff = song ? (lib.diffs.find((d) => d.id === song.id) ?? null) : null;
  const slots = slotsOf(duel);
  const states = useSlotStates(slots);
  useDuelHardware(duel.devices);

  const setDuel = (patch: Partial<typeof duel>) => onSettings({ duel: { ...duel, ...patch } });
  const placeholders: [string, string] = [player.name, tr('duel.player2')];
  const names = duel.names.map((n, i) => n.trim() || placeholders[i]!) as [string, string];
  const resolved = duel.profiles.map((p) => diff && resolvePlayableProfile(p, diff.stats));
  const ready = diff !== null && resolved.every(Boolean) && states.every((s) => s.ready);

  const random = () => {
    const d = pickRandom(lib.diffs, 'all');
    if (!d) return;
    onSong({ id: d.id, songId: d.songId });
    void getPreview().play({
      id: d.id,
      audioFilename: d.audioFilename,
      previewTime: d.previewTime,
      title: d.titleUnicode || d.title,
      artist: d.artistUnicode || d.artist,
    });
  };
  const start = () => {
    const [a, b] = resolved;
    if (!ready || !diff || !a || !b) return;
    const play = (profile: Profile): PlayRequest => ({
      id: diff.id,
      songId: diff.songId,
      profile,
    });
    onPlay({ plays: [play(a), play(b)], names });
  };

  const card = (i: 0 | 1) => (
    <PlayerCard
      side={i}
      name={duel.names[i]}
      placeholder={placeholders[i]}
      onName={(name) => setDuel({ names: i === 0 ? [name, duel.names[1]] : [duel.names[0], name] })}
      profile={duel.profiles[i]}
      onProfile={(p) =>
        setDuel({ profiles: i === 0 ? [p, duel.profiles[1]] : [duel.profiles[0], p] })
      }
      state={states[i]}
      slot={slots[i]}
      settings={settings}
      diff={diff}
    />
  );

  return (
    <div class="duel-screen">
      <div class="duel-devices">
        {DUEL_DEVICES.map((id) => (
          <button
            key={id}
            class={`duel-device ${duel.devices === id ? 'active' : ''}`}
            aria-pressed={duel.devices === id}
            onClick={() => setDuel({ devices: id, swapped: false })}
          >
            <span class={`duel-icons duel-icons-${id}`} aria-hidden="true">
              {DEVICES[id].icons.map((icon, i) => icon && <i key={i}>{icon}</i>)}
            </span>
            <b>{DEVICES[id].label}</b>
            <small>{DEVICES[id].hint}</small>
          </button>
        ))}
      </div>

      <div class="duel-main">
        {card(0)}
        <div class="duel-middle">
          <SongCard diff={diff} loading={song !== null && !lib.loaded} />
          <div class="duel-song-actions">
            <button onClick={onPickSong}>{tr('duel.chooseTheSong')}</button>
            <button onClick={random} disabled={lib.diffs.length === 0}>
              {tr('duel.random')}
            </button>
          </div>
          <button class="primary big" disabled={!ready} onClick={start}>
            {tr('duel.start')}
          </button>
          <div class="duel-song-actions">
            <button class="link small" onClick={() => setDuel({ swapped: !duel.swapped })}>
              {tr('duel.swapTheDevices')}
            </button>
            {duel.devices === 'keyboards' && (
              <button class="link small" onClick={() => getRawKeyboards().reassign()}>
                {tr('duel.recogniseTheKeyboardsAgain')}
              </button>
            )}
          </div>
        </div>
        {card(1)}
      </div>

      <p class="muted small duel-note">
        {duel.devices === 'split' && <>{tr('duel.someKeyboardsMissKeysHeld')} </>}
        {rich('duel.escPausesForBothRecords')}
      </p>
    </div>
  );
}

function SongCard({ diff, loading }: { diff: DiffItem | null; loading: boolean }) {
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

function PlayerCard(props: {
  side: 0 | 1;
  name: string;
  placeholder: string;
  onName: (name: string) => void;
  profile: Profile | 'auto';
  onProfile: (p: Profile | 'auto') => void;
  state: SlotState;
  slot: ReturnType<typeof slotsOf>[0];
  settings: GameSettings;
  diff: DiffItem | null;
}) {
  const { diff, state, slot, settings } = props;
  const layout = layoutOf(slot, settings);
  const stats = diff?.stats;
  const resolved = stats ? resolvePlayableProfile(props.profile, stats) : null;
  return (
    <section class={`duel-card duel-card-${props.side} ${state.ready ? 'ready' : ''}`}>
      <input
        class="duel-name"
        value={props.name}
        placeholder={props.placeholder}
        maxLength={DUEL_NAME_MAX}
        aria-label={tr('duel.nameOfThePlayer')}
        onInput={(e) => props.onName(e.currentTarget.value)}
      />
      <div class="duel-state">
        <span class={`led ${state.ready ? 'on' : ''}`} /> <b>{state.name}</b>
        <span class={state.ready ? 'muted' : 'warn'}>{state.text}</span>
      </div>
      <LiveInput slot={slot} settings={settings} layout={layout} />
      <div class="duel-profiles">
        <span class="label">{tr('select.profile')}</span>
        <div class="seg">
          {(['auto', ...PROFILES] as const).map((p) => {
            const n = p === 'auto' ? null : stats?.notes[p];
            const over = typeof n === 'number' && !isPlayable(n);
            return (
              <button
                key={p}
                class={`${props.profile === p ? 'active' : ''} ${over ? 'over' : ''}`}
                onClick={() => props.onProfile(p)}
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
    </section>
  );
}

/** The controls of a player, lit while they are used, with the keys they are on. */
function LiveInput({
  slot,
  settings,
  layout,
}: {
  slot: ReturnType<typeof slotsOf>[0];
  settings: GameSettings;
  layout: KeyLayout | null;
}) {
  const [on, setOn] = useState<ReadonlySet<GameButton>>(new Set());
  const [platter, setPlatter] = useState(0);
  const [fader, setFader] = useState<number | null>(null);
  const id = JSON.stringify([slot, settings.keys]);
  const device = useMemo(() => makeDevice(slot, settings, () => false), [id]);
  useEffect(() => {
    setOn(new Set());
    setPlatter(0);
    setFader(device.controller?.fader ?? null);
    const typing = () => document.activeElement instanceof HTMLInputElement;
    device.input.start((e) =>
      setOn((prev) => {
        if (e.down === prev.has(e.button) || (e.down && typing())) return prev;
        const next = new Set(prev);
        if (e.down) next.add(e.button);
        else next.delete(e.button);
        return next;
      }),
    );
    const off = device.controller?.subscribe((m) => {
      if (m.type === 'platter') setPlatter(Math.abs(m.value) > PLATTER_ON ? Math.sign(m.value) : 0);
      else if (m.type === 'fader') setFader(m.value);
    });
    return () => {
      device.input.stop();
      off?.();
    };
  }, [device]);

  const keys = (b: GameButton) =>
    layout ? <kbd>{keysOf(layout, b).map(keyLabel).join(' ')}</kbd> : null;
  const lit = (b: GameButton, extra = false) => (on.has(b) || extra ? 'on' : '');
  const at = on.has('faderLeft') ? 0 : on.has('faderRight') ? 1 : (fader ?? 0.5);
  return (
    <div class="duel-live">
      <div class="duel-lanes">
        {LANES.map(([b, color]) => (
          <span key={b} class={`duel-lamp ${color} ${lit(b)}`}>
            {keys(b)}
          </span>
        ))}
      </div>
      <dl>
        <dt>Scratch</dt>
        <dd>
          <span class={`duel-chip ${lit('scratchUp', platter > 0)}`}>▲ {keys('scratchUp')}</span>
          <span class={`duel-chip ${lit('scratchDown', platter < 0)}`}>
            ▼ {keys('scratchDown')}
          </span>
        </dd>
        <dt>Crossfader</dt>
        <dd>
          {keys('faderLeft')}
          <span class="duel-fader">
            <i style={{ left: `${at * 100}%` }} />
          </span>
          {keys('faderRight')}
        </dd>
        <dt>Euphoria</dt>
        <dd>
          <span class={`duel-chip ${lit('euphoria')}`}>★ {keys('euphoria')}</span>
        </dd>
        {layout && (
          <>
            <dt>{tr('game.knob')}</dt>
            <dd>
              <span class={`duel-chip ${lit('knobLeft')}`}>↺ {keys('knobLeft')}</span>
              <span class={`duel-chip ${lit('knobRight')}`}>↻ {keys('knobRight')}</span>
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}
