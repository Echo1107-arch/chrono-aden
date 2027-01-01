const {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  safeStorage,
  screen,
  shell,
  Tray,
} = require('electron');
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');

let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch {
  autoUpdater = null;
}

const APP_SCHEME = 'app';
const APP_HOST = 'aden';

const UPDATE_REPO_OWNER = 'Echo1107-arch';
const UPDATE_REPO_NAME = 'chrono-aden';
const UPDATE_REPO_SLUG = `${UPDATE_REPO_OWNER}/${UPDATE_REPO_NAME}`;
const RELEASES_PAGE_URL = `https://github.com/${UPDATE_REPO_SLUG}/releases/latest`;
const RELEASES_API_URL = `https://api.github.com/repos/${UPDATE_REPO_SLUG}/releases/latest`;
const RELEASES_LIST_API_URL = `https://api.github.com/repos/${UPDATE_REPO_SLUG}/releases?per_page=15`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
};

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let mainWindow = null;
let widgetWindow = null;
let overlayWindow = null;
let overlayHideTimer = null;
let overlayReady = false;
let pendingOverlayPayloads = [];
let tray = null;
let isQuitting = false;
let minimizeToTray = true;
let alwaysOnTop = false;
let updateChannel = 'stable';
const cabinetWindows = new Map();
let autoUpdaterInitialized = false;
let updateCheckInFlight = false;
let lastCheckSilent = false;
let autoInstallAfterDownload = false;
let installInProgress = false;
let updateState = {
  status: 'idle',
  channel: 'stable',
  currentVersion: '1.0.0',
  latestVersion: null,
  isPrerelease: false,
  isDowngrade: false,
  releaseNotes: null,
  releaseUrl: RELEASES_PAGE_URL,
  repoSlug: UPDATE_REPO_SLUG,
  downloadPercent: 0,
  canAutoUpdate: false,
  error: null,
  checkedAtMs: null,
};

function resolveDistDir() {
  const packagedDist = path.join(__dirname, 'dist');
  if (fs.existsSync(packagedDist)) return packagedDist;
  return path.join(__dirname, '..', 'dist');
}

function resolveIconPath() {
  const packagedIcon = path.join(__dirname, 'icons', 'pwa-512x512.png');
  if (fs.existsSync(packagedIcon)) return packagedIcon;
  const fallback = path.join(__dirname, '..', 'public', 'pwa-512x512.png');
  if (fs.existsSync(fallback)) return fallback;
  return null;
}

function resolveTrayIconPath() {
  const packagedIcon = path.join(__dirname, 'icons', 'pwa-192x192.png');
  if (fs.existsSync(packagedIcon)) return packagedIcon;
  const fallback = path.join(__dirname, '..', 'public', 'pwa-192x192.png');
  if (fs.existsSync(fallback)) return fallback;
  return null;
}

function resolveDataDir() {
  // 1) electron-builder Windows Portable .exe puts its original folder in PORTABLE_EXECUTABLE_DIR
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    const portableDir = path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'data');
    return { dir: portableDir, isPortable: true };
  }
  // 2) Manual portable folder next to executable (if user creates ./data)
  if (app.isPackaged) {
    const exeDir = path.dirname(app.getPath('exe'));
    const sidecarData = path.join(exeDir, 'data');
    if (fs.existsSync(sidecarData)) {
      return { dir: sidecarData, isPortable: true };
    }
  }
  // 3) Standard OS userData directory
  return { dir: app.getPath('userData'), isPortable: false };
}

const { dir: DATA_DIR, isPortable: IS_PORTABLE } = resolveDataDir();
const STATE_FILE = path.join(DATA_DIR, 'aden-data.json');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const AUDIO_META_FILE = path.join(AUDIO_DIR, 'index.json');
const PREFS_FILE = path.join(DATA_DIR, 'desktop-prefs.json');
const CREDS_FILE = path.join(DATA_DIR, 'credentials.enc.json');

function ensureDataDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
}

function atomicWrite(filePath, content) {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

function loadDesktopPrefs() {
  const defaultChannel = isPrereleaseVersion(app.getVersion()) ? 'beta' : 'stable';
  updateChannel = defaultChannel;
  updateState.channel = updateChannel;
  try {
    if (!fs.existsSync(PREFS_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(PREFS_FILE, 'utf-8'));
    if (typeof raw.minimizeToTray === 'boolean') minimizeToTray = raw.minimizeToTray;
    if (typeof raw.alwaysOnTop === 'boolean') alwaysOnTop = raw.alwaysOnTop;
    if (raw.updateChannel === 'beta' || raw.updateChannel === 'stable') {
      updateChannel = raw.updateChannel;
      updateState.channel = updateChannel;
    }
  } catch {
    // Ignore invalid prefs
  }
}

function saveDesktopPrefs() {
  try {
    ensureDataDirs();
    atomicWrite(
      PREFS_FILE,
      JSON.stringify({ minimizeToTray, alwaysOnTop, updateChannel }, null, 2),
    );
  } catch {
    // Ignore write failure
  }
}

function readAudioMetaIndex() {
  try {
    if (!fs.existsSync(AUDIO_META_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(AUDIO_META_FILE, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAudioMetaIndex(list) {
  ensureDataDirs();
  atomicWrite(AUDIO_META_FILE, JSON.stringify(list, null, 2));
}

function getSafeAudioFilePath(id) {
  if (typeof id !== 'string' || !SAFE_ID_RE.test(id)) return null;
  return path.join(AUDIO_DIR, `${id}.bin`);
}

function isBlockedHostname(hostname) {
  const host = String(hostname || '').toLowerCase().trim();
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31)
    ) {
      return true;
    }
  }
  return false;
}

function validateCabinetUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (isBlockedHostname(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function readEncryptedCredsMap() {
  try {
    if (!fs.existsSync(CREDS_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(CREDS_FILE, 'utf-8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeEncryptedCredsMap(map) {
  ensureDataDirs();
  atomicWrite(CREDS_FILE, JSON.stringify(map, null, 2));
}

function decryptPassword(base64Str) {
  if (!safeStorage.isEncryptionAvailable() || typeof base64Str !== 'string' || !base64Str) {
    return null;
  }
  try {
    return safeStorage.decryptString(Buffer.from(base64Str, 'base64'));
  } catch {
    return null;
  }
}

function buildAutofillScript(email, password, autoSubmit) {
  const safeEmail = JSON.stringify(email);
  const safePassword = JSON.stringify(password);
  const safeSubmit = JSON.stringify(Boolean(autoSubmit));
  return `(() => {
    const emailVal = ${safeEmail};
    const passVal = ${safePassword};
    const shouldSubmit = ${safeSubmit};

    function isVisible(el) {
      if (!el || el.disabled) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }

    function setNativeValue(el, value) {
      const proto = Object.getPrototypeOf(el);
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
        || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (setter) setter.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function hasCaptchaWidget(form) {
      const scope = form || document;
      return Boolean(
        scope.querySelector(
          'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], iframe[src*="cloudflare"], .g-recaptcha, .h-captcha, .cf-turnstile'
        )
      );
    }

    function tryFill(attempt) {
      const passInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter(isVisible);
      const passInput = passInputs[0];
      if (!passInput) {
        if (attempt < 15) setTimeout(() => tryFill(attempt + 1), 350);
        return false;
      }

      const form = passInput.closest('form') || document;
      const emailCandidates = Array.from(
        form.querySelectorAll('input[type="email"], input[name*="mail" i], input[name*="login" i], input[name*="user" i], input[type="text"], input:not([type])')
      ).filter((el) => el !== passInput && el.type !== 'hidden' && el.type !== 'checkbox' && el.type !== 'radio' && isVisible(el));

      const emailInput = emailCandidates[0];
      if (emailInput && emailVal) {
        emailInput.focus();
        setNativeValue(emailInput, emailVal);
      }
      if (passVal) {
        passInput.focus();
        setNativeValue(passInput, passVal);
      }

      if (shouldSubmit && !hasCaptchaWidget(form) && form && form !== document) {
        const submitBtn = form.querySelector('button[type="submit"], input[type="submit"], button:not([type])');
        setTimeout(() => {
          if (submitBtn && !submitBtn.disabled) submitBtn.click();
          else if (typeof form.requestSubmit === 'function') form.requestSubmit();
        }, 250);
      }
      return true;
    }

    tryFill(0);
  })();`;
}

function registerAppProtocol() {
  const distDir = path.resolve(resolveDistDir());

  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const reqUrl = new URL(request.url);
      let reqPath = decodeURIComponent(reqUrl.pathname || '/');
      if (reqPath === '/' || reqPath === '') reqPath = '/index.html';

      const candidate = path.resolve(distDir, `.${reqPath}`);
      const relative = path.relative(distDir, candidate);
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        return new Response('Forbidden', { status: 403 });
      }

      let filePath = candidate;
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const data = fs.readFileSync(filePath);
      return new Response(data, {
        status: 200,
        headers: { 'content-type': contentType },
      });
    } catch {
      return new Response('Not Found', { status: 404 });
    }
  });
}

function updateTrayMenu() {
  if (!tray) return;
  const loginSettings = app.getLoginItemSettings();
  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Открыть Хронометр Адена',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
        }
      },
    },
    {
      label: 'Виджет таймеров',
      type: 'checkbox',
      checked: Boolean(widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isVisible()),
      click: () => {
        toggleWidgetWindow();
      },
    },
    { type: 'separator' },
    {
      label: 'Поверх всех окон',
      type: 'checkbox',
      checked: alwaysOnTop,
      click: (item) => {
        alwaysOnTop = item.checked;
        if (mainWindow) mainWindow.setAlwaysOnTop(alwaysOnTop);
        saveDesktopPrefs();
        updateTrayMenu();
      },
    },
    {
      label: 'Сворачивать в трей при закрытии',
      type: 'checkbox',
      checked: minimizeToTray,
      click: (item) => {
        minimizeToTray = item.checked;
        saveDesktopPrefs();
        updateTrayMenu();
      },
    },
    {
      label: 'Запускать вместе с системой',
      type: 'checkbox',
      checked: Boolean(loginSettings.openAtLogin),
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked });
        updateTrayMenu();
      },
    },
    { type: 'separator' },
    {
      label: 'Проверить обновления',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
        }
        void checkForUpdates({ silent: false });
      },
    },
    {
      label: 'Открыть папку с данными',
      click: () => {
        ensureDataDirs();
        void shell.openPath(DATA_DIR);
      },
    },
    { type: 'separator' },
    {
      label: 'Выход',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
}

