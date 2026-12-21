/**
 * Texts of the app in every language. The messages live in `src/locales/<language>.json`, one
 * flat list of keys per language; the code only names the key: `tr('menu.play')`.
 *
 * To add a language: copy `en.json` to `<code>.json`, translate the values (keep `{names}` and
 * `<tags>` as they are) and add a line to `LANGUAGES`. Missing messages fall back to English.
 *
 * The language is chosen once, before any other module is loaded (`src/language.ts`), so tables
 * of texts at the top of a module can call `tr` too. Changing it reloads the interface.
 */
import en from '../../locales/en.json';
import it from '../../locales/it.json';
import ja from '../../locales/ja.json';
import ko from '../../locales/ko.json';
import zh from '../../locales/zh.json';

export type MessageKey = keyof typeof en;
type Messages = Partial<Record<MessageKey, string>>;

interface LanguageInfo {
  /** Its own name, for the settings. */
  name: string;
  /** For numbers, dates and sorting. */
  locale: string;
  /** Windows fonts for its characters, when those of the interface do not have them. */
  fonts?: string;
  messages: Messages;
}

export const LANGUAGES = {
  it: { name: 'Italiano', locale: 'it-IT', messages: it },
  en: { name: 'English', locale: 'en-GB', messages: en },
  ja: { name: '日本語', locale: 'ja-JP', fonts: "'Yu Gothic UI', Meiryo", messages: ja },
  ko: { name: '한국어', locale: 'ko-KR', fonts: "'Malgun Gothic'", messages: ko },
  // Simplified characters. Traditional Chinese systems get it too: closer than English.
  zh: { name: '简体中文', locale: 'zh-CN', fonts: "'Microsoft YaHei UI'", messages: zh },
} satisfies Record<string, LanguageInfo>;

export type Language = keyof typeof LANGUAGES;
/** The setting: a language, or the one of the system. */
export type LanguageChoice = 'auto' | Language;
/** Used when the system language is not available. */
export const FALLBACK_LANGUAGE: Language = 'en';

export const isLanguage = (v: unknown): v is Language =>
  typeof v === 'string' && Object.hasOwn(LANGUAGES, v);

/** The available language closest to a system one ("it-CH" → it, "fr-FR" → English). */
export function matchLanguage(system: string | undefined): Language {
  const code = (system ?? '').toLowerCase().split(/[-_.]/)[0];
  return isLanguage(code) ? code : FALLBACK_LANGUAGE;
}

let current: Language = 'it';

export function setLanguage(language: Language) {
  current = language;
}
export const currentLanguage = (): Language => current;
export const currentLocale = (): string => LANGUAGES[current].locale;
/** Fonts for the characters of the language, or a generic family: they go last in a list. */
export function languageFonts(): string {
  const info: LanguageInfo = LANGUAGES[current];
  return info.fonts ?? 'sans-serif';
}

/** The text of a message, with `{name}` placeholders still in it. */
export function message(key: MessageKey): string {
  const messages: Messages = LANGUAGES[current].messages;
  return messages[key] ?? en[key] ?? key;
}

export type Params = Record<string, unknown>;

/** A message in the current language, with its `{name}` placeholders filled in. */
export function tr(key: MessageKey, params: Params = {}): string {
  return message(key).replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name] ?? '') : whole,
  );
}

/**
 * Errors from the Rust side carry a message key and its values instead of a text:
 * `\u0001key\u001fvalue\u001fvalue\u0002`, also in the middle of a longer string or nested.
 * The values fill `{0}`, `{1}`… in the message `native.<key>`.
 */
export function localizeNative(text: string): string {
  let out = text;
  for (let prev = ''; prev !== out;) {
    prev = out;
    // eslint-disable-next-line no-control-regex
    out = out.replace(/\u0001([^\u0001\u0002]*)\u0002/g, (_, body: string) => {
      const [key = '', ...values] = body.split('\u001f');
      return tr(`native.${key}` as MessageKey, { ...values });
    });
  }
  return out;
}
