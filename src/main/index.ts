import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { app, BrowserWindow, clipboard, ipcMain, nativeImage, session, shell } from 'electron';
import QRCode from 'qrcode';
import { lanAddresses, primaryLanAddress, type LanAddress } from './network';
import { PairingServer, type PhotoMeta, type PairingStatus, type StoredPhoto } from './pairing-server';
import { testConnection, runAi, type AiRequest, type AiResult, type ConnectionResult } from './ai';
import { publicSettings, saveSettings, type PublicModelSettings, type SaveSettingsInput } from './settings';
import { ensureLocalRuntime, stopLocalRuntime } from './local-runtime';
import { cleanupWallpapers, renderWallpaper, wallpaperAvailability, wallpaperDir, type WallpaperRequest, type WallpaperResult } from './wallpaper';
import { localizeError, setCurrentLang, translationBundle, tr } from './i18n';
import { configureUserDataDir, iconPath, rendererHtmlPath } from './runtime-paths';

configureUserDataDir();
import { cancelSdDownload, downloadSdModel, sdDownloadState } from './model-download';
import { setUiLanguage } from './settings';
import { isLang } from '../shared/languages';

export interface RendererPhoto extends PhotoMeta {
  thumb: string;
}

export interface DesktopState {
  code: string;
  port: number;
  addresses: LanAddress[];
  primaryUrl: string;
  pairUrl: string;
  qrSvg: string;
  status: PairingStatus;
  photos: RendererPhoto[];
}

const pairing = new PairingServer();
let mainWindow: BrowserWindow | null = null;

function hostOf(address: LanAddress | undefined): string {
  if (!address) return '127.0.0.1';
  return address.family === 'IPv6' ? `[${address.address}]` : address.address;
}

function formatUrl(address: LanAddress, port: number): string {
  return `http://${hostOf(address)}:${port}/`;
}

function thumbnail(photo: StoredPhoto): string {
  try {
    const img = nativeImage.createFromBuffer(photo.buffer);
    if (img.isEmpty()) return '';
    return img.resize({ width: 320 }).toDataURL();
  } catch {
    return '';
  }
}

async function buildState(): Promise<DesktopState> {
  const port = pairing.getPort();
  const addresses = lanAddresses();
  const primary = primaryLanAddress();
  const primaryUrl = primary ? formatUrl(primary, port) : `http://127.0.0.1:${port}/`;
  // QR carries the one-time code: iPhone Camera scan completes the pairing handshake directly.
  const pairUrl = pairing.getPairUrl(hostOf(primary));
  let qrSvg = '';
  try {
    const svg = await QRCode.toString(pairUrl, {
      type: 'svg',
      margin: 2,
      errorCorrectionLevel: 'M',
      width: 232,
      color: { dark: '#161616', light: '#faf8f2' },
    });
    qrSvg = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  } catch {
    qrSvg = '';
  }
  return {
    code: pairing.getCode(),
    port,
    addresses,
    primaryUrl,
    pairUrl,
    qrSvg,
    status: pairing.status(),
    photos: pairing.photoList().map(({ buffer: _buffer, ...meta }) => ({
      ...meta,
      thumb: thumbnail({ ...meta, buffer: _buffer }),
    })),
  };
}

async function pushState(): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('state', await buildState());
}

pairing.on('session-changed', () => void pushState());
pairing.on('paired', () => void pushState());
pairing.on('photos-changed', () => void pushState());
pairing.on('photo', () => void pushState());

/** Documentation links the renderer is allowed to open in the system browser. */
const EXTERNAL_LINKS = new Set([
  'https://ollama.com/download',
  'https://ollama.com/',
  'https://platform.openai.com/api-keys',
  'https://aistudio.google.com/app/apikey',
  'https://openrouter.ai/keys',
  'https://bailian.console.aliyun.com/',
]);

function findPhoto(id: string): StoredPhoto | undefined {
  return pairing.photoList().find((p) => p.id === String(id));
}

