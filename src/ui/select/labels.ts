import { tr } from '../../core/i18n';
import type { Profile } from '../../core/convert/params';
import type { CategoryFilter } from '../../core/library/songs';

export const CATEGORY_LABEL: Record<CategoryFilter, string> = {
  all: tr('select.all'),
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
};

export const PROFILE_LABEL: Record<Profile, string> = {
  easy: 'Easy',
  medium: 'Medium',
  hard: 'Hard',
  expert: 'Expert',
};