function createTray() {
  const iconPath = resolveTrayIconPath();
  if (!iconPath) return;
  const img = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('Хронометр Адена — Таймеры Lineage 2');
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  updateTrayMenu();
}

function createMainWindow() {
  const iconPath = resolveIconPath();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 940,
    minHeight: 620,
    backgroundColor: '#0C0F14',
    title: 'Хронометр Адена — Таймеры Lineage 2',
    autoHideMenuBar: true,
    icon: iconPath || undefined,
    alwaysOnTop,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // Keep timers & sound alerts firing smoothly while playing L2!
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  mainWindow.on('close', (event) => {
    if (!isQuitting && minimizeToTray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  void mainWindow.loadURL(`${APP_SCHEME}://${APP_HOST}/`);
}

function createWidgetWindow() {
  const iconPath = resolveIconPath();
  widgetWindow = new BrowserWindow({
    width: 320,
    height: 280,
    minWidth: 250,
    minHeight: 160,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    show: false,
    title: 'Хронометр Адена — Виджет',
    icon: iconPath || undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  widgetWindow.setAlwaysOnTop(true, 'floating');
  widgetWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  widgetWindow.on('ready-to-show', () => {
    if (widgetWindow && !widgetWindow.isDestroyed()) {
      widgetWindow.show();
      updateTrayMenu();
    }
  });

  widgetWindow.on('show', () => updateTrayMenu());
  widgetWindow.on('hide', () => updateTrayMenu());
  widgetWindow.on('closed', () => {
    widgetWindow = null;
    updateTrayMenu();
  });

  void widgetWindow.loadURL(`${APP_SCHEME}://${APP_HOST}/?widget=1`);
}

function toggleWidgetWindow(forceShow) {
  const exists = Boolean(widgetWindow && !widgetWindow.isDestroyed());
  const shouldShow =
    typeof forceShow === 'boolean'
      ? forceShow
      : !(exists && widgetWindow.isVisible());

  if (shouldShow) {
    if (!exists) {
      createWidgetWindow();
    } else {
      widgetWindow.show();
      widgetWindow.focus();
    }
    return true;
  }

  if (exists) {
    widgetWindow.hide();
  }
  return false;
}

const OVERLAY_WIDTH = 360;
const OVERLAY_HEIGHT = 260;
const OVERLAY_MARGIN = 18;

function positionOverlayWindow(win, corner) {
  const { workArea } = screen.getPrimaryDisplay();
  const isLeft = corner === 'top-left' || corner === 'bottom-left';
  const isBottom = corner === 'bottom-left' || corner === 'bottom-right';
  const x = isLeft
    ? workArea.x + OVERLAY_MARGIN
    : workArea.x + workArea.width - OVERLAY_WIDTH - OVERLAY_MARGIN;
  const y = isBottom
    ? workArea.y + workArea.height - OVERLAY_HEIGHT - OVERLAY_MARGIN
    : workArea.y + OVERLAY_MARGIN;
  win.setBounds({
    x: Math.round(x),
    y: Math.round(y),
    width: OVERLAY_WIDTH,
    height: OVERLAY_HEIGHT,
  });
}

function createOverlayWindow(corner) {
  overlayReady = false;
  overlayWindow = new BrowserWindow({
    width: OVERLAY_WIDTH,
    height: OVERLAY_HEIGHT,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    focusable: false,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  overlayWindow.setIgnoreMouseEvents(true, { forward: false });
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  positionOverlayWindow(overlayWindow, corner);
  overlayWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  overlayWindow.webContents.on('did-finish-load', () => {
    overlayReady = true;
    const queue = pendingOverlayPayloads;
    pendingOverlayPayloads = [];
    if (!overlayWindow || overlayWindow.isDestroyed()) return;
    for (const item of queue) {
      overlayWindow.webContents.send('aden:overlay-toast', item);
    }
    if (queue.length > 0) {
      overlayWindow.showInactive();
    }
  });

  overlayWindow.on('closed', () => {
    overlayWindow = null;
    overlayReady = false;
    pendingOverlayPayloads = [];
    if (overlayHideTimer) {
      clearTimeout(overlayHideTimer);
      overlayHideTimer = null;
    }
  });

  void overlayWindow.loadURL(`${APP_SCHEME}://${APP_HOST}/?overlay=1`);
}

function showOverlayNotification(rawPayload) {
  if (!rawPayload || typeof rawPayload !== 'object') return false;
  const corner =
    rawPayload.corner === 'top-left' ||
    rawPayload.corner === 'bottom-right' ||
    rawPayload.corner === 'bottom-left'
      ? rawPayload.corner
      : 'top-right';
  const durationSec =
    typeof rawPayload.durationSec === 'number' && Number.isFinite(rawPayload.durationSec)
      ? Math.max(3, Math.min(15, Math.round(rawPayload.durationSec)))
      : 6;
  const cleanPayload = {
    id: `ov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: String(rawPayload.title || 'Уведомление').slice(0, 120),
    subtitle: String(rawPayload.subtitle || '').slice(0, 220),
    kind:
      rawPayload.kind === 'expired' || rawPayload.kind === 'info'
        ? rawPayload.kind
        : 'lead',
    durationSec,
    corner,
  };

  if (!overlayWindow || overlayWindow.isDestroyed()) {
    pendingOverlayPayloads.push(cleanPayload);
    createOverlayWindow(corner);
  } else {
    positionOverlayWindow(overlayWindow, corner);
    if (overlayReady) {
      overlayWindow.webContents.send('aden:overlay-toast', cleanPayload);
      overlayWindow.setAlwaysOnTop(true, 'screen-saver');
      overlayWindow.showInactive();
    } else {
      pendingOverlayPayloads.push(cleanPayload);
    }
  }

  if (overlayHideTimer) clearTimeout(overlayHideTimer);
  overlayHideTimer = setTimeout(() => {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
      overlayWindow.hide();
    }
    overlayHideTimer = null;
  }, (durationSec + 0.5) * 1000);

  return true;
}

function registerIpcHandlers() {
  ipcMain.handle('aden:get-info', () => {
    const login = app.getLoginItemSettings();
    return {
      version: app.getVersion(),
      platform: process.platform,
      hostname: os.hostname(),
      dataDir: DATA_DIR,
      isPortable: IS_PORTABLE,
      alwaysOnTop,
      minimizeToTray,
      autoLaunch: Boolean(login.openAtLogin),
    };
  });

  ipcMain.handle('aden:open-data-folder', async () => {
    ensureDataDirs();
    await shell.openPath(DATA_DIR);
    return true;
  });

  ipcMain.handle('aden:load-state', () => {
    try {
      if (!fs.existsSync(STATE_FILE)) return null;
      return fs.readFileSync(STATE_FILE, 'utf-8');
    } catch {
      return null;
    }
  });

  ipcMain.handle('aden:save-state', (_event, rawJson) => {
    if (typeof rawJson !== 'string' || rawJson.length > 10 * 1024 * 1024) {
      return false;
    }
    try {
      ensureDataDirs();
      atomicWrite(STATE_FILE, rawJson);
      if (widgetWindow && !widgetWindow.isDestroyed()) {
        widgetWindow.webContents.send('aden:widget-data', rawJson);
      }
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('aden:toggle-widget', (_event, show) => {
    return toggleWidgetWindow(typeof show === 'boolean' ? show : undefined);
  });

  ipcMain.handle('aden:is-widget-open', () => {
    return Boolean(widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isVisible());
  });

  ipcMain.handle('aden:show-overlay-toast', (_event, payload) => {
    return showOverlayNotification(payload);
  });

  ipcMain.handle('aden:list-audio', () => {
    return readAudioMetaIndex().sort((a, b) => b.createdAtMs - a.createdAtMs);
  });

  ipcMain.handle('aden:save-audio', (_event, payload) => {
    if (!payload || typeof payload !== 'object') return false;
    const filePath = getSafeAudioFilePath(payload.id);
    if (!filePath || typeof payload.dataBase64 !== 'string') return false;
    try {
      const buf = Buffer.from(payload.dataBase64, 'base64');
      if (buf.length > 10 * 1024 * 1024) return false;
      ensureDataDirs();
      fs.writeFileSync(filePath, buf);
      const list = readAudioMetaIndex().filter((item) => item.id !== payload.id);
      list.unshift({
        id: payload.id,
        name: String(payload.name || 'Свой сигнал').slice(0, 60),
        mimeType:
          typeof payload.mimeType === 'string' && payload.mimeType.startsWith('audio/')
            ? payload.mimeType
            : 'audio/mpeg',
        sizeBytes: buf.length,
        createdAtMs: typeof payload.createdAtMs === 'number' ? payload.createdAtMs : Date.now(),
      });
      writeAudioMetaIndex(list);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('aden:get-audio', (_event, id) => {
    const filePath = getSafeAudioFilePath(id);
    if (!filePath || !fs.existsSync(filePath)) return null;
    try {
      const meta = readAudioMetaIndex().find((item) => item.id === id);
      const dataBase64 = fs.readFileSync(filePath).toString('base64');
      return {
        mimeType: meta?.mimeType || 'audio/mpeg',
        dataBase64,
      };
    } catch {
      return null;
    }
  });

  ipcMain.handle('aden:delete-audio', (_event, id) => {
    const filePath = getSafeAudioFilePath(id);
    if (!filePath) return false;
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      const list = readAudioMetaIndex().filter((item) => item.id !== id);
      writeAudioMetaIndex(list);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('aden:clear-audio', () => {
    try {
      if (fs.existsSync(AUDIO_DIR)) {
        for (const name of fs.readdirSync(AUDIO_DIR)) {
          if (name.endsWith('.bin')) {
            fs.unlinkSync(path.join(AUDIO_DIR, name));
          }
        }
      }
      writeAudioMetaIndex([]);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('aden:set-always-on-top', (_event, enabled) => {
    alwaysOnTop = Boolean(enabled);
    if (mainWindow) mainWindow.setAlwaysOnTop(alwaysOnTop);
    saveDesktopPrefs();
    updateTrayMenu();
    return alwaysOnTop;
  });

  ipcMain.handle('aden:set-minimize-to-tray', (_event, enabled) => {
    minimizeToTray = Boolean(enabled);
    saveDesktopPrefs();
    updateTrayMenu();
    return minimizeToTray;
  });

  ipcMain.handle('aden:set-auto-launch', (_event, enabled) => {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
    updateTrayMenu();
    return Boolean(app.getLoginItemSettings().openAtLogin);
  });

  ipcMain.handle('aden:export-file-dialog', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Сохранить полную резервную копию',
      defaultPath: `aden-chronometer-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    });
    if (canceled || !filePath) return null;
    return filePath;
  });

  ipcMain.handle('aden:import-file-dialog', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Открыть файл резервной копии',
      properties: ['openFile'],
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    });
    if (canceled || !filePaths || filePaths.length === 0) return null;
    try {
      return fs.readFileSync(filePaths[0], 'utf-8');
    } catch {
      return null;
    }
  });

  // === Encrypted Character Cabinet Credentials (OS safeStorage) ===
  ipcMain.handle('aden:list-credential-ids', () => {
    const map = readEncryptedCredsMap();
    return Object.keys(map).filter((id) => SAFE_ID_RE.test(id));
  });

  ipcMain.handle('aden:get-credentials-meta', (_event, charId) => {
    if (typeof charId !== 'string' || !SAFE_ID_RE.test(charId)) {
      return {
        hasCredentials: false,
        url: '',
        email: '',
        autoSubmit: false,
        encryptionAvailable: safeStorage.isEncryptionAvailable(),
      };
    }
    const map = readEncryptedCredsMap();
    const entry = map[charId];
    if (!entry || typeof entry !== 'object') {
      return {
        hasCredentials: false,
        url: '',
        email: '',
        autoSubmit: false,
        encryptionAvailable: safeStorage.isEncryptionAvailable(),
      };
    }
    return {
      hasCredentials: Boolean(entry.passwordEnc),
      url: typeof entry.url === 'string' ? entry.url : '',
      email: typeof entry.email === 'string' ? entry.email : '',
      autoSubmit: Boolean(entry.autoSubmit),
      encryptionAvailable: safeStorage.isEncryptionAvailable(),
    };
  });

  ipcMain.handle('aden:save-credentials', (_event, payload) => {
    if (!payload || typeof payload !== 'object') {
      return { ok: false, error: 'Некорректные данные.' };
    }
    const { charId, url, email, password, autoSubmit } = payload;
    if (typeof charId !== 'string' || !SAFE_ID_RE.test(charId)) {
      return { ok: false, error: 'Некорректный идентификатор персонажа.' };
    }
    if (!safeStorage.isEncryptionAvailable()) {
      return {
        ok: false,
        error: 'Системное шифрование ОС недоступно. Сохранение пароля отменено.',
      };
    }
    const parsedUrl = validateCabinetUrl(url);
    if (!parsedUrl) {
      return {
        ok: false,
        error: 'Укажите корректный http(s)-адрес страницы входа (например, https://arcaneworld.net/login).',
      };
    }
    const cleanEmail = typeof email === 'string' ? email.trim().slice(0, 160) : '';
    if (!cleanEmail) {
      return { ok: false, error: 'Введите почту или логин.' };
    }

    const map = readEncryptedCredsMap();
    const existing = map[charId];
    let passwordEnc = existing && typeof existing.passwordEnc === 'string' ? existing.passwordEnc : '';

    if (typeof password === 'string' && password.length > 0) {
      if (password.length > 256) {
        return { ok: false, error: 'Пароль слишком длинный.' };
      }
      passwordEnc = safeStorage.encryptString(password).toString('base64');
    }

    if (!passwordEnc) {
      return { ok: false, error: 'Введите пароль для первого сохранения.' };
    }

    map[charId] = {
      url: parsedUrl.toString(),
      email: cleanEmail,
      passwordEnc,
      autoSubmit: Boolean(autoSubmit),
      updatedAtMs: Date.now(),
    };
    try {
      writeEncryptedCredsMap(map);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Не удалось записать зашифрованные данные.' };
    }
  });

  ipcMain.handle('aden:delete-credentials', (_event, charId) => {
    if (typeof charId !== 'string' || !SAFE_ID_RE.test(charId)) return false;
    const map = readEncryptedCredsMap();
    if (!(charId in map)) return true;
    delete map[charId];
    try {
      writeEncryptedCredsMap(map);
      const existingWin = cabinetWindows.get(charId);
      if (existingWin && !existingWin.isDestroyed()) existingWin.close();
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('aden:open-cabinet', async (_event, payload) => {
    const charId = typeof payload === 'string' ? payload : payload?.charId;
    const charName = typeof payload === 'object' && typeof payload?.charName === 'string'
      ? payload.charName.slice(0, 40)
      : 'Персонаж';
    if (typeof charId !== 'string' || !SAFE_ID_RE.test(charId)) {
      return { ok: false, error: 'Некорректный идентификатор персонажа.' };
    }

    const map = readEncryptedCredsMap();
    const entry = map[charId];
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: 'Данные входа не настроены в карточке персонажа.' };
    }
    const parsedUrl = validateCabinetUrl(entry.url);
    if (!parsedUrl) {
      return { ok: false, error: 'Недопустимый адрес страницы входа.' };
    }
    const password = decryptPassword(entry.passwordEnc);
    if (password === null) {
      return { ok: false, error: 'Не удалось расшифровать пароль. Сохраните его заново.' };
    }

    // If an isolated window is already open for this character, bring it to front
    const prevWin = cabinetWindows.get(charId);
    if (prevWin && !prevWin.isDestroyed()) {
      prevWin.show();
      if (prevWin.isMinimized()) prevWin.restore();
      prevWin.focus();
      return { ok: true };
    }

    // Ephemeral in-memory partition (no "persist:" prefix) = true incognito session per character
    const partitionName = `temp-cabinet-${charId}-${Date.now()}`;
    const iconPath = resolveIconPath();
    const targetOrigin = parsedUrl.origin;
    let autofillDone = false;

    const cabWin = new BrowserWindow({
      width: 1120,
      height: 760,
      minWidth: 720,
      minHeight: 520,
      backgroundColor: '#0C0F14',
      title: `Кабинет — ${charName} (изолированная сессия)`,
      autoHideMenuBar: true,
      icon: iconPath || undefined,
      webPreferences: {
        partition: partitionName,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        // No preload script attached to external websites!
      },
    });

    cabinetWindows.set(charId, cabWin);

    // Block unsafe popup schemes; allow http(s) popups safely inside the same isolated window
    cabWin.webContents.setWindowOpenHandler(({ url }) => {
      const popupUrl = validateCabinetUrl(url);
      if (popupUrl) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 900,
            height: 680,
            autoHideMenuBar: true,
            webPreferences: {
              partition: partitionName,
              nodeIntegration: false,
              contextIsolation: true,
              sandbox: true,
            },
          },
        };
      }
      return { action: 'deny' };
    });

    cabWin.webContents.on('did-finish-load', () => {
      if (autofillDone) return;
      try {
        const currentUrl = new URL(cabWin.webContents.getURL());
        // Strictly inject credentials only on the exact origin configured by the user
        if (currentUrl.origin !== targetOrigin) return;
        autofillDone = true;
        const script = buildAutofillScript(
          String(entry.email || ''),
          password,
          Boolean(entry.autoSubmit),
        );
        void cabWin.webContents.executeJavaScript(script, true).catch(() => {});
      } catch {
        // Ignore navigation/URL errors
      }
    });

    cabWin.on('closed', () => {
      cabinetWindows.delete(charId);
    });

    try {
      await cabWin.loadURL(parsedUrl.toString());
      return { ok: true };
    } catch {
      if (!cabWin.isDestroyed()) cabWin.close();
      return { ok: false, error: 'Не удалось загрузить страницу личного кабинета.' };
    }
  });
  ipcMain.handle('aden:get-update-state', () => getUpdateSnapshot());

  ipcMain.handle('aden:check-for-updates', async () => {
    return checkForUpdates({ silent: false });
  });

  ipcMain.handle('aden:set-update-channel', (_event, rawChannel) => {
    const nextChannel = rawChannel === 'beta' ? 'beta' : 'stable';
    updateChannel = nextChannel;
    saveDesktopPrefs();
    applyUpdaterChannel();
    if (updateState.status !== 'downloading') {
      setUpdateState({
        status: 'idle',
        channel: updateChannel,
        latestVersion: null,
        isPrerelease: false,
        isDowngrade: false,
        releaseNotes: null,
        error: null,
        downloadPercent: 0,
        checkedAtMs: null,
      });
    } else {
      setUpdateState({ channel: updateChannel });
    }
    return getUpdateSnapshot();
  });

  ipcMain.handle('aden:download-update', async () => {
    return downloadUpdate();
  });

  ipcMain.handle('aden:install-update', () => {
    return installUpdate();
  });

  ipcMain.handle('aden:open-release-page', async (_event, rawUrl) => {
    const safeUrl = sanitizeReleaseUrl(typeof rawUrl === 'string' ? rawUrl : updateState.releaseUrl);
    await shell.openExternal(safeUrl);
    return true;
  });

  function listWin32WindowsFallback(excludePid) {
    if (process.platform !== 'win32') return Promise.resolve([]);
    const safePid = Number.isInteger(excludePid) && excludePid > 0 ? excludePid : 0;
    const psScript = [
      '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
      "$code = @'",
      'using System;',
      'using System.Collections.Generic;',
      'using System.Runtime.InteropServices;',
      'using System.Text;',
      'public static class AdenWinEnum {',
      '  private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);',
      '  [StructLayout(LayoutKind.Sequential)]',
      '  private struct RECT { public int Left, Top, Right, Bottom; }',
      '  private static readonly HashSet<string> SkipClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {',
      '    "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd",',
      '    "NotifyIconOverflowWindow", "Windows.UI.Core.CoreWindow",',
      '    "DummyDWMListenerWindow", "EdgeUiInputTopWndClass"',
      '  };',
      '  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);',
      '  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);',
      '  [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);',
      '  [DllImport("user32.dll")] private static extern IntPtr GetShellWindow();',
      '  [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);',
      '  [DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr hWnd, int nIndex);',
      '  [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);',
      '  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);',
      '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);',
      '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int InternalGetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);',
      '  [DllImport("dwmapi.dll")] private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);',
      '  public static List<string> List(uint excludePid) {',
      '    var result = new List<string>();',
      '    IntPtr shell = GetShellWindow();',
      '    EnumWindows((hWnd, lParam) => {',
      '      if (hWnd == shell || !IsWindowVisible(hWnd)) return true;',
      '      uint pid;',
      '      GetWindowThreadProcessId(hWnd, out pid);',
      '      if (excludePid != 0 && pid == excludePid) return true;',
      '      int exStyle = GetWindowLong(hWnd, -20);',
      '      bool isTool = (exStyle & 0x00000080) != 0;',
      '      bool isApp = (exStyle & 0x00040000) != 0;',
      '      if (isTool && !isApp) return true;',
      '      int cloaked = 0;',
      '      if (DwmGetWindowAttribute(hWnd, 14, out cloaked, Marshal.SizeOf(typeof(int))) == 0 && cloaked != 0) return true;',
      '      var cls = new StringBuilder(128);',
      '      if (GetClassName(hWnd, cls, cls.Capacity) > 0 && SkipClasses.Contains(cls.ToString())) return true;',
      '      bool hasOwner = GetWindow(hWnd, 4) != IntPtr.Zero;',
      '      if (IsIconic(hWnd)) {',
      '        if (hasOwner && !isApp) return true;',
      '      } else {',
      '        RECT r;',
      '        if (!GetWindowRect(hWnd, out r)) return true;',
      '        int w = r.Right - r.Left;',
      '        int h = r.Bottom - r.Top;',
      '        if (w < 100 || h < 80) return true;',
      '        if (hasOwner && !isApp && (w < 300 || h < 200)) return true;',
      '      }',
      '      var sb = new StringBuilder(256);',
      '      int len = InternalGetWindowText(hWnd, sb, sb.Capacity);',
      '      if (len <= 0) return true;',
      '      string title = sb.ToString().Trim();',
      '      if (title.Length == 0) return true;',
      '      result.Add(hWnd.ToInt64().ToString() + "\\t" + title.Replace("\\r", " ").Replace("\\n", " ").Replace("\\t", " "));',
      '      return true;',
      '    }, IntPtr.Zero);',
      '    return result;',
      '  }',
      '}',
      "'@",
      'Add-Type -TypeDefinition $code -Language CSharp',
      `[AdenWinEnum]::List(${safePid}) | ForEach-Object { Write-Output $_ }`,
    ].join('\n');

    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', psScript],
        { timeout: 4500, windowsHide: true, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 },
        (err, stdout) => {
          if (err || !stdout) {
            resolve([]);
            return;
          }
          const out = [];
          for (const rawLine of String(stdout).split(/\r?\n/)) {
            const tabIdx = rawLine.indexOf('\t');
            if (tabIdx <= 0) continue;
            const hwnd = rawLine.slice(0, tabIdx).trim();
            const title = rawLine.slice(tabIdx + 1).trim();
            if (!/^\d{1,20}$/.test(hwnd) || !title) continue;
            out.push({
              id: `window:${hwnd}:0`,
              hwnd,
              name: title.slice(0, 120),
              kind: 'window',
              thumbnailDataUrl: '',
            });
          }
          resolve(out);
        },
      );
    });
  }

  function captureWin32WindowFallback(sourceId) {
    if (process.platform !== 'win32') return Promise.resolve(null);
    const match = /^window:(\d{1,20}):\d+$/.exec(String(sourceId || '').trim());
    if (!match) return Promise.resolve(null);
    const hwndStr = match[1];
    const psScript = [
      '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
      'Add-Type -AssemblyName System.Drawing',
      "$code = @'",
      'using System;',
      'using System.Drawing;',
      'using System.Drawing.Imaging;',
      'using System.IO;',
      'using System.Runtime.InteropServices;',
      'using System.Text;',
      'public static class AdenWinCap {',
      '  [StructLayout(LayoutKind.Sequential)]',
      '  private struct RECT { public int Left, Top, Right, Bottom; }',
      '  [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hWnd);',
      '  [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);',
      '  [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);',
      '  [DllImport("user32.dll")] private static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);',
      '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int InternalGetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);',
      '  public static string Capture(long hwndVal) {',
      '    IntPtr hWnd = new IntPtr(hwndVal);',
      '    if (!IsWindow(hWnd) || IsIconic(hWnd)) return "";',
      '    RECT r;',
      '    if (!GetWindowRect(hWnd, out r)) return "";',
      '    int w = r.Right - r.Left;',
      '    int h = r.Bottom - r.Top;',
      '    if (w < 100 || h < 100 || w > 8192 || h > 8192) return "";',
      '    using (var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {',
      '      using (var g = Graphics.FromImage(bmp)) {',
      '        IntPtr hdc = g.GetHdc();',
      '        bool ok = PrintWindow(hWnd, hdc, 2);',
      '        if (!ok) ok = PrintWindow(hWnd, hdc, 0);',
      '        g.ReleaseHdc(hdc);',
      '        if (!ok) return "";',
      '      }',
      '      using (var ms = new MemoryStream()) {',
      '        bmp.Save(ms, ImageFormat.Png);',
      '        var sb = new StringBuilder(256);',
      '        InternalGetWindowText(hWnd, sb, sb.Capacity);',
      '        string title = sb.ToString().Trim().Replace("\\r", " ").Replace("\\n", " ").Replace("\\t", " ");',
      '        return title + "\\t" + Convert.ToBase64String(ms.ToArray());',
      '      }',
      '    }',
      '  }',
      '}',
      "'@",
      'Add-Type -TypeDefinition $code -ReferencedAssemblies System.Drawing -Language CSharp',
      `Write-Output ([AdenWinCap]::Capture(${hwndStr}L))`,
    ].join('\n');

    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', psScript],
        { timeout: 5000, windowsHide: true, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
        (err, stdout) => {
          if (err || !stdout) {
            resolve(null);
            return;
          }
          const trimmed = String(stdout).trim();
          const tabIdx = trimmed.indexOf('\t');
          if (tabIdx < 0) {
            resolve(null);
            return;
          }
          const title = trimmed.slice(0, tabIdx).trim();
          const b64 = trimmed.slice(tabIdx + 1).trim();
          if (!b64) {
            resolve(null);
            return;
          }
          try {
            const img = nativeImage.createFromBuffer(Buffer.from(b64, 'base64'));
            if (img.isEmpty()) {
              resolve(null);
              return;
            }
            resolve({ image: img, name: title });
          } catch {
            resolve(null);
          }
        },
      );
    });
  }

  ipcMain.handle('aden:list-capture-windows', async () => {
    try {
      const ownTitle = mainWindow && !mainWindow.isDestroyed() ? mainWindow.getTitle() : '';

      const [sourcesRes, win32Res] = await Promise.allSettled([
        desktopCapturer.getSources({
          types: ['screen', 'window'],
          thumbnailSize: { width: 0, height: 0 },
          fetchWindowIcons: false,
        }),
        listWin32WindowsFallback(process.pid),
      ]);

      const sources = sourcesRes.status === 'fulfilled' ? sourcesRes.value : [];
      const win32List = win32Res.status === 'fulfilled' ? win32Res.value : [];
      const displays = screen.getAllDisplays();

      const screens = sources
        .filter((s) => s.id.startsWith('screen:'))
        .map((s, idx) => {
          const disp = displays.find((d) => String(d.id) === String(s.display_id)) || displays[idx];
          const sizeText = disp ? ` (${disp.bounds.width}×${disp.bounds.height})` : '';
          const rawName = String(s.name || '').trim();
          const label = rawName
            ? `Весь экран: ${rawName}${sizeText}`
            : `Весь экран ${idx + 1}${sizeText}`;
          return {
            id: s.id,
            name: label.slice(0, 120),
            kind: 'screen',
            thumbnailDataUrl: '',
          };
        });

      const byWindowKey = new Map();
      const registerWindow = (id, rawName) => {
        const name = String(rawName || '').trim();
        if (!name) return;
        if (ownTitle && name === ownTitle) return;
        if (name.startsWith('Хронометр Адена')) return;
        const m = /^window:(\d+):/.exec(id);
        const dedupKey = m ? `hwnd:${m[1]}` : id;
        if (byWindowKey.has(dedupKey)) return;
        byWindowKey.set(dedupKey, {
          id,
          name: name.slice(0, 120),
          kind: 'window',
          thumbnailDataUrl: '',
        });
      };

      for (const s of sources) {
        if (!s.id.startsWith('window:')) continue;
        registerWindow(s.id, s.name);
      }
      // Merge visible top-level Win32 windows skipped by Chromium (e.g. L2 with "Lower System Load" enabled)
      for (const w of win32List) {
        registerWindow(w.id, w.name);
      }

      const windowsList = Array.from(byWindowKey.values()).sort((a, b) => {
        const re = /arcane\s*world|lineage|l2/i;
        const aMatch = re.test(a.name) ? 0 : 1;
        const bMatch = re.test(b.name) ? 0 : 1;
        return aMatch - bMatch;
      });

      return [...windowsList, ...screens];
    } catch {
      return [];
    }
  });

  // Coalesce simultaneous parallel window captures (within 300ms) into a single DWM getSources call
  const captureSnapshotCache = new Map();
  function getCoalescedDesktopSources(isScreenTarget, thumbW, thumbH, allowCache) {
    const key = `${isScreenTarget ? 's' : 'w'}:${thumbW}x${thumbH}`;
    const now = Date.now();
    if (allowCache) {
      const existing = captureSnapshotCache.get(key);
      if (existing && (existing.inFlight || now - existing.ts < 300)) {
        return existing.promise;
      }
    }
    const entry = { ts: now, inFlight: true, promise: null };
    const promise = desktopCapturer
      .getSources({
        types: [isScreenTarget ? 'screen' : 'window'],
        thumbnailSize: { width: thumbW, height: thumbH },
        fetchWindowIcons: false,
      })
      .then((sources) => {
        entry.inFlight = false;
        entry.ts = Date.now();
        if (allowCache) {
          setTimeout(() => {
            if (captureSnapshotCache.get(key) === entry) {
              captureSnapshotCache.delete(key);
            }
          }, 320);
        }
        return sources;
      })
      .catch((err) => {
        entry.inFlight = false;
        if (captureSnapshotCache.get(key) === entry) {
          captureSnapshotCache.delete(key);
        }
        throw err;
      });
    entry.promise = promise;
    if (allowCache) {
      captureSnapshotCache.set(key, entry);
    }
    return promise;
  }

  ipcMain.handle('aden:capture-window-frame', async (_event, payload) => {
    const sourceId = typeof payload === 'string' ? payload : payload?.sourceId;
    const hideSelf =
      typeof payload === 'object' && payload !== null
        ? Boolean(payload.hideSelf)
        : String(sourceId || '').startsWith('screen:');

    if (typeof sourceId !== 'string' || !sourceId.trim()) {
      return { ok: false, error: 'Источник захвата не выбран.' };
    }

    const canToggleOpacity =
      hideSelf &&
      mainWindow &&
      !mainWindow.isDestroyed() &&
      mainWindow.isVisible();
    let prevOpacity = 1;

    const isScreenTarget = sourceId.startsWith('screen:');
    const regions =
      typeof payload === 'object' && payload !== null && payload.regions && typeof payload.regions === 'object'
        ? payload.regions
        : null;

    const cropNormalized = (img, size, rect) => {
      if (!rect || typeof rect !== 'object') return undefined;
      const rx = Number(rect.x);
      const ry = Number(rect.y);
      const rw = Number(rect.w);
      const rh = Number(rect.h);
      if (![rx, ry, rw, rh].every((n) => Number.isFinite(n))) return undefined;
      const x = Math.max(0, Math.min(size.width - 10, Math.round(rx * size.width)));
      const y = Math.max(0, Math.min(size.height - 10, Math.round(ry * size.height)));
      const width = Math.max(10, Math.min(size.width - x, Math.round(rw * size.width)));
      const height = Math.max(10, Math.min(size.height - y, Math.round(rh * size.height)));
      return img.crop({ x, y, width, height }).toDataURL();
    };

    try {
      if (canToggleOpacity) {
        try {
          prevOpacity = mainWindow.getOpacity();
          mainWindow.setOpacity(0);
          await new Promise((resolve) => setTimeout(resolve, 140));
        } catch {
          // Ignore opacity fallback issues on unsupported platforms
        }
      }

      const maxDisplay = screen.getAllDisplays().reduce(
        (acc, d) => ({
          w: Math.max(acc.w, Math.round((d.bounds?.width || 1920) * (d.scaleFactor || 1))),
          h: Math.max(acc.h, Math.round((d.bounds?.height || 1080) * (d.scaleFactor || 1))),
        }),
        { w: 1920, h: 1080 },
      );
      const thumbW = Math.max(640, Math.min(regions ? 1920 : 2560, maxDisplay.w));
      const thumbH = Math.max(360, Math.min(regions ? 1080 : 1440, maxDisplay.h));

      const sources = await getCoalescedDesktopSources(
        isScreenTarget,
        thumbW,
        thumbH,
        !hideSelf && !regions,
      );
      const match = sources.find((s) => s.id === sourceId);
      let thumb = match ? match.thumbnail : null;
      let matchName = match ? String(match.name || '').trim() : '';
      const matchIsScreen = match ? match.id.startsWith('screen:') : isScreenTarget;

      // Fallback for sleeping/throttled Win32 game windows skipped by desktopCapturer (e.g. L2 "Lower System Load")
      const needsWin32Fallback =
        !isScreenTarget &&
        process.platform === 'win32' &&
        (!thumb || thumb.isEmpty() || thumb.getSize().width < 100 || thumb.getSize().height < 100);
      if (needsWin32Fallback) {
        const win32Cap = await captureWin32WindowFallback(sourceId);
        if (win32Cap && win32Cap.image && !win32Cap.image.isEmpty()) {
          thumb = win32Cap.image;
          if (!matchName && win32Cap.name) {
            matchName = win32Cap.name;
          }
        }
      }

      if (!thumb) {
        return {
          ok: false,
          error: 'Выбранный источник не найден. Нажмите «Обновить окна» и выберите снова.',
        };
      }
      if (thumb.isEmpty()) {
        return {
          ok: false,
          error: 'Не удалось получить кадр. Убедитесь, что окно игры не свёрнуто в панель задач.',
        };
      }
      const size = thumb.getSize();
      if (size.width < 100 || size.height < 100) {
        return {
          ok: false,
          error: 'Окно игры слишком мало или свёрнуто.',
        };
      }
      const windowName = matchIsScreen ? `Весь экран: ${matchName}` : matchName;

      if (regions && (regions.reportRect || regions.itemsRect)) {
        return {
          ok: true,
          reportDataUrl: cropNormalized(thumb, size, regions.reportRect),
          itemsDataUrl: cropNormalized(thumb, size, regions.itemsRect),
          width: size.width,
          height: size.height,
          windowName,
        };
      }

      return {
        ok: true,
        dataUrl: thumb.toDataURL(),
        width: size.width,
        height: size.height,
        windowName,
      };
    } catch {
      return {
        ok: false,
        error: 'Ошибка захвата. Попробуйте выбрать «Весь экран» из списка источников.',
      };
    } finally {
      if (canToggleOpacity && mainWindow && !mainWindow.isDestroyed()) {
        try {
          mainWindow.setOpacity(prevOpacity);
        } catch {
          // Ignore restore errors
        }
      }
    }
  });

  // === One-shot Localhost / Authorized-Web Google Auth Bridge for Electron ===
  let activeAuthCancel = null;

  function fetchJsonWithTimeout(urlStr, timeoutMs = 2500) {
    return new Promise((resolve) => {
      try {
        const req = https.get(urlStr, { timeout: timeoutMs }, (res) => {
          let body = '';
          res.on('data', (chunk) => {
            body += chunk.toString('utf-8');
            if (body.length > 65536) req.destroy();
          });
          res.on('end', () => {
            try {
              resolve(JSON.parse(body));
            } catch {
              resolve(null);
            }
          });
        });
        req.on('timeout', () => {
          req.destroy();
          resolve(null);
        });
        req.on('error', () => resolve(null));
      } catch {
        resolve(null);
      }
    });
  }

  function probeHttpsHtmlOk(urlStr, timeoutMs = 2500) {
    return new Promise((resolve) => {
      try {
        const req = https.request(urlStr, { method: 'HEAD', timeout: timeoutMs }, (res) => {
          const ct = String(res.headers['content-type'] || '').toLowerCase();
          resolve(res.statusCode === 200 && ct.includes('text/html'));
          res.resume();
        });
        req.on('timeout', () => {
          req.destroy();
          resolve(false);
        });
        req.on('error', () => resolve(false));
        req.end();
      } catch {
        resolve(false);
      }
    });
  }

  ipcMain.handle('aden:desktop-google-auth', async (_event, opts) => {
    if (typeof activeAuthCancel === 'function') {
      try {
        activeAuthCancel();
      } catch {
        // ignore previous cancel error
      }
      activeAuthCancel = null;
    }

    const distRoot = path.resolve(resolveDistDir());
    const indexHtmlPath = path.join(distRoot, 'index.html');
    if (!fs.existsSync(indexHtmlPath)) {
      return {
        ok: false,
        error: 'Файлы интерфейса не найдены для запуска локального окна входа.',
      };
    }

    const apiKey =
      opts && typeof opts === 'object' && typeof opts.apiKey === 'string'
        ? opts.apiKey.trim().slice(0, 128)
        : '';
    const projectId =
      opts && typeof opts === 'object' && typeof opts.projectId === 'string'
        ? opts.projectId.trim().slice(0, 80)
        : '';

    let authorizedDomains = [];
    if (apiKey && /^[A-Za-z0-9_-]{10,128}$/.test(apiKey)) {
      const cfg = await fetchJsonWithTimeout(
        `https://identitytoolkit.googleapis.com/v1/projects?key=${encodeURIComponent(apiKey)}`,
        2500,
      );
      if (cfg && Array.isArray(cfg.authorizedDomains)) {
        authorizedDomains = cfg.authorizedDomains
          .filter((d) => typeof d === 'string' && d.trim())
          .map((d) => d.trim().toLowerCase());
      }
    }

    const localhostAuthorized =
      authorizedDomains.length === 0 || authorizedDomains.includes('localhost');

    let relayOrigin = '';
    if (!localhostAuthorized) {
      // Prefer published AI Studio shared URL (ais-pre-*.run.app) if live
      const candidates = authorizedDomains.filter(
        (d) => d.startsWith('ais-pre-') && d.endsWith('.run.app'),
      );
      for (const host of candidates) {
        const candidateOrigin = `https://${host}`;
        const ok = await probeHttpsHtmlOk(`${candidateOrigin}/`, 2500);
        if (ok) {
          relayOrigin = candidateOrigin;
          break;
        }
      }
    }

    const allowedOrigins = new Set(authorizedDomains.map((d) => `https://${d}`));
    const expectedState = crypto.randomBytes(32).toString('hex');

    return await new Promise((resolve) => {
      let settled = false;
      let timeoutId = null;
      let boundPort = 0;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (timeoutId) clearTimeout(timeoutId);
        activeAuthCancel = null;
        try {
          server.close();
        } catch {
          // ignore close error
        }
        resolve(result);
      };

      activeAuthCancel = () =>
        finish({ ok: false, error: 'Запущен новый запрос входа.' });

      const getCorsOrigin = (reqOrigin) => {
        if (typeof reqOrigin !== 'string' || !reqOrigin) return '';
        if (
          reqOrigin === `http://localhost:${boundPort}` ||
          reqOrigin === `http://127.0.0.1:${boundPort}` ||
          allowedOrigins.has(reqOrigin.toLowerCase())
        ) {
          return reqOrigin;
        }
        return '';
      };

      const server = http.createServer((req, res) => {
        try {
          const parsedUrl = new URL(req.url || '/', 'http://localhost');
          const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
          const corsOrigin = getCorsOrigin(reqOrigin);

          if (req.method === 'OPTIONS' && parsedUrl.pathname === '/__desktop_auth_callback') {
            const headers = {
              'Access-Control-Allow-Methods': 'POST, OPTIONS',
              'Access-Control-Allow-Headers': 'Content-Type',
              'Access-Control-Allow-Private-Network': 'true',
              'Access-Control-Max-Age': '60',
            };
            if (corsOrigin) {
              headers['Access-Control-Allow-Origin'] = corsOrigin;
              headers['Vary'] = 'Origin';
            }
            res.writeHead(204, headers);
            res.end();
            return;
          }

          if (req.method === 'POST' && parsedUrl.pathname === '/__desktop_auth_callback') {
            let body = '';
            let bodyOverflow = false;
            req.on('data', (chunk) => {
              body += chunk.toString('utf-8');
              if (body.length > 65536) {
                bodyOverflow = true;
                req.destroy();
              }
            });
            req.on('end', () => {
              const baseHeaders = corsOrigin
                ? {
                    'Access-Control-Allow-Origin': corsOrigin,
                    'Access-Control-Allow-Private-Network': 'true',
                    Vary: 'Origin',
                  }
                : {};
              const contentType = String(req.headers['content-type'] || '').toLowerCase();
              const isForm = contentType.includes('application/x-www-form-urlencoded');

              if (bodyOverflow) {
                res.writeHead(413, { ...baseHeaders, 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: false }));
                return;
              }
              try {
                let payload = {};
                if (isForm) {
                  const formParams = new URLSearchParams(body);
                  payload = {
                    state: formParams.get('state') || '',
                    idToken: formParams.get('idToken') || '',
                    accessToken: formParams.get('accessToken') || '',
                  };
                } else {
                  payload = JSON.parse(body || '{}');
                }

                const incomingState = typeof payload.state === 'string' ? payload.state : '';
                const a = Buffer.from(incomingState, 'utf-8');
                const b = Buffer.from(expectedState, 'utf-8');
                if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
                  res.writeHead(403, { ...baseHeaders, 'Content-Type': 'application/json' });
                  res.end(JSON.stringify({ ok: false }));
                  return;
                }
                const idToken = typeof payload.idToken === 'string' ? payload.idToken : '';
                const accessToken =
                  typeof payload.accessToken === 'string' ? payload.accessToken : '';
                if (!idToken && !accessToken) {
                  res.writeHead(400, { ...baseHeaders, 'Content-Type': 'application/json' });
                  res.end(JSON.stringify({ ok: false }));
                  return;
                }

                if (isForm) {
                  res.writeHead(200, {
                    ...baseHeaders,
                    'Content-Type': 'text/html; charset=utf-8',
                  });
                  res.end(
                    '<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Хронометр Адена — Вход выполнен</title></head><body style="background:#0B0E13;color:#E6E9EF;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0"><div style="background:#121721;border:1px solid #245A3D;border-radius:12px;padding:24px 28px;max-width:420px;text-align:center"><h2 style="color:#4ADE80;margin:0 0 10px">Вход выполнен!</h2><p style="color:#CBD5E1;font-size:14px;line-height:1.5;margin:0">Токен передан в настольное приложение «Хронометр Адена». Эту вкладку браузера можно закрыть.</p></div></body></html>',
                  );
                } else {
                  res.writeHead(200, { ...baseHeaders, 'Content-Type': 'application/json' });
                  res.end(JSON.stringify({ ok: true }));
                }

                if (mainWindow && !mainWindow.isDestroyed()) {
                  if (mainWindow.isMinimized()) mainWindow.restore();
                  mainWindow.show();
                  mainWindow.focus();
                }

                setTimeout(() => {
                  finish({ ok: true, idToken, accessToken });
                }, 150);
              } catch {
                res.writeHead(400, { ...baseHeaders, 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: false }));
              }
            });
            return;
          }

          if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405);
            res.end();
            return;
          }

          let relPath = decodeURIComponent(parsedUrl.pathname || '/');
          if (relPath === '/' || !relPath) relPath = '/index.html';
          let fullPath = path.resolve(distRoot, `.${relPath}`);
          if (fullPath !== distRoot && !fullPath.startsWith(distRoot + path.sep)) {
            res.writeHead(403);
            res.end('Forbidden');
            return;
          }
          if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
            fullPath = indexHtmlPath;
          }

          const ext = path.extname(fullPath).toLowerCase();
          const mime = MIME_TYPES[ext] || 'application/octet-stream';
          res.writeHead(200, {
            'Content-Type': mime,
            'Cache-Control': 'no-store',
          });
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          fs.createReadStream(fullPath).pipe(res);
        } catch {
          res.writeHead(500);
          res.end('Internal Error');
        }
      });

      server.on('error', () => {
        finish({
          ok: false,
          error: 'Не удалось открыть локальный порт авторизации на этом ПК.',
        });
      });

      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        if (!port) {
          finish({ ok: false, error: 'Не удалось получить локальный порт для входа.' });
          return;
        }
        boundPort = port;
        timeoutId = setTimeout(() => {
          finish({
            ok: false,
            error: 'Время ожидания входа в браузере истекло (3 мин). Попробуйте ещё раз.',
          });
        }, 180000);

        let authUrl;
        if (relayOrigin) {
          authUrl = `${relayOrigin}/?desktopAuth=1&port=${port}&state=${expectedState}`;
        } else {
          const extra = !localhostAuthorized
            ? `&unauth=1${projectId ? `&project=${encodeURIComponent(projectId)}` : ''}`
            : '';
          authUrl = `http://localhost:${port}/?desktopAuth=1&state=${expectedState}${extra}`;
        }

        void shell.openExternal(authUrl).catch(() => {
          finish({
            ok: false,
            error: 'Не удалось открыть системный браузер для входа через Google.',
          });
        });
      });
    });
  });
}

