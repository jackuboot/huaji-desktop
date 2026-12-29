const el = (id) => document.getElementById(id);
const SESSION_KEY = 'huaji.ios.session';
const MAX_BYTES = 30 * 1024 * 1024;

let token = '';
let expiresAt = 0;
let pairedDevice = null;
let selected = null;
let previewUrl = '';
let pollTimer = 0;
let busy = false;
const historyItems = [];

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const formatBytes = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
const formatTime = (ts) => new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });

const errorText = (status, fallback) => ({
  400: '请求格式不正确，请重试',
  401: '配对码不正确或已失效，请核对电脑屏幕',
  410: '配对码已过期，请在电脑上重新生成',
  413: '原图超过 30MB，请换一张较小的照片',
  415: '请选择图片文件',
  429: '尝试次数过多，请在电脑上重新生成配对码',
}[status] || fallback);

function deviceInfo() {
  const ua = navigator.userAgent;
  const isPad = /iPad|Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const model = isPad ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /iPod/.test(ua) ? 'iPod touch' : 'Apple 设备';
  const match = ua.match(/OS (\d+)[_.](\d+)/);
  const os = match ? `iOS ${match[1]}.${match[2]}` : 'iOS / Safari';
  return {
    model,
    os,
    screen: `${window.screen.width}×${window.screen.height}`,
    language: navigator.language || 'zh-CN',
  };
}

async function postJson(url, body, headers = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || errorText(res.status, '连接失败')), { status: res.status });
  return data;
}

function setLink(state, title, detail = '') {
  el('link-card').hidden = false;
  el('link-dot').className = `dot ${state}`;
  el('link-title').textContent = title;
  el('link-detail').innerHTML = detail;
  el('link-detail').hidden = !detail;
  el('unlink-btn').hidden = state !== 'live';
}

function clearSession() {
  token = '';
  expiresAt = 0;
  pairedDevice = null;
  clearInterval(pollTimer);
  pollTimer = 0;
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* private mode */ }
}

function showPairPanel(message = '') {
  clearSession();
  el('panel-pair').hidden = false;
  el('panel-send').hidden = true;
  el('panel-receipt').hidden = true;
  el('pair-msg').textContent = message;
}

