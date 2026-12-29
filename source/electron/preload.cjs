const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('margin', {
  loadWorkspace: () => ipcRenderer.invoke('workspace:load'),
  saveWorkspace: data => ipcRenderer.invoke('workspace:save', data),
  importFiles: () => ipcRenderer.invoke('files:import'),
  exportFile: data => ipcRenderer.invoke('files:export', data),
  configureAI: data => ipcRenderer.invoke('ai:configure', data),
  onMenu: callback => { const handler = (_, action) => callback(action); ipcRenderer.on('menu', handler); return () => ipcRenderer.removeListener('menu', handler); },
});
