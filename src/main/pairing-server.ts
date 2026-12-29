import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { cleanText } from '../shared/text';
import { bundledResourcesDir } from './runtime-paths';

export interface PairedDevice {
  model: string;
  os: string;
  screen: string;
  language: string;
  pairedAt: number;
}

export interface StoredPhoto {
  id: string;
  name: string;
  mime: string;
  size: number;
  note: string;
  receivedAt: number;
  /** In-memory original only. Never written to disk, never leaves this machine. */
  buffer: Buffer;
}

export type PhotoMeta = Omit<StoredPhoto, 'buffer'>;

export interface PairingStatus {
  active: boolean;
  paired: boolean;
  expiresAt: number;
  remainingMs: number;
  photoCount: number;
  device: PairedDevice | null;
  lastPhotoAt: number | null;
}

const SESSION_TTL_MS = 10 * 60 * 1000;
const MAX_PHOTO_BYTES = 30 * 1024 * 1024;
const MAX_PAIR_ATTEMPTS = 8;
const PREFERRED_PORT = 47621; // Avoid 8080 for iOS Safari local-network compatibility.

const STATIC_DIR = bundledResourcesDir('ios');
const STATIC_FILES: Record<string, { file: string; type: string }> = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/style.css': { file: 'style.css', type: 'text/css; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'application/javascript; charset=utf-8' },
  '/apple-touch-icon.png': { file: 'apple-touch-icon.png', type: 'image/png' },
};

// HTTP error strings in this file are the iOS companion's protocol messages,
// intentionally independent from the desktop UI language.

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload),
      'Cache-Control': 'no-store',
    });
  res.end(payload);
}

