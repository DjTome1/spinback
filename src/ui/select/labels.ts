import { tr } from '../../core/i18n';
import type { Profile } from '../../core/convert/params';
import type { CategoryFilter, KeysFilter } from '../../core/library/songs';

export const CATEGORY_LABEL: Record<CategoryFilter, string> = {
  all: tr('select.all'),
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
};

export const KEYS_LABEL = (k: KeysFilter) =>
  k === 'all' ? tr('select.anyKeys') : k === 'many' ? '8K+' : `${k}K`;

export const PROFILE_LABEL: Record<Profile, string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
  expert: 'Expert',
};
