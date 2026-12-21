/**
 * In-game HUD (M10): a plain-DOM layer over the 3D highway, so texts stay sharp and the
 * layout follows the HUD options (side, size, visible items) through CSS. Score and accuracy
 * sit in a corner; the multiplier (with its meter) and the combo stand beside the track at
 * the hit line, the euphoria tube and the judgement on the other side. Updated every
 * frame, but an element is written only when its value changes; pop-ups use the Web
 * Animations API (no layout reads).
 */
import { currentLocale, tr } from '../core/i18n';
import type { FaderPos } from '../core/chart/types';
import type { HudSkin } from '../core/progress/cosmetics';
import { EUPHORIA_RULES } from '../core/game/euphoria';
import { multiplierProgress } from '../core/game/highwayMath';
import type { HudSettings } from '../core/game/hudSettings';
import type { Grade } from '../core/game/judge';

export interface HudInfo {
  title: string;
  artist: string;
  version: string;
  /** Profile label, plus tags such as "modificato". */
  tags: string[];
  /** Name of the player, in a game for two. */
  player?: string;
}

export interface HudFrame {
  score: number;
  combo: number;
  multiplier: number;
  accuracy: number;
  /** 0..1 */
  progress: number;
  /** Euphoria: charged meter 0..1, level shown (it drains while running); null = no euphoria
   * in this chart. */
  euphoria: { meter: number; level: number; running: boolean } | null;
  fps: number;
  speed: number;
  /** Said by the interface in the headset; on screen there is the pause menu. */
  paused?: boolean;
}

/** What a game tells its interface: the one on screen and the one in the headset. */
export interface HudView {
  update(f: HudFrame): void;
  judgement(grade: Grade | 'break', offset?: number): void;
  hint(text: string): void;
  needEuphoria(text: string): void;
  setFaderCall(to: FaderPos | null): void;
  notice(text: string): void;
  banner(text: string, kind: BannerKind): void;
  destroy(): void;
}

export type BannerKind = 'combo' | 'euphoria' | 'scratch' | 'phrase' | 'ready';

export const GRADE_TEXT: Record<Grade | 'break', string> = {
  perfect: 'PERFECT',
  great: 'GREAT',
  good: 'GOOD',
  miss: 'MISS',
  break: tr('play.holdLost'),
};

/** "early 12 ms", for what is not perfect. */
export function offsetText(grade: Grade | 'break', offset?: number): string {
  if (offset === undefined || grade === 'perfect') return '';
  return `${offset < 0 ? tr('play.early') : tr('play.late')} ${Math.abs(Math.round(offset))} ms`;
}

export function faderCallText(to: FaderPos): string {
  if (to === 'L') return `◀ ${tr('play.faderBackLeft')}`;
  if (to === 'R') return `${tr('play.faderBackRight')} ▶`;
  return `▶ ${tr('play.faderBackCentre')} ◀`;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement) {
  const e = document.createElement(tag);
  e.className = cls;
  parent?.appendChild(e);
  return e;
}

export class GameHud implements HudView {
  readonly root: HTMLDivElement;
  private readonly score: HTMLElement;
  private readonly multValue: HTMLElement;
  private readonly multDots: HTMLElement[] = [];
  private readonly mult: HTMLElement;
  private readonly acc: HTMLElement;
  private readonly progress: HTMLElement;
  private readonly combo: HTMLElement;
  private readonly comboValue: HTMLElement;
  private readonly judge: HTMLElement;
  private readonly offset: HTMLElement;
  private readonly bannerEl: HTMLElement;
  /** Where to bring the fader when euphoria gives it back. */
  private readonly callEl: HTMLElement;
  /** Why the euphoria button did nothing. */
  private readonly needEl: HTMLElement;
  private readonly euphoria: HTMLElement;
  private readonly euphoriaFill: HTMLElement;
  private readonly euphoriaLabel: HTMLElement;
  private readonly fps: HTMLElement;
  private readonly hints: HTMLElement;
  private readonly noticeEl: HTMLElement;
  private shownScore = 0;
  private last: Record<string, string | number | boolean> = {};
  private lastPerf = performance.now();

