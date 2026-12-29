import assert from 'node:assert/strict';
import { PairingServer } from '../dist/main/pairing-server.js';
import { normalizeEndpoint, parseModelJson } from '../dist/main/model-presets.js';

const server = new PairingServer();
const port = await server.start();
const base = `http://127.0.0.1:${port}`;

try {
  // Apple iOS web app entry + security headers
  const page = await fetch(`${base}/?c=${server.getCode()}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type') || '', /text\/html/);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex');
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(page.headers.get('content-security-policy') || '', /connect-src 'self'/);
  const html = await page.text();
  assert.ok(!/https?:\/\//.test(html.replace(/http:\/\//g, '')), 'phone page must not reference external URLs');
  assert.match(html, /apple-mobile-web-app-capable/);
  assert.match(html, /apple-touch-icon/);
  assert.match(html, /viewport-fit=cover/);

  const icon = await fetch(`${base}/apple-touch-icon.png`);
  assert.equal(icon.status, 200);
  assert.match(icon.headers.get('content-type') || '', /image\/png/);

  // QR URL carries the one-time code for iPhone Camera scan
  assert.equal(server.getPairUrl('192.168.31.84'), `http://192.168.31.84:${port}/?c=${server.getCode()}`);

  // Unauthenticated status must not leak device or photo details
  const publicStatus = await (await fetch(`${base}/api/status`)).json();
  assert.equal(publicStatus.active, true);
  assert.equal(publicStatus.paired, false);
  assert.equal('photoCount' in publicStatus, false);
  assert.equal('device' in publicStatus, false);

  // Wrong pairing code
  const badCode = server.getCode() === '000000' ? '111111' : '000000';
  const badPair = await fetch(`${base}/api/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: badCode, device: { model: 'iPhone', os: 'iOS 18.3' } }),
  });
  assert.equal(badPair.status, 401);

  // Scan handshake: code + iPhone device info
  const pair = await fetch(`${base}/api/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code: server.getCode(),
      device: { model: 'iPhone', os: 'iOS 18.3', screen: '390×844', language: 'zh-CN' },
    }),
  });
  assert.equal(pair.status, 200);
  const paired = await pair.json();
  const { token } = paired;
  assert.ok(token && token.length === 64);
  assert.equal(paired.device.model, 'iPhone');
  assert.equal(paired.device.os, 'iOS 18.3');
  assert.equal(typeof paired.device.pairedAt, 'number');

  // Paired status requires token, now includes device info
  const pairedStatus = await (await fetch(`${base}/api/status`, {
    headers: { 'X-Pair-Token': token },
  })).json();
  assert.equal(pairedStatus.paired, true);
  assert.equal(pairedStatus.device.model, 'iPhone');
  assert.equal(pairedStatus.photoCount, 0);

  // 1x1 PNG in memory
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );

  // Upload without token must fail
  const unauth = await fetch(`${base}/api/photo`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', 'X-File-Name': encodeURIComponent('flower.png') },
    body: png,
  });
  assert.equal(unauth.status, 401);

  // Upload with token and note succeeds, returns computer-side ack
  const upload = await fetch(`${base}/api/photo`, {
    method: 'POST',
    headers: {
      'Content-Type': 'image/png',
      'X-Pair-Token': token,
      'X-File-Name': encodeURIComponent('sunflower.png'),
      'X-File-Note': encodeURIComponent('向日葵 · 清晨逆光'),
    },
    body: png,
  });
  assert.equal(upload.status, 200);
  const uploaded = await upload.json();
  assert.equal(uploaded.size, png.length);
  assert.equal(uploaded.photoCount, 1);
  assert.equal(uploaded.note, '向日葵 · 清晨逆光');
  assert.match(uploaded.ack, /电脑已接收/);
  assert.equal(server.photoList().length, 1);
  assert.equal(server.photoList()[0].name, 'sunflower.png');
  assert.equal(server.photoList()[0].note, '向日葵 · 清晨逆光');
  assert.equal(server.photoList()[0].buffer.compare(png), 0);

  const afterStatus = await (await fetch(`${base}/api/status`, {
    headers: { 'X-Pair-Token': token },
  })).json();
  assert.equal(afterStatus.paired, true);
  assert.equal(afterStatus.photoCount, 1);
  assert.ok(afterStatus.lastPhotoAt > 0);

  // Rotate pairing clears memory, device and changes code + token
  const oldCode = server.getCode();
  const oldToken = server.getToken();
  server.rotateSession(true);
  assert.notEqual(server.getCode(), oldCode);
  assert.notEqual(server.getToken(), oldToken);
  assert.equal(server.photoList().length, 0);
  assert.equal(server.status().paired, false);
  assert.equal(server.status().device, null);
  const staleTokenStatus = await (await fetch(`${base}/api/status`, {
    headers: { 'X-Pair-Token': oldToken },
  })).json();
  assert.equal('photoCount' in staleTokenStatus, false);

  console.log(`PASS · iPhone 扫一扫闭环巡检通过（端口 ${port}）`);
  console.log('  苹果端页面 / apple-touch-icon / CSP / noindex / no-store 正常');
  console.log('  二维码携带一次性配对码：' + server.getPairUrl('192.168.31.84'));
  console.log('  POST /api/pair 扫码握手 + iPhone 设备信息上报');
  console.log('  POST /api/photo 附言直传 + 电脑端回执 + 原图仅存内存');
  console.log('  GET /api/status 凭 token 返回设备/回执，未配对不泄露明细');
  console.log('  rotateSession 轮换配对码并清空内存原图与设备信息');

  // Model endpoint guardrails and tolerant JSON parsing
  assert.equal(normalizeEndpoint('https://api.openai.com/v1///', 'openai-compatible').baseUrl, 'https://api.openai.com/v1');
  assert.equal(normalizeEndpoint('http://127.0.0.1:11434/', 'ollama').ok, true);
  assert.equal(normalizeEndpoint('http://192.168.1.9:11434', 'ollama').ok, true);
  assert.equal(normalizeEndpoint('http://192.168.1.9/v1', 'openai-compatible').ok, false, 'cloud key must require HTTPS');
  assert.equal(normalizeEndpoint('ftp://example.com', 'ollama').ok, false);
  assert.equal(normalizeEndpoint('https://user:pass@api.openai.com/v1', 'openai-compatible').ok, false);
  assert.deepEqual(parseModelJson('```json\n{"commonName":"向日葵"}\n```'), { commonName: '向日葵' });
  assert.deepEqual(parseModelJson('结果如下：{"title":"晨光"} 以上'), { title: '晨光' });
  assert.equal(parseModelJson('模型没有返回 JSON'), null);
  console.log('  模型端点校验（HTTPS/回环）与容错 JSON 解析通过');
} finally {
  await server.stop();
}
