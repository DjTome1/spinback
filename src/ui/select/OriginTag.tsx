/** Marks the maps made in Spinback and the osu! maps changed in the editor. */
import { tr } from '../../core/i18n';

export function OriginTag({ diffs }: { diffs: readonly { created: boolean; edited: boolean }[] }) {
  if (diffs.some((d) => d.created)) return <span class="origin-tag own">Spinback</span>;
  if (diffs.some((d) => d.edited)) return <span class="origin-tag">{tr('select.editedTag')}</span>;
  return null;
}
