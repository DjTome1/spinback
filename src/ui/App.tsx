import { tr, type MessageKey } from '../core/i18n';
import { rich } from './rich';
import { useEffect, useRef, useState } from 'preact/hooks';
import { getPreview } from '../audio/preview';
import { getController } from '../input/controller';
import { inTauri } from '../input/hidBridge';
import type { CameraPreset } from '../scene/boothScene';
import { CalibrationScreen } from './calibration/CalibrationScreen';
import { CreateScreen } from './create/CreateScreen';
import { DuelScreen, type DuelRequest, type DuelSong } from './duel/DuelScreen';
import type { NetPlay } from './duel/NetGame';
import { EditorScreen } from './editor/EditorScreen';
import { DownloadScreen } from './mirror/DownloadScreen';
import { GameScreen } from './game/GameScreen';
import type { LoadedGame, PlayRequest } from './game/loadGame';
import { InspectorScreen } from './inspector/InspectorScreen';
import type { CustomizeView } from './progress/customizeFocus';
import { ProgressScreen } from './progress/ProgressScreen';
import { TrackPreview } from './progress/TrackPreview';
import { UnlockToasts } from './progress/UnlockToasts';
import { useCosmeticTheme } from './progress/useCosmeticTheme';
import { getDownloads } from '../mirror/downloads';
import { getRoom } from '../net';
import type { NetGame } from '../net/room';
import { toggleSong } from '../core/setlist/setlist';
import { updateSetlist, useSetlists } from '../progress/setlistStore';
import { checkAchievements, setTutorialLessons, startPlayer } from '../progress/playerStore';
import { refreshMods } from '../mods/modsStore';
import { ModPanelHost } from './mods/ModPanel';
import { ModsScreen } from './mods/ModsScreen';
import { MainMenu, type MenuTarget } from './menu/MainMenu';
import { QuickPlay } from './menu/QuickPlay';
import { setHeadsetNav, startMenuNav } from './menuNav';
import { NavHints, type Hints } from './nav/NavHints';
import { NavOverlay } from './nav/NavOverlay';
import { SceneLayer } from './scene/SceneLayer';
import { libraryState, refreshCharts, rescanLibrary, startLibrary } from './select/libraryStore';
import { SelectScreen, type Picking } from './select/SelectScreen';
import { SetlistGame, type SetlistRequest } from './setlist/SetlistGame';
import { SetlistScreen } from './setlist/SetlistScreen';
import { SettingsScreen, type SettingsTab } from './settings/SettingsScreen';
import { TutorialPrompt } from './tutorial/TutorialPrompt';
import { TutorialScreen } from './tutorial/TutorialScreen';
import { useController } from './useController';
import { useGameSettings } from './useGameSettings';
import { getHeadset, useHeadset } from '../vr/headset';

type Screen =
  | 'menu'
  | 'select'
  | 'setlist'
  | 'duel'
  | 'create'
  | 'download'
  | 'calibration'
  | 'settings'
  | 'inspector'
  | 'mods'
  | 'game'
  | 'editor'
  | 'tutorial'
  | 'progress';

const PRESET: Record<Screen, CameraPreset> = {
  menu: 'menu',
  select: 'select',
  setlist: 'select',
  duel: 'select',
  create: 'calibration',
  download: 'settings',
  calibration: 'calibration',
  settings: 'settings',
  inspector: 'settings',
  mods: 'settings',
  game: 'menu',
  editor: 'menu',
  tutorial: 'calibration',
  progress: 'select',
};

const FRAME_TITLE: Partial<Record<Screen, MessageKey>> = {
  setlist: 'app.titleSetlist',
  duel: 'app.titleDuel',
  create: 'app.titleCreate',
  download: 'app.titleDownload',
  calibration: 'app.titleCalibration',
  settings: 'app.titleSettings',
  inspector: 'app.titleInspector',
  mods: 'app.titleMods',
  progress: 'app.titleCareer',
};

/** The turntable on the framed screens; blue changes tab where there are tabs. */
const frameHints = (screen: Screen): Hints => ({
  cross: tr('nav.move'),
  green: tr('nav.choose'),
  red: tr('nav.back'),
  ...(screen === 'create'
    ? {}
    : { blue: screen === 'setlist' ? tr('setlist.nextSetlist') : tr('nav.nextTab') }),
  ...(screen === 'download' ? { euphoria: tr('nav.preview') } : {}),
  platter: tr('nav.scroll'),
  select: tr('nav.mainMenu'),
});

