/**
 * Chooses the language of the interface. `main.tsx` imports this file first: every other module
 * finds the language already set. settings.json is read too late for that, so the choice is
 * copied to localStorage (like the audio latency).
 */
import {
  currentLanguage,
  isLanguage,
  languageFonts,
  matchLanguage,
  setLanguage,
  type Language,
  type LanguageChoice,
} from './core/i18n';

const STORAGE_KEY = 'spinback.language';

export const resolveLanguage = (choice: LanguageChoice): Language =>
  choice === 'auto' ? matchLanguage(navigator.language) : choice;

/** Remembers the choice for the next start; true if the interface has to be reloaded for it. */
export function storeLanguage(choice: LanguageChoice): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Storage unavailable: reloading would change nothing.
    return false;
  }
  return resolveLanguage(choice) !== currentLanguage();
}

function storedLanguage(): LanguageChoice {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (isLanguage(v)) return v;
  } catch {
    // storage unavailable
  }
  return 'auto';
}

setLanguage(resolveLanguage(storedLanguage()));
document.documentElement.lang = currentLanguage();
document.documentElement.style.setProperty('--language-fonts', languageFonts());
