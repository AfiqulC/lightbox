// Lightbox Viewer desktop app (Electron). Serves the built web app from inside the package over a
// private app:// scheme and blocks all internet access from the viewer, so scans and notes never
// leave the computer. The one exception is the optional update check below, which only asks GitHub
// for the latest version number and can be turned off in Settings.
const { app, BrowserWindow, protocol, net, session, shell, Menu, ipcMain } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

const ROOT = path.join(__dirname, '..', 'dist');
// Store builds (Microsoft Store, Mac App Store): the store installs updates, so the app never checks for them.
const STORE = !!(process.windowsStore || process.mas);
let win = null;
// keep the library in the same folder as version 1.0.0 (named Lightbox) so nothing is lost on update
app.setPath('userData', path.join(app.getPath('appData'), 'Lightbox'));

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    title: 'Lightbox Viewer', backgroundColor: '#0b0d0f', show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, preload: path.join(__dirname, 'preload.cjs'), additionalArguments: STORE ? [`--lb-store=${process.mas ? 'mac' : 'win'}`] : [] },
  });
  win.once('ready-to-show', () => win.show());
  win.loadURL('app://lightbox/index.html');
  // links to other sites (e.g. a DOI) open in the normal browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.on('closed', () => { win = null; });
}

// Update check: asks GitHub for the newest release's version number, nothing else. It runs in its own
// session, apart from the viewer (whose internet access stays blocked), and sends no scans, names or IDs.
const LATEST = 'https://api.github.com/repos/AfiqulC/lightbox/releases/latest';
ipcMain.handle('lb:latest-version', async () => {
  if (STORE) return null;
  try {
    const ses = session.fromPartition('lightbox-update-check');
    const r = await ses.fetch(LATEST, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Lightbox-Viewer-update-check' }, cache: 'no-store' });
    if (!r.ok) return null;
    const j = await r.json();
    const v = String(j.tag_name || '').replace(/^v/, '');
    return /^\d+\.\d+\.\d+$/.test(v) ? v : null;
  } catch { return null; }
});
ipcMain.handle('lb:open-download', () => shell.openExternal('https://lightboxviewer.co.uk/download.html'));

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(ROOT, decodeURIComponent(pathname)));
    if (!file.startsWith(ROOT)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  // local only: refuse every request to the internet (web fonts fall back to the system font)
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'fullscreen' || perm === 'clipboard-sanitized-write'));
  if (process.platform !== 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [{ role: 'quit', label: 'Exit' }] },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
    { label: 'Help', submenu: [
      { label: 'Lightbox Viewer website', click: () => shell.openExternal('https://lightboxviewer.co.uk/') },
      { label: 'Source code on GitHub', click: () => shell.openExternal('https://github.com/AfiqulC/lightbox') },
    ] },
  ]));
  createWindow();
});
app.on('activate', () => { if (!win) createWindow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