function canUseAutoUpdater() {
  return (
    !IS_PORTABLE &&
    app.isPackaged &&
    Boolean(autoUpdater) &&
    (process.platform === 'win32' || process.platform === 'linux')
  );
}

function normalizeVersion(raw) {
  return String(raw || '').trim().replace(/^v/i, '');
}

function isPrereleaseVersion(raw) {
  return normalizeVersion(raw).includes('-');
}

function compareVersions(a, b) {
  const cleanA = normalizeVersion(a);
  const cleanB = normalizeVersion(b);
  if (!cleanA && !cleanB) return 0;
  if (!cleanA) return -1;
  if (!cleanB) return 1;

  const [coreA, preA = ''] = cleanA.split('-', 2);
  const [coreB, preB = ''] = cleanB.split('-', 2);
  const partsA = coreA.split('.').map((n) => parseInt(n, 10) || 0);
  const partsB = coreB.split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(partsA.length, partsB.length, 3);
  for (let i = 0; i < len; i += 1) {
    const va = partsA[i] || 0;
    const vb = partsB[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  if (preA && !preB) return -1;
  if (!preA && preB) return 1;
  if (preA && preB && preA !== preB) {
    return preA.localeCompare(preB, undefined, { numeric: true });
  }
  return 0;
}

function sanitizeReleaseUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return RELEASES_PAGE_URL;
  try {
    const parsed = new URL(rawUrl.trim());
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'github.com' &&
      (parsed.pathname.toLowerCase() === `/${UPDATE_REPO_SLUG.toLowerCase()}` ||
        parsed.pathname.toLowerCase().startsWith(`/${UPDATE_REPO_SLUG.toLowerCase()}/`))
    ) {
      return parsed.toString();
    }
  } catch {
    // Fallback below
  }
  return RELEASES_PAGE_URL;
}

