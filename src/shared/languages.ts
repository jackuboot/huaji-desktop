/**
 * Supported UI languages — kept identical to global-site/src/i18n/config.ts.
 * The desktop app defaults to Chinese for existing users; the site defaults to English.
 */
export const LANGUAGES = [
  { code: 'zh', label: '简体中文', short: '中文', htmlLang: 'zh-CN' },
  { code: 'en', label: 'English', short: 'EN', htmlLang: 'en' },
  { code: 'ja', label: '日本語', short: '日本語', htmlLang: 'ja' },
  { code: 'es', label: 'Español', short: 'ES', htmlLang: 'es' },
  { code: 'fr', label: 'Français', short: 'FR', htmlLang: 'fr' },
  { code: 'de', label: 'Deutsch', short: 'DE', htmlLang: 'de' },
] as const;

export type Lang = (typeof LANGUAGES)[number]['code'];
export const DEFAULT_LANG: Lang = 'zh';

export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && LANGUAGES.some((item) => item.code === value);
}

export function htmlLangOf(lang: Lang): string {
  return LANGUAGES.find((item) => item.code === lang)?.htmlLang ?? LANGUAGES[0].htmlLang;
}

export function langLabel(lang: Lang): string {
  return LANGUAGES.find((item) => item.code === lang)?.label ?? LANGUAGES[0].label;
}

/** Natural language name used when asking a vision model to fill user-facing fields. */
export const MODEL_LANGUAGE_NAME: Record<Lang, string> = {
  zh: '中文',
  en: 'English',
  ja: '日本語',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
};
