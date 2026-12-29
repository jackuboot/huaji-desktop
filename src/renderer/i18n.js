/**
 * Renderer i18n runtime. All dictionaries and language metadata originate from
 * src/shared/ and arrive through IPC so main and renderer can never drift apart.
 */
(function () {
  let bundle = null;
  let lang = 'zh';

  function t(key, params) {
    const dict = bundle?.messages?.[lang] || {};
    const template = dict[key] ?? bundle?.messages?.zh?.[key] ?? String(key);
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (match, name) => (
      Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
    ));
  }

  function locale() {
    return (bundle?.languages || []).find((item) => item.code === lang)?.htmlLang || 'zh-CN';
  }

  function applyStatic() {
    document.documentElement.lang = locale();
    document.title = t('app.title');
    document.querySelectorAll('[data-i18n]').forEach((node) => {
      node.textContent = t(node.dataset.i18n);
    });
    document.querySelectorAll('[data-i18n-html]').forEach((node) => {
      node.innerHTML = t(node.dataset.i18nHtml);
    });
    document.querySelectorAll('[data-i18n-title]').forEach((node) => {
      node.setAttribute('title', t(node.dataset.i18nTitle));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
      node.setAttribute('placeholder', t(node.dataset.i18nPlaceholder));
    });
    document.querySelectorAll('[data-i18n-aria]').forEach((node) => {
      node.setAttribute('aria-label', t(node.dataset.i18nAria));
    });
  }

  function init(next) {
    bundle = next;
    lang = next?.lang || 'zh';
    applyStatic();
  }

  function flowerName(raw) {
    const text = String(raw || '').trim();
    const key = text.toLowerCase().replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
    const table = bundle?.flowerNames || {};
    const aliases = { helianthus: 'sunflower', 'sun flower': 'sunflower' };
    const canonical = aliases[key] || key;
    if (table[canonical]?.[lang]) return table[canonical][lang];
    const lower = text.toLowerCase();
    for (const localized of Object.values(table)) {
      if (Object.values(localized).some((v) => v && v.toLowerCase() === lower) && localized[lang]) {
        return localized[lang];
      }
    }
    for (const [name, localized] of Object.entries(table)) {
      if (key.includes(name) && localized?.[lang]) return localized[lang];
    }
    return text;
  }

  /** Convert raw IPC errors into an actionable message in the current UI language. */
  function friendlyError(err, localModel) {
    const raw = String(err?.message || err || t('error.failed'))
      .replace(/^Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^Error:\s*/i, '')
      .trim();
    if (/无法连接模型服务|Cannot reach|No se puede conectar|Impossible de joindre|Modelldienst nicht erreichbar|モデルサービスに接続|fetch failed|ECONNREFUSED|连接被拒绝|load failed/i.test(raw)) {
      return t(localModel ? 'error.friendlyConnectLocal' : 'error.friendlyConnectCloud');
    }
    if (/超时|timed out|tiempo de espera|délai|Zeitüberschreitung|タイムアウト/i.test(raw)) {
      return t('error.friendlyTimeout');
    }
    if (/context size|上下文|num_ctx|token[s]? exceeds|contexte|Kontext|文脈/i.test(raw)) {
      return t('error.friendlyContext');
    }
    return raw.slice(0, 200);
  }

  window.HuajiI18n = {
    init,
    t,
    lang: () => lang,
    locale,
    applyStatic,
    flowerName,
    friendlyError,
    languages: () => bundle?.languages || [],
  };
})();
