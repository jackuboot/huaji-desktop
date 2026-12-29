import { contextBridge, ipcRenderer } from 'electron';

export interface RendererApi {
  getTranslations: () => Promise<unknown>;
  setLanguage: (lang: string) => Promise<unknown>;
  getState: () => Promise<unknown>;
  rotatePairing: () => Promise<unknown>;
  clearPhotos: () => Promise<unknown>;
  removePhoto: (id: string) => Promise<unknown>;
  getThumb: (id: string) => Promise<Uint8Array | null>;
  getModelImage: (id: string) => Promise<Uint8Array | null>;
  getModelSettings: () => Promise<unknown>;
  saveModelSettings: (input: unknown) => Promise<unknown>;
  testModelConnection: () => Promise<unknown>;
  openExternal: (url: string) => Promise<unknown>;
  copyText: (text: string) => Promise<boolean>;
  runAi: (req: unknown) => Promise<unknown>;
  wallpaperStatus: () => Promise<unknown>;
  sdModelState: () => Promise<unknown>;
  downloadSdModel: () => Promise<unknown>;
  cancelSdDownload: () => Promise<unknown>;
  onSdModelProgress: (listener: (state: unknown) => void) => () => void;
  generateWallpaper: (req: unknown) => Promise<unknown>;
  revealWallpaper: (file: string) => Promise<void>;
  onState: (listener: (state: unknown) => void) => () => void;
}

const api: RendererApi = {
  getTranslations: () => ipcRenderer.invoke('app:getTranslations'),
  setLanguage: (lang) => ipcRenderer.invoke('app:setLanguage', lang),
  getState: () => ipcRenderer.invoke('app:getState'),
  rotatePairing: () => ipcRenderer.invoke('app:rotatePairing'),
  clearPhotos: () => ipcRenderer.invoke('app:clearPhotos'),
  removePhoto: (id) => ipcRenderer.invoke('app:removePhoto', id),
  // Chromium fallback for formats nativeImage cannot decode (e.g. WebP).
  getThumb: (id) => ipcRenderer.invoke('app:getThumb', id),
  getModelImage: (id) => ipcRenderer.invoke('app:getModelImage', id),
  getModelSettings: () => ipcRenderer.invoke('ai:getSettings'),
  saveModelSettings: (input) => ipcRenderer.invoke('ai:saveSettings', input),
  testModelConnection: () => ipcRenderer.invoke('ai:testConnection'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  copyText: (text) => ipcRenderer.invoke('app:copyText', text),
  runAi: (req) => ipcRenderer.invoke('ai:run', req),
  wallpaperStatus: () => ipcRenderer.invoke('sd:status'),
  sdModelState: () => ipcRenderer.invoke('sd:modelState'),
  downloadSdModel: () => ipcRenderer.invoke('sd:downloadModel'),
  cancelSdDownload: () => ipcRenderer.invoke('sd:cancelModelDownload'),
  onSdModelProgress: (listener) => {
    const wrapped = (_event: unknown, state: unknown) => listener(state);
    ipcRenderer.on('sd:model-progress', wrapped);
    return () => ipcRenderer.removeListener('sd:model-progress', wrapped);
  },
  generateWallpaper: (req) => ipcRenderer.invoke('sd:generate', req),
  revealWallpaper: (file) => ipcRenderer.invoke('sd:reveal', file),
  onState: (listener) => {
    const wrapped = (_event: unknown, state: unknown) => listener(state);
    ipcRenderer.on('state', wrapped);
    return () => ipcRenderer.removeListener('state', wrapped);
  },
};

contextBridge.exposeInMainWorld('huajiDesktop', api);