  constructor(
    host: HTMLElement,
    private readonly opts: HudSettings,
    info: HudInfo,
    skin: HudSkin = 'neon',
  ) {
    const show = opts.show;
    const root = el('div', `ghud side-${opts.side}`);
    // The player's interface style: only CSS changes (`hud-skins.css`).
    root.dataset.skin = skin;
    root.style.setProperty('--hud-scale', String(opts.scale));
    this.root = root;

    const title = el('div', 'ghud-title', root);
    title.hidden = !show.title && !show.progress;
    const t = el('div', 'ghud-title-text', title);
    t.hidden = !show.title;
    el('b', '', t).textContent = info.title;
    el('span', '', t).textContent = `${info.artist} · [${info.version}]`;
    const tags = el('span', 'ghud-tags', t);
    for (const tag of info.tags) el('i', '', tags).textContent = tag;
    const bar = el('div', 'ghud-progress', title);
    bar.hidden = !show.progress;
    this.progress = el('i', '', bar);

    const panel = el('div', 'ghud-panel', root);
    if (info.player) el('b', 'ghud-player', panel).textContent = info.player;
    this.score = el('div', 'ghud-score', panel);
    this.score.hidden = !show.score;
    this.score.textContent = '0';
    this.acc = el('div', 'ghud-acc', panel);
    this.acc.hidden = !show.accuracy;

    this.euphoria = el('div', 'ghud-euphoria', root);
    this.euphoria.hidden = true;
    const tube = el('div', 'ghud-eu-tube', this.euphoria);
    this.euphoriaFill = el('i', '', tube);
    for (let i = 1; i < 4; i++) el('s', '', tube).style.bottom = `${i * 25}%`;
    // From here up the button works.
    el('em', 'ghud-eu-need', tube).style.bottom = `${EUPHORIA_RULES.minMeter * 100}%`;
    this.euphoriaLabel = el('span', 'ghud-eu-label', this.euphoria);
    this.euphoriaLabel.textContent = 'EUPHORIA';

    // Multiplier meter and combo, beside the track at the hit line.
    const meter = el('div', 'ghud-meter', root);
    meter.hidden = !show.multiplier && !show.combo;
    this.mult = el('div', 'ghud-mult', meter);
    this.mult.hidden = !show.multiplier;
    const dots = el('span', 'ghud-dots', this.mult);
    for (let i = 0; i < 10; i++) this.multDots.push(el('i', '', dots));
    this.multValue = el('b', '', this.mult);
    this.combo = el('div', 'ghud-combo', meter);
    this.combo.hidden = !show.combo;
    this.comboValue = el('b', '', this.combo);
    el('small', '', this.combo).textContent = 'combo';

    const center = el('div', 'ghud-center', root);
    this.judge = el('div', 'ghud-judge', center);
    this.offset = el('div', 'ghud-offset', center);
    this.bannerEl = el('div', 'ghud-banner', root);
    this.callEl = el('div', 'ghud-call', root);
    this.needEl = el('div', 'ghud-call need', root);

    this.fps = el('div', 'ghud-fps', root);
    this.fps.hidden = !show.fps;
    this.hints = el('div', 'ghud-hints', root);
    this.hints.hidden = !show.hints;
    this.noticeEl = el('div', 'ghud-notice', root);

    // Song card at the start.
    const intro = el('div', 'ghud-intro', root);
    el('small', '', intro).textContent = info.artist;
    el('b', '', intro).textContent = info.title;
    el('span', '', intro).textContent = [info.version, ...info.tags].join(' · ');
    intro.animate(
      [
        { opacity: 0, transform: 'translate(-50%, -40%) scale(0.96)' },
        { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.12 },
        { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.8 },
        { opacity: 0, transform: 'translate(-50%, -60%) scale(1.02)' },
      ],
      { duration: 3200, easing: 'ease-out', fill: 'forwards' },
    );

    host.appendChild(root);
  }

