/**
 * Download the stable-diffusion.cpp CPU runtime (sd-cli + ggml DLLs) into
 * .runtime/sd for packaged builds. Models are NOT downloaded here: weights are
 * fetched on demand by the app (see src/main/model-download.ts).
 *
 * Usage: node scripts/install-sd-runtime.mjs [targetDir]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const TARGET = path.resolve(process.argv[2] || path.join(process.cwd(), '.runtime', 'sd'));
const API = 'https://api.github.com/repos/leejet/stable-diffusion.cpp/releases/latest';

function findCpuAsset(assets) {
  const hit = (assets || []).find((a) => /sd-.*-bin-win-cpu-x64\.zip$/i.test(a.name));
  if (!hit) throw new Error('no win-cpu-x64 asset in latest stable-diffusion.cpp release');
  return hit;
}

async function main() {
  const res = await fetch(API, {
    headers: { 'User-Agent': 'petalshot-desktop-installer', Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`release API HTTP ${res.status}`);
  const release = await res.json();
  const asset = findCpuAsset(release.assets);
  console.log(`stable-diffusion.cpp ${release.tag_name}: ${asset.name} (${(asset.size / 1e6).toFixed(1)} MB)`);

  const zipPath = path.join(TARGET, asset.name);
  const tmp = `${zipPath}.part`;
  fs.mkdirSync(TARGET, { recursive: true });
  if (!(fs.existsSync(zipPath) && fs.statSync(zipPath).size === asset.size)) {
    const r = await fetch(asset.browser_download_url, {
      headers: { 'User-Agent': 'petalshot-desktop-installer' },
      signal: AbortSignal.timeout(10 * 60_000),
    });
    if (!r.ok || !r.body) throw new Error(`download HTTP ${r.status}`);
    const out = fs.createWriteStream(tmp);
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      out.write(Buffer.from(value));
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
    fs.renameSync(tmp, zipPath);
  }

  console.log(`extracting to ${TARGET}`);
  if (process.platform === 'win32') {
    // bsdtar ships with Windows 10+ and extracts zip natively.
    execFileSync('tar', ['-xf', zipPath, '-C', TARGET], { stdio: 'inherit' });
  } else {
    execFileSync('unzip', ['-o', '-q', zipPath, '-d', TARGET], { stdio: 'inherit' });
  }
  fs.rmSync(zipPath, { force: true });

  const cli = path.join(TARGET, process.platform === 'win32' ? 'sd-cli.exe' : 'sd-cli');
  if (!fs.existsSync(cli)) {
    // Some archives nest files under a folder — look one level deep and flatten.
    for (const name of fs.readdirSync(TARGET)) {
      const sub = path.join(TARGET, name);
      if (fs.statSync(sub).isDirectory() && fs.existsSync(path.join(sub, 'sd-cli.exe'))) {
        for (const f of fs.readdirSync(sub)) fs.renameSync(path.join(sub, f), path.join(TARGET, f));
        fs.rmSync(sub, { recursive: true, force: true });
        break;
      }
    }
  }
  console.log(`sd runtime ready: ${fs.existsSync(cli) ? 'ok' : 'MISSING sd-cli.exe'}`);
}

main().catch((err) => {
  console.error('sd runtime install failed:', err.message);
  process.exitCode = 1;
});
