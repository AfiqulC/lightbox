// Gives the viewer two small, fixed abilities in the desktop app: ask for the newest version number,
// and open the download page in the normal web browser. Nothing else from Electron is exposed.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lightboxDesktop', {
  latestVersion: () => ipcRenderer.invoke('lb:latest-version'),
  openDownload: () => ipcRenderer.invoke('lb:open-download'),
  // true in the Microsoft Store version, which the Store updates by itself
  // 'win' (Microsoft Store), 'mac' (Mac App Store) or false
  store: (process.argv.find((x) => x.startsWith('--lb-store=')) || '').split('=')[1] || false,
});