function renderCountdown() {
  if (!expiresAt || !token) return;
  const ms = Math.max(0, expiresAt - Date.now());
  const total = Math.ceil(ms / 1000);
  el('countdown').textContent = ms
    ? `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
    : '已过期';
}

function renderLinkDetail() {
  const d = pairedDevice;
  if (!d) return;
  el('link-detail').hidden = false;
  el('link-detail').innerHTML = [
    `<div>手机：<strong>${escapeHtml(d.model)} · ${escapeHtml(d.os)}</strong> · ${escapeHtml(d.screen)}</div>`,
    `<div>电脑：<strong>已确认握手</strong> · ${formatTime(d.pairedAt)}</div>`,
  ].join('');
}

function enterPaired(data) {
  token = data.token;
  expiresAt = data.expiresAt;
  pairedDevice = data.device || deviceInfo();
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, expiresAt, device: pairedDevice }));
  } catch { /* private mode */ }
  el('panel-pair').hidden = true;
  el('panel-send').hidden = false;
  el('panel-receipt').hidden = false;
  setLink('live', '已连上这台电脑');
  renderLinkDetail();
  renderCountdown();
  startPolling();
}

async function pair(code, fromScan = false) {
  busy = true;
  if (fromScan) setLink('', '扫一扫已识别 · 正在与电脑握手…');
  el('pair-btn').disabled = true;
  const msg = el('pair-msg');
  msg.textContent = '正在配对…';
  try {
    const data = await postJson('/api/pair', { code, device: deviceInfo() });
    if (fromScan && location.search) history.replaceState(null, '', location.pathname);
    enterPaired(data);
    msg.textContent = '';
    return true;
  } catch (err) {
    msg.textContent = err.message || '无法连接电脑，请确认手机与电脑在同一 Wi-Fi';
    if (fromScan) setLink('dead', '扫码配对未完成', `<div>${escapeHtml(msg.textContent)}</div>`);
    return false;
  } finally {
    busy = false;
    el('pair-btn').disabled = false;
  }
}

async function startPolling() {
  clearInterval(pollTimer);
  const check = async () => {
    if (!token) return;
    try {
      const res = await fetch('/api/status', {
        headers: { 'X-Pair-Token': token },
        cache: 'no-store',
      });
      if (!res.ok) return;
      const status = await res.json();
      if (!status.active || typeof status.device === 'undefined') {
        showPairPanel('电脑端已重新生成配对码或已关闭，请重新扫码连接');
        setLink('dead', '电脑端连接已结束');
        return;
      }
      if (status.photoCount > 0) {
        el('receipt-body').dataset.computerCount = String(status.photoCount);
      }
    } catch { /* transient Wi-Fi drop; keep current UI */ }
  };
  await check();
  pollTimer = window.setInterval(check, 4000);
}

el('code').addEventListener('input', () => {
  el('code').value = el('code').value.replace(/\D/g, '').slice(0, 6);
});

el('pair-btn').addEventListener('click', () => {
  const code = el('code').value.trim();
  if (code.length !== 6) {
    el('pair-msg').textContent = '请输入电脑屏幕上的 6 位数字';
    return;
  }
  void pair(code, false);
});

el('unlink-btn').addEventListener('click', () => {
  showPairPanel('已断开。需要再次连接时，用 iPhone 相机重新扫描电脑上的二维码。');
  setLink('', '等待重新扫码');
});

function chooseFile(file) {
  if (!file) return;
  if (file.size > MAX_BYTES) {
    el('send-msg').className = 'msg';
    el('send-msg').textContent = '原图超过 30MB，请换一张较小的照片';
    return;
  }
  selected = file;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  el('preview-img').src = previewUrl;
  el('file-info').textContent = `${file.name || 'flower.jpg'} · ${formatBytes(file.size)} · ${file.type || '未知格式'}`;
  el('preview').hidden = false;
  el('send-btn').disabled = false;
  el('send-msg').textContent = '';
}

el('pick-album').addEventListener('change', (e) => chooseFile(e.target.files && e.target.files[0]));
el('pick-camera').addEventListener('change', (e) => chooseFile(e.target.files && e.target.files[0]));

function renderHistory() {
  el('history').innerHTML = historyItems.slice(0, 5).map((item) =>
    `<div><b>${escapeHtml(item.name)}</b><span>${escapeHtml(item.time)}</span></div>`
  ).join('');
}

el('send-btn').addEventListener('click', () => {
  if (!selected || !token || busy) return;
  busy = true;
  const file = selected;
  const note = el('note').value.trim();
  const btn = el('send-btn');
  const msg = el('send-msg');
  const progressWrap = el('progress-wrap');
  const progressBar = el('progress-bar');
  btn.disabled = true;
  msg.className = 'msg';
  msg.textContent = '正在把原图直传到电脑…';
  progressWrap.hidden = false;
  progressBar.style.width = '0%';
  el('progress-text').textContent = '0%';

  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/photo');
  xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
  xhr.setRequestHeader('X-Pair-Token', token);
  xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name || 'flower.jpg'));
  xhr.setRequestHeader('X-File-Note', encodeURIComponent(note));
  xhr.timeout = 120000;
  xhr.upload.onprogress = (event) => {
    if (!event.lengthComputable) return;
    const pct = Math.min(99, Math.round((event.loaded / event.total) * 100));
    progressBar.style.width = `${pct}%`;
    el('progress-text').textContent = `${pct}%`;
  };
  xhr.onload = () => {
    busy = false;
    progressBar.style.width = '100%';
    el('progress-text').textContent = '100%';
    let data = {};
    try { data = JSON.parse(xhr.responseText); } catch { /* ignore */ }
    if (xhr.status !== 200) {
      msg.textContent = data.error || errorText(xhr.status, '直传失败，请确认手机与电脑仍在同一 Wi-Fi');
      btn.disabled = false;
      return;
    }
    msg.className = 'msg ok';
    msg.textContent = `${data.ack || '电脑已接收原图'} · ${formatBytes(file.size)}`;
    const receipt = el('receipt-body');
    receipt.className = 'receipt-body ok';
    receipt.innerHTML = [
      `<div>${escapeHtml(data.ack || '电脑已接收原图')} · ${formatTime(data.receivedAt)}</div>`,
      `<div>文件：<strong>${escapeHtml(file.name || 'flower.jpg')}</strong> · ${formatBytes(file.size)}</div>`,
      note ? `<div>附言：「${escapeHtml(data.note || note)}」已同步显示在电脑上</div>` : '',
      `<div>电脑内存现有 <strong>${data.photoCount}</strong> 张原图 · 关闭电脑端即清空</div>`,
    ].join('');
    historyItems.unshift({ name: file.name || 'flower.jpg', time: formatTime(data.receivedAt) });
    renderHistory();
    selected = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = '';
    el('preview').hidden = true;
    el('send-btn').disabled = true;
    el('note').value = '';
    el('pick-album').value = '';
    el('pick-camera').value = '';
    setTimeout(() => { progressWrap.hidden = true; }, 900);
  };
  xhr.onerror = () => {
    busy = false;
    msg.textContent = '直传中断，请确认手机与电脑仍在同一 Wi-Fi，然后重试';
    btn.disabled = false;
  };
  xhr.ontimeout = () => {
    busy = false;
    msg.textContent = '传输超时，请重试';
    btn.disabled = false;
  };
  xhr.send(file);
});

el('install-toggle').addEventListener('click', () => {
  const head = el('install-toggle');
  const body = el('install-body');
  const open = head.getAttribute('aria-expanded') !== 'true';
  head.setAttribute('aria-expanded', String(open));
  body.hidden = !open;
});

async function boot() {
  const isStandalone = navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  if (!isStandalone && window.innerWidth <= 620) el('install-hint').hidden = false;

  const scanned = new URLSearchParams(location.search).get('c');
  if (scanned && /^\d{6}$/.test(scanned)) {
    el('panel-pair').hidden = true;
    await pair(scanned, true);
    return;
  }

  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch { /* ignore */ }
  if (saved && saved.token && saved.expiresAt > Date.now()) {
    try {
      const res = await fetch('/api/status', {
        headers: { 'X-Pair-Token': saved.token },
        cache: 'no-store',
      });
      const status = await res.json();
      if (status.active && typeof status.device !== 'undefined') {
        enterPaired({ token: saved.token, expiresAt: saved.expiresAt, device: saved.device });
        return;
      }
    } catch { /* fall through to manual pair */ }
  }
  if (scanned) setLink('dead', '二维码配对码无效', '<div>请在电脑上重新生成二维码后再次扫码。</div>');
  showPairPanel();
}

setInterval(renderCountdown, 1000);
void boot();
