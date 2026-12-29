import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { bundledRuntimeDir } from './runtime-paths';

/**
 * CPU-only Ollama runtime bundled inside this app (see scripts/install-cpu-ollama.mjs).
 * It is started on demand so the desktop app never needs a global install.
 */
let child: ReturnType<typeof spawn> | null = null;
let starting = false;

function runtimeDir(): string {
  return bundledRuntimeDir('ollama');
}

function binary(): string {
  const exe = process.platform === 'win32' ? 'ollama.exe' : 'ollama';
  return path.join(runtimeDir(), exe);
}

async function reachable(): Promise<boolean> {
  try {
    const res = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Start the bundled server if nothing answers on the default Ollama port. */
export async function ensureLocalRuntime(): Promise<boolean> {
  if (await reachable()) return true;
  const exe = binary();
  if (starting || child || !fs.existsSync(exe)) return false;
  starting = true;
  try {
    child = spawn(exe, ['serve'], {
      cwd: runtimeDir(),
      // Keep the service bound to loopback only; never expose the model API on the LAN.
      env: { ...process.env, OLLAMA_HOST: '127.0.0.1:11434', OLLAMA_NO_CLOUD: 'true' },
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('exit', () => { child = null; });
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (await reachable()) return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    starting = false;
  }
}

export function stopLocalRuntime(): void {
  if (!child) return;
  try { child.kill(); } catch { /* already gone */ }
  child = null;
}
