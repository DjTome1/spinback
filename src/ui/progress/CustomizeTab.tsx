/**
 * Customization: one category at a time in a side panel, while the rest of the window shows
 * the choice on the real scene or on the real track.
 */
import { tr } from '../../core/i18n';
import { useEffect, useState } from 'preact/hooks';
import {
  COSMETIC_KINDS,
  cosmeticsOf,
  equippedOf,
  isUnlocked,
  type CosmeticKind,
} from '../../core/progress/cosmetics';
import type { PlayerProfile } from '../../core/progress/player';
import { updatePlayer } from '../../progress/playerStore';
import { CosmeticPreview, unlockText } from './CosmeticPreview';
import { CUSTOMIZE_VIEW, type CustomizeView } from './customizeFocus';

/** The kind open the last time, kept while the app runs. */
let lastKind: CosmeticKind = 'dj';

export function CustomizeTab({
  player,
  onView,
}: {
  player: PlayerProfile;
  /** What the window should show beside the panel; null when the tab closes. */
  onView?: (view: CustomizeView | null) => void;
}) {
  const [kind, setKind] = useState<CosmeticKind>(lastKind);
  lastKind = kind;
  useEffect(() => onView?.(CUSTOMIZE_VIEW[kind]), [kind]);
  useEffect(() => () => onView?.(null), []);

  const equip = (id: string) =>
    void updatePlayer((p) => ({ ...p, equipped: { ...p.equipped, [kind]: id } }));
  const { label, hint } = COSMETIC_KINDS.find((k) => k.kind === kind)!;
  const current = equippedOf(player, kind).id;
  const all = cosmeticsOf(kind);
  return (
    <div class="customize-tab">
      <nav class="kind-list" aria-label={tr('career.categories')}>
        {COSMETIC_KINDS.map((k) => {
          const items = cosmeticsOf(k.kind);
          const got = items.filter((c) => isUnlocked(c, player)).length;
          return (
            <button
              key={k.kind}
              class={kind === k.kind ? 'active' : ''}
              onClick={() => setKind(k.kind)}
            >
              <span>{k.label}</span>
              <small>
                {got}/{items.length}
              </small>
            </button>
          );
        })}
      </nav>
      <section class="cosmetic-kind">
        <h3>
          {label} <small class="muted">{hint}</small>
        </h3>
        <div class="cosmetic-row">
          {all.map((c) => {
            const open = isUnlocked(c, player);
            return (
              <button
                key={c.id}
                class={`cosmetic ${open ? '' : 'locked'} ${current === c.id ? 'equipped' : ''}`}
                disabled={!open}
                onClick={() => equip(c.id)}
                title={open ? c.name : tr('career.locked', { unlockText: unlockText(c.unlock) })}
              >
                <CosmeticPreview c={c} />
                {c.kind !== 'title' && <span class="cosmetic-name">{c.name}</span>}
                <small class="cosmetic-unlock">
                  {current === c.id
                    ? tr('career.inUse')
                    : open
                      ? tr('career.choose')
                      : `🔒 ${unlockText(c.unlock)}`}
                </small>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
