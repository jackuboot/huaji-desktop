/**
 * PetalShot Desktop renderer — application state, views and interactions.
 * Shared helpers, dictionaries and prompt planning live in util.js / i18n.js / prompt.js.
 */
const { escapeHtml, formatBytes, formatTime, firstCleanValue } = window.HuajiUtil;
/** Only allow local data/blob images to be inserted into the DOM. */
const safeImageSrc = (src) => (/^(data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+|blob:[^\s"']+)$/i.test(String(src || '')) ? String(src) : '');
const I18n = window.HuajiI18n;
const Prompt = window.HuajiPrompt;
const t = (key, params) => I18n.t(key, params);
const el = (id) => document.getElementById(id);

let current = null;
let expiresAt = 0;
let settings = null;
let presets = {};
let presetOrder = [];
let activePreset = 'ollama';
let selectedPhotoId = '';
let lastIdentify = null;
let lastCreate = null;
let lastWallpaper = null;
let sdStatus = null;
let modelReady = false;
let renderFailed = false;
let rendering = false;
let busy = false;
let canvasView = 'original';
let lastPhotoCount = 0;
let promptDirty = false;
let lastDisabledReason = '';
const thumbCache = new Map();
const previewCache = new Map();

const friendlyError = (err) => I18n.friendlyError(err, settings?.provider === 'ollama');

function setMsg(id, text, ok = false, error = false) {
  const node = el(id);
  if (!node) return;
  node.textContent = text;
  node.className = ok ? 'msg ok' : error ? 'msg err' : 'msg';
}

function setSub(id, text) {
  const node = el(id);
  if (node) node.textContent = text;
}

function setFlowState(id, text, tone = '') {
  const node = el(id);
  if (!node) return;
  node.textContent = text;
  node.className = `flow-state ${tone}`.trim();
}

/* ---------- Model readiness: give a next action, never raw IPC errors ---------- */
function showReadiness(descKey, tagKey) {
  el('ai-readiness').hidden = false;
  el('readiness-desc').textContent = t(descKey);
  el('readiness-tag').textContent = t(tagKey);
}

function hideReadiness() {
  el('ai-readiness').hidden = true;
  setMsg('probe-msg', '');
}

async function probeModel(quiet = false) {
  try {
    const res = await window.huajiDesktop.testModelConnection();
    modelReady = Boolean(res.ok);
    renderProgress();
    if (res.ok) {
      hideReadiness();
      setSub('nav-models-sub', t('models.subConnected'));
      if (!quiet) setMsg('probe-msg', res.message, true);
      return true;
    }
    setSub('nav-models-sub', t(settings?.configured ? 'models.subUnconnected' : 'models.subUnconfigured'));
    if (!lastIdentify && !lastCreate) {
      showReadiness(settings?.provider === 'ollama' ? 'readiness.localHint' : 'readiness.cloudHint', 'readiness.unreadyTag');
    }
    if (!quiet) setMsg('probe-msg', friendlyError(new Error(res.message)));
    return false;
  } catch (err) {
    modelReady = false;
    renderProgress();
    setSub('nav-models-sub', t(settings?.configured ? 'models.subUnconnected' : 'models.subUnconfigured'));
    if (!quiet && !lastIdentify && !lastCreate) showReadiness('readiness.desc', 'readiness.unreadyTag');
    if (!quiet) setMsg('probe-msg', friendlyError(err));
    return false;
  }
}

function handleAiFailure(msgId, badgeId, badgeTextKey, err) {
  const msg = friendlyError(err);
  setMsg(msgId, msg, false, true);
  setFlowState(badgeId, t(badgeTextKey), 'err');
  // Only a missing / unreachable model needs the "choose a path" guide.
  if (/Ollama|连不上|API Key|模型设置|请先在|超时|Cannot reach|No se puede|Impossible|nicht erreichbar|接続|timed out/i.test(msg)) {
    showReadiness('readiness.desc', 'readiness.needConfigTag');
  }
}

/* ---------- Progress & navigation ---------- */
function renderProgress() {
  const photo = Boolean(selectedPhoto());
  const done = {
    photo,
    identify: Boolean(lastIdentify),
    create: Boolean(lastCreate),
    render: Boolean(lastWallpaper),
  };
  const order = ['photo', 'identify', 'create', 'render'];
  const firstPending = order.find((k) => !done[k]) || '';
  const engineOk = Boolean(settings?.configured && modelReady);

  for (const li of document.querySelectorAll('.qs-steps li')) {
    const key = li.dataset.qs;
    li.classList.toggle('done', Boolean(done[key]));
    li.classList.toggle('active', key === (rendering ? 'render' : firstPending));
  }
  el('flow-identify')?.classList.toggle('is-done', done.identify);
  el('flow-create')?.classList.toggle('is-done', done.create);
  el('render-zone')?.classList.toggle('is-done', done.render);
  for (const seg of document.querySelectorAll('.qs-bar i')) {
    const key = seg.dataset.seg;
    seg.classList.toggle('done', Boolean(done[key]));
    seg.classList.toggle('active', key === (rendering ? 'render' : firstPending));
  }

  let action = '';
  if (!settings?.configured) action = t('qs.action.unconfigured');
  else if (!modelReady) action = t('qs.action.unconnected');
  else if (!done.photo) action = t('qs.action.scan');
  else if (rendering) action = t('qs.action.rendering');
  else if (busy) action = t(!lastIdentify ? 'qs.action.busyIdentify' : 'qs.action.busyCreate');
  else if (done.render) action = t('qs.action.done');
  else action = t('qs.action.default');
  const actionNode = el('qs-action');
  if (actionNode) actionNode.textContent = action;

  const pill = el('engine-pill');
  if (pill) {
    pill.className = `pill ${engineOk ? 'ok' : settings?.configured ? 'warn' : ''}`.trim();
    const text = el('engine-pill-text');
    if (text) {
      text.textContent = t(engineOk ? 'pill.ready' : settings?.configured ? 'pill.unconnected' : 'pill.enable');
    }
  }

  el('pair-next')?.classList.toggle('ready', photo);

  setFlowState(
    'state-render',
    t(rendering ? 'state.rendering' : renderFailed ? 'state.renderFailed' : done.render ? 'state.generated' : 'state.todo'),
    rendering ? 'busy' : renderFailed ? 'err' : done.render ? 'done' : '',
  );

  // One clear primary action: the one-click render button.
  el('identify-btn')?.classList.remove('is-primary');
  el('create-btn')?.classList.remove('is-primary');
  el('render-btn')?.classList.toggle('is-primary', Boolean(photo));

  const sbEngine = el('sb-engine');
  if (sbEngine) {
    sbEngine.textContent = engineOk
      ? t('status.engineReady', { model: settings.model })
      : t(settings?.configured ? 'status.engineUnconnected' : 'status.engineUnconfigured');
  }
  const dot = el('sb-dot');
  if (dot) dot.className = `sb-dot ${engineOk ? 'ok' : settings?.configured ? 'warn' : ''}`.trim();
  const sbRenderer = el('sb-renderer');
  if (sbRenderer) sbRenderer.textContent = t(sdStatus?.available ? 'status.sdReady' : 'status.sdNotReady');
  const hint = el('render-hint-inline');
  if (hint) hint.textContent = t(rendering ? 'qs.action.rendering' : 'render.wait');
}

function jumpToStep(key) {
  const map = { photo: 'pair', identify: 'studio', create: 'studio', render: 'studio' };
  switchTab(map[key] || 'pair');
  if (key === 'identify') {
    if (selectedPhoto() && settings?.configured && !lastIdentify && !busy) void runIdentify();
    else if (!selectedPhoto()) setMsg('render-msg', t('qs.jump.noPhotoIdentify'));
  }
  if (key === 'create') {
    el('flow-create').hidden = false;
    const toggle = el('toggle-tuning');
    if (toggle) { toggle.textContent = t('main.tuningClose'); toggle.setAttribute('aria-expanded', 'true'); }
    updateTuningSummary();
  }
  if (key === 'render' && !selectedPhoto()) setMsg('render-msg', t('qs.jump.noPhotoRender'));
  const target = { identify: 'flower-name', create: 'flow-create', render: 'render-zone' }[key];
  if (target) el(target)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function switchTab(name) {
  for (const tab of document.querySelectorAll('.mod')) {
    const active = tab.dataset.tab === name;
    tab.classList.toggle('active', active);
    if (active) tab.setAttribute('aria-current', 'step');
    else tab.removeAttribute('aria-current');
  }
  for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== `view-${name}`;
  window.scrollTo({ top: 0 });
  renderProgress();
  if (name === 'studio') {
    renderSelected();
    void probeModel(true);
    void probeRenderer(true);
  }
}

function resetFlow() {
  lastIdentify = null;
  lastCreate = null;
  promptDirty = false;
  el('identify-result').hidden = true;
  el('flow-identify').hidden = true;
  el('create-result').hidden = true;
  el('render-result').hidden = true;
  el('render-result').innerHTML = '';
  const promptBox = el('prompt-edit');
  if (promptBox) promptBox.value = '';
  const wishBox = el('wish-edit');
  if (wishBox) wishBox.value = '';
  const tuning = el('flow-create');
  if (tuning) tuning.hidden = true;
  const toggle = el('toggle-tuning');
  if (toggle) { toggle.textContent = t('main.tuningOpen'); toggle.setAttribute('aria-expanded', 'false'); }
  setCanvasView('original');
  setMsg('identify-msg', '');
  setMsg('create-msg', '');
  setMsg('render-msg', '');
  lastWallpaper = null;
  setFlowState('state-identify', t('state.todo'));
  setFlowState('state-create', t('state.todo'));
  updateFlowSummary();
  renderProgress();
}

/* ---------- Flower label & tuning summary ---------- */
function updateFlowSummary() {
  const nameNode = el('flower-name');
  if (!nameNode) return;
  const photo = selectedPhoto();
  if (!photo) {
    nameNode.textContent = t('flower.empty');
    return;
  }
  const s = lastIdentify?.structured || {};
  const raw = firstCleanValue(s.commonName, s.title, '', '');
  nameNode.textContent = I18n.flowerName(raw || photo.name.replace(/\.[^.]+$/, ''));
  updateTuningSummary();
}

function shortOption(key, fallback) {
  return t(key, {}).split(/[·,，]/)[0].trim() || fallback;
}

function updateTuningSummary() {
  const box = el('tuning-summary');
  if (!box) return;
  const photo = selectedPhoto();
  if (!photo) {
    box.textContent = t('tuning.summaryEmpty');
    return;
  }
  const s = lastIdentify?.structured || {};
  const flower = I18n.flowerName(firstCleanValue(s.commonName, s.title, '', t('flower.default')));
  const style = shortOption(`tuning.style.${el('style')?.value}`, 'minimal');
  const composition = shortOption(`tuning.composition.${el('composition')?.value}`, 'center');
  const background = shortOption(`tuning.background.${el('background')?.value}`, 'cream');
  const wish = (el('wish-edit')?.value || '').trim();
  box.textContent = t('tuning.summary', {
    flower, style, composition, background,
    wish: wish ? ` · ${wish}` : '',
  });
}

/* ---------- Canvas & countdown ---------- */
function setCanvasView(mode) {
  canvasView = mode === 'wallpaper' && lastWallpaper ? 'wallpaper' : 'original';
  for (const btn of document.querySelectorAll('[data-canvas]')) {
    btn.classList.toggle('active', btn.dataset.canvas === canvasView);
    if (btn.dataset.canvas === 'wallpaper') {
      btn.disabled = !lastWallpaper;
      btn.title = t(lastWallpaper ? 'canvas.wallpaperViewTip' : 'canvas.wallpaperDisabledTip');
    }
  }
  const original = el('canvas-original');
  const result = el('render-result');
  if (original) original.hidden = canvasView === 'wallpaper';
  if (result) result.hidden = canvasView !== 'wallpaper';
  const spec = el('canvas-spec');
  const actions = el('canvas-actions');
  const footNote = el('canvas-foot-note');
  const isWallpaper = canvasView === 'wallpaper';
  if (spec) spec.hidden = !isWallpaper || !lastWallpaper;
  if (actions) actions.hidden = !isWallpaper || !lastWallpaper;
  if (footNote) {
    const photo = selectedPhoto();
    footNote.textContent = !isWallpaper && photo
      ? t('canvas.footOriginal', { name: photo.name })
      : !isWallpaper ? t('canvas.footEmpty') : '';
  }
}

function renderCountdown() {
  const ms = Math.max(0, expiresAt - Date.now());
  const sbPair = el('sb-pair');
  if (!ms) {
    el('countdown').textContent = t('pair.expiredShort');
    if (sbPair) sbPair.textContent = t('pair.expiredBar');
    return;
  }
  const total = Math.ceil(ms / 1000);
  const time = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  el('countdown').textContent = t('pair.validity', { time });
  if (sbPair) sbPair.textContent = t('pair.validityShort', { time });
}

/* ---------- Pairing state & inbox ---------- */
function render(state) {
  current = state;
  expiresAt = state.status?.expiresAt ?? 0;
  el('code').textContent = state.code || t('pair.codeEmpty');
  // QR SVG is generated locally from the pairing URL; only allow the generated data URL.
  el('qr').innerHTML = /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/.test(String(state.qrSvg || ''))
    ? `<img src="${escapeHtml(state.qrSvg)}" alt="${escapeHtml(t('pair.qrAlt'))}" />`
    : `<span>${escapeHtml(t('pair.qrNone'))}</span>`;

  const status = el('status');
  if (!state.status?.active) {
    status.textContent = t('pair.status.expired');
    status.className = 'status';
  } else if (state.status.paired) {
    const dev = state.status.device;
    const who = dev ? `${dev.model} · ${dev.os}` : t('pair.status.phone');
    status.textContent = t('pair.status.paired', { who, count: state.status.photoCount });
    status.className = 'status paired';
  } else {
    status.textContent = t('pair.status.waiting');
    status.className = 'status';
  }
  setSub('nav-pair-sub', t(!state.status?.active ? 'pair.nav.expired' : state.status.paired ? 'pair.nav.paired' : 'pair.nav.waiting'));

  const addresses = (state.addresses || []).filter((a) => a.family === 'IPv4');
  el('address-list').innerHTML = addresses.length
    ? addresses.map((a) => {
        const url = `http://${a.address}:${state.port}/`;
        return `<div class="addr-row"><span>${escapeHtml(url)} <span class="meta">${escapeHtml(a.interfaceName)}</span></span><button class="copy-btn" data-copy="${escapeHtml(url)}" type="button" data-i18n="pair.copy">${escapeHtml(t('pair.copy'))}</button></div>`;
      }).join('')
    : `<div class="addr-row">${escapeHtml(t('pair.addrEmpty'))}</div>`;

  const photos = state.photos || [];
  if (photos.length > 0 && lastPhotoCount === 0 && document.querySelector('.mod.active')?.dataset.tab === 'pair') {
    switchTab('studio');
  }
  // A newly received original starts a fresh flower flow: select it and drop the previous result.
  if (photos.length > lastPhotoCount) {
    const newest = photos[photos.length - 1];
    if (newest && newest.id !== selectedPhotoId) {
      selectedPhotoId = newest.id;
      resetFlow();
    }
  }
  lastPhotoCount = photos.length;
  const validIds = new Set(photos.map((p) => p.id));
  for (const key of thumbCache.keys()) if (!validIds.has(key)) thumbCache.delete(key);
  for (const key of previewCache.keys()) if (!validIds.has(key)) previewCache.delete(key);
  if (selectedPhotoId && !validIds.has(selectedPhotoId)) {
    selectedPhotoId = '';
    resetFlow();
  }
  // Newly received originals are selected automatically so the next step is one click away.
  if (!selectedPhotoId && photos.length) selectedPhotoId = photos[0].id;

  el('count').textContent = String(photos.length);
  const enterBtn = el('goto-studio');
  enterBtn.disabled = !photos.length;
  enterBtn.title = t(photos.length ? 'pair.enterStudio' : 'pair.enterDisabled');
  const container = el('photos');
  if (!photos.length) {
    container.innerHTML = `
      <div class="empty">
        <svg class="empty-art" viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <g stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M32 27 C29 20 31 12 32 12 C33 12 35 20 32 27"></path>
            <path d="M34 28 C40 23 48 24 48 27 C48 30 40 32 34 30"></path>
            <path d="M33 33 C38 37 38 44 35 45 C32 46 30 39 31 33"></path>
            <path d="M29 33 C29 39 25 44 22 43 C20 40 23 34 29 32"></path>
            <path d="M29 27 C24 26 20 21 22 18 C26 18 30 22 31 27"></path>
            <path d="M32 27 C32 38 32 48 32 56"></path>
            <path d="M31 47 C27 42 21 42 19 46"></path>
            <path d="M19 46 C22 49 27 50 31 48"></path>
          </g>
          <circle cx="32" cy="30" r="2.6" fill="currentColor"></circle>
        </svg>
        <strong>${escapeHtml(t('left.emptyTitle'))}</strong>
        <span>${escapeHtml(t('left.emptyDesc'))}</span>
      </div>`;
  } else {
    container.innerHTML = photos.map((p) => `
      <div class="photo-item ${p.id === selectedPhotoId ? 'active' : ''}">
        ${p.id === selectedPhotoId ? `<span class="photo-badge" data-i18n="left.currentBadge">${escapeHtml(t('left.currentBadge'))}</span>` : ''}
        <div class="photo-thumb" data-thumb-id="${escapeHtml(p.id)}" data-activate="${escapeHtml(p.id)}">${safeImageSrc(p.thumb) ? `<img src="${escapeHtml(safeImageSrc(p.thumb))}" alt="" />` : escapeHtml(t('left.thumbPending'))}</div>
        <div class="photo-info" data-activate="${escapeHtml(p.id)}">
          <div class="photo-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</div>
          <div class="photo-meta">${formatBytes(p.size)} · ${formatTime(p.receivedAt, I18n.locale())}</div>
        </div>
        <div class="photo-actions">
          <button class="remove-btn" data-remove="${escapeHtml(p.id)}" type="button" data-i18n-title="left.removeTitle" title="${escapeHtml(t('left.removeTitle'))}" data-i18n="left.remove">${escapeHtml(t('left.remove'))}</button>
        </div>
      </div>`).join('');
  }
  renderCountdown();
  renderSelected();

  for (const p of photos) {
    if (p.thumb) continue;
    void Promise.resolve(thumbCache.get(p.id) || window.huajiDesktop.getThumb(p.id))
      .then((bytes) => (typeof bytes === 'string' ? bytes : bytes && decodeThumb(p.id, bytes, 320)))
      .then((url) => {
        if (!url) return;
        const slot = el('photos').querySelector(`[data-thumb-id="${CSS.escape(p.id)}"]`);
        const safe = safeImageSrc(url);
        if (slot && safe) slot.innerHTML = `<img src="${escapeHtml(safe)}" alt="" />`;
      })
      .catch(() => {
        const slot = el('photos').querySelector(`[data-thumb-id="${CSS.escape(p.id)}"]`);
        if (slot) slot.textContent = t('left.thumbUnsupported');
      });
  }
  renderProgress();
}

async function decodeThumb(id, bytes, maxSide) {
  if (thumbCache.has(id)) return thumbCache.get(id);
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const url = canvas.toDataURL('image/png');
  thumbCache.set(id, url);
  return url;
}

async function getModelPreview(id) {
  if (previewCache.has(id)) return previewCache.get(id);
  const bytes = await window.huajiDesktop.getModelImage(id);
  if (!bytes) throw new Error(t('error.modelPreviewMissing'));
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const url = canvas.toDataURL('image/jpeg', 0.86);
  previewCache.set(id, url);
  return url;
}

function selectedPhoto() {
  return (current?.photos || []).find((p) => p.id === selectedPhotoId) || null;
}

function renderSelected() {
  const photo = selectedPhoto();
  const ready = Boolean(photo && settings?.configured);
  setSub('nav-studio-sub', t(photo ? 'status.count' : 'studio.noFlower'));
  el('identify-btn').disabled = !ready || busy;
  el('create-btn').disabled = !ready || busy;
  renderRenderButton();
  renderProgress();
  updateFlowSummary();
  setCanvasView(canvasView);
  const preview = el('selected-preview');
  if (!photo) {
    el('selected-meta').textContent = t('canvas.noPhoto');
    preview.className = 'selected-preview empty-sm';
    preview.innerHTML = `${t('canvas.emptySelect')}<button class="btn btn-ghost btn-sm" data-goto-pair type="button">${escapeHtml(t('canvas.emptyGoPair'))}</button>`;
    return;
  }
  preview.className = 'selected-preview';
  el('selected-meta').textContent = `${formatBytes(photo.size)} · ${formatTime(photo.receivedAt, I18n.locale())}`;
  const src = photo.thumb || thumbCache.get(photo.id) || '';
  const safeSrc = safeImageSrc(src);
  preview.innerHTML = safeSrc
    ? `<img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(t('canvas.photoAlt'))}" />`
    : `<div class="empty-sm">${escapeHtml(t('canvas.previewFallback', { name: photo.name }))}</div>`;
  if (src) {
    void getModelPreview(photo.id).then((big) => {
      const img = preview.querySelector('img');
      if (img && selectedPhotoId === photo.id) img.src = big;
    }).catch(() => {});
  }
}

/* ---------- Identify & visual description (legacy hidden buttons, kept for compatibility) ---------- */
function renderIdentifyResult(result) {
  const s = result.structured || {};
  const name = I18n.flowerName(firstCleanValue(s.commonName, s.title, t('flower.default')));
  const family = firstCleanValue(s.family, '');
  const latin = firstCleanValue(s.latinName, '');
  const traits = (Array.isArray(s.traits) ? s.traits : []).filter(firstCleanValue).slice(0, 3);
  const note = firstCleanValue(s.note, '');
  const about = traits.length ? traits.join(I18n.lang() === 'zh' ? '、' : ', ') : note.slice(0, 48);
  el('identify-result').innerHTML = `
    <div class="result-head"><strong>${escapeHtml(name)}</strong>${family ? `<span class="muted">${escapeHtml(family)}</span>` : ''}</div>
    ${about ? `<p class="result-plain">${escapeHtml(about)}${latin ? ` <span class="muted">· ${escapeHtml(latin)}</span>` : ''}</p>` : ''}`;
  el('identify-result').hidden = false;
  updateFlowSummary();
  setFlowState('state-identify', t('state.done'), 'done');
}

function renderCreateResult() {
  if (el('prompt-edit')) el('prompt-edit').value = currentPrompt();
  el('create-result').innerHTML = `<p class="result-plain">${escapeHtml(t('tuning.planReady'))}</p>`;
  updateTuningSummary();
  setFlowState('state-create', t('state.generated'), 'done');
}

async function runIdentify() {
  const photo = selectedPhoto();
  if (!photo || busy) return false;
  busy = true;
  renderSelected();
  renderProgress();
  const btn = el('identify-btn');
  btn.textContent = t('msg.identifyWorking');
  setFlowState('state-identify', t('state.identifying'), 'busy');
  setMsg('identify-msg', t('msg.identifyRunning'));
  let ok = false;
  try {
    const imageDataUrl = await getModelPreview(photo.id);
    const result = await window.huajiDesktop.runAi({
      task: 'identify',
      imageDataUrl,
      language: I18n.lang(),
    });
    lastIdentify = result;
    renderIdentifyResult(result);
    setMsg('identify-msg', t('msg.identifyDone', { seconds: (result.elapsedMs / 1000).toFixed(1) }), true);
    ok = true;
  } catch (err) {
    handleAiFailure('identify-msg', 'state-identify', 'state.identifyFailed', err);
  } finally {
    busy = false;
    btn.textContent = t('msg.identifyBtn');
    renderSelected();
  }
  return ok;
}

async function runCreate() {
  const photo = selectedPhoto();
  if (!photo || busy) return false;
  busy = true;
  promptDirty = false;
  renderSelected();
  renderProgress();
  const btn = el('create-btn');
  btn.textContent = t('msg.createWorking');
  setFlowState('state-create', t('state.creating'), 'busy');
  setMsg('create-msg', t('msg.createRunning'));
  let ok = false;
  try {
    const imageDataUrl = await getModelPreview(photo.id);
    const reference = lastIdentify ? JSON.stringify(lastIdentify.structured || lastIdentify.text) : '';
    const result = await window.huajiDesktop.runAi({
      task: 'create',
      imageDataUrl,
      style: el('style').value,
      aspect: el('aspect').value,
      language: I18n.lang(),
      reference,
    });
    lastCreate = result;
    renderCreateResult();
    setMsg('create-msg', t('msg.createDone', { seconds: (result.elapsedMs / 1000).toFixed(1) }), true);
    ok = true;
  } catch (err) {
    handleAiFailure('create-msg', 'state-create', 'state.createFailed', err);
  } finally {
    busy = false;
    btn.textContent = t('msg.createBtn');
    renderSelected();
  }
  return ok;
}

/* ---------- Local wallpaper rendering ---------- */
function choiceFromControls() {
  const s = lastCreate?.structured || {};
  return {
    flower: firstCleanValue(lastIdentify?.structured?.commonName, s.title, s.commonName, 'one single flower'),
    style: el('style')?.value,
    composition: el('composition')?.value,
    background: el('background')?.value,
    wish: (el('wish-edit')?.value || '').trim() || (promptDirty ? String(el('prompt-edit')?.value || '') : ''),
    negative: String(el('negative-edit')?.value || '').trim(),
    singleFlower: !el('single-flower') || el('single-flower').checked,
  };
}

function currentPrompt() {
  return Prompt.planPrompt(choiceFromControls());
}

function currentNegative() {
  return Prompt.planNegative(choiceFromControls());
}

function renderRenderButton() {
  const btn = el('render-btn');
  if (!btn) return;
  const photo = selectedPhoto();
  const canRender = !rendering && Boolean(sdStatus?.available) && Boolean(photo) && Boolean(settings?.configured);
  btn.disabled = !canRender;
  btn.textContent = t(rendering ? 'main.rendering' : lastWallpaper ? 'main.renderAgain' : 'main.render');

  let reason = '';
  if (!photo) reason = t('render.noPhoto');
  else if (!settings?.configured || !modelReady) reason = t('render.engineNotEnabled');
  else if (sdStatus && !sdStatus.available) reason = sdStatus.reason || t('render.engineUnready');
  btn.title = reason || t('render.clickHint');
  const msg = el('render-msg');
  if (msg && (reason || lastDisabledReason)) {
    if (reason) {
      if (!msg.textContent || msg.textContent === lastDisabledReason || msg.classList.contains('ok')) {
        msg.textContent = reason;
        msg.className = 'msg';
      }
    } else if (msg.textContent === lastDisabledReason) {
      msg.textContent = '';
      msg.className = 'msg';
    }
  }
  lastDisabledReason = reason;
}

let sdModel = { available: false, downloading: false, received: 0, total: 0, percent: 0 };

function renderSdModelCard() {
  const btn = el('download-sd-model');
  const cancel = el('cancel-sd-download');
  const state = el('sd-model-state');
  if (state) {
    if (sdModel.downloading) {
      const received = formatBytes(sdModel.received);
      const total = formatBytes(sdModel.total);
      state.textContent = sdModel.received
        ? t('models.sdDownloading', { percent: sdModel.percent, received, total })
        : t('models.sdDownloadStarting');
    } else if (sdModel.available) {
      state.textContent = t('models.sdInstalled');
    } else {
      state.textContent = '';
    }
  }
  if (btn) {
    btn.hidden = sdModel.available || sdModel.downloading;
    btn.disabled = sdModel.downloading;
    btn.textContent = sdModel.available ? t('models.sdInstalled') : t('models.sdDownload');
  }
  if (cancel) cancel.hidden = !sdModel.downloading;
}

async function probeSdModel() {
  try {
    sdModel = await window.huajiDesktop.sdModelState();
  } catch {
    sdModel = { available: false, downloading: false, received: 0, total: 0, percent: 0 };
  }
  renderSdModelCard();
  return sdModel;
}

async function startSdModelDownload() {
  if (sdModel.downloading) return;
  sdModel = { ...sdModel, downloading: true, received: 0, percent: 0 };
  renderSdModelCard();
  setMsg('settings-msg', t('models.sdDownloadStarting'));
  try {
    const done = await window.huajiDesktop.downloadSdModel();
    sdModel = done;
    renderSdModelCard();
    setMsg('settings-msg', t('models.sdInstalled'), true);
    await probeRenderer(true);
    await probeSdModel();
  } catch (err) {
    sdModel = { ...sdModel, downloading: false };
    renderSdModelCard();
    setMsg('settings-msg', friendlyError(err) || t('models.sdMissingHint'), false, true);
  }
}

async function probeRenderer(quiet = false) {
  try {
    sdStatus = await window.huajiDesktop.wallpaperStatus();
  } catch {
    sdStatus = { available: false, model: '', sizeBytes: 0, reason: t('render.sdUnavailable') };
  }
  // A missing render model is a download action, not an error.
  if (!sdStatus.available && !sdModel.available) {
    sdStatus.reason = sdStatus.reason || t('models.sdMissingHint');
  }
  const chip = el('sd-status');
  if (chip) {
    chip.textContent = sdStatus.available ? t('render.sdChipIdle') : (sdStatus.reason || t('render.sdChipNotReady'));
    chip.className = sdStatus.available ? 'chip ok' : 'chip warn';
  }
  renderRenderButton();
  renderProgress();
  if (!quiet && !sdStatus.available) setMsg('render-msg', sdStatus.reason || t('render.sdUnavailable'));
  return Boolean(sdStatus.available);
}

function renderWallpaperResult(wp) {
  lastWallpaper = wp;
  renderFailed = false;
  const box = el('render-result');
  box.hidden = false;
  const safeWp = safeImageSrc(wp.dataUrl);
  box.innerHTML = safeWp
    ? `<div class="render-preview"><img src="${escapeHtml(safeWp)}" alt="${escapeHtml(t('canvas.renderAlt'))}" /></div>`
    : '';
  const spec = el('canvas-spec');
  const useLabel = el('aspect')?.selectedOptions[0]?.textContent.trim() || t('canvas.wallpaper');
  if (spec) spec.textContent = t('canvas.spec', { use: useLabel, seconds: (wp.elapsedMs / 1000).toFixed(0) });
  setFlowState('state-create', t('state.generated'), 'done');
  setCanvasView('wallpaper');
  renderProgress();
}

async function runRender() {
  if (rendering || busy) return;
  renderFailed = false;
  const photo = selectedPhoto();
  if (!photo) { setMsg('render-msg', t('render.identifyFirst')); return; }
  if (!settings?.configured || !modelReady) { setMsg('render-msg', t('render.enableEngine')); return; }
  if (!sdStatus) await probeRenderer(true);
  if (!sdStatus?.available) { setMsg('render-msg', sdStatus?.reason || t('render.sdUnavailable')); return; }
  // One-click path: recognize the flower, then draw from the plain-language choices.
  if (!lastIdentify && !await runIdentify()) return;
  renderCreateResult();
  const prompt = currentPrompt();
  if (el('prompt-edit')) el('prompt-edit').value = prompt;

  rendering = true;
  renderRenderButton();
  renderProgress();
  setMsg('render-msg', t('render.wait'));
  const chip = el('sd-status');
  if (chip) { chip.textContent = t('render.sdChipWorking'); chip.className = 'chip warn'; }
  try {
    const wp = await window.huajiDesktop.generateWallpaper({
      prompt,
      negativePrompt: currentNegative(),
      aspect: el('aspect').value,
      style: el('style').value,
      steps: 5,
    });
    renderWallpaperResult(wp);
    setMsg('render-msg', t('render.done', { seconds: (wp.elapsedMs / 1000).toFixed(0) }), true);
    await loadSettings();
    if (window.huajiDesktop.wallpaperStatus) void probeRenderer(true);
  } catch (err) {
    const raw = String(err?.message || err || '')
      .replace(/^Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^Error:\s*/i, '').trim();
    setMsg('render-msg', raw.slice(0, 200) || t('render.failFallback'), false, true);
    renderFailed = true;
    setFlowState('state-render', t('state.renderFailed'), 'err');
  } finally {
    rendering = false;
    renderProgress();
    await probeRenderer(true);
    renderRenderButton();
  }
}

function saveWallpaper(wp) {
  if (!wp?.dataUrl) return;
  const a = document.createElement('a');
  a.href = wp.dataUrl;
  a.download = `petalshot-wallpaper-${wp.id}.jpg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/* ---------- Engine settings ---------- */
function presetItem(key) {
  return presets[key] || {
    key, sub: presets.custom?.sub || 'HTTPS', provider: 'openai-compatible', baseUrl: '', defaultModel: '',
  };
}

function renderPresets() {
  el('presets').innerHTML = presetOrder.map((key) => {
    const p = presetItem(key);
    return `<button class="preset ${key === activePreset ? 'active' : ''}" data-preset="${escapeHtml(key)}" type="button">${escapeHtml(t(`preset.${key}.label`))}<small>${escapeHtml(p.sub)}</small></button>`;
  }).join('');
}

function applyPreset(key, keepValues = false) {
  activePreset = key in presets ? key : presetOrder[presetOrder.length - 1];
  const p = presetItem(activePreset);
  renderPresets();
  el('preset-hint').textContent = t(`preset.${activePreset}.hint`);
  el('key-field').hidden = p.provider === 'ollama';
  el('clear-key').hidden = !settings?.hasApiKey;
  const consentLabel = el('m-consent').closest('.consent');
  if (consentLabel) consentLabel.hidden = p.provider === 'ollama';
  const advancedFold = document.querySelector('.advanced-fold');
  if (advancedFold && p.provider !== 'ollama') advancedFold.open = true;
  if (p.provider === 'ollama') el('m-consent').checked = false;
  if (!keepValues) {
    el('m-base').value = p.baseUrl;
    el('m-model').value = p.defaultModel;
    el('m-key').value = '';
  }
}

function renderSettings(s) {
  settings = s;
  if (s.uiLanguage && s.uiLanguage !== I18n.lang()) el('language').value = s.uiLanguage;
  setSub('nav-models-sub', t(s.configured ? 'models.subConfigured' : 'models.subUnconfigured'));
  activePreset = activePreset in presets ? activePreset : (s.preset in presets ? s.preset : presetOrder[presetOrder.length - 1]);
  applyPreset(activePreset, true);
  el('m-base').value = s.baseUrl || '';
  el('m-model').value = s.model || '';
  el('m-temp').value = String(s.temperature ?? 0.4);
  el('m-consent').checked = Boolean(s.allowCloudImageSend);
  el('key-state').textContent = s.hasApiKey
    ? t(s.keyEncryption === 'encrypted' ? 'models.keyEncrypted' : 'models.keyPlain')
    : t('models.keyNone');
  el('clear-key').hidden = !s.hasApiKey;
  el('model-summary').innerHTML = `
    <span class="badge">${escapeHtml(t(s.provider === 'ollama' ? 'models.summaryLocal' : 'models.summaryCloud'))}</span><br />
    <b>${escapeHtml(s.model || t('models.summaryNoModel'))}</b><br />
    <span class="muted">${escapeHtml(s.baseUrl || t('models.summaryNoUrl'))}</span><br />
    <span class="muted">${escapeHtml(t(s.provider === 'ollama'
      ? 'models.summaryPrivate'
      : s.allowCloudImageSend ? 'models.summaryAuthorized' : 'models.summaryNotAuthorized'))} · ${escapeHtml(t(s.configured ? 'models.summaryReady' : 'models.summaryIncomplete'))}</span>`;
  renderSelected();
  renderProgress();
  return s;
}

async function loadSettings() {
  const s = await window.huajiDesktop.getModelSettings();
  return renderSettings(s);
}

async function saveSettings(showMessage = true) {
  const p = presetItem(activePreset);
  const apiKey = el('m-key').value.trim();
  const input = {
    preset: activePreset,
    provider: p.provider,
    baseUrl: el('m-base').value.trim(),
    model: el('m-model').value.trim(),
    temperature: Number(el('m-temp').value),
    allowCloudImageSend: el('m-consent').checked,
    uiLanguage: I18n.lang(),
  };
  if (apiKey) input.apiKey = apiKey;
  const s = await window.huajiDesktop.saveModelSettings(input);
  el('m-key').value = '';
  renderSettings(s);
  if (showMessage) setMsg('settings-msg', t('models.saved'), true);
  return s;
}

async function testConnection() {
  setMsg('settings-msg', t('models.testing'));
  try {
    await saveSettings(false);
    const res = await window.huajiDesktop.testModelConnection();
    modelReady = Boolean(res.ok);
    setMsg('settings-msg', res.message, res.ok);
    setSub('nav-models-sub', t(res.ok ? 'models.subConnected' : settings?.configured ? 'models.subUnconnected' : 'models.subUnconfigured'));
    const box = el('models-found');
    if (res.models && res.models.length) {
      box.hidden = false;
      box.innerHTML = `<div class="muted">${escapeHtml(t('models.modelChipHint'))}</div><div class="tags">${res.models.slice(0, 30).map((m) => `<button class="model-chip" data-select-model="${escapeHtml(m)}" type="button">${escapeHtml(m)}</button>`).join('')}</div>`;
    } else {
      box.hidden = true;
    }
  } catch (err) {
    setMsg('settings-msg', err.message || t('models.testFailed'));
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* needs document focus; use the desktop clipboard */ }
  try {
    return Boolean(await window.huajiDesktop.copyText(text));
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

function applyTranslations() {
  I18n.applyStatic();
  if (current) render(current);
  if (settings) renderSettings(settings);
  renderSelected();
  renderProgress();
  if (el('toggle-tuning')) {
    const open = !el('flow-create').hidden;
    el('toggle-tuning').textContent = t(open ? 'main.tuningClose' : 'main.tuningOpen');
  }
  renderPresets();
  applyPreset(activePreset, true);
}

/* ---------- Events ---------- */
el('rotate').addEventListener('click', async () => render(await window.huajiDesktop.rotatePairing()));
el('clear').addEventListener('click', async () => render(await window.huajiDesktop.clearPhotos()));
el('goto-studio').addEventListener('click', () => {
  if (!current?.photos?.length) return;
  if (!selectedPhotoId) selectedPhotoId = current.photos[0].id;
  renderSelected();
  switchTab('studio');
});
el('identify-btn').addEventListener('click', () => void runIdentify());
el('create-btn').addEventListener('click', () => void runCreate());
el('render-btn').addEventListener('click', () => void runRender());
el('toggle-tuning').addEventListener('click', () => {
  const fold = el('flow-create');
  const open = fold.hidden;
  fold.hidden = !open;
  el('toggle-tuning').textContent = t(open ? 'main.tuningClose' : 'main.tuningOpen');
  el('toggle-tuning').setAttribute('aria-expanded', String(open));
  if (open) {
    if (!el('prompt-edit').value.trim()) el('prompt-edit').value = currentPrompt();
    updateTuningSummary();
  }
});
el('language').addEventListener('change', async (event) => {
  const select = event.currentTarget;
  try {
    const bundle = await window.huajiDesktop.setLanguage(select.value);
    I18n.init(bundle);
    if (settings) settings.uiLanguage = bundle.lang;
    applyTranslations();
  } catch {
    select.value = I18n.lang();
  }
});
el('prompt-edit').addEventListener('input', () => { promptDirty = true; });
for (const id of ['style', 'composition', 'background', 'aspect', 'wish-edit', 'single-flower']) {
  el(id)?.addEventListener('input', updateTuningSummary);
  el(id)?.addEventListener('change', updateTuningSummary);
}
el('reroll-seed').addEventListener('click', () => {
  el('seed-edit').value = '';
  lastWallpaper = null;
  void runRender();
});
el('open-wallpapers').addEventListener('click', () => {
  if (lastWallpaper?.path) void window.huajiDesktop.revealWallpaper(lastWallpaper.path);
  else setMsg('render-msg', t('render.noResult'));
});
for (const id of ['canvas-actions', 'render-result']) {
  el(id)?.addEventListener('click', (event) => {
    if (event.target.closest('[data-download-wallpaper]')) return saveWallpaper(lastWallpaper);
    if (event.target.closest('[data-reveal-wallpaper]')) return void window.huajiDesktop.revealWallpaper(lastWallpaper?.path || '');
    if (event.target.closest('[data-render-again]')) { lastWallpaper = null; return void runRender(); }
  });
}
el('save-settings').addEventListener('click', () => void saveSettings().catch((e) => setMsg('settings-msg', e.message || t('models.saveFailed'))));
el('test-connection').addEventListener('click', () => void testConnection());
el('quick-local').addEventListener('click', async () => {
  const btn = el('quick-local');
  btn.disabled = true;
  btn.textContent = t('models.quickWorking');
  try {
    applyPreset('ollama');
    await saveSettings(false);
    const res = await window.huajiDesktop.testModelConnection();
    modelReady = Boolean(res.ok);
    setSub('nav-models-sub', t(res.ok ? 'models.subConnected' : 'models.subUnconnected'));
    setMsg('settings-msg', res.ok ? t('models.quickReady') : (friendlyError(new Error(res.message)) || t('models.quickFailed')), res.ok);
    renderProgress();
  } catch (err) {
    modelReady = false;
    setMsg('settings-msg', friendlyError(err));
    renderProgress();
  } finally {
    btn.disabled = false;
    btn.textContent = t('models.quickBtn');
  }
});
el('go-models').addEventListener('click', () => switchTab('models'));
el('retry-probe').addEventListener('click', () => void probeModel(false));
el('download-sd-model').addEventListener('click', () => void startSdModelDownload());
el('cancel-sd-download').addEventListener('click', async () => {
  try { sdModel = await window.huajiDesktop.cancelSdDownload(); } catch { /* ignore */ }
  renderSdModelCard();
});
if (window.huajiDesktop.onSdModelProgress) {
  window.huajiDesktop.onSdModelProgress((state) => {
    sdModel = state;
    renderSdModelCard();
  });
}
el('clear-key').addEventListener('click', async () => {
  const p = presetItem(activePreset);
  const s = await window.huajiDesktop.saveModelSettings({
    preset: activePreset, provider: p.provider, baseUrl: el('m-base').value.trim(),
    model: el('m-model').value.trim(), temperature: Number(el('m-temp').value),
    allowCloudImageSend: el('m-consent').checked, clearApiKey: true,
    uiLanguage: I18n.lang(),
  });
  renderSettings(s);
  setMsg('settings-msg', t('models.clearKeyDone'), true);
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const qsStep = event.target.closest?.('[data-qs]');
  if (qsStep) { event.preventDefault(); jumpToStep(qsStep.dataset.qs); }
});

document.addEventListener('click', async (event) => {
  const qsStep = event.target.closest('[data-qs]');
  if (qsStep) return jumpToStep(qsStep.dataset.qs);
  const canvasTab = event.target.closest('[data-canvas]');
  if (canvasTab && !canvasTab.disabled) return setCanvasView(canvasTab.dataset.canvas);
  const tab = event.target.closest('[data-tab]');
  if (tab) return switchTab(tab.dataset.tab);
  const preset = event.target.closest('[data-preset]');
  if (preset) return applyPreset(preset.dataset.preset);
  const modelChip = event.target.closest('[data-select-model]');
  if (modelChip) {
    el('m-model').value = modelChip.dataset.selectModel;
    return void saveSettings(false);
  }
  const activate = event.target.closest('[data-activate]');
  if (activate) {
    if (selectedPhotoId !== activate.dataset.activate) {
      selectedPhotoId = activate.dataset.activate;
      resetFlow();
    }
    render(current);
    switchTab('studio');
    return;
  }
  const gotoModels = event.target.closest('[data-goto-models]');
  if (gotoModels) return switchTab('models');
  const copyOllama = event.target.closest('[data-copy-ollama]');
  if (copyOllama) {
    const ok = await copyText('ollama pull moondream');
    copyOllama.textContent = t(ok ? 'readiness.copiedCmd' : 'readiness.copyFail');
    setTimeout(() => { copyOllama.textContent = t('readiness.copyCmd'); }, 1600);
    return;
  }
  if (event.target.closest('[data-open-ollama]')) {
    return void window.huajiDesktop.openExternal('https://ollama.com/download');
  }
  const gotoPair = event.target.closest('[data-goto-pair]');
  if (gotoPair) return switchTab('pair');
  const gotoCreate = event.target.closest('[data-goto-create]');
  if (gotoCreate) {
    el('flow-create').scrollIntoView({ behavior: 'smooth', block: 'center' });
    el('create-btn').focus({ preventScroll: true });
    return;
  }
  const remove = event.target.closest('[data-remove]');
  if (remove) return render(await window.huajiDesktop.removePhoto(remove.dataset.remove));
  const copy = event.target.closest('[data-copy]');
  if (copy) {
    await copyText(copy.dataset.copy);
    copy.textContent = t('pair.copied');
    setTimeout(() => { copy.textContent = t('pair.copy'); }, 1500);
    return;
  }
  if (event.target.closest('[data-copy-plan]')) {
    const ok = await copyText(JSON.stringify(lastCreate?.structured || {}, null, 2));
    if (ok) setMsg('create-msg', t('msg.copiedPlan'), true);
    return;
  }
  if (event.target.closest('[data-copy-prompt]')) {
    const ok = await copyText(String(lastCreate?.structured?.prompt || ''));
    if (ok) setMsg('create-msg', t('msg.copiedPrompt'), true);
  }
});

/* ---------- Bootstrap ---------- */
async function bootstrap() {
  const bundle = await window.huajiDesktop.getTranslations();
  I18n.init(bundle);
  presets = bundle.presets || {};
  presetOrder = bundle.presetOrder || Object.keys(presets);
  el('language').value = bundle.lang;
  window.huajiDesktop.onState(render);
  const [state] = await Promise.all([window.huajiDesktop.getState(), loadSettings()]);
  render(state);
  void probeModel(true);
  void probeRenderer(true);
  void probeSdModel();
}
void bootstrap();
setInterval(renderCountdown, 1000);
