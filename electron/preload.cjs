const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  printHtml: (payload) => ipcRenderer.invoke('print-html', payload),
  savePdf: (payload) => ipcRenderer.invoke('save-pdf', payload),
  retryConnect: () => ipcRenderer.invoke('retry-connect'),
});
