const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aquaDesktop', {
  request: (action, payload) => ipcRenderer.invoke('desktop:command', action, payload),
  subscribe(callback) {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('desktop:update', listener);
    return () => ipcRenderer.removeListener('desktop:update', listener);
  },
});
