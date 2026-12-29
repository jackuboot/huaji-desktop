import { getApiKey, publicSettings } from './settings';
import { currentLang, tr } from './i18n';
import { parseModelJson } from './model-presets';
import type { ProviderKind } from '../shared/presets';
import { MODEL_LANGUAGE_NAME, isLang, type Lang } from '../shared/languages';
import { hostOfUrl, isLoopbackHost } from '../shared/text';

export type AiTask = 'identify' | 'create';

export interface AiRequest {
  task: AiTask;
  /** Scaled JPEG data URL produced in the renderer; EXIF stripped, original stays in memory. */
  imageDataUrl: string;
  style?: string;
  aspect?: string;
  language?: Lang;
  reference?: string;
}

export interface AiResult {
  provider: ProviderKind;
  model: string;
  text: string;
  structured: Record<string, unknown> | null;
  elapsedMs: number;
  /** True when the image was sent to a non-loopback endpoint chosen by the user. */
  external: boolean;
}

export interface ConnectionResult {
  ok: boolean;
  models: string[];
  message: string;
}

const TIMEOUT_MS = 120_000;
const MAX_DATA_URL = 8 * 1024 * 1024;
/**
 * Instructions to the vision model stay in Chinese on purpose: the bundled small model
 * (moondream) was validated with these compact instructions. `language` only selects
 * the language of user-facing fields returned by the model.
 */
const STYLE_NAMES: Record<string, string> = {
  minimal: '极简留白 · 植物标本感',
  watercolor: '水彩植物志 · 柔和纸纹',
  film: '胶片微距 · 自然光与浅景深',
  inkwash: '东方水墨写意 · 留白与气韵',
  editorial: '现代画报 · 几何排版与高对比',
};
const ASPECT_NAMES: Record<string, string> = {
  '1179x2556': 'iPhone 竖屏壁纸 1179×2556',
  '2560x1440': '桌面横屏壁纸 2560×1440',
  '2048x2048': '方形壁纸 2048×2048',
};

/**
 * Ollama structured outputs: grammar-constrain a compact JSON shape. Small
 * vision models otherwise drift into long numeric arrays instead of answering.
 */
const OLLAMA_FORMAT: Record<AiTask, Record<string, unknown>> = {
  identify: {
    type: 'object',
    properties: {
      commonName: { type: 'string' }, latinName: { type: 'string' }, family: { type: 'string' },
      confidence: { type: 'string' }, traits: { type: 'array', items: { type: 'string' } },
      keywords: { type: 'array', items: { type: 'string' } },
      palette: { type: 'array', items: { type: 'string' } }, note: { type: 'string' },
    },
    required: ['commonName', 'latinName', 'family', 'confidence', 'traits', 'keywords', 'note'],
  },
  create: {
    type: 'object',
    properties: {
      title: { type: 'string' }, concept: { type: 'string' }, prompt: { type: 'string' },
      palette: { type: 'array', items: { type: 'string' } },
      copy: { type: 'string' }, note: { type: 'string' },
    },
    required: ['title', 'concept', 'prompt', 'palette', 'copy', 'note'],
  },
};

function parseDataUrl(dataUrl: string): { mime: string; base64: string } {
  const text = String(dataUrl || '');
  if (text.length > MAX_DATA_URL) throw new Error(tr('error.previewTooLarge'));
  const match = text.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) throw new Error(tr('error.imageFormatInvalid'));
  return { mime: match[1], base64: match[2] };
}

/**
 * Small local vision models (e.g. moondream, 2048-token context) cannot hold the
 * long schema prompt plus a 729-token image embedding plus a long generation.
 * Keep the local path compact so the very first run still completes.
 */
