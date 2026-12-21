/**
 * Main menu over the 3D booth: tilted neon slabs in two levels (the groups, then what is in them), a logo that pulses with the music, the
 * jukebox (whole random songs from the library: ←/→ previous/next, Spazio or Euphoria
 * play/pause, P or blue: to the song playing), controller status.
 */
import { currentLocale, tr } from '../../core/i18n';
import { rich } from '../rich';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getJukebox } from '../../audio/jukebox';
import { getPreview } from '../../audio/preview';
import type { GameSettings } from '../../core/game/settings';
import { equippedOf } from '../../core/progress/cosmetics';
import { levelInfo } from '../../core/progress/player';
import { useDownloads } from '../../mirror/downloads';
import { usePlayer } from '../../progress/playerStore';
import { NAV_BLUE, NAV_EUPHORIA } from '../menuNav';
import { NavHints } from '../nav/NavHints';
import { Avatar } from '../progress/Avatar';
import { useLibrary } from '../select/libraryStore';
import { usePreviewState } from '../select/SongDetails';
import { Jukebox } from './Jukebox';
import { useBeatPulse } from './useBeatPulse';
import { getHeadset } from '../../vr/headset';
import { canShowPages } from '../../vr/panel/htmlPanel';

export type MenuTarget =
  | 'select'
  | 'quick'
  | 'setlist'
  | 'duel'
  | 'create'
  | 'download'
  | 'progress'
  | 'tutorial'
  | 'calibration'
  | 'settings'
  | 'inspector'
  | 'mods'
  | 'vr';

interface Item {
  id: MenuTarget | 'exit';
  label: string;
  hint: string;
}
interface Group {
  id: 'play' | 'maps' | 'options';
  label: string;
  hint: string;
  items: Item[];
}

const MENU: (Item | Group)[] = [
  {
    id: 'play',
    label: tr('menu.play'),
    hint: tr('menu.aloneOrInTwo'),
    items: [
      {
        id: 'select',
        label: tr('menu.chooseASong'),
        hint: tr('menu.chooseASongFromYourLibrary'),
      },
      { id: 'quick', label: tr('menu.quickPlay'), hint: tr('menu.aRandomSongRightNow') },
      { id: 'setlist', label: tr('menu.setlists'), hint: tr('menu.setlistsHint') },
      { id: 'duel', label: tr('menu.twoPlayers'), hint: tr('menu.sideBySideOrOverTheNetwork') },
      { id: 'tutorial', label: tr('menu.tutorial'), hint: tr('menu.learnToPlayOneLessonAt') },
    ],
  },
  {
    id: 'maps',
    label: tr('menu.maps'),
    hint: tr('menu.downloadOrCreate'),
    items: [
      { id: 'download', label: tr('menu.downloadMaps'), hint: tr('menu.fromTheOsuMirrors') },
      { id: 'create', label: tr('menu.createAMap'), hint: tr('menu.fromYourMusicWithTheEditor') },
    ],
  },
  { id: 'progress', label: tr('menu.career'), hint: tr('menu.profileStatisticsAchievements') },
  {
    id: 'options',
    label: tr('menu.options'),
    hint: tr('menu.settingsAndTurntable'),
    items: [
      {
        id: 'settings',
        label: tr('menu.settings'),
        hint: tr('menu.foldersGameAudioGraphicsKeys'),
      },
      {
        id: 'calibration',
        label: tr('menu.calibration'),
        hint: tr('menu.turntableAudioAndVideoDelay'),
      },
      {
        id: 'inspector',
        label: tr('menu.turntableMapping'),
        hint: tr('menu.whichButtonIsWhich'),
      },
      { id: 'mods', label: tr('menu.mods'), hint: tr('menu.modsHint') },
    ],
  },
  { id: 'exit', label: tr('menu.quit'), hint: tr('menu.closeSpinback') },
];

/** The headset, in «Play»: only where the app can be shown in it. */
const vrItem = (on: boolean): Item => ({
  id: 'vr',
  label: on ? tr('game.leaveVr') : tr('menu.enterVr'),
  hint: on ? tr('menu.leaveVrHint') : tr('menu.enterVrHint'),
});

/** Where the menu was left: the group open and the entry chosen in it. */
const memory: { group: Group | null; entry: string } = { group: null, entry: 'play' };

const CONTROLLER_TEXT: Record<string, string> = {
  starting: tr('menu.turntable'),
  noProfile: tr('menu.turntableToBeMapped'),
  searching: tr('menu.turntableNotConnected'),
  connected: tr('menu.turntableConnected'),
  manual: tr('menu.turntableInTheInspector'),
};

