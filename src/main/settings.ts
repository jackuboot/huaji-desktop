import fs from 'node:fs';
import path from 'node:path';
import { app, safeStorage } from 'electron';
import { MODEL_PRESETS, normalizeEndpoint, type ProviderKind } from './model-presets';
import { DEFAULT_LANG, isLang, type Lang } from '../shared/languages';
import { t as translate } from '../shared/messages';

export interface ModelSettings {
  preset: string;
  provider: ProviderKind;
  baseUrl: string;
  model: string;
  /** Encrypted with Electron safeStorage (DPAPI on Windows, Keychain on macOS). */
  apiKeyEncrypted: string;
  allowCloudImageSend: boolean;
  temperature: number;
  uiLanguage: Lang;
  updatedAt: number;
}

export interface PublicModelSettings {
  preset: string;
  provider: ProviderKind;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  keyEncryption: 'encrypted' | 'unavailable';
  allowCloudImageSend: boolean;
  temperature: number;
  uiLanguage: Lang;
  updatedAt: number;
  configured: boolean;
}

export interface SaveSettingsInput {
  preset: string;
  provider: ProviderKind;
  baseUrl: string;
  model: string;
  apiKey?: string;
  clearApiKey?: boolean;
  allowCloudImageSend: boolean;
  temperature: number;
  uiLanguage?: Lang;
}

const DEFAULTS: ModelSettings = {
  preset: 'ollama',
  provider: 'ollama',
  baseUrl: MODEL_PRESETS.ollama.baseUrl,
  model: MODEL_PRESETS.ollama.defaultModel,
  apiKeyEncrypted: '',
  allowCloudImageSend: false,
  temperature: 0.4,
  uiLanguage: DEFAULT_LANG,
  updatedAt: 0,
};

function file(): string {
  return path.join(app.getPath('userData'), 'model-settings.json');
}

function read(): ModelSettings {
  try {
    const raw = fs.readFileSync(file(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<ModelSettings>;
    return {
      ...DEFAULTS,
      ...parsed,
      uiLanguage: isLang(parsed.uiLanguage) ? parsed.uiLanguage : DEFAULT_LANG,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function write(settings: ModelSettings): void {
  const target = file();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(settings, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function decrypt(encrypted: string): string {
  if (!encrypted) return '';
  try {
    if (!safeStorage.isEncryptionAvailable()) return '';
    return safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
  } catch {
    return '';
  }
}

function encrypt(plain: string): string {
  if (!plain) return '';
  if (!safeStorage.isEncryptionAvailable()) {
    // Internal code translated by main/i18n.ts to keep settings free of i18n cycles.
    throw new Error('ENCRYPT_UNAVAILABLE');
  }
  return safeStorage.encryptString(plain).toString('base64');
}

export function getApiKey(): string {
  return decrypt(read().apiKeyEncrypted);
}

export function getUiLanguage(): Lang {
  return read().uiLanguage;
}

export function setUiLanguage(lang: Lang): Lang {
  if (!isLang(lang)) return getUiLanguage();
  const current = read();
  write({ ...current, uiLanguage: lang });
  return lang;
}

export function publicSettings(): PublicModelSettings {
  const s = read();
  const encryption = safeStorage.isEncryptionAvailable() ? 'encrypted' : 'unavailable';
  const hasApiKey = Boolean(s.apiKeyEncrypted && decrypt(s.apiKeyEncrypted));
  return {
    preset: s.preset,
    provider: s.provider,
    baseUrl: s.baseUrl,
    model: s.model,
    hasApiKey,
    keyEncryption: encryption,
    allowCloudImageSend: s.allowCloudImageSend,
    temperature: Number.isFinite(s.temperature) ? Math.min(1, Math.max(0, s.temperature)) : 0.4,
    uiLanguage: s.uiLanguage,
    updatedAt: s.updatedAt,
    configured: Boolean(s.baseUrl && s.model && (s.provider === 'ollama' || hasApiKey)),
  };
}

export function saveSettings(input: SaveSettingsInput): PublicModelSettings {
  const lang = isLang(input.uiLanguage) ? input.uiLanguage : getUiLanguage();
  const say = (key: 'error.unsupportedProvider' | 'error.modelNameRequired') => translate(lang, key);
  if (input.provider !== 'ollama' && input.provider !== 'openai-compatible' && input.provider !== 'gemini') {
    throw new Error(say('error.unsupportedProvider'));
  }
  const endpoint = normalizeEndpoint(input.baseUrl, input.provider, lang);
  if (!endpoint.ok) throw new Error(endpoint.error);
  const model = String(input.model || '').trim().slice(0, 160);
  if (!model) throw new Error(say('error.modelNameRequired'));

  const previous = read();
  let encrypted = previous.apiKeyEncrypted;
  if (input.clearApiKey) {
    encrypted = '';
  } else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
    encrypted = encrypt(input.apiKey.trim());
  }

  const next: ModelSettings = {
    preset: String(input.preset || 'custom').slice(0, 40),
    provider: input.provider,
    baseUrl: endpoint.baseUrl,
    model,
    apiKeyEncrypted: encrypted,
    allowCloudImageSend: Boolean(input.allowCloudImageSend),
    temperature: Number.isFinite(input.temperature) ? Math.min(1, Math.max(0, input.temperature)) : 0.4,
    uiLanguage: lang,
    updatedAt: Date.now(),
  };
  write(next);
  return publicSettings();
}
