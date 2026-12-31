import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, nativeImage } from 'electron';
import { bundledResourcesDir, bundledRuntimeDir, sdModelsDirs } from './runtime-paths';
import { currentLang, tr } from './i18n';

/**
 * Local wallpaper rendering with stable-diffusion.cpp (CPU, LCM sampler).
 * Nothing is sent anywhere: sd-cli.exe runs as a child process and writes PNGs
 * into this app's temp folder.
 */

export interface WallpaperRequest {
  prompt: string;
  negativePrompt?: string;
  /** One of the UI aspect keys; mapped to a model-friendly canvas size. */
  aspect?: string;
  seed?: number;
  steps?: number;
  style?: string;
}

export interface WallpaperResult {
  id: string;
  dataUrl: string;
  path: string;
  width: number;
  height: number;
  seed: number;
  steps: number;
  elapsedMs: number;
  model: string;
}

export interface WallpaperAvailability {
  available: boolean;
  model: string;
  sizeBytes: number;
  reason: string;
}

/** SD 1.5 likes multiples of 64; keep the render small enough for CPU. */
const CANVAS: Record<string, [number, number]> = {
  '1179x2556': [512, 768],
  '2560x1440': [768, 512],
  '2048x2048': [640, 640],
};

const STYLE_HINTS: Record<string, string> = {
  minimal: 'minimal botanical specimen, lots of negative space, soft cream paper background',
  watercolor: 'watercolor botanical illustration, gentle paper texture, translucent petals',
  film: 'macro film photography, shallow depth of field, natural window light',
  inkwash: 'east asian ink wash painting, generous white space, restrained brush strokes',
  editorial: 'modern editorial still life, clean geometric composition, high contrast',
};

function runtimeDir(): string {
  return bundledRuntimeDir('sd');
}

function cliPath(): string {
  return path.join(runtimeDir(), process.platform === 'win32' ? 'sd-cli.exe' : 'sd-cli');
}

function modelFile(): string {
  if (process.env.HUAJI_SD_MODEL && fs.existsSync(process.env.HUAJI_SD_MODEL)) return process.env.HUAJI_SD_MODEL;
  // The installer does not ship the 2.1 GB weights: look in the user-writable
  // models dir first, then fall back to the bundled/dev location if present.
  for (const dir of sdModelsDirs()) {
    try {
      const found = fs.readdirSync(dir).find((n) => /\.(safetensors|gguf|ckpt)$/i.test(n));
      if (found) return path.join(dir, found);
    } catch { /* try next */ }
  }
  return '';
}

function outputDir(): string {
  const dir = path.join(os.tmpdir(), 'huaji-wallpapers');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Directory where rendered wallpapers are written; only files inside it may be revealed. */
export function wallpaperDir(): string {
  return outputDir();
}

export function wallpaperAvailability(): WallpaperAvailability {
  const exe = cliPath();
  const model = modelFile();
  if (!fs.existsSync(exe)) return { available: false, model: '', sizeBytes: 0, reason: tr('error.sdMissingCli') };
  if (!model) return { available: false, model: '', sizeBytes: 0, reason: tr('error.sdMissingModel') };
  const sizeBytes = fs.statSync(model).size;
  return { available: true, model: path.basename(model), sizeBytes, reason: '' };
}

function sanitize(text: string, max = 600): string {
  return String(text || '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
}

function buildPrompt(req: WallpaperRequest): { prompt: string; negative: string } {
  const styleHint = STYLE_HINTS[req.style || 'minimal'] || STYLE_HINTS.minimal;
  const base = sanitize(req.prompt, 420);
  const prompt = `${base}, ${styleHint}, single calm composition, no text`;
  const negative = sanitize(
    req.negativePrompt || 'multiple flowers, flower field, text, watermark, logo, blurry, low quality, deformed',
    300,
  );
  return { prompt, negative };
}

function runCli(args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cliPath(), args, { cwd: runtimeDir(), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr?.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-4000); });
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* already gone */ }
      reject(new Error(tr('error.sdTimeout')));
    }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(tr('error.sdSpawn', { msg: e.message }))); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      const tail = err.split(/\r?\n/).filter(Boolean).slice(-3).join(' ');
      const suffix = tail ? `${currentLang() === 'zh' ? '：' : ': '}${tail.slice(0, 180)}` : '';
      reject(new Error(tr('error.sdExit', { code: code ?? 0, tail: suffix })));
    });
  });
}

