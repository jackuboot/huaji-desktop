/**
 * Install one small multimodal Ollama model with parallel byte ranges.
 *
 * Writes blobs + manifest directly into Ollama's model store, so `ollama serve`
 * sees the model without a slow single-connection pull. Every blob is SHA-256
 * checked against the digest in the official registry manifest.
 *
 * Usage: node scripts/install-small-vision-model.mjs [namespace/model:tag]
 * Default: moondream (1.74 GB) — the smallest vision-capable model in the library.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const MODEL = process.argv[2] || 'moondream';
const [repo, tag = 'latest'] = MODEL.split(':');
const parts = repo.split('/');
const ns = parts.length > 1 ? parts[0] : 'library';
const name = parts.length > 1 ? parts[1] : parts[0];
const MANIFEST_URL = `https://registry.ollama.ai/v2/${ns}/${name}/manifests/${tag}`;
const BLOB_BASE = `https://registry.ollama.ai/v2/${ns}/${name}/blobs/`;
const STORE = path.join(os.homedir(), '.ollama', 'models');
const CHUNK = 4 * 1024 * 1024;
const CONCURRENCY = 12;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pool(items, worker) {
  let cursor = 0;
  const results = new Array(items.length);
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (;;) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  }));
  return results;
}

async function getRange(url, start, end, tries = 5) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        headers: { Range: `bytes=${start}-${end}` },
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length !== end - start + 1) throw new Error(`short range ${buf.length}`);
      return buf;
    } catch (err) {
      last = err;
      if (i < tries - 1) await sleep(800 * (i + 1));
    }
  }
  throw new Error(`range ${start}-${end}: ${last?.message || last}`);
}

async function resolveBlobUrl(digest) {
  const res = await fetch(BLOB_BASE + digest, {
    headers: { Range: 'bytes=0-0' },
    redirect: 'manual',
    signal: AbortSignal.timeout(60_000),
  });
  const loc = res.headers.get('location');
  return loc || BLOB_BASE + digest;
}

async function downloadBlob(layer) {
  const hex = layer.digest.replace(/^sha256:/, '');
  const dest = path.join(STORE, 'blobs', `sha256-${hex}`);
  if (fs.existsSync(dest)) {
    const size = fs.statSync(dest).size;
    if (size === layer.size) {
      console.log(`  cached ${layer.digest.slice(0, 19)}… ${(size / 1e6).toFixed(0)} MB`);
      return;
    }
    fs.rmSync(dest);
  }
  const url = await resolveBlobUrl(layer.digest);
  const chunks = [];
  for (let s = 0; s < layer.size; s += CHUNK) chunks.push([s, Math.min(s + CHUNK - 1, layer.size - 1)]);
  const tmp = `${dest}.part`;
  const fd = fs.openSync(tmp, 'w');
  let done = 0;
  try {
    await pool(chunks, async ([s, e]) => {
      const buf = await getRange(url, s, e);
      fs.writeSync(fd, buf, 0, buf.length, s);
      done++;
      if (done % 25 === 0 || done === chunks.length) {
        console.log(`  ${layer.digest.slice(0, 19)}… ${done}/${chunks.length} chunks`);
      }
    });
  } finally {
    fs.closeSync(fd);
  }
  const data = fs.readFileSync(tmp);
  const hash = crypto.createHash('sha256').update(data).digest('hex');
  if (hash !== hex || data.length !== layer.size) {
    fs.rmSync(tmp);
    throw new Error(`digest mismatch for ${layer.digest}`);
  }
  fs.renameSync(tmp, dest);
  console.log(`  verified ${layer.digest.slice(0, 19)}… ${(data.length / 1e6).toFixed(0)} MB`);
}

async function main() {
  const res = await fetch(MANIFEST_URL, {
    headers: { Accept: 'application/vnd.docker.distribution.manifest.v2+json' },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`manifest HTTP ${res.status}`);
  const text = await res.text();
  const manifest = JSON.parse(text);
  // The config blob is referenced separately from layers but is required by the server.
  const layers = [manifest.config, ...manifest.layers].filter((l) => l && l.size > 0);
  const total = layers.reduce((n, l) => n + l.size, 0);
  console.log(`${ns}/${name}:${tag}: ${layers.length} layers, ${(total / 1e9).toFixed(2)} GB`);
  fs.mkdirSync(path.join(STORE, 'blobs'), { recursive: true });
  for (const layer of layers) await downloadBlob(layer);
  const dest = path.join(STORE, 'manifests', 'registry.ollama.ai', ns, name, tag);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text, 'utf8');
  console.log(`manifest written: ${dest}`);
  console.log(`done. Start Ollama, then: ollama list`);
}

main().catch((err) => { console.error('model install failed:', err.message); process.exitCode = 1; });
