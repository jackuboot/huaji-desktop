/** Pure helpers shared by main-process modules (no Electron or DOM dependency). */

export function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t\0]/g, ' ').trim().slice(0, max);
}

/** True for junk a small vision model can emit: bare numbers, dotted decimals, runaway decimals. */
export function junkText(value: string): boolean {
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return true;
  if (/^[\d\s.,;:+\-=_/\\]*$/.test(text)) return true;
  if (/^(\.\d+[\s,]*){2,}/.test(text)) return true;
  if (text.length > 2 && /^[.\d\s,;:)]+$/.test(text)) return true;
  return false;
}

/** First non-empty, non-junk value (length >= 2) from a model response. */
export function firstCleanValue(...values: unknown[]): string {
  for (const v of values) {
    if (!v) continue;
    const text = String(v).replace(/\s+/g, ' ').trim();
    if (text && !junkText(text) && text.length >= 2) return text;
  }
  return '';
}

export function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
}

export function hostOfUrl(raw: string): string {
  try { return new URL(raw).hostname; } catch { return ''; }
}

export function formatBytes(n: number): string {
  return n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} MB`
    : `${Math.round(n / 1024)} KB`;
}
