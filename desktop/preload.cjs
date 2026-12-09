// Gives the viewer two small, fixed abilities in the desktop app: ask for the newest version number,
// and open the download page in the normal web browser. Nothing else from Electron is exposed.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lightboxDesktop', {
  latestVersion: () => ipcRenderer.invoke('lb:latest-version'),
  openDownload: () => ipcRenderer.invoke('lb:open-download'),
  // true in the Microsoft Store version, which the Store updates by itself
  store: process.argv.includes('--lb-store'),
});
