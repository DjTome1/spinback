/** The player's avatar: a glyph on a gradient disc. */
import type { AvatarData } from '../../core/progress/cosmetics';

export function Avatar({ data, size = 64 }: { data: AvatarData; size?: number }) {
  return (
    <span
      class="avatar"
      aria-hidden="true"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        fontSize: `${size * 0.5}px`,
        background: `radial-gradient(circle at 30% 25%, rgba(255,255,255,0.35), transparent 45%), linear-gradient(135deg, ${data.from}, ${data.to})`,
      }}
    >
      {data.glyph}
    </span>
  );
}