export function App() {
  const [screen, setScreen] = useState<Screen>('menu');
  const [quick, setQuick] = useState(false);
  const [playing, setPlaying] = useState<PlayRequest | null>(null);
  /** Where a finished game, or the editor, goes back to. */
  const [returnTo, setReturnTo] = useState<Screen>('select');
  /** Editor test from the cursor: the game runs on the editor's chart, then goes back. */
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [testing, setTesting] = useState<LoadedGame | null>(null);
  const [editing, setEditing] = useState<PlayRequest | null>(null);
  const [settings, updateSettings, settingsLoaded] = useGameSettings();
  /** A tutorial exercise or demonstration is on screen. */
  const [tutorialPlaying, setTutorialPlaying] = useState(false);
  /** Customization open: what is shown beside its panel. */
  const [view, setView] = useState<CustomizeView | null>(null);
  /** The song the selection must show (from the downloads or the jukebox). */
  const [focusSong, setFocusSong] = useState<{ songId: string } | null>(null);
  /** Game for two: the song of the lobby, the game itself. */
  const [duelSong, setDuelSong] = useState<DuelSong | null>(null);
  /** What the selection is choosing for: a game for two, or this setlist. */
  const [pickFor, setPickFor] = useState<'duel' | { setlist: string } | null>(null);
  const setlists = useSetlists();
  const [setlist, setSetlist] = useState<SetlistRequest | null>(null);
  const [duel, setDuel] = useState<DuelRequest | null>(null);
  /** The game over the network, with the number of the screen it is on. */
  const [net, setNet] = useState<(NetPlay & { request: PlayRequest; screen: number }) | null>(null);
  const controller = useController();
  const screenRef = useRef(screen);
  screenRef.current = screen;

  useEffect(() => {
    if (!inTauri()) return;
    getController().start();
    void refreshMods();
    startLibrary();
    getDownloads().start(rescanLibrary);
    startPlayer();
    // Select on the turntable: back to the main menu from any menu screen.
    return startMenuNav(() => {
      if (screenRef.current !== 'game' && screenRef.current !== 'editor') {
        setQuick(false);
        setPickFor(null);
        setScreen('menu');
      }
    });
  }, []);

  // A game of the network room opens on both PCs when the host starts it.
  useEffect(() => {
    let shown: NetGame | null = null;
    let screens = 0;
    const room = getRoom();
    return room.subscribe(() => {
      const g = room.game;
      if (!g || g === shown || g.rival.gone) return;
      shown = g;
      const { id } = g.song;
      const songId = libraryState().diffs.find((d) => d.id === id)?.songId;
      if (songId === undefined) return room.leaveGame(g.n);
      setTesting(null);
      setDuel(null);
      setSetlist(null);
      setNet({
        n: g.n,
        rules: g.rules,
        rival: g.rival.name,
        request: { id, songId, profile: g.mine.profile, original: true },
        screen: ++screens,
      });
      setScreen('game');
    });
  }, []);
  // The main menu is out of the room.
  useEffect(() => {
    if (screen === 'menu') getRoom().close();
  }, [screen]);

  useEffect(() => getPreview().setVolume(settings.previewVolume), [settings.previewVolume]);
  // Lessons completed feed the tutorial achievement.
  useEffect(() => {
    setTutorialLessons(settings.tutorialLessons);
    if (settingsLoaded && inTauri()) void checkAchievements();
  }, [settingsLoaded, settings.tutorialLessons.length]);
  const look = useCosmeticTheme();
  const vr = useHeadset();
  const [vrError, setVrError] = useState<string | null>(null);
  useEffect(() => setHeadsetNav(vr), [vr]);
  useEffect(
    () => getHeadset().setLook(look.scene, settings.hud.effects === 'full'),
    [look.scene, settings.hud.effects],
  );
  // The metronomes of calibration and map creation, and the tutorial, need silence.
  useEffect(() => {
    if (screen === 'calibration' || screen === 'tutorial' || screen === 'create')
      getPreview().stop(0.3);
  }, [screen]);

  const fullScreen =
    screen === 'game' || screen === 'editor' || (screen === 'tutorial' && tutorialPlaying);
  // New downloads join the library when the game is over.
  useEffect(() => getDownloads().hold(fullScreen), [fullScreen]);

  if (!inTauri())
    return (
      <div class="app">
        <p class="notice">{rich('app.thisPageHasToBeOpened')}</p>
      </div>
    );

  const list = typeof pickFor === 'object' && setlists.find((l) => l.id === pickFor?.setlist);
  const picking: Picking | null = list
    ? { for: 'setlist', list }
    : pickFor === 'duel'
      ? { for: 'duel' }
      : null;
  const pick = (req: PlayRequest) => {
    if (!list) {
      setDuelSong({ id: req.id, songId: req.songId });
      setScreen('duel');
      return;
    }
    const d = libraryState().diffs.find((x) => x.id === req.id);
    const { id, songId, profile } = req;
    if (!d || profile === 'auto') return;
    const title = d.titleUnicode || d.title;
    const artist = d.artistUnicode || d.artist;
    void updateSetlist(list.id, (l) => toggleSong(l, { id, songId, profile, title, artist }));
  };
  const play = (req: PlayRequest, from: Screen) => {
    setTesting(null);
    setDuel(null);
    setNet(null);
    setSetlist(null);
    setQuick(false);
    setReturnTo(from);
    setPlaying(req);
    setScreen('game');
  };
  const edit = (req: PlayRequest, from: Screen) => {
    getPreview().stop(0.2);
    setReturnTo(from);
    setEditing(req);
    setScreen('editor');
  };
  const openFromMenu = (target: MenuTarget) => {
    setPickFor(null);
    setSettingsTab(null);
    setVrError(null);
    if (target === 'vr') {
      if (vr) getHeadset().leave();
      else
        getHeadset()
          .enter()
          .catch((e: unknown) => setVrError(e instanceof Error ? e.message : String(e)));
    } else if (target === 'quick') setQuick(true);
    else setScreen(target);
  };
  const openSong = (songId: string) => {
    setPickFor(null);
    setFocusSong({ songId });
    setScreen('select');
  };
  // First start: the tutorial is offered once (settings must be read first).
  const offerTutorial =
    settingsLoaded &&
    screen === 'menu' &&
    !quick &&
    !settings.tutorialPrompted &&
    !settings.tutorialDone;
  const back = () => setScreen('menu');
  const frame = FRAME_TITLE[screen];

  return (
    <div
      class={`app ${fullScreen ? 'in-game' : 'in-menu'} ${controller.status === 'connected' ? 'turntable' : ''}`}
      data-transition={look.transition}
    >
      <SceneLayer
        active={!fullScreen && view !== 'track' && (!vr || view !== null)}
        preset={view && view !== 'track' ? view : quick ? 'quick' : PRESET[screen]}
        quality={settings.sceneQuality}
        look={look.scene}
      />
      <main>
        {screen === 'menu' && (
          <div class="screen-slot enter" key="menu">
            <MainMenu
              onOpen={openFromMenu}
              onOpenSong={openSong}
              settings={settings}
              controllerStatus={controller.status}
              vr={vr}
              vrError={vrError}
              active={!quick && !offerTutorial}
            />
          </div>
        )}
        {offerTutorial && (
          <TutorialPrompt
            onStart={() => {
              updateSettings({ tutorialPrompted: true });
              setScreen('tutorial');
            }}
            onLater={() => updateSettings({ tutorialPrompted: true })}
          />
        )}
        {screen === 'tutorial' && (
          <div class="screen-slot enter" key="tutorial">
            <TutorialScreen
              settings={settings}
              onSettings={updateSettings}
              onExit={back}
              onPlayingChange={setTutorialPlaying}
            />
          </div>
        )}
        {/* The selection stays mounted (hidden) to keep search, filters and position. */}
        <div
          class={`screen-slot ${screen === 'select' ? 'enter' : ''}`}
          hidden={screen !== 'select'}
        >
          <SelectScreen
            settings={settings}
            onSettings={updateSettings}
            onPlay={(req) => (picking ? pick(req) : play(req, 'select'))}
            picking={picking}
            onEdit={(req) => edit(req, 'select')}
            onBack={picking ? () => setScreen(picking.for) : back}
            onOpenSettings={() => {
              setSettingsTab('general');
              setScreen('settings');
            }}
            onOpenDownloads={() => setScreen('download')}
            focusSong={focusSong}
            active={screen === 'select'}
          />
        </div>
        {frame && (
          <div
            class="screen-slot enter"
            key={screen}
            data-nav-root
            data-nav-platter=""
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.defaultPrevented && screen !== 'inspector') back();
            }}
          >
            <div class={`frame-screen screen-glass ${view ? 'frame-side' : ''}`}>
              <header class="frame-head">
                <button class="back" onClick={back} title={tr('app.backToTheMenuEscRed')}>
                  {tr('app.menu')}
                </button>
                <h1 class="screen-title">{rich(frame)}</h1>
              </header>
              <div class="frame-body">
                {screen === 'duel' && (
                  <DuelScreen
                    settings={settings}
                    onSettings={updateSettings}
                    song={duelSong}
                    onSong={setDuelSong}
                    onPickSong={() => {
                      setPickFor('duel');
                      setScreen('select');
                    }}
                    onPlay={(req) => {
                      setTesting(null);
                      setNet(null);
                      setSetlist(null);
                      setDuel(req);
                      setScreen('game');
                    }}
                  />
                )}
                {screen === 'setlist' && (
                  <SetlistScreen
                    onAddSongs={(id) => {
                      setPickFor({ setlist: id });
                      setScreen('select');
                    }}
                    onPlay={(req) => {
                      setTesting(null);
                      setDuel(null);
                      setNet(null);
                      setSetlist(req);
                      setScreen('game');
                    }}
                  />
                )}
                {screen === 'create' && <CreateScreen onEdit={(req) => edit(req, 'create')} />}
                {screen === 'download' && (
                  <DownloadScreen
                    settings={settings}
                    onSettings={updateSettings}
                    onOpenSong={openSong}
                  />
                )}
                {screen === 'calibration' && (
                  <CalibrationScreen
                    settings={settings}
                    onSettings={updateSettings}
                    onOpenInspector={() => setScreen('inspector')}
                  />
                )}
                {screen === 'settings' && (
                  <SettingsScreen
                    settings={settings}
                    onSettings={updateSettings}
                    onFoldersChanged={() => void rescanLibrary()}
                    onOpenCalibration={() => setScreen('calibration')}
                    initialTab={settingsTab}
                  />
                )}
                {screen === 'inspector' && <InspectorScreen onExit={back} />}
                {screen === 'mods' && <ModsScreen />}
                {screen === 'progress' && <ProgressScreen onView={setView} />}
              </div>
              {screen !== 'inspector' && <NavHints hints={frameHints(screen)} />}
            </div>
            {view === 'track' && <TrackPreview hud={settings.hud} />}
          </div>
        )}
        {quick && screen === 'menu' && (
          <QuickPlay
            settings={settings}
            onSettings={updateSettings}
            onPlay={(req) => play(req, 'menu')}
            onClose={() => setQuick(false)}
          />
        )}
        {/* The editor stays mounted during a test from the cursor (undo history, view). */}
        {editing && (
          <EditorScreen
            key={`${editing.id}:${editing.profile}`}
            request={editing}
            active={screen === 'editor'}
            settings={settings}
            onTest={(game) => {
              setTesting(game);
              setScreen('game');
            }}
            onExit={() => {
              setEditing(null);
              setScreen(returnTo);
              // Tags, notes per profile and, for the maps made here, length and tempo.
              void refreshCharts().then(() => rescanLibrary());
            }}
          />
        )}
        {screen === 'game' && testing && (
          <GameScreen
            preloaded={testing}
            settings={settings}
            onSettings={updateSettings}
            onExit={() => {
              setTesting(null);
              setScreen('editor');
            }}
          />
        )}
        {screen === 'game' && !testing && duel && (
          <GameScreen
            duel={duel}
            settings={settings}
            onSettings={updateSettings}
            onExit={() => setScreen('duel')}
          />
        )}
        {screen === 'game' && !testing && !duel && net && (
          <GameScreen
            key={`net${net.screen}`}
            request={net.request}
            net={net}
            settings={settings}
            onSettings={updateSettings}
            onExit={() => {
              getRoom().leaveGame(net.n);
              setNet(null);
              setScreen('duel');
            }}
          />
        )}
        {screen === 'game' && !testing && !duel && !net && setlist && (
          <SetlistGame
            setlist={setlist}
            settings={settings}
            onSettings={updateSettings}
            onExit={() => {
              setSetlist(null);
              setScreen('setlist');
            }}
          />
        )}
        {screen === 'game' && !testing && !duel && !net && !setlist && playing && (
          <GameScreen
            request={playing}
            settings={settings}
            onSettings={updateSettings}
            onExit={() => setScreen(returnTo)}
          />
        )}
      </main>
      {!fullScreen && <UnlockToasts />}
      <NavOverlay />
      <ModPanelHost />
    </div>
  );
}
