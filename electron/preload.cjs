const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('voxflowDesktop', {
  isDesktop: true,
  isElectron: true,
  onGlobalHotkey: (callback) => {
    const handler = (_event, cmd) => callback(cmd);
    ipcRenderer.on('voxflow-global-hotkey', handler);
    return () => ipcRenderer.removeListener('voxflow-global-hotkey', handler);
  },
  pasteText: (text) => {
    ipcRenderer.send('voxflow-paste-text', text);
  },
});
