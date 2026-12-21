/**
 * The headset (M24e): one session for the whole app, from the menu to the results. While it is
 * on, the app lives on a panel in front of the player (`HtmlPanel`) in the player's venue
 * (`VrRoom`), and a game takes the place of the page. Keyboard and turntable work as always.
 */
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useEffect, useState } from 'preact/hooks';
import { tr } from '../core/i18n';
import { pageZoom } from '../core/vr/panel';
import { DEFAULT_LOOK, type ShowLook } from '../scene/show';
import { canShowPages, HtmlPanel } from './panel/htmlPanel';
import { useLegacyWebXRLayer } from './probe';
import { VrRoom } from './room';

/** Frames shown before anything goes on: the first ones compile shaders and draw shadows. */
const WARM_UP = 3;

/** The page: everything, only what is not the game (its pause menu), nothing. */
export type PageView = 'page' | 'card' | 'hidden';

export class Headset {
  room: VrRoom | null = null;
  private panel: HtmlPanel | null = null;
  private starting = false;
  private session: XRSession | null = null;
  private look: ShowLook = DEFAULT_LOOK;
  private full = true;
  private zoom = 1;
  private readonly listeners = new Set<() => void>();

  /** This window can open a session (a headset may still be missing). */
  get possible(): boolean {
    return typeof navigator !== 'undefined' && 'xr' in navigator;
  }

  get active(): boolean {
    return this.room !== null;
  }

  /** The app can be seen in the headset now. */
  get pageReady(): boolean {
    return this.panel?.ready ?? false;
  }

  /** Called when it starts and when it is over. */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The player's cosmetics; `full` = all the effects. */
  setLook(look: ShowLook, full: boolean) {
    // As in a game: the booth takes the colours of the show.
    this.look = { ...look, accents: look.palette };
    this.full = full;
    this.room?.setLook(this.look, full);
  }

  /** Needs a click or a key (the browser asks for one). Resolves when the headset shows it. */
  async enter(): Promise<void> {
    if (this.room || this.starting) return;
    this.starting = true;
    try {
      // Three.js 0.187 uses a projection layer that freezes with these runtimes: see probe.ts.
      useLegacyWebXRLayer();
      const session = await openSession();
      let over = false;
      session.addEventListener('end', () => (over = true));
      let room: VrRoom | null = null;
      try {
        room = new VrRoom(this.look, this.full);
        await room.start(session);
        if (over) throw new Error(tr('vr.over'));
      } catch (e) {
        if (!over) await session.end().catch(() => {});
        room?.dispose();
        throw e;
      }
      this.room = room;
      this.session = session;
      // After Three.js, which puts the renderer back in order first.
      session.addEventListener('end', this.close);
      this.openPage(room);
      for (const fn of [...this.listeners]) fn();
      await room.shown(WARM_UP);
    } finally {
      this.starting = false;
    }
  }

  /** Back to the screen. */
  leave() {
    void this.session?.end().catch(() => {});
  }

  /** Something new was put in front of the player: resolves when it has been drawn. */
  async warmUp(): Promise<void> {
    await this.room?.shown(WARM_UP);
  }

  /** What the page shows, while a game is on. */
  setView(view: PageView) {
    if (!this.room) return;
    document.documentElement.dataset.vr = view;
    this.panel?.show(view !== 'hidden');
    // The rest of the app cannot be used from here.
    if (view === 'page' && !this.panel) this.leave();
  }

  private openPage(room: VrRoom) {
    const app = document.getElementById('app');
    if (app && canShowPages()) {
      this.panel = new HtmlPanel(app);
      room.front.add(this.panel.mesh);
      this.setZoom();
      window.addEventListener('resize', this.setZoom);
    }
    const html = document.documentElement;
    html.dataset.vr = 'page';
    // The turntable is likely to be what moves through the menus: the focus must be seen.
    html.classList.add('nav-active');
  }

  private readonly close = () => {
    const { room } = this;
    if (!room) return;
    this.room = null;
    this.session = null;
    window.removeEventListener('resize', this.setZoom);
    this.panel?.dispose();
    this.panel = null;
    delete document.documentElement.dataset.vr;
    if (this.zoom !== 1) this.applyZoom(1);
    for (const fn of [...this.listeners]) fn();
    room.dispose();
  };

  /** The window at the size that reads well on the panel, whatever it is on the monitor. */
  private readonly setZoom = () => {
    const zoom = pageZoom(window.innerWidth * this.zoom, window.innerHeight * this.zoom);
    if (Math.abs(zoom - this.zoom) > 0.02) this.applyZoom(zoom);
  };

  private applyZoom(zoom: number) {
    const old = this.zoom;
    this.zoom = zoom;
    Promise.resolve()
      .then(() => getCurrentWebview().setZoom(zoom))
      .catch((e: unknown) => {
        console.error('zoom not changed', e);
        this.zoom = old;
        window.removeEventListener('resize', this.setZoom);
      });
  }
}

async function openSession(): Promise<XRSession> {
  try {
    return (await navigator.xr!.requestSession('immersive-vr', {
      optionalFeatures: ['local-floor'],
    })) as unknown as XRSession;
  } catch (e) {
    const name = e instanceof DOMException ? e.name : '';
    if (name === 'SecurityError') throw new Error(tr('vr.needsClick'), { cause: e });
    if (name === 'NotSupportedError') throw new Error(tr('calibration.vrNoHeadset'), { cause: e });
    throw e;
  }
}

let headset: Headset | null = null;
export const getHeadset = (): Headset => (headset ??= new Headset());

/** True while the app is in the headset. */
export function useHeadset(): boolean {
  const [active, setActive] = useState(getHeadset().active);
  useEffect(() => getHeadset().subscribe(() => setActive(getHeadset().active)), []);
  return active;
}
