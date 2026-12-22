const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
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
let tray = null;
let isQuitting = false;
let minimizeToTray = true;
let alwaysOnTop = false;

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
      return true;
    } catch {
      return false;
    }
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
