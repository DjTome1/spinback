/** The picture of a customization and how it is unlocked (Career, new level). */
import { tr } from '../../core/i18n';
import { useEffect, useState } from 'preact/hooks';
import { achievementById } from '../../core/progress/achievements';
import type { Cosmetic, Unlock } from '../../core/progress/cosmetics';
import { cachedThumb, requestThumb, type ThumbSpec } from '../../scene/thumbs';
import { Avatar } from './Avatar';

/** How an item is unlocked, in words. */
export function unlockText(u: Unlock): string {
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

/** What an item looks like: a picture of the 3D model, or its colours and shapes. */
export function CosmeticPreview({ c }: { c: Cosmetic }) {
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
