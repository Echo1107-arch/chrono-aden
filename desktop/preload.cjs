const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('adenDesktop', {
  isDesktop: true,
  getInfo: () => ipcRenderer.invoke('aden:get-info'),
  openDataFolder: () => ipcRenderer.invoke('aden:open-data-folder'),
  loadState: () => ipcRenderer.invoke('aden:load-state'),
  saveState: (rawJson) => ipcRenderer.invoke('aden:save-state', rawJson),
  listAudioFiles: () => ipcRenderer.invoke('aden:list-audio'),
  saveAudioFile: (payload) => ipcRenderer.invoke('aden:save-audio', payload),
  getAudioFile: (id) => ipcRenderer.invoke('aden:get-audio', id),
  deleteAudioFile: (id) => ipcRenderer.invoke('aden:delete-audio', id),
  clearAudioFiles: () => ipcRenderer.invoke('aden:clear-audio'),
  setAlwaysOnTop: (enabled) => ipcRenderer.invoke('aden:set-always-on-top', enabled),
  setAutoLaunch: (enabled) => ipcRenderer.invoke('aden:set-auto-launch', enabled),
  setMinimizeToTray: (enabled) => ipcRenderer.invoke('aden:set-minimize-to-tray', enabled),
  exportPortableFolder: () => ipcRenderer.invoke('aden:export-file-dialog'),
  importPortableFile: () => ipcRenderer.invoke('aden:import-file-dialog'),
  listCredentialIds: () => ipcRenderer.invoke('aden:list-credential-ids'),
  getCredentialsMeta: (charId) => ipcRenderer.invoke('aden:get-credentials-meta', charId),
  saveCredentials: (payload) => ipcRenderer.invoke('aden:save-credentials', payload),
  deleteCredentials: (charId) => ipcRenderer.invoke('aden:delete-credentials', charId),
  openCabinetWindow: (payload) => ipcRenderer.invoke('aden:open-cabinet', payload),
  toggleWidget: (show) => ipcRenderer.invoke('aden:toggle-widget', show),
  isWidgetOpen: () => ipcRenderer.invoke('aden:is-widget-open'),
  onWidgetDataUpdated: (callback) => {
    const listener = (_event, rawJson) => callback(rawJson);
    ipcRenderer.on('aden:widget-data', listener);
    return () => {
      ipcRenderer.removeListener('aden:widget-data', listener);
    };
  },
  showOverlayToast: (payload) => ipcRenderer.invoke('aden:show-overlay-toast', payload),
  onOverlayToast: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('aden:overlay-toast', listener);
    return () => {
      ipcRenderer.removeListener('aden:overlay-toast', listener);
    };
  },
  getUpdateState: () => ipcRenderer.invoke('aden:get-update-state'),
  checkForUpdates: () => ipcRenderer.invoke('aden:check-for-updates'),
  setUpdateChannel: (channel) => ipcRenderer.invoke('aden:set-update-channel', channel),
  downloadUpdate: () => ipcRenderer.invoke('aden:download-update'),
  installUpdate: () => ipcRenderer.invoke('aden:install-update'),
  openReleasePage: (url) => ipcRenderer.invoke('aden:open-release-page', url),
  onUpdateStatus: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('aden:update-status', listener);
    return () => {
      ipcRenderer.removeListener('aden:update-status', listener);
    };
  },
  listCaptureWindows: () => ipcRenderer.invoke('aden:list-capture-windows'),
  captureWindowFrame: (payload) => ipcRenderer.invoke('aden:capture-window-frame', payload),
  startDesktopGoogleAuth: (opts) => ipcRenderer.invoke('aden:desktop-google-auth', opts),
});
