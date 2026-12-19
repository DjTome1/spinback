/** An achievement as a badge: icon in a rarity-coloured gem, name, description, progress. */
import { currentLocale, tr } from '../../core/i18n';
import { RARITY_LABEL, type Achievement, type Progress } from '../../core/progress/achievements';
import { COSMETIC_KINDS, COSMETICS } from '../../core/progress/cosmetics';

/** The cosmetics an achievement unlocks. */
export const rewardsOf = (id: string) =>
  COSMETICS.filter((c) => c.unlock.type === 'achievement' && c.unlock.id === id);

const kindLabel = (kind: string) =>
  COSMETIC_KINDS.find((k) => k.kind === kind)?.label.toLowerCase() ?? kind;

export function AchievementBadge({
  achievement: a,
  unlocked,
  date,
  progress,
  compact,
}: {
  achievement: Achievement;
  unlocked: boolean;
  /** ISO date of the unlock. */
  date?: string;
  progress?: Progress;
  /** Results screen and toasts: icon, name and rarity only. */
  compact?: boolean;
}) {
  const secret = a.hidden && !unlocked;
  const rewards = rewardsOf(a.id);
  const share = progress ? progress.value / Math.max(1, progress.target) : unlocked ? 1 : 0;
  return (
    <div
      class={`ach rarity-${a.rarity} ${unlocked ? 'unlocked' : 'locked'} ${compact ? 'compact' : ''}`}
      title={secret ? tr('career.secretAchievement') : a.description}
    >
      <span class="ach-gem" aria-hidden="true">
        {secret ? '?' : a.icon}
      </span>
      <span class="ach-body">
        <b class="ach-name">{secret ? '???' : a.name}</b>
        {!compact && (
          <span class="ach-desc">
            {secret ? tr('career.secretAchievementFindItBy') : a.description}
          </span>
        )}
        <span class="ach-meta">
          <span class="ach-rarity">{RARITY_LABEL[a.rarity]}</span>
          {unlocked && date && !compact && (
            <span>· {new Date(date).toLocaleDateString(currentLocale())}</span>
          )}
          {!compact && rewards.length > 0 && (
            <span class="ach-reward">
              {tr('career.reward', {
                map: rewards.map((r) => `${kindLabel(r.kind)} «${r.name}»`).join(', '),
              })}
            </span>
          )}
        </span>
        {!compact && !unlocked && progress && progress.target > 1 && !secret && (
          <span class="ach-progress">
            <i style={{ width: `${share * 100}%` }} />
            <small>
              {progress.value.toLocaleString(currentLocale())} /{' '}
              {progress.target.toLocaleString(currentLocale())}
            </small>
          </span>
        )}
      </span>
    </div>
  );
}
