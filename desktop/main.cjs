// Electron entry point: one window running the game, served locally.
const { app, BrowserWindow, Menu, shell } = require('electron');
const path = require('path');
const { startServer } = require('./server.cjs');

// The game is GPU-heavy: prefer the dedicated graphics card on laptops.
app.commandLine.appendSwitch('force_high_performance_gpu');

let server;
async function createWindow() {
  const started = await startServer(path.join(__dirname, 'app'));
  server = started.server;
  const win = new BrowserWindow({
    width: 1600, height: 900, minWidth: 1024, minHeight: 640,
    backgroundColor: '#0b1511', title: 'Forward Base Command', show: false, autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  // Links to other sites open in the normal browser, never inside the game window.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(started.url)) { e.preventDefault(); shell.openExternal(url); } });
  // F11 full screen, F12 developer tools (for bug reports).
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    if (input.key === 'F12') { win.webContents.toggleDevTools(); e.preventDefault(); }
  });
  await win.loadURL(started.url);
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { server?.close(); app.quit(); });
