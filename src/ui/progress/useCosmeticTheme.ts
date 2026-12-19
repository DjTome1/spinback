/** Applies the equipped menu theme (CSS accents) and returns the look of the 3D scene. */
import { useEffect, useMemo } from 'preact/hooks';
import { equippedOf, gameLookOf, hexColor } from '../../core/progress/cosmetics';
import type { TransitionData } from '../../core/progress/cosmetics';
import { usePlayer } from '../../progress/playerStore';
import type { ShowLook } from '../../scene/show';

export function useCosmeticTheme(): { scene: ShowLook; transition: TransitionData['style'] } {
  const player = usePlayer();
  const theme = equippedOf(player, 'theme');
  const transition = equippedOf(player, 'transition').data.style;

  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--accent', theme.data.accent);
    root.setProperty('--accent-2', theme.data.accent2);
    root.setProperty('--accent-3', theme.data.accent3);
  }, [theme.id]);

  const look = gameLookOf(player);
  const scene = useMemo<ShowLook>(
    () => ({
      dj: look.dj,
      deck: look.deck,
      location: look.location,
      palette: look.venuePalette,
      accents: [theme.data.accent, theme.data.accent2, theme.data.accent3].map(hexColor),
    }),
    [theme.id, look.dj, look.deck, look.location, look.venuePalette],
  );
  return { scene, transition };
}
