/** Small DOM/formatting helpers shared by the renderer modules. */
(function () {
  const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  const formatBytes = (n) => (n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} MB`
    : `${Math.round(n / 1024)} KB`);

  const formatTime = (ts, locale = 'zh-CN') => new Date(ts).toLocaleTimeString(locale, { hour12: false });

  /** True for things a small model should never have written: numbers, dotted decimals, junk. */
  function garbageText(value) {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return true;
    if (/^[\d\s.,;:+\-=_/\\]*$/.test(text)) return true;
    if (/^(\.\d+[\s,]*){2,}/.test(text)) return true;
    return text.length > 2 && /^[.\d\s,;:)]+$/.test(text);
  }

  function firstCleanValue(...values) {
    for (const v of values) {
      if (!v) continue;
      const text = String(v).replace(/\s+/g, ' ').trim();
      if (text && !garbageText(text) && text.length >= 2) return text;
    }
    return '';
  }

  window.HuajiUtil = { escapeHtml, formatBytes, formatTime, garbageText, firstCleanValue };
})();