function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > limit) {
      reject(Object.assign(new Error('Payload too large'), { status: 413 }));
      req.destroy();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function safeEqualHexOrString(actual: string, expected: string): boolean {
  if (!expected || !actual) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export class PairingServer extends EventEmitter {
  private server: http.Server | null = null;
  private port = 0;
  private code = '';
  private token = '';
  private startedAt = 0;
  private expiresAt = 0;
  private pairedAt: number | null = null;
  private failedAttempts = 0;
  private device: PairedDevice | null = null;
  private lastPhotoAt: number | null = null;
  private photos = new Map<string, StoredPhoto>();

  getPort(): number {
    return this.port;
  }

  getCode(): string {
    return this.code;
  }

  getToken(): string {
    return this.token;
  }

  /** QR entry URL: scanning with iPhone Camera auto-fills the one-time code. */
  getPairUrl(address: string): string {
    return `http://${address}:${this.port}/?c=${this.code}`;
  }

  status(): PairingStatus {
    const remainingMs = Math.max(0, this.expiresAt - Date.now());
    return {
      active: remainingMs > 0,
      paired: this.pairedAt !== null && remainingMs > 0,
      expiresAt: this.expiresAt,
      remainingMs,
      photoCount: this.photos.size,
      device: remainingMs > 0 ? this.device : null,
      lastPhotoAt: remainingMs > 0 ? this.lastPhotoAt : null,
    };
  }

  photoList(): StoredPhoto[] {
    return [...this.photos.values()].sort((a, b) => b.receivedAt - a.receivedAt);
  }

  photoMeta(): PhotoMeta[] {
    return this.photoList().map(({ buffer: _buffer, ...meta }) => meta);
  }

  clearPhotos(): void {
    this.photos.clear();
    this.lastPhotoAt = null;
    this.emit('photos-changed');
  }

  removePhoto(id: string): boolean {
    const removed = this.photos.delete(id);
    if (removed) {
      this.lastPhotoAt = this.photoList()[0]?.receivedAt ?? null;
      this.emit('photos-changed');
    }
    return removed;
  }

  /** Rotate one-time pairing code and token; optionally clear in-memory originals. */
  rotateSession(clearPhotos = true): void {
    if (clearPhotos) {
      this.photos.clear();
      this.lastPhotoAt = null;
      this.emit('photos-changed');
    }
    this.code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    this.token = crypto.randomBytes(32).toString('hex');
    this.startedAt = Date.now();
    this.expiresAt = this.startedAt + SESSION_TTL_MS;
    this.pairedAt = null;
    this.device = null;
    this.failedAttempts = 0;
    this.emit('session-changed');
  }

  async start(): Promise<number> {
    if (this.server) return this.port;
    this.rotateSession(true);
    this.server = http.createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => reject(err);
      this.server!.once('error', onError);
      // Binding without a host uses dual-stack (IPv4 + IPv6) where available.
      this.server!.listen(PREFERRED_PORT, () => {
        const addr = this.server!.address();
        this.port = typeof addr === 'object' && addr ? addr.port : PREFERRED_PORT;
        this.server!.removeListener('error', onError);
        resolve();
      });
    }).catch(() => {
      // Port busy: let the OS pick a free ephemeral port (still never 8080).
      return new Promise<void>((resolve, reject) => {
        this.server!.once('error', reject);
        this.server!.listen(0, '0.0.0.0', () => {
          const addr = this.server!.address();
          this.port = typeof addr === 'object' && addr ? addr.port : 0;
          resolve();
        });
      });
    });
    return this.port;
  }

  async stop(): Promise<void> {
    this.photos.clear();
    this.token = '';
    this.code = '';
    this.device = null;
    const s = this.server;
    this.server = null;
    if (!s) return;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }

  private secureHeaders(res: http.ServerResponse): void {
    // Applied to every response (HTML, CSS, JS, icons and JSON), not just sendJson().
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Robots-Tag', 'noindex');
    // Zero external requests: the phone page may only talk to this local server.
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; font-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    try {
      this.secureHeaders(res);
      const url = (req.url ?? '/').split('?')[0];
      const method = req.method ?? 'GET';

      if (method === 'GET' && STATIC_FILES[url]) {
        const entry = STATIC_FILES[url];
        const file = path.join(STATIC_DIR, entry.file);
        if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'Pairing page assets missing' });
        res.writeHead(200, { 'Content-Type': entry.type, 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(file));
        return;
      }

      if (method === 'GET' && url === '/api/status') {
        const token = String(req.headers['x-pair-token'] ?? '');
        const status = this.status();
        // Only the paired phone receives device / photo details.
        if (!safeEqualHexOrString(token, this.token)) {
          return sendJson(res, 200, {
            active: status.active,
            paired: status.paired,
            remainingMs: status.remainingMs,
          });
        }
        return sendJson(res, 200, status);
      }

      if (method === 'POST' && url === '/api/pair') {
        if (this.status().remainingMs <= 0) return sendJson(res, 410, { error: '配对码已过期，请在电脑上重新生成' });
        if (this.failedAttempts >= MAX_PAIR_ATTEMPTS) {
          return sendJson(res, 429, { error: '尝试次数过多，请在电脑上重新生成配对码' });
        }
        let body: { code?: unknown; device?: unknown };
        try {
          body = JSON.parse((await readBody(req, 4096)).toString('utf8')) as { code?: unknown; device?: unknown };
        } catch {
          return sendJson(res, 400, { error: '请求格式错误' });
        }
        const submitted = typeof body.code === 'string' ? body.code.trim() : '';
        if (!safeEqualHexOrString(submitted, this.code)) {
          this.failedAttempts += 1;
          return sendJson(res, 401, { error: '配对码不正确，请核对电脑屏幕上的 6 位数字' });
        }
        this.failedAttempts = 0;
        this.pairedAt = Date.now();
        const rawDevice = body.device && typeof body.device === 'object' ? body.device as Record<string, unknown> : {};
        this.device = {
          model: cleanText(rawDevice.model, 40) || 'iPhone',
          os: cleanText(rawDevice.os, 40) || 'iOS',
          screen: cleanText(rawDevice.screen, 30),
          language: cleanText(rawDevice.language, 16),
          pairedAt: this.pairedAt,
        };
        this.emit('paired');
        return sendJson(res, 200, {
          token: this.token,
          expiresAt: this.expiresAt,
          device: this.device,
          pairedAt: this.pairedAt,
        });
      }

      if (method === 'POST' && url === '/api/photo') {
        if (this.status().remainingMs <= 0) return sendJson(res, 410, { error: '配对已过期，请重新配对' });
        const token = String(req.headers['x-pair-token'] ?? '');
        if (!safeEqualHexOrString(token, this.token)) {
          return sendJson(res, 401, { error: '尚未配对或配对已失效，请重新输入配对码' });
        }
        const rawName = String(req.headers['x-file-name'] ?? 'flower.jpg');
        let name = 'flower.jpg';
        try {
          name = decodeURIComponent(rawName).replace(/[\\/\0]/g, '_').slice(0, 160) || 'flower.jpg';
        } catch {
          name = 'flower.jpg';
        }
        let note = '';
        try {
          note = cleanText(decodeURIComponent(String(req.headers['x-file-note'] ?? '')), 120);
        } catch {
          note = '';
        }
        const mime = String(req.headers['content-type'] ?? 'application/octet-stream').split(';')[0].trim();
        let buffer: Buffer;
        try {
          buffer = await readBody(req, MAX_PHOTO_BYTES);
        } catch (err) {
          const status = (err as { status?: number }).status ?? 400;
          return sendJson(res, status, { error: status === 413 ? '原图超过 30MB，请换一张较小的照片' : '读取图片失败' });
        }
        if (buffer.length === 0) return sendJson(res, 400, { error: '图片内容为空' });
        if (!mime.startsWith('image/') && !mime.startsWith('application/octet-stream')) {
          return sendJson(res, 415, { error: '仅支持图片文件' });
        }
        const photo: StoredPhoto = {
          id: crypto.randomUUID(),
          name,
          mime,
          size: buffer.length,
          note,
          receivedAt: Date.now(),
          buffer,
        };
        this.photos.set(photo.id, photo);
        this.lastPhotoAt = photo.receivedAt;
        this.emit('photo', photo);
        return sendJson(res, 200, {
          ok: true,
          id: photo.id,
          size: photo.size,
          note: photo.note,
          receivedAt: photo.receivedAt,
          photoCount: this.photos.size,
          ack: '电脑已接收原图（仅内存）',
        });
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal error' });
    }
  }
}
