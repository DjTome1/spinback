/**
 * Top of the screen in a game for two: the song, its progress and who is ahead — a bar that
 * leans towards the player in the lead, with the gap in points.
 */
import { currentLocale } from '../core/i18n';
import { leadShare } from '../core/game/duel';
import type { HudSkin } from '../core/progress/cosmetics';
import type { HudInfo } from './hud';

function el(tag: string, cls: string, parent: HTMLElement) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent.appendChild(e);
  return e;
}

export class DuelBar {
  private readonly root: HTMLDivElement;
  private readonly lead: HTMLElement;
  private readonly gap: HTMLElement;
  private readonly progress: HTMLElement;
  private last = '';

  constructor(host: HTMLElement, info?: HudInfo, skin: HudSkin = 'neon') {
    const root = document.createElement('div');
    root.className = 'ghud duel-bar';
    root.dataset.skin = skin;
    this.root = root;
    const box = el('div', 'ghud-title', root);
    const text = el('div', 'ghud-title-text', box);
    el('b', '', text).textContent = info?.title ?? '';
    el('span', '', text).textContent = info ? `${info.artist} · [${info.version}]` : '';
    this.lead = el('div', 'duel-lead', box);
    el('i', '', this.lead);
    this.gap = el('em', '', this.lead);
    this.progress = el('i', '', el('div', 'ghud-progress', box));
    host.appendChild(root);
  }

  update(scores: readonly number[], progress: number) {
    const [a = 0, b = 0] = scores;
    const prog = Math.round(Math.max(0, Math.min(1, progress)) * 500) / 5;
    const key = `${a}|${b}|${prog}`;
    if (key === this.last) return;
    this.last = key;
    const gap = Math.abs(a - b);
    this.root.dataset.lead = gap === 0 ? 'none' : a > b ? '0' : '1';
    this.lead.style.setProperty('--at', `${leadShare(a, b) * 100}%`);
    this.gap.textContent = gap ? `+${gap.toLocaleString(currentLocale())}` : '=';
    this.progress.style.width = `${prog}%`;
  }

  destroy() {
    this.root.remove();
  }
}