  private set(key: string, value: string | number | boolean, apply: () => void) {
    if (this.last[key] === value) return;
    this.last[key] = value;
    apply();
  }

  /** Places the HUD around the track (see `Highway.anchor`). */
  setAnchor(a: { left: number; right: number; y: number; top: number }) {
    const key = `${Math.round(a.left)}|${Math.round(a.right)}|${Math.round(a.y)}|${Math.round(a.top)}`;
    this.set('anchor', key, () => {
      const st = this.root.style;
      st.setProperty('--hw-left', `${a.left}px`);
      st.setProperty('--hw-right', `${a.right}px`);
      st.setProperty('--hw-y', `${a.y}px`);
      st.setProperty('--hw-top', `${a.top}px`);
    });
  }

  update(f: HudFrame) {
    const perf = performance.now();
    const dt = Math.min(0.1, (perf - this.lastPerf) / 1000);
    this.lastPerf = perf;
    // The score rolls up to its value.
    this.shownScore += (f.score - this.shownScore) * Math.min(1, dt * 14);
    if (Math.abs(f.score - this.shownScore) < 1) this.shownScore = f.score;
    const shown = Math.round(this.shownScore);
    this.set(
      'score',
      shown,
      () => (this.score.textContent = shown.toLocaleString(currentLocale())),
    );

    const { step, fill } = multiplierProgress(f.combo);
    const lit = Math.round(fill * 10);
    this.set('mult', f.multiplier, () => {
      this.multValue.textContent = `×${f.multiplier}`;
      this.mult.dataset.step = String(Math.min(4, step));
      this.mult.classList.toggle('euphoria', f.multiplier > 4);
    });
    this.set('dots', lit, () => this.multDots.forEach((d, i) => d.classList.toggle('on', i < lit)));
    const acc = (f.accuracy * 100).toFixed(2);
    this.set('acc', acc, () => (this.acc.textContent = `${acc}%`));
    const prog = Math.round(Math.max(0, Math.min(1, f.progress)) * 1000);
    this.set('prog', prog, () => (this.progress.style.width = `${prog / 10}%`));

    this.set('combo', f.combo, () => {
      this.comboValue.textContent = String(f.combo);
      this.combo.classList.toggle('shown', f.combo >= 5);
      if (f.combo >= 5 && this.opts.effects !== 'off')
        this.comboValue.animate([{ transform: 'scale(1.18)' }, { transform: 'scale(1)' }], {
          duration: 140,
          easing: 'ease-out',
        });
    });

    const eu = f.euphoria;
    this.set('euOn', !!eu, () => (this.euphoria.hidden = !eu));
    if (eu) {
      const { running } = eu;
      const lvl = Math.round(eu.level * 200);
      this.set('euLvl', lvl, () => (this.euphoriaFill.style.height = `${lvl / 2}%`));
      const mode = running
        ? 'running'
        : eu.meter >= EUPHORIA_RULES.minMeter - 1e-9
          ? 'ready'
          : 'charging';
      this.set('euMode', mode, () => {
        this.euphoria.dataset.mode = mode;
        this.euphoriaLabel.textContent =
          mode === 'ready'
            ? tr('play.euphoriaReady')
            : mode === 'running'
              ? 'EUPHORIA ×2'
              : 'EUPHORIA';
      });
    }
    this.set('fps', f.fps, () => (this.fps.textContent = `${f.fps} fps`));
    this.set('speed', f.speed, () => {
      this.hints.textContent = tr('play.escPauseScratchCrossfaderSpace', { speed: f.speed });
    });
  }

  judgement(grade: Grade | 'break', offset?: number) {
    this.judge.textContent = GRADE_TEXT[grade];
    this.judge.dataset.grade = grade;
    this.offset.classList.remove('hint');
    this.offset.textContent = this.opts.show.offsetMs ? offsetText(grade, offset) : '';
    this.pop();
  }