function stripReleaseNotes(raw) {
  let text = '';
  if (typeof raw === 'string') {
    text = raw;
  } else if (Array.isArray(raw)) {
    text = raw
      .map((item) => (item && typeof item.note === 'string' ? item.note : ''))
      .filter(Boolean)
      .join('\n');
  }
  if (!text) return null;
  const cleaned = text
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!cleaned) return null;
  return cleaned.length > 500 ? `${cleaned.slice(0, 497).trimEnd()}...` : cleaned;
}

function getUpdateSnapshot() {
  return {
    ...updateState,
    channel: updateChannel,
    currentVersion: app.getVersion(),
    canAutoUpdate: canUseAutoUpdater(),
    repoSlug: UPDATE_REPO_SLUG,
  };
}

function setUpdateState(patch) {
  updateState = {
    ...updateState,
    ...patch,
    channel: updateChannel,
    currentVersion: app.getVersion(),
    canAutoUpdate: canUseAutoUpdater(),
    repoSlug: UPDATE_REPO_SLUG,
  };
  broadcastUpdateState();
}

function broadcastUpdateState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.webContents.send('aden:update-status', getUpdateSnapshot());
  } catch {
    // Ignore IPC send errors during teardown
  }
}

function applyUpdaterChannel() {
  if (!autoUpdater || !canUseAutoUpdater()) return;
  const currentIsBeta = isPrereleaseVersion(app.getVersion());
  const [owner, repo] = UPDATE_REPO_SLUG.split('/');
  if (updateChannel === 'beta') {
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = true;
    autoUpdater.channel = 'beta';
    try {
      autoUpdater.setFeedURL({
        provider: 'github',
        owner,
        repo,
        channel: 'beta',
        releaseType: 'prerelease',
      });
    } catch {
      // Fallback to property-based configuration above
    }
  } else {
    autoUpdater.allowDowngrade = currentIsBeta;
    autoUpdater.allowPrerelease = false;
    autoUpdater.channel = 'latest';
    try {
      autoUpdater.setFeedURL({
        provider: 'github',
        owner,
        repo,
        channel: 'latest',
        releaseType: 'release',
      });
    } catch {
      // Fallback to property-based configuration above
    }
  }
}