function systemPrompt(task: AiTask, compact: boolean): string {
  if (compact) {
    return task === 'identify'
      ? '你是花草识别专家，只看图片中可见特征，不臆造。只输出一个 JSON 对象，不要解释。字段：commonName、latinName、family、confidence（高/中/低）、traits（可见特征，最多3项）、keywords（壁纸关键词，最多3项）、note（简短说明）。'
      : '你是壁纸艺术指导，坚持单一拍摄主体、一朵花、一张壁纸。只输出一个 JSON 对象，不要解释。字段：title、concept（简短）、prompt（简短生图提示词）、palette（2-3个十六进制色值）、copy（一句短文案）、note（简短说明）。';
  }
  if (task === 'identify') {
    return [
      '你是严谨的花草识别与植物形态专家。只依据图片中可见的花、叶、茎特征判断，不要臆造。',
      '始终只输出一个合法 JSON 对象，不要 Markdown 围栏、不要解释性前后缀。',
      '字段：commonName（常见名，不确定填"未确定"）、latinName（拉丁学名，不确定填空字符串）、family（科属）、confidence（高/中/低）、traits（可见特征数组）、season（可能花期）、care（养护要点数组）、palette（建议配色十六进制数组）、keywords（壁纸创作关键词数组）、note（诚实的不确定性说明）。',
    ].join(' ');
  }
  return [
    '你是壁纸艺术指导，擅长把单朵花草转化为可落地的壁纸创作方案。',
    '始终只输出一个合法 JSON 对象，不要 Markdown 围栏、不要解释性前后缀。',
    '字段：title（壁纸名）、concept（创作概念）、prompt（可直接用于图像生成模型的详细提示词：主体、单朵花、构图、留白、光线、材质、画幅、风格，不含文字与水印）、negativePrompt（负面提示词）、palette（配色数组，元素为 {name, hex}）、composition（构图与留白建议）、copy（适合配在壁纸上的一句短文案）、note（创作说明）。',
  ].join(' ');
}

function userPrompt(req: AiRequest, compact = false): string {
  const langName = MODEL_LANGUAGE_NAME[isLang(req.language) ? req.language : 'zh'];
  if (compact) {
    if (req.task === 'identify') return `识别图中这朵花，用${langName}填 JSON 文字字段（拉丁学名保留拉丁文）。`;
    const style = STYLE_NAMES[req.style || 'minimal'] || req.style || '极简留白';
    const lines = [`为「${style}」风格设计一张壁纸方案，文字用${langName}。`, '单一拍摄主体，一朵花，不要花田、文字或水印。'];
    if (req.reference && req.reference.trim()) lines.push(`识别参考：${req.reference.trim().slice(0, 240)}`);
    return lines.join('\n');
  }
  if (req.task === 'identify') {
    return `请识别这张照片里的单一花朵，并用${langName}填写 JSON 的文字字段（拉丁学名保持拉丁文）。`;
  }
  const style = STYLE_NAMES[req.style || 'minimal'] || req.style || '极简留白';
  const aspect = ASPECT_NAMES[req.aspect || '1179x2556'] || req.aspect || '竖屏';
  const lines = [
    `请基于这朵花，为「${style}」风格、画幅「${aspect}」设计一套壁纸二次创作方案。`,
    `所有面向用户阅读的文字字段请用${langName}；prompt 字段请用清晰、可直接使用的中文描述。`,
    '坚持"单一拍摄主体，一朵花，一张壁纸"，不要花田、不要多主体、不要文字水印。',
  ];
  if (req.reference && req.reference.trim()) {
    lines.push(`已完成的识别结果供参考（请以图片为准）：${req.reference.trim().slice(0, 1500)}`);
  }
  return lines.join('\n');
}

function combinedPrompt(req: AiRequest, compact = false): string {
  return `${systemPrompt(req.task, compact)}\n\n${userPrompt(req, compact)}`;
}

function friendlyHttpError(status: number, detail: string): Error {
  const sep = currentLang() === 'zh' ? '：' : ': ';
  const suffix = detail ? `${sep}${detail.slice(0, 240)}` : '';
  if (status === 401 || status === 403) return new Error(tr('error.http401', { suffix }));
  if (status === 404) return new Error(tr('error.http404', { suffix }));
  if (status === 413) return new Error(tr('error.http413'));
  if (status === 429) return new Error(tr('error.http429', { suffix }));
  if (status >= 500) return new Error(tr('error.http5xx', { status, suffix }));
  return new Error(tr('error.httpGeneric', { status, suffix }));
}

async function parseErrorBody(res: Response): Promise<string> {
  try {
    const data = await res.json() as Record<string, unknown>;
    const err = data.error;
    if (typeof err === 'string') return err;
    if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
      return (err as { message: string }).message;
    }
    if (typeof data.message === 'string') return data.message;
  } catch { /* non-JSON body */ }
  return '';
}

function authHeaders(settings: ReturnType<typeof publicSettings>, apiKey: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (settings.provider === 'openai-compatible' && apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (settings.provider === 'gemini' && apiKey) headers['x-goog-api-key'] = apiKey;
  return headers;
}

async function requestJson(url: string, init: RequestInit): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/timeout|abort/i.test(msg)) throw new Error(tr('error.timeout'));
    throw new Error(tr('error.connectFailed', { msg }));
  }
  if (!res.ok) throw friendlyHttpError(res.status, await parseErrorBody(res));
  try {
    return await res.json() as Record<string, unknown>;
  } catch {
    throw new Error(tr('error.invalidJson'));
  }
}

