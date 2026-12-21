import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  currentLocale,
  isLanguage,
  languageFonts,
  LANGUAGES,
  localizeNative,
  matchLanguage,
  setLanguage,
  tr,
} from '../../src/core/i18n';
import { normalizeGameSettings } from '../../src/core/game/settings';

const files = (dir: string, ext: RegExp): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name), ext) : ext.test(e.name) ? [join(dir, e.name)] : [],
  );
const sources = (dir: string, ext: RegExp) =>
  files(dir, ext)
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
/** Placeholders, tags and bold marks: a translation must keep them all. */
const marks = (s: string) =>
  [...s.matchAll(/\{\w+\}|<\/?\w+>|\*\*/g)]
    .map((m) => m[0])
    .sort()
    .join(' ');

const english: Record<string, string> = LANGUAGES.en.messages;

describe('locale files', () => {
  for (const [id, { messages }] of Object.entries(LANGUAGES)) {
    const own: Record<string, string> = messages;
    it(`${id}: every key and no other, no empty text, same placeholders and tags as English`, () => {
      // An unfinished translation is allowed (English fills in), but not in the ones made so far.
      expect(Object.keys(own)).toEqual(Object.keys(english));
      expect(Object.keys(own).filter((k) => !own[k]!.trim())).toEqual([]);
      expect(Object.keys(own).filter((k) => marks(own[k]!) !== marks(english[k]!))).toEqual([]);
    });
  }

  it('every message is used and every Rust message exists', () => {
    const ts = sources('src', /\.tsx?$/) + sources('cli', /\.ts$/);
    const rust = new Set(
      [...sources('src-tauri/src', /\.rs$/).matchAll(/\bmsg\(\s*"(\w+)"/g)].map((m) => m[1]!),
    );
    expect(rust.size).toBeGreaterThan(20);
    expect([...rust].filter((k) => !(`native.${k}` in english))).toEqual([]);
    const unused = Object.keys(english).filter((k) =>
      k.startsWith('native.') ? !rust.has(k.slice(7)) : !ts.includes(`'${k}'`),
    );
    expect(unused).toEqual([]);
  });
});

describe('texts', () => {
  afterEach(() => setLanguage('it'));

  it('fills the placeholders in the current language', () => {
    expect(tr('tutorial.lessonOf', { index: 2, count: 13 })).toBe('Lezione 2 di 13');
    setLanguage('en');
    expect(tr('tutorial.lessonOf', { index: 2, count: 13 })).toBe('Lesson 2 of 13');
    expect(currentLocale()).toBe('en-GB');
  });

  it('picks the language of the system, or English', () => {
    expect(matchLanguage('it-CH')).toBe('it');
    expect(matchLanguage('en-US')).toBe('en');
    expect(matchLanguage('ja-JP')).toBe('ja');
    expect(matchLanguage('ko-KR')).toBe('ko');
    expect(matchLanguage('zh-Hans-CN')).toBe('zh');
    expect(matchLanguage('fr-FR')).toBe('en');
    expect(matchLanguage(undefined)).toBe('en');
    expect(isLanguage('toString')).toBe(false);
  });

  it('names the fonts with the characters of the language', () => {
    expect(languageFonts()).toBe('sans-serif');
    setLanguage('ko');
    expect(languageFonts()).toContain('Malgun Gothic');
  });

  it('writes the Rust errors, also nested or inside a longer text', () => {
    setLanguage('en');
    expect(localizeNative('\u0001cannotRead\u001fa.json\u001fdenied\u0002')).toBe(
      'cannot read a.json: denied',
    );
    expect(localizeNative('x: \u0001scanStopped\u001f\u0001notOsu\u0002\u0002')).toBe(
      'x: scan interrupted: not a valid .osu file',
    );
    expect(localizeNative('plain')).toBe('plain');
  });

  it('keeps only known languages in the settings', () => {
    expect(normalizeGameSettings({ language: 'en' }).language).toBe('en');
    expect(normalizeGameSettings({ language: 'xx' }).language).toBe('auto');
    expect(normalizeGameSettings({}).language).toBe('auto');
  });
});