function initAutoUpdater() {
  if (autoUpdaterInitialized || !canUseAutoUpdater()) return;
  autoUpdaterInitialized = true;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.autoRunAppAfterInstall = true;
  autoUpdater.logger = null;
  applyUpdaterChannel();

  autoUpdater.on('checking-for-update', () => {
    setUpdateState({
      status: 'checking',
      error: null,
      downloadPercent: 0,
    });
  });

  autoUpdater.on('update-available', (info) => {
    const version = info && info.version ? normalizeVersion(info.version) : null;
    const current = normalizeVersion(app.getVersion());
    const isDowngrade = Boolean(version && compareVersions(version, current) < 0);
    const tagUrl = version
      ? `https://github.com/${UPDATE_REPO_SLUG}/releases/tag/v${version}`
      : RELEASES_PAGE_URL;
    setUpdateState({
      status: 'available',
      latestVersion: version,
      isPrerelease: isPrereleaseVersion(version),
      isDowngrade,
      releaseNotes: stripReleaseNotes(info && info.releaseNotes),
      releaseUrl: sanitizeReleaseUrl(tagUrl),
      downloadPercent: 0,
      error: null,
      checkedAtMs: Date.now(),
    });
  });

  autoUpdater.on('update-not-available', (info) => {
    setUpdateState({
      status: 'up-to-date',
      latestVersion:
        info && info.version ? normalizeVersion(info.version) : normalizeVersion(app.getVersion()),
      isPrerelease: false,
      isDowngrade: false,
      releaseNotes: null,
      releaseUrl: RELEASES_PAGE_URL,
      downloadPercent: 0,
      error: null,
      checkedAtMs: Date.now(),
    });
  });

  autoUpdater.on('download-progress', (progress) => {
    const pct =
      progress && typeof progress.percent === 'number'
        ? Math.max(0, Math.min(100, Math.round(progress.percent)))
        : 0;
    setUpdateState({
      status: 'downloading',
      downloadPercent: pct,
      error: null,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    const version = info && info.version ? normalizeVersion(info.version) : updateState.latestVersion;
    const current = normalizeVersion(app.getVersion());
    const isDowngrade = Boolean(version && compareVersions(version, current) < 0);
    setUpdateState({
      status: 'downloaded',
      latestVersion: version,
      isPrerelease: isPrereleaseVersion(version),
      isDowngrade,
      releaseNotes: stripReleaseNotes(info && info.releaseNotes) || updateState.releaseNotes,
      downloadPercent: 100,
      error: null,
      checkedAtMs: Date.now(),
    });
    if (autoInstallAfterDownload) {
      autoInstallAfterDownload = false;
      setTimeout(() => {
        installUpdate();
      }, 700);
    }
  });

  autoUpdater.on('error', (err) => {
    if (lastCheckSilent && updateState.status !== 'downloading') {
      setUpdateState({
        status: 'idle',
        error: null,
        downloadPercent: 0,
      });
      return;
    }
    const rawMsg = err && err.message ? String(err.message) : '';
    const friendly =
      rawMsg.includes('404') || rawMsg.toLowerCase().includes('no published versions')
        ? 'Релизы на GitHub ещё не опубликованы.'
        : 'Не удалось проверить или загрузить обновление. Проверьте подключение к интернету.';
    setUpdateState({
      status: 'error',
      error: friendly,
      downloadPercent: 0,
      checkedAtMs: Date.now(),
    });
  });
}

async function checkViaGitHubApi({ silent }) {
  setUpdateState({
    status: 'checking',
    error: null,
    downloadPercent: 0,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  const apiUrl = updateChannel === 'beta' ? RELEASES_LIST_API_URL : RELEASES_API_URL;
  try {
    const res = await fetch(apiUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Aden-Chronometer/${app.getVersion()}`,
      },
      signal: controller.signal,
    });

    if (res.status === 404) {
      if (silent) {
        setUpdateState({ status: 'idle', error: null, checkedAtMs: Date.now() });
      } else {
        setUpdateState({
          status: 'error',
          error: 'Релизы на GitHub ещё не опубликованы.',
          releaseUrl: RELEASES_PAGE_URL,
          checkedAtMs: Date.now(),
        });
      }
      return getUpdateSnapshot();
    }

    if (!res.ok) {
      if (silent) {
        setUpdateState({ status: 'idle', error: null });
      } else {
        setUpdateState({
          status: 'error',
          error: `GitHub вернул ошибку (HTTP ${res.status}). Попробуйте позже.`,
          checkedAtMs: Date.now(),
        });
      }
      return getUpdateSnapshot();
    }

    let payload = await res.json();
    if (updateChannel === 'beta') {
      const list = Array.isArray(payload) ? payload.filter((item) => item && !item.draft) : [];
      if (list.length === 0) {
        if (silent) {
          setUpdateState({ status: 'idle', error: null, checkedAtMs: Date.now() });
        } else {
          setUpdateState({
            status: 'error',
            error: 'Релизы на GitHub ещё не опубликованы.',
            releaseUrl: RELEASES_PAGE_URL,
            checkedAtMs: Date.now(),
          });
        }
        return getUpdateSnapshot();
      }
      payload = list.reduce((best, item) =>
        compareVersions(item.tag_name, best.tag_name) > 0 ? item : best,
      );
    }

    const latest = normalizeVersion(payload && payload.tag_name);
    const current = normalizeVersion(app.getVersion());
    const releaseUrl = sanitizeReleaseUrl(payload && payload.html_url);
    const isPre = Boolean(payload && payload.prerelease) || isPrereleaseVersion(latest);
    const cmp = latest ? compareVersions(latest, current) : 0;
    const isBetaToStableSwitch =
      updateChannel === 'stable' &&
      isPrereleaseVersion(current) &&
      Boolean(latest) &&
      !isPre &&
      latest !== current;

    if (latest && (cmp > 0 || isBetaToStableSwitch)) {
      setUpdateState({
        status: 'available',
        latestVersion: latest,
        isPrerelease: isPre,
        isDowngrade: cmp < 0,
        releaseNotes: stripReleaseNotes(payload && payload.body),
        releaseUrl,
        downloadPercent: 0,
        error: null,
        checkedAtMs: Date.now(),
      });
    } else {
      setUpdateState({
        status: 'up-to-date',
        latestVersion: latest || current,
        isPrerelease: isPre,
        isDowngrade: false,
        releaseNotes: null,
        releaseUrl,
        downloadPercent: 0,
        error: null,
        checkedAtMs: Date.now(),
      });
    }
  } catch {
    if (silent) {
      setUpdateState({ status: 'idle', error: null });
    } else {
      setUpdateState({
        status: 'error',
        error: 'Не удалось связаться с GitHub. Проверьте подключение к интернету.',
        checkedAtMs: Date.now(),
      });
    }
  } finally {
    clearTimeout(timer);
  }
  return getUpdateSnapshot();
}

async function checkForUpdates({ silent = false } = {}) {
  if (
    updateCheckInFlight ||
    updateState.status === 'downloading' ||
    updateState.status === 'downloaded'
  ) {
    return getUpdateSnapshot();
  }
  updateCheckInFlight = true;
  lastCheckSilent = silent;
  try {
    if (canUseAutoUpdater()) {
      initAutoUpdater();
      applyUpdaterChannel();
      setUpdateState({
        status: 'checking',
        error: null,
        downloadPercent: 0,
      });
      await autoUpdater.checkForUpdates();
    } else {
      await checkViaGitHubApi({ silent });
    }
  } catch {
    if (silent) {
      setUpdateState({ status: 'idle', error: null });
    } else if (updateState.status !== 'error') {
      setUpdateState({
        status: 'error',
        error: 'Не удалось проверить обновления. Попробуйте позже.',
        checkedAtMs: Date.now(),
      });
    }
  } finally {
    updateCheckInFlight = false;
  }
  return getUpdateSnapshot();
}

async function downloadUpdate() {
  if (!canUseAutoUpdater()) {
    return {
      ok: false,
      error: 'Автозагрузка доступна только в установленной версии. Откройте страницу релиза.',
    };
  }
  if (updateState.status === 'downloading') {
    return { ok: true };
  }
  if (updateState.status === 'downloaded') {
    installUpdate();
    return { ok: true };
  }
  try {
    initAutoUpdater();
    applyUpdaterChannel();
    lastCheckSilent = false;
    autoInstallAfterDownload = true;
    setUpdateState({
      status: 'downloading',
      downloadPercent: 0,
      error: null,
    });
    await autoUpdater.downloadUpdate();
    return { ok: true };
  } catch {
    autoInstallAfterDownload = false;
    setUpdateState({
      status: 'error',
      error: 'Не удалось скачать обновление. Попробуйте открыть страницу релиза вручную.',
      downloadPercent: 0,
    });
    return { ok: false, error: 'Не удалось скачать обновление.' };
  }
}

function installUpdate() {
  if (!canUseAutoUpdater() || updateState.status !== 'downloaded') return false;
  if (installInProgress) return true;
  installInProgress = true;
  isQuitting = true;

  try {
    if (overlayHideTimer) {
      clearTimeout(overlayHideTimer);
      overlayHideTimer = null;
    }
    if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.destroy();
    if (widgetWindow && !widgetWindow.isDestroyed()) widgetWindow.destroy();
    for (const cabWin of cabinetWindows.values()) {
      if (cabWin && !cabWin.isDestroyed()) cabWin.destroy();
    }
    cabinetWindows.clear();
    if (tray) {
      tray.destroy();
      tray = null;
    }
  } catch {
    // Ignore auxiliary window cleanup errors before silent restart
  }

  // Silent NSIS update (/S --updated --force-run): no installer wizard, auto-relaunches app
  setImmediate(() => {
    autoUpdater.quitAndInstall(true, true);
  });
  return true;
}

// Single-instance lock so sound alerts never double-fire
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    ensureDataDirs();
    loadDesktopPrefs();
    registerAppProtocol();
    registerIpcHandlers();
    createMainWindow();
    createTray();
    initAutoUpdater();
    setTimeout(() => {
      if (app.isPackaged) {
        void checkForUpdates({ silent: true });
      }
    }, 6000);
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !minimizeToTray) {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (mainWindow === null) {
      createMainWindow();
    } else {
      mainWindow.show();
    }
  });
}
