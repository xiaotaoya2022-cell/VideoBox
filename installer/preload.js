const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('installer', {
  getState: () => ipcRenderer.invoke('installer:get-state'),
  normalizeDir: (dir) => ipcRenderer.invoke('installer:normalize-dir', dir),
  chooseDir: (currentDir) => ipcRenderer.invoke('installer:choose-dir', currentDir),
  install: (payload) => ipcRenderer.invoke('installer:install', payload),
  launchApp: (dir) => ipcRenderer.invoke('installer:launch', dir),
  close: () => ipcRenderer.invoke('installer:close'),
  onProgress: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('installer:progress', listener);
    return () => ipcRenderer.removeListener('installer:progress', listener);
  },
  onCloseBlocked: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('installer:close-blocked', listener);
    return () => ipcRenderer.removeListener('installer:close-blocked', listener);
  }
});