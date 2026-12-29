const { app, BrowserWindow, Menu, ipcMain, dialog, safeStorage, session } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const crypto = require('node:crypto');
let win, localServer, origin;
const statePath = () => path.join(app.getPath('userData'), 'workspace.json');
const keyPath = () => path.join(app.getPath('userData'), 'ai-settings.json');
let saveQueue = Promise.resolve();
function trusted(event) { if (!event.senderFrame || new URL(event.senderFrame.url).origin !== origin) throw new Error('Untrusted workspace'); }
function createWindow() {
  win = new BrowserWindow({ width: 1460, height: 960, minWidth: 900, minHeight: 650, backgroundColor: '#171a1c', title: 'Margin', titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 16 }, show: false, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, target) => { if (new URL(target).origin !== origin) event.preventDefault(); });
  win.once('ready-to-show', () => win.show());
  win.loadURL(origin);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    app.setName('Margin');
    if (process.env.MARGIN_TEST_USER_DATA) app.setPath('userData', process.env.MARGIN_TEST_USER_DATA);
    process.chdir(app.isPackaged ? process.resourcesPath : app.getAppPath());
    process.env.NODE_ENV = 'production'; process.env.PORT = '0';
    const token = crypto.randomBytes(32).toString('hex'); process.env.MARGIN_SESSION_TOKEN = token;
    try { const config = JSON.parse(await fs.readFile(keyPath(), 'utf8')); if (safeStorage.isEncryptionAvailable() && config.encryptedKey) process.env.OPENAI_API_KEY = safeStorage.decryptString(Buffer.from(config.encryptedKey, 'base64')); if (config.model) process.env.OPENAI_MODEL = config.model; } catch {}
    const module = await import(pathToFileURL(path.join(app.getAppPath(), 'server.mjs')).href);
    localServer = module.server;
    if (!localServer.listening) await new Promise(resolve => localServer.once('listening', resolve));
    origin = `http://127.0.0.1:${localServer.address().port}`;
    await session.defaultSession.cookies.set({ url: origin, name: 'margin_session', value: token, httpOnly: true, sameSite: 'strict' });
    ipcMain.handle('workspace:load', async event => { trusted(event); try { return JSON.parse(await fs.readFile(statePath(), 'utf8')); } catch { return null; } });
    ipcMain.handle('workspace:save', (event, data) => {
      trusted(event); const serialized = JSON.stringify(data);
      if (serialized.length > 16000000) throw new Error('Workspace exceeds the 16 MB save limit.');
      const write = saveQueue.catch(() => {}).then(async () => { await fs.mkdir(app.getPath('userData'), { recursive: true }); const temp = statePath() + '.tmp'; await fs.writeFile(temp, serialized); await fs.rename(temp, statePath()); return true; });
      saveQueue = write; return write;
    });
    ipcMain.handle('files:import', async event => {
      trusted(event); const result = await dialog.showOpenDialog(win, { title: 'Add files to Margin', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Python and text', extensions: ['py', 'txt', 'md'] }] });
      if (result.canceled) return [];
      return Promise.all(result.filePaths.map(async file => { if ((await fs.stat(file)).size > 1000000) throw new Error('Choose files smaller than 1 MB.'); return { name: path.basename(file), content: await fs.readFile(file, 'utf8') }; }));
    });
    ipcMain.handle('files:export', async (event, data) => {
      trusted(event); if (typeof data.name !== 'string' || typeof data.content !== 'string' || data.content.length > 16000000) throw new Error('Invalid file');
      const result = await dialog.showSaveDialog(win, { title: 'Export file', defaultPath: path.basename(data.name) });
      if (result.canceled) return false; await fs.writeFile(result.filePath, data.content); return true;
    });
    ipcMain.handle('ai:configure', async (event, { key, model }) => {
      trusted(event); if (typeof key !== 'string' || key.length > 1000 || typeof model !== 'string' || !/^[a-zA-Z0-9._:-]{1,120}$/.test(model)) throw new Error('Check your API key and model name.');
      if (key && !safeStorage.isEncryptionAvailable()) throw new Error('macOS secure storage is unavailable. Your key was not saved.');
      const encryptedKey = key ? safeStorage.encryptString(key.trim()).toString('base64') : '';
      await fs.mkdir(app.getPath('userData'), { recursive: true }); await fs.writeFile(keyPath(), JSON.stringify({ encryptedKey, model }), { mode: 0o600 });
      process.env.OPENAI_API_KEY = key.trim(); process.env.OPENAI_MODEL = model; return { ai: Boolean(key.trim()) };
    });
    const send = action => win?.webContents.send('menu', action);
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'Margin', submenu: [{ role: 'about' }, { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => send('settings') }, { type: 'separator' }, { role: 'services' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
      { label: 'File', submenu: [{ label: 'New File…', accelerator: 'CmdOrCtrl+N', click: () => send('new') }, { label: 'Import Files…', accelerator: 'CmdOrCtrl+O', click: () => send('open') }, { label: 'Export Current File…', accelerator: 'CmdOrCtrl+S', click: () => send('save') }, { type: 'separator' }, { role: 'close' }] },
      { role: 'editMenu' }, { role: 'viewMenu' }, { label: 'Run', submenu: [{ label: 'Run / Stop Python', accelerator: 'CmdOrCtrl+Enter', click: () => send('run') }] }, { role: 'windowMenu' },
    ]));
    createWindow();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  }).catch(error => { dialog.showErrorBox('Margin could not start', error.stack || error.message); app.quit(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  let flushed = false;
  app.on('before-quit', event => {
    if (flushed) return;
    event.preventDefault();
    saveQueue.catch(() => {}).finally(() => { flushed = true; localServer?.close(); app.quit(); });
  });
}