function toJpegDataUrl(img: Electron.NativeImage): string {
  const jpeg = img.toJPEG(90);
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

/** Give a locally rendered wallpaper a small PetalShot mark in the corner. */
function stampLogo(img: Electron.NativeImage, outPath: string): void {
  const size = img.getSize();
  let mark: Electron.NativeImage | null = null;
  for (const file of [
    path.join(bundledResourcesDir('assets'), 'flower-mark.png'),
    path.join(bundledResourcesDir('assets'), 'icon.png'),
    path.resolve(app.getAppPath(), 'src', 'renderer', 'apple-touch-icon.png'),
    path.resolve(app.getAppPath(), '..', 'global-site', 'public', 'favicon.png'),
  ]) {
    try {
      if (!fs.existsSync(file)) continue;
      const candidate = nativeImage.createFromPath(file);
      if (!candidate.isEmpty()) { mark = candidate; break; }
    } catch { /* try next */ }
  }
  if (!mark) return;
  const markSize = Math.max(28, Math.round(Math.min(size.width, size.height) * 0.085));
  const pad = Math.round(markSize * 0.55);
  const composed = img.toBitmap();
  const overlay = mark.resize({ width: markSize, height: markSize, quality: 'best' });
  const ob = overlay.toBitmap();
  const x0 = pad;
  const y0 = size.height - pad - markSize;
  // Both buffers are BGRA; blend with the mark alpha (opaque marks simply overwrite).
  for (let y = 0; y < markSize; y++) {
    for (let x = 0; x < markSize; x++) {
      const di = ((y + y0) * size.width + (x + x0)) * 4;
      const si = (y * markSize + x) * 4;
      const a = ob[si + 3] / 255;
      if (a <= 0) continue;
      composed[di] = Math.round(ob[si] * a + composed[di] * (1 - a));
      composed[di + 1] = Math.round(ob[si + 1] * a + composed[di + 1] * (1 - a));
      composed[di + 2] = Math.round(ob[si + 2] * a + composed[di + 2] * (1 - a));
      composed[di + 3] = 255;
    }
  }
  const stamped = nativeImage.createFromBitmap(composed, { width: size.width, height: size.height });
  fs.writeFileSync(outPath, stamped.toPNG());
}

export async function renderWallpaper(req: WallpaperRequest): Promise<WallpaperResult> {
  const avail = wallpaperAvailability();
  if (!avail.available) throw new Error(avail.reason);
  const { prompt, negative } = buildPrompt(req);
  if (prompt.length < 8) throw new Error(tr('error.sdPromptShort'));

  const [width, height] = CANVAS[req.aspect || '1179x2556'] || CANVAS['1179x2556'];
  const seed = Number.isInteger(req.seed) && (req.seed as number) >= 0 ? (req.seed as number) : Math.floor(Math.random() * 1_000_000);
  const steps = Math.min(8, Math.max(4, Math.round(Number(req.steps) || 5)));
  const id = `wp_${crypto.randomBytes(6).toString('hex')}`;
  const outPath = path.join(outputDir(), `${id}.png`);
  const threads = Math.max(4, Math.min(12, os.cpus().length - 2));
  const started = Date.now();
  await runCli([
    '-m', modelFile(),
    '-p', prompt,
    '-n', negative,
    '-W', String(width), '-H', String(height),
    '--steps', String(steps),
    '--cfg-scale', '2.0',
    '--sampling-method', 'lcm',
    '-s', String(seed),
    '-o', outPath,
    '--threads', String(threads),
    '--disable-image-metadata',
  ], 10 * 60 * 1000);

  if (!fs.existsSync(outPath)) throw new Error(tr('error.sdNoFile'));
  const img = nativeImage.createFromPath(outPath);
  if (img.isEmpty()) throw new Error(tr('error.sdUnreadable'));
  stampLogo(img, outPath);
  const stamped = nativeImage.createFromPath(outPath);
  const jpegPath = outPath.replace(/\.png$/i, '.jpg');
  fs.writeFileSync(jpegPath, stamped.toJPEG(92));
  return {
    id,
    dataUrl: toJpegDataUrl(stamped),
    path: jpegPath,
    width,
    height,
    seed,
    steps,
    elapsedMs: Date.now() - started,
    model: avail.model,
  };
}

export function cleanupWallpapers(keep: number): void {
  try {
    const dir = outputDir();
    const files = fs.readdirSync(dir)
      .filter((n) => /^wp_.*\.(png|jpg)$/i.test(n))
      .map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const f of files.slice(keep)) fs.rmSync(path.join(dir, f.n), { force: true });
  } catch { /* best effort */ }
}
