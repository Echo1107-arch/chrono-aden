export interface DesktopInfo {
  version: string;
  platform: string;
  dataDir: string;
  isPortable: boolean;
  alwaysOnTop: boolean;
  minimizeToTray: boolean;
  autoLaunch: boolean;
}

export interface DesktopAudioMeta {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  createdAtMs: number;
}

export interface AdenDesktopBridge {
  isDesktop: boolean;
  getInfo: () => Promise<DesktopInfo>;
  openDataFolder: () => Promise<boolean>;
  loadState: () => Promise<string | null>;
  saveState: (rawJson: string) => Promise<boolean>;
  listAudioFiles: () => Promise<DesktopAudioMeta[]>;
  saveAudioFile: (payload: DesktopAudioMeta & { dataBase64: string }) => Promise<boolean>;
  getAudioFile: (id: string) => Promise<{ mimeType: string; dataBase64: string } | null>;
  deleteAudioFile: (id: string) => Promise<boolean>;
  clearAudioFiles: () => Promise<boolean>;
  setAlwaysOnTop: (enabled: boolean) => Promise<boolean>;
  setAutoLaunch: (enabled: boolean) => Promise<boolean>;
  setMinimizeToTray: (enabled: boolean) => Promise<boolean>;
  exportPortableFolder: () => Promise<string | null>;
  importPortableFile: () => Promise<string | null>;
}

declare global {
  interface Window {
    adenDesktop?: AdenDesktopBridge;
  }
}

export {};
