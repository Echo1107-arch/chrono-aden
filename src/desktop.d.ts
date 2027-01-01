export interface DesktopInfo {
  version: string;
  platform: string;
  hostname?: string;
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

export interface DesktopCredentialsMeta {
  hasCredentials: boolean;
  url: string;
  email: string;
  autoSubmit: boolean;
  encryptionAvailable: boolean;
}

export interface DesktopSaveCredentialsPayload {
  charId: string;
  url: string;
  email: string;
  password?: string;
  autoSubmit: boolean;
}

export interface DesktopActionResult {
  ok: boolean;
  error?: string;
}

export interface DesktopOverlayPayload {
  id?: string;
  title: string;
  subtitle: string;
  kind: 'lead' | 'expired' | 'info';
  durationSec: number;
  corner: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
}

export type DesktopUpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'up-to-date'
  | 'downloading'
  | 'downloaded'
  | 'error';

export type DesktopUpdateChannel = 'stable' | 'beta';

export interface DesktopUpdateState {
  status: DesktopUpdateStatus;
  channel: DesktopUpdateChannel;
  currentVersion: string;
  latestVersion: string | null;
  isPrerelease: boolean;
  isDowngrade?: boolean;
  releaseNotes: string | null;
  releaseUrl: string;
  repoSlug: string;
  downloadPercent: number;
  canAutoUpdate: boolean;
  error: string | null;
  checkedAtMs: number | null;
}

export interface DesktopCaptureWindow {
  id: string;
  name: string;
  kind?: 'window' | 'screen';
  thumbnailDataUrl: string;
}

export interface DesktopCaptureFrameResult {
  ok: boolean;
  dataUrl?: string;
  reportDataUrl?: string;
  itemsDataUrl?: string;
  width?: number;
  height?: number;
  windowName?: string;
  error?: string;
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
  listCredentialIds: () => Promise<string[]>;
  getCredentialsMeta: (charId: string) => Promise<DesktopCredentialsMeta>;
  saveCredentials: (payload: DesktopSaveCredentialsPayload) => Promise<DesktopActionResult>;
  deleteCredentials: (charId: string) => Promise<boolean>;
  openCabinetWindow: (payload: { charId: string; charName?: string }) => Promise<DesktopActionResult>;
  toggleWidget?: (show?: boolean) => Promise<boolean>;
  isWidgetOpen?: () => Promise<boolean>;
  onWidgetDataUpdated?: (callback: (rawJson: string) => void) => () => void;
  showOverlayToast?: (payload: DesktopOverlayPayload) => Promise<boolean>;
  onOverlayToast?: (callback: (payload: DesktopOverlayPayload) => void) => () => void;
  getUpdateState?: () => Promise<DesktopUpdateState>;
  checkForUpdates?: () => Promise<DesktopUpdateState>;
  setUpdateChannel?: (channel: DesktopUpdateChannel) => Promise<DesktopUpdateState>;
  downloadUpdate?: () => Promise<DesktopActionResult>;
  installUpdate?: () => Promise<boolean>;
  openReleasePage?: (url?: string) => Promise<boolean>;
  onUpdateStatus?: (callback: (state: DesktopUpdateState) => void) => () => void;
  listCaptureWindows?: () => Promise<DesktopCaptureWindow[]>;
  captureWindowFrame?: (
    payload:
      | string
      | {
          sourceId: string;
          hideSelf?: boolean;
          regions?: {
            reportRect?: { x: number; y: number; w: number; h: number } | null;
            itemsRect?: { x: number; y: number; w: number; h: number } | null;
          };
        },
  ) => Promise<DesktopCaptureFrameResult>;
  startDesktopGoogleAuth?: (opts?: { apiKey?: string; projectId?: string }) => Promise<{
    ok: boolean;
    idToken?: string;
    accessToken?: string;
    error?: string;
  }>;
}

declare global {
  const __APP_VERSION__: string;
  interface Window {
    adenDesktop?: AdenDesktopBridge;
  }
}

export {};