export function MainMenu({
  onOpen,
  onOpenSong,
  settings,
  controllerStatus,
  vr,
  vrError,
  active,
}: {
  onOpen: (target: MenuTarget) => void;
  /** The selection, on this song. */
  onOpenSong: (songId: string) => void;
  settings: GameSettings;
  controllerStatus: string;
  /** The app is in the headset. */
  vr: boolean;
  /** Why it could not go there. */
  vrError: string | null;
  active: boolean;
}) {
  const lib = useLibrary();
  const player = usePlayer();
  const downloading = useDownloads().active;
  const lv = levelInfo(player.xp);
  const preview = usePreviewState();
  const rootRef = useRef<HTMLDivElement>(null);
  const [group, setGroup] = useState(memory.group);
  const canVr = vr || (getHeadset().possible && canShowPages());
  const entries =
    group?.id === 'play' && canVr ? [...group.items, vrItem(vr)] : (group?.items ?? MENU);
  useBeatPulse(rootRef, active);

  useEffect(() => {
    if (!active) return;
    const slabs = [...(rootRef.current?.querySelectorAll<HTMLButtonElement>('.menu-slab') ?? [])];
    (slabs.find((b) => b.dataset.id === memory.entry) ?? slabs[0])?.focus();
  }, [active, group]);

  const jukebox = getJukebox();
  useEffect(() => jukebox.setSource(() => lib.diffs), [jukebox, lib.diffs]);

  // Menu music: the jukebox starts by itself while nothing plays (a pause is left alone).
  const canPlayMusic = active && settings.menuMusic && lib.diffs.length > 0;
  useEffect(() => {
    if (!canPlayMusic || preview.state !== 'idle') return;
    const timer = window.setTimeout(() => jukebox.next(true), 600);
    return () => window.clearTimeout(timer);
  }, [canPlayMusic, preview.state]);

  // The jukebox's song, to go and play it.
  const trackId = preview.state === 'idle' ? undefined : preview.track?.id;
  const songId = useMemo(
    () => (trackId ? lib.diffs.find((d) => d.id === trackId)?.songId : undefined),
    [lib.diffs, trackId],
  );
  const playSong = songId === undefined ? null : () => onOpenSong(songId);

  const open = (to: Group | null, entry: string) => {
    memory.group = to;
    memory.entry = entry;
    setGroup(to);
  };
  const choose = (item: Item | Group) => {
    if ('items' in item) return open(item, item.items[0]!.id);
    memory.entry = item.id;
    if (item.id === 'exit') void getCurrentWindow().close();
    else onOpen(item.id);
  };
  const back = () => open(null, memory.group?.id ?? 'play');

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && group) {
      e.preventDefault();
      back();
      return;
    }
    // Jukebox keys (keyboard and turntable alike).
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      if (e.repeat) return;
      if (e.key === 'ArrowLeft') jukebox.prev();
      else jukebox.next();
      return;
    }
    if (e.key === ' ' || e.key === NAV_EUPHORIA) {
      e.preventDefault();
      jukebox.toggle();
      return;
    }
    if ((e.key === 'p' || e.key === NAV_BLUE) && playSong) {
      e.preventDefault();
      playSong();
      return;
    }
    if (!e.isTrusted) return; // turntable: menuNav moves the focus and clicks
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const buttons = [...(rootRef.current?.querySelectorAll<HTMLButtonElement>('.menu-slab') ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = buttons[(i + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };

  return (
    <div
      class="main-menu"
      data-nav-root
      data-nav-platter=""
      ref={rootRef}
      onKeyDown={onKeyDown}
      // Space must not also click the focused menu button.
      onKeyUp={(e) => e.key === ' ' && e.preventDefault()}
    >
      <div class="menu-logo">
        <div class="logo-bars">
          <i class="g" />
          <i class="r" />
          <i class="b" />
        </div>
        <h1>
          SPIN<span>BACK</span>
        </h1>
        <p class="tagline">{tr('menu.yourOsuManiaMapsOnThe')}</p>
      </div>

      <button
        class="menu-player"
        tabIndex={-1}
        data-nav-skip
        onClick={() => onOpen('progress')}
        title={tr('menu.careerProfileStatistics')}
      >
        <Avatar data={equippedOf(player, 'avatar').data} size={46} />
        <span class="menu-player-id">
          <b>{player.name}</b>
          <small>{equippedOf(player, 'title').data.text}</small>
          <span class="menu-player-lv">
            <span>{tr('menu.lv', { level: lv.level })}</span>
            <span class="lv-track">
              <i style={{ width: `${(lv.into / lv.need) * 100}%` }} />
            </span>
          </span>
        </span>
      </button>

      <nav class="menu-slabs" key={group?.id ?? 'root'}>
        {group && <h2 class="menu-group screen-title">{group.label}</h2>}
        {entries.map((item, i) => (
          <button
            key={item.id}
            data-id={item.id}
            class={`menu-slab ${item.id === 'exit' ? 'exit' : ''}`}
            style={{ '--i': i } as Record<string, number>}
            onClick={() => choose(item)}
          >
            <span class="slab-label">{item.label}</span>
            <span class="slab-hint">
              {(item.id === 'download' || item.id === 'maps') && downloading > 0
                ? tr('menu.downloading', { count: downloading })
                : item.hint}
            </span>
          </button>
        ))}
        {group && (
          <button
            class="menu-slab exit"
            data-id="back"
            style={{ '--i': entries.length } as Record<string, number>}
            onClick={back}
          >
            <span class="slab-label">{tr('menu.back')}</span>
          </button>
        )}
        {vrError && <p class="error menu-error">{tr('game.vrError', { error: vrError })}</p>}
      </nav>

      <Jukebox active={active} enabled={lib.diffs.length > 0} onPlay={playSong} />

      <footer class="menu-foot small">
        <span class="controller-status">
          <span class={`led ${controllerStatus === 'connected' ? 'on' : ''}`} />{' '}
          {CONTROLLER_TEXT[controllerStatus] ?? controllerStatus}
        </span>
        <span class="muted">
          {lib.diffs.length > 0
            ? tr('menu.playableDifficulties', {
                count: lib.diffs.length.toLocaleString(currentLocale()),
              })
            : lib.stats.running
              ? tr('menu.analysingTheLibrary')
              : ''}
        </span>
        <span class="muted nav-off">{rich('menu.dPadEnterGreenSongSpace')}</span>
        <NavHints
          hints={{
            green: tr('nav.choose'),
            ...(group ? { red: tr('nav.back') } : {}),
            cross: tr('nav.songWithLeftAndRight'),
            ...(playSong ? { blue: tr('nav.playThisSong') } : {}),
            euphoria: tr('nav.playPause'),
          }}
        />
      </footer>
    </div>
  );
}

/** Stops the menu music (entering a game). */
export const stopMenuMusic = () => getPreview().stop(0.2);