function registerIpc(): void {
  ipcMain.handle('app:getTranslations', () => translationBundle());
  ipcMain.handle('app:setLanguage', (_event, lang: unknown) => {
    if (!isLang(lang)) return translationBundle();
    setUiLanguage(lang);
    setCurrentLang(lang);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitle(tr('app.title'));
    return translationBundle();
  });
  ipcMain.handle('app:getState', () => buildState());
  ipcMain.handle('app:rotatePairing', () => {
    pairing.rotateSession(true);
    return buildState();
  });
  ipcMain.handle('app:clearPhotos', () => {
    pairing.clearPhotos();
    return buildState();
  });
  ipcMain.handle('app:removePhoto', (_event, id: string) => {
    pairing.removePhoto(String(id));
    return buildState();
  });
  // Renderer-side decode fallback for formats nativeImage cannot handle (e.g. WebP).
  ipcMain.handle('app:getThumb', (_event, id: string) => findPhoto(id)?.buffer ?? null);
  // In-memory original handed to the renderer only to encode a 1280px, EXIF-free model preview.
  ipcMain.handle('app:getModelImage', (_event, id: string) => findPhoto(id)?.buffer ?? null);
  ipcMain.handle('ai:getSettings', (): PublicModelSettings => publicSettings());
  ipcMain.handle('ai:saveSettings', (_event, input: SaveSettingsInput): PublicModelSettings => {
    try {
      return saveSettings(input);
    } catch (err) {
      throw new Error(localizeError(err));
    }
  });
  ipcMain.handle('ai:testConnection', (): Promise<ConnectionResult> => testConnection());
  ipcMain.handle('ai:run', (_event, req: AiRequest): Promise<AiResult> => runAi(req));
  ipcMain.handle('sd:status', () => wallpaperAvailability());
  ipcMain.handle('sd:modelState', () => sdDownloadState());
  ipcMain.handle('sd:downloadModel', () => downloadSdModel((state) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('sd:model-progress', state);
  }).catch((err) => {
    throw new Error(localizeError(err));
  }));
  ipcMain.handle('sd:cancelModelDownload', () => { cancelSdDownload(); return sdDownloadState(); });
  ipcMain.handle('sd:generate', (_event, req: WallpaperRequest): Promise<WallpaperResult> => renderWallpaper(req));
  ipcMain.handle('sd:reveal', (_event, file: string) => {
    if (typeof file !== 'string' || !file) return;
    // Only reveal images this app rendered into its own temp folder.
    if (!path.resolve(file).startsWith(path.resolve(wallpaperDir()) + path.sep)) return;
    if (fs.existsSync(file)) shell.showItemInFolder(file);
  });
  ipcMain.handle('app:openExternal', (_event, url: string) => {
    if (typeof url !== 'string') return;
    // Keep shell.openExternal on a strict allowlist of documentation links.
    if (EXTERNAL_LINKS.has(url)) void shell.openExternal(url);
  });
  // Native clipboard fallback: renderer clipboard API needs focus, the desktop app does not.
  ipcMain.handle('app:copyText', (_event, text: string): boolean => {
    if (typeof text !== 'string' || !text) return false;
    clipboard.writeText(text.slice(0, 4096));
    return true;
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 880,
    minHeight: 600,
    title: tr('app.title'),
    backgroundColor: '#faf8f2',
    // Official PetalShot flower mark, shared with the website's apple-touch-icon / OG image.
    icon: iconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // The workbench is a single local page: never navigate away, never open child windows.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = path.resolve(rendererHtmlPath());
    const target = url.startsWith('file://') ? fileURLToPath(url) : '';
    if (path.resolve(target) !== allowed) event.preventDefault();
  });
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  void mainWindow.loadFile(rendererHtmlPath());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/** Deny every renderer permission request and every remote request the UI never makes. */
function lockDownSession(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  // The UI is fully local: images/scripts/fonts must come from packaged files only.
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url || '';
    const local = url.startsWith('file://') || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('devtools://');
    callback({ cancel: !local });
  });
}

app.whenReady().then(async () => {
  lockDownSession();
  await pairing.start();
  registerIpc();
  cleanupWallpapers(12);
  createWindow();
  // Warm up the bundled CPU Ollama in the background; failure just leaves the API-key path.
  void ensureLocalRuntime();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

app.on('before-quit', () => {
  void pairing.stop();
  stopLocalRuntime();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
