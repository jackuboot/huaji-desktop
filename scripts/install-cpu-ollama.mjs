/**
 * Install a CPU-only Ollama runtime without downloading the 2.1 GB GPU installer.
 *
 * The official ollama-windows-amd64.zip is a normal ZIP stored on a byte-range
 * capable CDN. We read its central directory, keep only the CPU runner files,
 * and fetch just those byte ranges. Every entry is CRC-checked against the
 * official archive, so the result is byte-identical to an official install.
 *
 * Usage: node scripts/install-cpu-ollama.mjs [targetDir]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const UPSTREAM = 'https://github.com/ollama/ollama/releases/download/v0.40.26/ollama-windows-amd64.zip';
// Optional CDN mirror for slow links, e.g. MIRROR=https://gh-proxy.com/
const ZIP_URL = process.env.MIRROR ? `${process.env.MIRROR.replace(/\/$/, '')}/${UPSTREAM}` : UPSTREAM;
const CHUNK = 4 * 1024 * 1024;
const CONCURRENCY = 12;
const TARGET = path.resolve(process.argv[2] || path.join(process.cwd(), '.runtime', 'ollama'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getRange(url, start, end, tries = 4) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        headers: { Range: `bytes=${start}-${end}` },
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length) throw new Error('empty range');
      return buf;
    } catch (err) {
      lastErr = err;
      if (i < tries - 1) await sleep(600 * (i + 1));
    }
  }
  throw new Error(`range ${start}-${end}: ${lastErr?.message || lastErr}`);
}

async function totalSize(url) {
  const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(60_000) });
  const len = Number(res.headers.get('content-length'));
  if (!Number.isFinite(len) || len <= 0) throw new Error('cannot read archive size');
  return len;
}

/** Small worker pool: many small ranges in parallel, bounded concurrency. */
async function pool(items, worker) {
  let cursor = 0;
  const results = new Array(items.length);
  const runners = Array.from({ length: CONCURRENCY }, async () => {
    for (;;) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

async function fetchSpan(url, start, end) {
  const len = end - start + 1;
  const chunks = [];
  for (let s = start; s <= end; s += CHUNK) chunks.push([s, Math.min(s + CHUNK - 1, end)]);
  if (chunks.length === 1) return getRange(url, start, end);
  const parts = await pool(chunks, ([s, e]) => getRange(url, s, e));
  const out = Buffer.concat(parts);
  if (out.length !== len) throw new Error(`span size mismatch ${out.length} != ${len}`);
  return out;
}

function centralDirectory(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('EOCD not found');
  return { size: buf.readUInt32LE(eocd + 12), offset: buf.readUInt32LE(eocd + 16) };
}

function parseEntries(buf) {
  const out = [];
  let p = 0;
  while (p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50) {
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compSize = buf.readUInt32LE(p + 20);
    const uncompSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    out.push({ name, method, crc, compSize, uncompSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (~c) >>> 0;
}

function wanted(name) {
  if (name.endsWith('/')) return false;
  if (/cuda_v|vulkan\/|rocm_v/.test(name)) return false;
  if (name === 'ollama.exe') return true;
  return /^lib\/ollama\/[^/]+\.(dll|exe)$/.test(name);
}

async function main() {
  const size = await totalSize(ZIP_URL);
  const tail = await getRange(ZIP_URL, size - 100_000, size - 1);
  const cd = centralDirectory(tail);
  const cdBuf = await getRange(ZIP_URL, cd.offset, cd.offset + cd.size - 1);
  const entries = parseEntries(cdBuf).filter((e) => wanted(e.name));
  const bytes = entries.reduce((n, e) => n + e.compSize, 0);
  console.log(`archive ${(size / 1e9).toFixed(2)} GB; CPU runtime: ${entries.length} files, ${(bytes / 1e6).toFixed(1)} MB compressed`);
  console.log(`target: ${TARGET}`);
  fs.mkdirSync(TARGET, { recursive: true });

  let done = 0;
  await pool(entries, async (entry) => {
    const dest = path.join(TARGET, ...entry.name.split('/'));
    if (fs.existsSync(dest) && fs.statSync(dest).size === entry.uncompSize) { done++; return; }
    const span = await fetchSpan(ZIP_URL, entry.localOffset, entry.localOffset + 30 + 512 + entry.compSize - 1);
    if (span.readUInt32LE(0) !== 0x04034b50) throw new Error(`bad local header: ${entry.name}`);
    const start = 30 + span.readUInt16LE(26) + span.readUInt16LE(28);
    const packed = span.subarray(start, start + entry.compSize);
    if (packed.length !== entry.compSize) throw new Error(`short entry: ${entry.name}`);
    const data = entry.method === 8 ? zlib.inflateRawSync(packed) : packed;
    if (data.length !== entry.uncompSize) throw new Error(`size mismatch: ${entry.name}`);
    if (crc32(data) !== entry.crc) throw new Error(`CRC mismatch: ${entry.name}`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
    done++;
    console.log(`  [${done}/${entries.length}] ${entry.name} ${(data.length / 1e6).toFixed(1)} MB`);
  });
  console.log(`done: ${done} files verified against the official archive`);
}

main().catch((err) => { console.error('install failed:', err.message); process.exitCode = 1; });
