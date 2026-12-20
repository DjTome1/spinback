/**
 * Top of the screen in a game for two. On one PC: the song, its progress and who is ahead.
 * Over the network: how the other player is doing, next to this one's points. Both have a bar
 * that leans towards the player in the lead, with the gap in points.
 */
import { currentLocale, tr } from '../core/i18n';
import { leadShare } from '../core/game/duel';
import type { NetLive } from '../core/net/protocol';
import type { HudSkin } from '../core/progress/cosmetics';
import type { HudInfo } from './hud';

function el(tag: string, cls: string, parent: HTMLElement) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent.appendChild(e);
  return e;
}

const number = (n: number) => n.toLocaleString(currentLocale());

function makeRoot(host: HTMLElement, cls: string, skin: HudSkin) {
  const root = el('div', `ghud duel-bar ${cls}`, host);
  root.dataset.skin = skin;
  return { root, box: el('div', 'ghud-title', root) };
}

/** The bar that leans, with the gap under it. */
class Lead {
  private readonly bar: HTMLElement;
  private readonly gap: HTMLElement;

  constructor(
    private readonly root: HTMLElement,
    box: HTMLElement,
  ) {
    this.bar = el('div', 'duel-lead', box);
    el('i', '', this.bar);
    this.gap = el('em', '', this.bar);
  }

  update(a: number, b: number) {
    const gap = Math.abs(a - b);
    this.root.dataset.lead = gap === 0 ? 'none' : a > b ? '0' : '1';
    this.bar.style.setProperty('--at', `${leadShare(a, b) * 100}%`);
    this.gap.textContent = gap ? `+${number(gap)}` : '=';
  }
}

export class DuelBar {
  private readonly root: HTMLElement;
  private readonly lead: Lead;
  private readonly progress: HTMLElement;
  private last = '';

  constructor(host: HTMLElement, info?: HudInfo, skin: HudSkin = 'neon') {
    const { root, box } = makeRoot(host, '', skin);
    this.root = root;
    const text = el('div', 'ghud-title-text', box);
    el('b', '', text).textContent = info?.title ?? '';
    el('span', '', text).textContent = info ? `${info.artist} · [${info.version}]` : '';
    this.lead = new Lead(root, box);
    this.progress = el('i', '', el('div', 'ghud-progress', box));
  }

  update(scores: readonly number[], progress: number) {
    const [a = 0, b = 0] = scores;
    const prog = Math.round(Math.max(0, Math.min(1, progress)) * 500) / 5;
    const key = `${a}|${b}|${prog}`;
    if (key === this.last) return;
    this.last = key;
    this.lead.update(a, b);
    this.progress.style.width = `${prog}%`;
  }

  destroy() {
    this.root.remove();
  }
}

/** The other player of a network game, as last heard. */
export interface RivalNow {
  live: NetLive | null;
  state: 'playing' | 'finished' | 'gone';
}

export class RivalBar {
  private readonly root: HTMLElement;
  private readonly lead: Lead;
  private readonly mine: HTMLElement;
  private readonly theirs: HTMLElement;
  private readonly detail: HTMLElement;
  private rival: RivalNow = { live: null, state: 'playing' };
  private last = '';

  constructor(host: HTMLElement, name: string, skin: HudSkin = 'neon') {
    const { root, box } = makeRoot(host, 'rival-bar', skin);
    this.root = root;
    const row = el('div', 'rival-row', box);
    const side = (i: 0 | 1, label: string) => {
      const s = el('div', `rival-side rival-side-${i}`, row);
      el('span', '', s).textContent = label;
      return el('b', '', s);
    };
    this.mine = side(0, tr('net.you'));
    this.theirs = side(1, name);
    this.lead = new Lead(root, box);
    this.detail = el('div', 'rival-detail', box);
  }

  setRival(rival: RivalNow) {
    this.rival = rival;
  }

  update(score: number) {
    const { live, state } = this.rival;
    const key = `${score}|${live?.score}|${live?.combo}|${live?.accuracy}|${state}`;
    if (key === this.last) return;
    this.last = key;
    const theirs = live?.score ?? 0;
    this.root.dataset.rival = state;
    this.lead.update(score, theirs);
    this.mine.textContent = number(score);
    this.theirs.textContent = number(theirs);
    this.detail.textContent =
      state === 'gone'
        ? tr('net.hasLeft')
        : state === 'finished'
          ? tr('net.hasFinished')
          : live
            ? tr('net.liveDetail', {
                combo: live.combo,
                accuracy: (live.accuracy * 100).toFixed(2),
                multiplier: live.multiplier,
              })
            : '';
  }

  destroy() {
    this.root.remove();
  }
}