function extractText(data: Record<string, unknown>, provider: ProviderKind): string {
  if (provider === 'ollama') return String(data.response ?? '');
  if (provider === 'gemini') {
    const candidates = data.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined;
    return (candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  }
  const choices = data.choices as Array<{ message?: { content?: string } }> | undefined;
  return String(choices?.[0]?.message?.content ?? '');
}

function assertAuthorized(settings: ReturnType<typeof publicSettings>, apiKey: string): boolean {
  const external = settings.provider !== 'ollama' || !isLoopbackHost(hostOfUrl(settings.baseUrl));
  if (external && !settings.allowCloudImageSend) {
    throw new Error(tr('error.noConsent'));
  }
  if (settings.provider !== 'ollama' && !apiKey) {
    throw new Error(tr('error.noApiKey'));
  }
  if (!settings.baseUrl || !settings.model) {
    throw new Error(tr('error.noModelSaved'));
  }
  return external;
}

export async function testConnection(): Promise<ConnectionResult> {
  const settings = publicSettings();
  const apiKey = getApiKey();
  if (!settings.baseUrl || !settings.model) return { ok: false, models: [], message: tr('error.noModelSaved') };
  if (settings.provider !== 'ollama' && !apiKey) return { ok: false, models: [], message: tr('error.noApiKey') };
  const headers = authHeaders(settings, apiKey);
  try {
    if (settings.provider === 'ollama') {
      const data = await requestJson(`${settings.baseUrl}/api/tags`, { method: 'GET', headers });
      const models = ((data.models as Array<{ name?: string }> | undefined) || [])
        .map((m) => String(m.name || '')).filter(Boolean);
      return {
        ok: true,
        models,
        message: models.length ? tr('error.ollamaConnected', { count: models.length }) : tr('error.ollamaEmpty'),
      };
    }
    const data = await requestJson(`${settings.baseUrl}/models`, { method: 'GET', headers });
    const models = settings.provider === 'gemini'
      ? ((data.models as Array<{ name?: string }> | undefined) || []).map((m) => String(m.name || '').replace(/^models\//, ''))
      : ((data.data as Array<{ id?: string }> | undefined) || []).map((m) => String(m.id || ''));
    return { ok: true, models: models.filter(Boolean), message: tr('error.cloudConnected', { count: models.length }) };
  } catch (err) {
    return { ok: false, models: [], message: err instanceof Error ? err.message : tr('models.testFailed') };
  }
}

export async function runAi(req: AiRequest): Promise<AiResult> {
  if (req.task !== 'identify' && req.task !== 'create') throw new Error(tr('error.unsupportedTask'));
  const settings = publicSettings();
  const apiKey = getApiKey();
  const external = assertAuthorized(settings, apiKey);
  const { mime, base64 } = parseDataUrl(req.imageDataUrl);
  const headers = authHeaders(settings, apiKey);
  const compact = settings.provider === 'ollama';
  const prompt = combinedPrompt(req, compact);
  const temperature = settings.temperature;
  const started = Date.now();
  let data: Record<string, unknown>;

  if (settings.provider === 'ollama') {
    data = await requestJson(`${settings.baseUrl}/api/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: settings.model,
        prompt,
        images: [base64],
        stream: false,
        // Small local vision models tend to wrap JSON in prose; grammar-constrained
        // output keeps the structured result view usable on the first run.
        format: OLLAMA_FORMAT[req.task],
        // Cap output so prompt + image + answer fit a small model's 2048-token window.
        options: { temperature, num_predict: 420 },
      }),
    });
  } else if (settings.provider === 'gemini') {
    data = await requestJson(`${settings.baseUrl}/models/${encodeURIComponent(settings.model)}:generateContent`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: base64 } }] }],
        generationConfig: { temperature },
      }),
    });
  } else {
    data = await requestJson(`${settings.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: settings.model,
        temperature,
        messages: [
          { role: 'system', content: systemPrompt(req.task, false) },
          {
            role: 'user',
            content: [
              { type: 'text', text: userPrompt(req) },
              { type: 'image_url', image_url: { url: `data:${mime};base64,${base64}` } },
            ],
          },
        ],
      }),
    });
  }

  const text = extractText(data, settings.provider).trim();
  if (!text) throw new Error(tr('error.noText'));
  return {
    provider: settings.provider,
    model: settings.model,
    text,
    structured: parseModelJson(text),
    elapsedMs: Date.now() - started,
    external,
  };
}
