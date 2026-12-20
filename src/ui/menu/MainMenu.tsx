/**
 * Main menu over the 3D booth: tilted neon slabs, a logo that pulses with the music, the
 * jukebox (whole random songs from the library: ←/→ previous/next, Spazio or Euphoria
 * play/pause), controller status.
 */
import { currentLocale, tr } from '../../core/i18n';
import { rich } from '../rich';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useRef } from 'preact/hooks';
import { getJukebox } from '../../audio/jukebox';
import { getPreview } from '../../audio/preview';
import type { GameSettings } from '../../core/game/settings';
import { equippedOf } from '../../core/progress/cosmetics';
import { levelInfo } from '../../core/progress/player';
import { useDownloads } from '../../mirror/downloads';
import { usePlayer } from '../../progress/playerStore';
import { NAV_EUPHORIA } from '../menuNav';
import { Avatar } from '../progress/Avatar';
import { useLibrary } from '../select/libraryStore';
import { usePreviewState } from '../select/SongDetails';
import { Jukebox } from './Jukebox';
import { useBeatPulse } from './useBeatPulse';

export type MenuTarget =
  | 'select'
  | 'quick'
  | 'duel'
  | 'create'
  | 'download'
  | 'progress'
  | 'tutorial'
  | 'calibration'
  | 'settings'
  | 'inspector';

interface Item {
  id: MenuTarget | 'exit';
  label: string;
  hint: string;
}

const ITEMS: Item[] = [
  { id: 'select', label: tr('menu.play'), hint: tr('menu.chooseASongFromYourLibrary') },
  { id: 'quick', label: tr('menu.quickPlay'), hint: tr('menu.aRandomSongRightNow') },
  { id: 'duel', label: tr('menu.twoPlayers'), hint: tr('menu.sideBySideOnTheSame') },
  { id: 'create', label: tr('menu.createAMap'), hint: tr('menu.fromYourMusicWithTheEditor') },
  { id: 'download', label: tr('menu.downloadMaps'), hint: tr('menu.fromTheOsuMirrors') },
  { id: 'progress', label: tr('menu.career'), hint: tr('menu.profileStatisticsAchievements') },
  { id: 'tutorial', label: tr('menu.tutorial'), hint: tr('menu.learnToPlayOneLessonAt') },
  {
    id: 'calibration',
    label: tr('menu.calibration'),
    hint: tr('menu.turntableAudioAndVideoDelay'),
  },
  { id: 'settings', label: tr('menu.settings'), hint: tr('menu.foldersGameAudioGraphicsKeys') },
  { id: 'exit', label: tr('menu.quit'), hint: tr('menu.closeSpinback') },
];

const CONTROLLER_TEXT: Record<string, string> = {
  starting: tr('menu.turntable'),
  noProfile: tr('menu.turntableToBeMapped'),
  searching: tr('menu.turntableNotConnected'),
  connected: tr('menu.turntableConnected'),
  manual: tr('menu.turntableInTheInspector'),
};

export function MainMenu({
  onOpen,
  settings,
  controllerStatus,
  active,
}: {
  onOpen: (target: MenuTarget) => void;
  settings: GameSettings;
  controllerStatus: string;
  active: boolean;
}) {
  const lib = useLibrary();
  const player = usePlayer();
  const downloading = useDownloads().active;
  const lv = levelInfo(player.xp);
  const preview = usePreviewState();
  const rootRef = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  useBeatPulse(rootRef, active);

  useEffect(() => {
    if (active) firstRef.current?.focus();
  }, [active]);

  const jukebox = getJukebox();
  useEffect(() => jukebox.setSource(() => lib.diffs), [jukebox, lib.diffs]);

  // Menu music: the jukebox starts by itself while nothing plays (a pause is left alone).
  const canPlayMusic = active && settings.menuMusic && lib.diffs.length > 0;
  useEffect(() => {
    if (!canPlayMusic || preview.state !== 'idle') return;
    const timer = window.setTimeout(() => jukebox.next(true), 600);
    return () => window.clearTimeout(timer);
  }, [canPlayMusic, preview.state]);

  const choose = (item: Item) => {
    if (item.id === 'exit') void getCurrentWindow().close();
    else onOpen(item.id);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Jukebox keys (keyboard and turntable alike).
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      if (e.key === 'ArrowLeft') jukebox.prev();
      else jukebox.next();
      return;
    }
    if (e.key === ' ' || e.key === NAV_EUPHORIA) {
      e.preventDefault();
      jukebox.toggle();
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

      <nav class="menu-slabs">
        {ITEMS.map((item, i) => (
          <button
            key={item.id}
            ref={i === 0 ? firstRef : undefined}
            class={`menu-slab ${item.id === 'exit' ? 'exit' : ''}`}
            style={{ '--i': i } as Record<string, number>}
            onClick={() => choose(item)}
          >
            <span class="slab-label">{item.label}</span>
            <span class="slab-hint">
              {item.id === 'download' && downloading > 0
                ? tr('menu.downloading', { count: downloading })
                : item.hint}
            </span>
          </button>
        ))}
      </nav>

      <Jukebox active={active} enabled={lib.diffs.length > 0} />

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
        <span class="muted">{rich('menu.dPadEnterGreenSongSpace')}</span>
        <button class="link small" onClick={() => onOpen('inspector')} tabIndex={-1}>
          HID Inspector (debug)
        </button>
      </footer>
    </div>
  );
}

/** Stops the menu music (entering a game). */
export const stopMenuMusic = () => getPreview().stop(0.2);
