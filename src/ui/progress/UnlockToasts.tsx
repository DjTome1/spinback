/** Achievements unlocked outside a play (tutorial, library): a toast in the corner. */
import { tr } from '../../core/i18n';
import { useEffect, useState } from 'preact/hooks';
import type { Achievement } from '../../core/progress/achievements';
import { subscribeUnlocks } from '../../progress/playerStore';
import { AchievementBadge } from './AchievementBadge';

const TOAST_MS = 5000;

interface Toast {
  key: number;
  achievement: Achievement;
}

let nextKey = 0;

export function UnlockToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(
    () =>
      subscribeUnlocks((achievements) => {
        const add = achievements.map((achievement) => ({ key: nextKey++, achievement }));
        setToasts((t) => [...t, ...add].slice(-4));
        window.setTimeout(() => setToasts((t) => t.filter((x) => !add.includes(x))), TOAST_MS);
      }),
    [],
  );
  if (toasts.length === 0) return null;
  return (
    <div class="unlock-toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.key} class="unlock-toast">
          <small class="kicker">{tr('career.achievementUnlocked')}</small>
          <AchievementBadge achievement={t.achievement} unlocked compact />
        </div>
      ))}
    </div>
  );
}
