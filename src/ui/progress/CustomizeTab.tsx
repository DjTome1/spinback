/**
 * Customization: one category at a time in a side panel, while the rest of the window shows
 * the choice on the real scene or on the real track.
 */
import { tr } from '../../core/i18n';
import { useEffect, useState } from 'preact/hooks';
import { achievementById } from '../../core/progress/achievements';
import {
  COSMETIC_KINDS,
  cosmeticsOf,
  equippedOf,
  isUnlocked,
  type Cosmetic,
  type CosmeticKind,
  type Unlock,
} from '../../core/progress/cosmetics';
import type { PlayerProfile } from '../../core/progress/player';
import { updatePlayer } from '../../progress/playerStore';
import { cachedThumb, requestThumb, type ThumbSpec } from '../../scene/thumbs';
import { Avatar } from './Avatar';
import { CUSTOMIZE_VIEW, type CustomizeView } from './customizeFocus';

function unlockText(u: Unlock): string {
  if (u.type === 'level') return tr('career.level', { level: u.level });
  if (u.type === 'achievement') {
    const a = achievementById(u.id);
    // A secret achievement stays secret here too.
    return a?.hidden
      ? tr('career.secretAchievement')
      : tr('career.achievement', { name: a?.name ?? u.id });
  }
  return tr('career.free');
}

function Thumb({ spec }: { spec: ThumbSpec }) {
  const [url, setUrl] = useState(cachedThumb(spec));
  useEffect(() => requestThumb(spec, setUrl), [spec.kind, spec.id]);
  return (
    <span class={`thumb thumb-${spec.kind}`}>
      {url ? <img src={url} alt="" /> : <i class="thumb-wait" />}
    </span>
  );
}

function CosmeticPreview({ c }: { c: Cosmetic }) {
  switch (c.kind) {
    case 'dj':
      return <Thumb spec={{ kind: 'dj', id: c.data.dj }} />;
    case 'deck':
      return <Thumb spec={{ kind: 'deck', id: c.data.deck }} />;
    case 'location':
      return <Thumb spec={{ kind: 'location', id: c.data.location }} />;
    case 'pads':
      return <Thumb spec={{ kind: 'pads', id: c.data.pads }} />;
    case 'hudSkin':
      return (
        <span class="hud-thumb ghud" data-skin={c.data.skin}>
          <span class="ghud-panel">
            <span class="ghud-score">12.480</span>
            <span class="ghud-acc">98,73%</span>
          </span>
        </span>
      );
    case 'theme':
      return (
        <span class="swatches">
          {[c.data.accent, c.data.accent2, c.data.accent3].map((col) => (
            <i key={col} style={{ background: col }} />
          ))}
        </span>
      );
    case 'venue':
      return (
        <span class="swatches">
          {c.data.palette.map((col) => (
            <i key={col} style={{ background: `#${col.toString(16).padStart(6, '0')}` }} />
          ))}
        </span>
      );
    case 'noteSkin':
      return <span class={`note-preview shape-${c.data.shape}`} />;
    case 'hitFx':
      return <span class={`spark-preview spark-${c.data.color}`} />;
    case 'avatar':
      return <Avatar data={c.data} size={44} />;
    case 'title':
      return <span class="title-preview">{c.data.text}</span>;
    case 'transition':
      return <span class={`transition-preview tr-${c.data.style}`} />;
  }
}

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
