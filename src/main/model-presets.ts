import { isLoopbackHost, junkText } from '../shared/text';
import { MODEL_PRESETS, type ProviderKind } from '../shared/presets';
import { DEFAULT_LANG, type Lang } from '../shared/languages';
import { t } from '../shared/messages';

export { MODEL_PRESETS };
export type { ProviderKind };

export interface EndpointCheck {
  ok: boolean;
  baseUrl: string;
  error: string;
}

/** Normalize and validate a user-supplied model endpoint before any request is made. */
export function normalizeEndpoint(raw: string, provider: ProviderKind, lang: Lang = DEFAULT_LANG): EndpointCheck {
  const text = String(raw || '').trim().replace(/\/+$/, '');
  if (!text) return { ok: false, baseUrl: '', error: t(lang, 'error.urlRequired') };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, baseUrl: '', error: t(lang, 'error.urlInvalid') };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, baseUrl: '', error: t(lang, 'error.urlProtocol') };
  }
  if (url.username || url.password || url.hash) {
    return { ok: false, baseUrl: '', error: t(lang, 'error.urlCredentials') };
  }
  if (provider !== 'ollama' && url.protocol === 'http:' && !isLoopbackHost(url.hostname)) {
    return { ok: false, baseUrl: '', error: t(lang, 'error.urlHttpsRequired') };
  }
  return { ok: true, baseUrl: `${url.origin}${url.pathname.replace(/\/+$/, '')}`, error: '' };
}

/** Small local models often repeat the same array item until the token limit. */
function tidy(value: unknown): unknown {
  if (Array.isArray(value)) {
    const seen = new Set<string>();
    const out: unknown[] = [];
    for (const item of value) {
      const key = typeof item === 'object' ? JSON.stringify(item) : String(item);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(tidy(item));
      if (out.length >= 8) break;
    }
    return out;
  }
  if (value && typeof value === 'object') {
    const obj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const cleaned = tidy(v);
      // Drop numeric junk fields entirely so the UI never shows ".43.68.89..." as text.
      if (typeof cleaned === 'string' && junkText(cleaned)) continue;
      if (Array.isArray(cleaned)) {
        // Array fields (traits, keywords, palette) must be real phrases, not decimals or hex noise.
        const keep = k === 'palette' ? (x: unknown) => /^#[0-9a-f]{3,8}$/i.test(String(x)) : (x: unknown) => !junkText(String(x));
        const filtered = cleaned.filter(keep);
        if (!filtered.length) continue;
        obj[k] = filtered;
        continue;
      }
      obj[k] = cleaned;
    }
    return obj;
  }
  return value;
}

/** Close unclosed strings/brackets when a small model hits its token cap mid-JSON. */
function repairJson(text: string): string {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') stack.pop();
  }
  let out = inString ? `${text}"` : text;
  for (let i = stack.length - 1; i >= 0; i--) out += stack[i] === '{' ? '}' : ']';
  return out.replace(/,\s*([\]}])/g, '$1');
}

/** Tolerate fenced, prose-wrapped or truncated JSON returns from small local models. */
export function parseModelJson(text: string): Record<string, unknown> | null {
  const cleaned = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const start = cleaned.indexOf('{');
  if (start < 0) return null;
  const candidate = cleaned.slice(start, cleaned.lastIndexOf('}') > start ? cleaned.lastIndexOf('}') + 1 : undefined);
  for (const attempt of [candidate, repairJson(candidate)]) {
    try {
      const parsed = JSON.parse(attempt);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return tidy(parsed) as Record<string, unknown>;
      }
    } catch { /* try repaired version */ }
  }
  return null;
}
