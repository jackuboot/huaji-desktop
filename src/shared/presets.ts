/** Shared model-provider catalogue: technical metadata only, labels come from messages.ts. */
export type ProviderKind = 'ollama' | 'openai-compatible' | 'gemini';

export interface ModelPresetMeta {
  key: string;
  sub: string;
  provider: ProviderKind;
  baseUrl: string;
  defaultModel: string;
}

export const PRESET_ORDER = ['ollama', 'openai', 'gemini', 'openrouter', 'dashscope', 'custom'] as const;

export const MODEL_PRESETS: Record<string, ModelPresetMeta> = {
  ollama: {
    key: 'ollama', sub: 'LOCAL', provider: 'ollama',
    baseUrl: 'http://127.0.0.1:11434', defaultModel: 'moondream',
  },
  openai: {
    key: 'openai', sub: 'BYO KEY', provider: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini',
  },
  gemini: {
    key: 'gemini', sub: 'BYO KEY', provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta', defaultModel: 'gemini-2.0-flash',
  },
  openrouter: {
    key: 'openrouter', sub: 'BYO KEY', provider: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'openai/gpt-4o-mini',
  },
  dashscope: {
    key: 'dashscope', sub: 'BYO KEY', provider: 'openai-compatible',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', defaultModel: 'qwen-vl-max',
  },
  custom: {
    key: 'custom', sub: 'HTTPS', provider: 'openai-compatible',
    baseUrl: '', defaultModel: '',
  },
};
