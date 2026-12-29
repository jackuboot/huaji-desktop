import { DEFAULT_LANG, LANGUAGES, isLang, type Lang } from '../shared/languages';
import { MESSAGES, t as translate, type MsgKey, type Messages } from '../shared/messages';
import { FLOWER_NAMES } from '../shared/flower-names';
import { MODEL_PRESETS, PRESET_ORDER } from '../shared/presets';
import { getUiLanguage } from './settings';

let cachedLang: Lang | null = null;

export function currentLang(): Lang {
  if (cachedLang) return cachedLang;
  const saved = getUiLanguage();
  cachedLang = isLang(saved) ? saved : DEFAULT_LANG;
  return cachedLang;
}

export function setCurrentLang(lang: Lang): void {
  cachedLang = isLang(lang) ? lang : DEFAULT_LANG;
}

export function tr(key: MsgKey, params?: Record<string, string | number>): string {
  return translate(currentLang(), key, params);
}

/** Translate known internal error codes while passing through any other message. */
export function localizeError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err || '');
  if (message === 'ENCRYPT_UNAVAILABLE') return tr('error.encryptUnavailable');
  return message;
}

/** Payload handed to the renderer through IPC so both processes share one dictionary. */
export function translationBundle() {
  return {
    lang: currentLang(),
    languages: LANGUAGES,
    messages: MESSAGES as Record<Lang, Messages>,
    flowerNames: FLOWER_NAMES,
    presets: MODEL_PRESETS,
    presetOrder: PRESET_ORDER,
  };
}
