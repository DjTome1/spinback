/**
 * A new level (after a finished play, before its results): the number in large, what it
 * unlocked, each with a button to use it at once, and the next reward to aim for.
 */
import { currentLocale, tr } from '../../core/i18n';
import { useEffect, useRef, useState } from 'preact/hooks';
import { getAudioEngine } from '../../audio/engine';
import {
  COSMETIC_KINDS,
  equippedOf,
  nextLevelReward,
  type Cosmetic,
} from '../../core/progress/cosmetics';
import { updatePlayer, usePlayer, type PlayOutcome } from '../../progress/playerStore';
import { useAutoFocus } from '../menuNav';
import { CosmeticPreview, unlockText } from '../progress/CosmeticPreview';

/** Keys pressed on the last notes of the song must not skip the screen. */
const IGNORE_KEYS_MS = 900;

const kindLabel = (c: Cosmetic) => COSMETIC_KINDS.find((k) => k.kind === c.kind)!.label;
const points = (n: number) => n.toLocaleString(currentLocale());

interface Props {
  outcome: PlayOutcome;
  /** Plays the fanfare. */
  sound: boolean;
  onContinue: () => void;
}

export function LevelUpScreen({ outcome, sound, onContinue }: Props) {
  const { before, after, cosmetics } = outcome;
  const player = usePlayer();
  const first = useAutoFocus<HTMLButtonElement>();
  const shownAt = useRef(performance.now());
  const next = nextLevelReward(after.level);
  const ready = () => performance.now() - shownAt.current > IGNORE_KEYS_MS;
  const goOn = () => ready() && onContinue();

  const [bar, setBar] = useState(0);
  useEffect(() => {
    if (sound) getAudioEngine().levelUpCue();
    const t = window.setTimeout(() => setBar(after.into / after.need), 500);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A focused button answers to Enter by itself.
      const button = document.activeElement instanceof HTMLButtonElement;
      if (e.code === 'Escape' || (e.code === 'Enter' && !button)) {
        e.preventDefault();
        goOn();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const equip = (c: Cosmetic) => {
    if (ready()) void updatePlayer((p) => ({ ...p, equipped: { ...p.equipped, [c.kind]: c.id } }));
  };

  return (
    <div class="levelup" data-nav-root>
      <header class="levelup-head">
        <div class="levelup-rays" aria-hidden="true" />
        <div class="kicker">{tr('game.levelUpTitle')}</div>
        <div class="levelup-number" aria-label={tr('game.level', { level: after.level })}>
          {after.level}
        </div>
        {after.level - before.level > 1 && (
          <p class="levelup-jump">
            {tr('game.levelUpJump', { count: after.level - before.level, from: before.level })}
          </p>
        )}
        <div class="levelup-xp">
          <span class="res-xp-track">
            <i style={{ width: `${bar * 100}%` }} />
          </span>
          <small>
            {tr('game.levelUpXp', {
              into: points(after.into),
              need: points(after.need),
              level: after.level + 1,
            })}
          </small>
        </div>
      </header>

      {cosmetics.length > 0 && (
        <section class="levelup-rewards">
          <h3>{tr('game.levelUpUnlocked')}</h3>
          <div class="levelup-cards">
            {cosmetics.map((c, i) => {
              const used = equippedOf(player, c.kind).id === c.id;
              return (
                <button
                  key={c.id}
                  class={`cosmetic ${used ? 'equipped' : ''}`}
                  style={{ animationDelay: `${0.5 + i * 0.12}s` }}
                  onClick={() => equip(c)}
                >
                  <small class="levelup-kind">{kindLabel(c)}</small>
                  <CosmeticPreview c={c} />
                  {c.kind !== 'title' && <span class="cosmetic-name">{c.name}</span>}
                  <small class="cosmetic-unlock">{unlockText(c.unlock)}</small>
                  <span class="levelup-use">
                    {used ? tr('career.inUse') : tr('game.levelUpUse')}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <p class="levelup-next">
        {next
          ? tr('game.levelUpNext', {
              level: next.level,
              names: next.items.map((c) => `${c.name} (${kindLabel(c)})`).join(', '),
            })
          : tr('game.levelUpNoMore')}
      </p>
      <button class="primary" ref={first} onClick={goOn}>
        {tr('game.levelUpContinue')}
      </button>
    </div>
  );
}