  /** A short explanation instead of a grade (e.g. why a scratch did not count). */
  hint(text: string) {
    this.judge.textContent = '';
    this.offset.textContent = text;
    this.offset.classList.add('hint');
    this.pop();
  }

  /** Euphoria button without enough meter: a message that stays long enough to be read (the
   * next judgement does not replace it), and the tube shows how far it has to fill. */
  needEuphoria(text: string) {
    this.needEl.textContent = text;
    this.needEl.animate(
      [{ opacity: 0 }, { opacity: 1, offset: 0.05 }, { opacity: 1, offset: 0.88 }, { opacity: 0 }],
      { duration: 2800, fill: 'forwards' },
    );
    this.euphoria.animate(
      [0, -5, 5, -4, 3, 0].map((x) => ({ transform: `translateX(${x}px)` })),
      { duration: 320 },
    );
  }

  /** Euphoria is over: where the player has to bring the crossfader (null = nothing). */
  setFaderCall(to: FaderPos | null) {
    this.set('faderCall', to ?? '', () => {
      this.callEl.classList.toggle('shown', to !== null);
      if (to !== null) this.callEl.textContent = faderCallText(to);
    });
  }

  /** A setting changed while playing (volume, speed). */
  notice(text: string) {
    this.noticeEl.textContent = text;
    this.noticeEl.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], {
      duration: 1400,
      fill: 'forwards',
    });
  }

  private pop() {
    const big = this.opts.effects === 'off' ? 1 : 1.25;
    for (const e of [this.judge, this.offset])
      e.animate(
        [
          { opacity: 1, transform: `scale(${big})` },
          { opacity: 1, transform: 'scale(1)', offset: 0.25 },
          { opacity: 0, transform: 'scale(1)' },
        ],
        { duration: 600, easing: 'ease-out', fill: 'forwards' },
      );
  }

  banner(text: string, kind: BannerKind) {
    if (!this.opts.banners) return;
    this.bannerEl.textContent = text;
    this.bannerEl.dataset.kind = kind;
    this.bannerEl.animate(
      [
        { opacity: 0, transform: 'translateX(-50%) scale(0.7)', letterSpacing: '0.05em' },
        { opacity: 1, transform: 'translateX(-50%) scale(1.05)', offset: 0.15 },
        {
          opacity: 1,
          transform: 'translateX(-50%) scale(1)',
          offset: 0.75,
          letterSpacing: '0.2em',
        },
        { opacity: 0, transform: 'translateX(-50%) scale(1)', letterSpacing: '0.25em' },
      ],
      { duration: 1500, easing: 'ease-out', fill: 'forwards' },
    );
  }

  destroy() {
    this.root.remove();
  }
}

/** The interface on screen and, while it is on, the one in the headset: both get every call. */
export class HudGroup implements HudView {
  private extra: HudView | null = null;
  constructor(private readonly screen: GameHud) {}

  setExtra(view: HudView | null) {
    this.extra = view;
  }
  setAnchor(a: Parameters<GameHud['setAnchor']>[0]) {
    this.screen.setAnchor(a);
  }
  update(f: HudFrame) {
    this.screen.update(f);
    this.extra?.update(f);
  }
  judgement(grade: Grade | 'break', offset?: number) {
    this.screen.judgement(grade, offset);
    this.extra?.judgement(grade, offset);
  }
  hint(text: string) {
    this.screen.hint(text);
    this.extra?.hint(text);
  }
  needEuphoria(text: string) {
    this.screen.needEuphoria(text);
    this.extra?.needEuphoria(text);
  }
  setFaderCall(to: FaderPos | null) {
    this.screen.setFaderCall(to);
    this.extra?.setFaderCall(to);
  }
  notice(text: string) {
    this.screen.notice(text);
    this.extra?.notice(text);
  }
  banner(text: string, kind: BannerKind) {
    this.screen.banner(text, kind);
    this.extra?.banner(text, kind);
  }
  destroy() {
    this.screen.destroy();
    this.extra?.destroy();
    this.extra = null;
  }
}
