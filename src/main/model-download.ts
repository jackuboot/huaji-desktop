import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { currentLang, tr } from './i18n';
import { modelsDir, sdModelsDirs } from './runtime-paths';

/**
 * On-demand model weights. The installer ships only the engines (Ollama,
 * sd-cli) and no weights: the 2.1 GB SD checkpoint (and the 1.7 GB moondream
 * weights, installed by Ollama itself) are downloaded on first use.
 */
export const SD_MODEL = {
  name: 'DreamShaper8_LCM.safetensors',
  sizeBytes: 2_133_804_992,
  /** Official checkpoint, verified against the HuggingFace metadata. */
  sha256: 'a4f3e1526c5dc4fcbe342f5c410d83ae202c7a415fcefcbb92e0f93fcd0a87c3',
  urls: [
    'https://hf-mirror.com/Lykon/dreamshaper-8-lcm/resolve/main/DreamShaper8_LCM.safetensors',
    'https://huggingface.co/Lykon/dreamshaper-8-lcm/resolve/main/DreamShaper8_LCM.safetensors',
  ],
};

export interface SdDownloadState {
  available: boolean;
  downloading: boolean;
  received: number;
  total: number;
  percent: number;
  source: string;
}

let active: {
  controller: AbortController;
  received: number;
  total: number;
  source: string;
} | null = null;

export function sdModelInstalled(): boolean {
  for (const dir of sdModelsDirs()) {
    try {
      if (fs.existsSync(path.join(dir, SD_MODEL.name))) return true;
    } catch { /* try next */ }
  }
  return false;
}

export function sdDownloadState(): SdDownloadState {
  const total = SD_MODEL.sizeBytes;
  const received = active?.received ?? 0;
  return {
    available: sdModelInstalled(),
    downloading: Boolean(active),
    received,
    total,
    percent: total ? Math.min(100, Math.round((received / total) * 100)) : 0,
    source: active?.source ?? '',
  };
}

function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Download the SD checkpoint into the user models dir with progress events.
 * Downloads to a .part file, verifies SHA-256, then renames atomically.
 */
export async function downloadSdModel(onProgress?: (state: SdDownloadState) => void): Promise<SdDownloadState> {
  if (sdModelInstalled()) return sdDownloadState();
  if (active) throw new Error(tr('error.modelDownloadBusy'));
  const dir = path.join(modelsDir(), 'sd');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, SD_MODEL.name);
  const part = `${target}.part`;
  const controller = new AbortController();
  active = { controller, received: 0, total: SD_MODEL.sizeBytes, source: '' };
  const report = () => onProgress?.(sdDownloadState());
  let lastError: unknown = null;

  try {
    for (const url of SD_MODEL.urls) {
      try {
        const res = await fetch(url, { signal: controller.signal, redirect: 'follow' });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        active.source = url;
        const total = Number(res.headers.get('content-length')) || SD_MODEL.sizeBytes;
        active.total = total;
        const out = fs.createWriteStream(part);
        const reader = res.body.getReader();
        let received = 0;
        let lastTick = 0;
        const fail = (msg: string) => {
          try { out.destroy(); } catch { /* ignore */ }
          try { fs.rmSync(part, { force: true }); } catch { /* ignore */ }
          return new Error(msg);
        };
        for (;;) {
          if (controller.signal.aborted) throw fail(tr('error.modelDownloadCancelled'));
          const { done, value } = await reader.read();
          if (done) break;
          await new Promise<void>((resolve, reject) => {
            out.write(Buffer.from(value), (err?: Error | null) => (err ? reject(err) : resolve()));
          });
          received += value.length;
          if (active) active.received = received;
          const now = Date.now();
          if (now - lastTick > 400 || received === total) {
            lastTick = now;
            report();
          }
        }
        await new Promise<void>((resolve, reject) => {
          out.end((err?: Error | null) => (err ? reject(err) : resolve()));
        });
        const digest = await sha256File(part);
        if (digest !== SD_MODEL.sha256) {
          fs.rmSync(part, { force: true });
          throw new Error(tr('error.modelChecksum'));
        }
        fs.renameSync(part, target);
        return { ...sdDownloadState(), available: true, downloading: false, received: total, total, percent: 100 };
      } catch (err) {
        try { fs.rmSync(part, { force: true }); } catch { /* ignore */ }
        if (controller.signal.aborted) throw new Error(tr('error.modelDownloadCancelled'));
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error(tr('error.modelDownloadFailed'));
  } finally {
    active = null;
  }
}

export function cancelSdDownload(): void {
  const controller = active?.controller;
  active = null;
  try { controller?.abort(); } catch { /* ignore */ }
}

/** Convenience for the UI: "add model by name" for local Ollama models. */
export function currentDownloadState(): SdDownloadState {
  return sdDownloadState();
}
