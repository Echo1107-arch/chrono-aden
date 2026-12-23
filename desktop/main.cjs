const {
  app,
  BrowserWindow,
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
const fs = require('fs');
const path = require('path');

const APP_SCHEME = 'app';
const APP_HOST = 'aden';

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
const cabinetWindows = new Map();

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
  try {
    if (!fs.existsSync(PREFS_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(PREFS_FILE, 'utf-8'));
    if (typeof raw.minimizeToTray === 'boolean') minimizeToTray = raw.minimizeToTray;
    if (typeof raw.alwaysOnTop === 'boolean') alwaysOnTop = raw.alwaysOnTop;
  } catch {
    // Ignore invalid prefs
  }
}

function saveDesktopPrefs() {
  try {
    ensureDataDirs();
    atomicWrite(
      PREFS_FILE,
      JSON.stringify({ minimizeToTray, alwaysOnTop }, null, 2),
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
