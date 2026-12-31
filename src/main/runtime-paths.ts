import fs from 'node:fs';
import path from 'node:path';
import * as electron from 'electron';

/**
 * These helpers also run under plain Node (scripts/smoke-pairing.mjs imports the
 * pairing server without Electron), so never assume `electron.app` exists.
 */
function electronApp(): typeof electron.app | null {
  const app = (electron as { app?: typeof electron.app }).app;
  return app && typeof app.isPackaged === 'boolean' ? app : null;
}

function isPackaged(): boolean {
  return electronApp()?.isPackaged === true;
}

function appPath(): string {
  return electronApp()?.getAppPath?.() ?? process.cwd();
}

function resourcesPath(): string {
  return process.resourcesPath || path.join(appPath(), 'resources');
}

/**
 * Resolve a bundled runtime directory in both packaged and development builds.
 * Packaged: <resources>/<name> (extraResources); dev: <appPath>/.runtime/<name>.
 */
export function bundledRuntimeDir(name: 'ollama' | 'sd'): string {
  if (isPackaged()) return path.join(resourcesPath(), name);
  return path.resolve(appPath(), '.runtime', name);
}

/** Static assets that live outside the asar (ios/ and assets/ are copied to resources). */
export function bundledResourcesDir(name: 'ios' | 'assets'): string {
  if (isPackaged()) return path.join(resourcesPath(), name);
  return path.resolve(appPath(), name);
}

/** The renderer page: inside asar when packaged, plain folder in development. */
export function rendererHtmlPath(): string {
  return path.resolve(appPath(), 'src/renderer/index.html');
}

/**
 * Pin the Electron userData directory to a stable name across the
 * 花集 → 瓣影 rebrand, migrating an existing installation once. Call before
 * app.whenReady(); otherwise changing productName would silently create a new
 * %APPDATA%/瓣影 PetalShot folder and orphan downloaded models and settings.
 */
export function configureUserDataDir(): void {
  const app = electronApp();
  if (!app) return;
  const root = app.getPath('appData');
  const stable = path.join(root, 'petalshot-desktop');
  const legacyNames = ['花集 Huaji', '瓣影 PetalShot', 'huaji-desktop'];
  try {
    if (!fs.existsSync(stable)) {
      for (const legacy of legacyNames) {
        const from = path.join(root, legacy);
        if (fs.existsSync(from)) {
          fs.renameSync(from, stable);
          break;
        }
      }
    }
  } catch {
    // Migration is best-effort; never block app startup.
  }
  app.setPath('userData', stable);
}

/**
 * User-writable directory for downloaded model weights. Installers stay small:
 * the SD weights (2.1 GB) are downloaded here on first use, never shipped in
 * the package. Packaged: %APPDATA%/petalshot-desktop/models; dev: <appPath>/.models.
 */
export function modelsDir(): string {
  const base = electronApp()?.getPath?.('userData');
  if (base) return path.join(base, 'models');
  return path.resolve(appPath(), '.models');
}

/**
 * Where the small SD weights live when present: the models dir first (user
 * download), then the legacy dev/bundled location for existing installs.
 */
export function sdModelsDirs(): string[] {
  // Packaged installs only look in the user models dir (the installer ships no
  // weights). Development keeps the legacy .runtime/models fallback.
  if (isPackaged()) return [path.join(modelsDir(), 'sd')];
  return [path.join(modelsDir(), 'sd'), path.join(bundledRuntimeDir('sd'), 'models')];
}

/** App icon: assets/ lives in resources when packaged (or appPath in the unpacked build). */
export function iconPath(): string {
  const file = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const candidates = isPackaged()
    ? [path.join(resourcesPath(), 'assets', file), path.join(resourcesPath(), 'app.asar.unpacked', 'assets', file)]
    : [path.resolve(appPath(), 'assets', file)];
  return candidates.find((p) => {
    try { return fs.existsSync(p); } catch { return false; }
  }) ?? candidates[0];
}
