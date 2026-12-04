const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dockBridge', {
  isDesktop: true,
  getBootstrap: () => ipcRenderer.invoke('dock:getBootstrap'),
  pickDirectory: (defaultPath) => ipcRenderer.invoke('dock:pickDirectory', defaultPath),
  openExternal: (url) => ipcRenderer.invoke('dock:openExternal', url),
  openPath: (dirPath) => ipcRenderer.invoke('dock:openPath', dirPath)
});
