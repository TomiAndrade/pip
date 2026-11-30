'use strict';
const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, screen, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const hooks = require('./hooks');

const APP_ID = 'com.pip.widget';
const WIDTH = 340;
const LOG = path.join(hooks.DIR, 'events.jsonl');
const PREV = path.join(hooks.DIR, 'events.prev.jsonl');
const ROTATE_AT = 2e6;
const ASSETS = path.join(__dirname, '..', 'assets');

let win = null, tray = null, quitting = false;
let offset = 0, watcher = null, pollTimer = null, reading = false, readAgain = false;
let lastAttention = 0;

if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on('second-instance', () => showWindow());
app.setAppUserModelId(app.isPackaged ? APP_ID : process.execPath);

/* ---------- posición recordada ---------- */
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');
// La ventana se ancla por el borde DERECHO: el modo mini se achica hacia la derecha y al
// agrandarse crece hacia la izquierda. Por eso se guarda "right" y no "x": si se guardara x,
// cada arranque en mini correría la ventana WIDTH - ancho mini hacia la derecha.
const clampX = (x, width, wa) => Math.min(Math.max(x, wa.x), wa.x + wa.width - width);
function loadPos() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    const right = Number.isFinite(s.right) ? s.right : s.x + WIDTH;   // formato viejo: {x, y}
    const y = s.y;
    if (Number.isFinite(right) && Number.isFinite(y)) {
      const x = right - WIDTH;
      const wa = screen.getDisplayMatching({ x, y, width: WIDTH, height: 60 }).workArea;
      const visible = right > wa.x + 40 && x < wa.x + wa.width - 40 && y >= wa.y - 4 && y < wa.y + wa.height - 40;
      if (visible) return { x: clampX(x, WIDTH, wa), y };
    }
  } catch (_) {}
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: wa.x + wa.width - WIDTH - 16, y: wa.y + 16 };
}
let saveTimer = null;
function savePos() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!win || win.isDestroyed()) return;
    const b = win.getBounds();
    try { fs.writeFileSync(stateFile(), JSON.stringify({ right: b.x + b.width, y: b.y })); } catch (_) {}
  }, 300);
}
// Alto máximo disponible desde la posición actual hasta el borde inferior de la pantalla.
function maxHeight() {
  if (!win) return 800;
  const b = win.getBounds();
  const wa = screen.getDisplayMatching(b).workArea;
  return Math.max(120, wa.y + wa.height - b.y);
}

/* ---------- ventana ---------- */
function createWindow() {
  const { x, y } = loadPos();
  win = new BrowserWindow({
    x, y, width: WIDTH, height: 96,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    show: false,
    title: 'Pip',
    icon: path.join(ASSETS, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.showInactive());
  win.on('moved', () => { savePos(); sendState(); });
  win.on('close', e => { if (!quitting) { e.preventDefault(); win.hide(); updateTray(); } });
  win.on('show', updateTray);
  win.on('hide', updateTray);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
}
function showWindow() {
  if (!win) return;
  win.show();
  win.setAlwaysOnTop(true, 'floating');
}
function toggleWindow() {
  if (!win) return;
  win.isVisible() ? win.hide() : showWindow();
}

/* ---------- bandeja ---------- */
function trayImage() {
  const img = nativeImage.createFromPath(path.join(ASSETS, 'tray.png'));
  const img2 = nativeImage.createFromPath(path.join(ASSETS, 'tray@2x.png'));
  if (!img2.isEmpty()) img.addRepresentation({ scaleFactor: 2, buffer: img2.toPNG() });
  return img;
}
function updateTray() {
  if (!tray) return;
  const visible = win && win.isVisible();
  tray.setToolTip(lastAttention ? `Pip · ${lastAttention} agente${lastAttention > 1 ? 's' : ''} te necesita${lastAttention > 1 ? 'n' : ''}` : 'Pip');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: visible ? 'Ocultar' : 'Mostrar', click: toggleWindow },
    { type: 'separator' },
    { label: 'Salir', click: () => { quitting = true; app.quit(); } },
  ]));
}
function createTray() {
  tray = new Tray(trayImage());
  tray.on('click', toggleWindow);
  updateTray();
}

/* ---------- eventos ---------- */
function send(ch, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(ch, payload);
}
function readText(file) {
  try { return fs.readFileSync(file); } catch (_) { return null; }
}
function loadInitial() {
  let text = '';
  const old = readText(PREV);
  if (old) text += old.toString('utf8') + '\n';
  const cur = readText(LOG);
  offset = 0;
  if (cur) {
    const n = cur.lastIndexOf(10) + 1;
    text += cur.subarray(0, n).toString('utf8');
    offset = n;
  }
  send('pip:events', { text, live: false, reset: true });
}
function readNew() {
  if (reading) { readAgain = true; return; }
  reading = true;
  try {
    let size;
    try { size = fs.statSync(LOG).size; } catch (_) { offset = 0; return; }
    if (size < offset) offset = 0;
    if (size === offset) return;
    const fd = fs.openSync(LOG, 'r');
    let buf;
    try {
      buf = Buffer.alloc(size - offset);
      fs.readSync(fd, buf, 0, buf.length, offset);
    } finally { fs.closeSync(fd); }
    const n = buf.lastIndexOf(10) + 1;
    if (n <= 0) return;
    offset += n;
    send('pip:events', { text: buf.subarray(0, n).toString('utf8'), live: true });
    if (offset > ROTATE_AT) {
      try { fs.renameSync(LOG, PREV); offset = 0; } catch (_) {}
    }
  } catch (_) {
  } finally {
    reading = false;
    if (readAgain) { readAgain = false; setImmediate(readNew); }
  }
}
function startWatching() {
  fs.mkdirSync(hooks.DIR, { recursive: true });
  if (watcher) watcher.close();
  try {
    watcher = fs.watch(hooks.DIR, (ev, file) => { if (!file || file === 'events.jsonl') readNew(); });
    watcher.on('error', () => {});
  } catch (_) { watcher = null; }
  // Respaldo: fs.watch en Windows a veces se pierde cambios.
  clearInterval(pollTimer);
  pollTimer = setInterval(readNew, 2000);
}

/* ---------- estado para el renderer ---------- */
let nodeOk = true;
function sendState() {
  send('pip:state', { hooks: hooks.state('claude'), codexHooks: hooks.state('codex'), nodeOk, maxH: maxHeight(), platform: process.platform });
}

/* ---------- traer Claude Desktop / Codex Desktop al frente ---------- */
// La ventana de Codex Desktop es un ChatGPT.exe dentro del paquete OpenAI.Codex_*.
// Se filtra por ruta para no confundirla con la app de ChatGPT común, que se llama igual.
const APPS = {
  claude: { label: 'Claude', procs: ['claude'], path: '*', mac: 'Claude' },
  codex: { label: 'Codex', procs: ['ChatGPT', 'Codex'], path: '*\\OpenAI.Codex_*', mac: 'Codex' },
};
const focusPS = a => `
$ErrorActionPreference = 'Stop'
$p = Get-Process -Name ${a.procs.map(n => `'${n}'`).join(',')} -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and "$($_.Path)" -like '${a.path}' } | Select-Object -First 1
if (-not $p) { exit 3 }
Add-Type -Namespace Pip -Name W -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int c);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
'@
$h = $p.MainWindowHandle
if ([Pip.W]::IsIconic($h)) { [void][Pip.W]::ShowWindowAsync($h, 9) }
[void](New-Object -ComObject WScript.Shell).AppActivate($p.Id)
[void][Pip.W]::SetForegroundWindow($h)
`;
function focusApp(name) {
  const a = APPS[name] || APPS.claude;
  return new Promise(res => {
    if (process.platform !== 'win32') {
      execFile('open', ['-a', a.mac], err => res(err ? { ok: false, msg: `No encontré ${a.label}.` } : { ok: true }));
      return;
    }
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', focusPS(a)],
      { windowsHide: true, timeout: 10000 },
      err => {
        if (!err) return res({ ok: true });
        if (err.code === 3) {
          // Una sesión de Codex también puede venir de la CLI en una terminal.
          return res({ ok: false, msg: name === 'codex' ? 'Codex Desktop no está abierto. Si la sesión es de la terminal, buscala ahí.' : 'Claude Desktop no está abierto.' });
        }
        res({ ok: false, msg: `No pude traer ${a.label} al frente.` });
      });
  });
}

/* ---------- IPC ---------- */
ipcMain.on('pip:ready', () => { sendState(); loadInitial(); });
ipcMain.on('pip:resize', (_e, h, w) => {
  if (!win || !Number.isFinite(h)) return;
  const height = Math.max(40, Math.min(Math.ceil(h), maxHeight()));
  const b = win.getBounds();
  // Ancho: el del modo mini si viene, si no el normal. El borde derecho queda fijo y la
  // ventana nunca se sale de la pantalla (ej.: mini contra el borde y después agrandar).
  const width = Number.isFinite(w) ? Math.max(48, Math.min(Math.ceil(w), WIDTH)) : WIDTH;
  const x = clampX(b.x + b.width - width, width, screen.getDisplayMatching(b).workArea);
  if (b.height !== height || b.width !== width || b.x !== x) {
    win.setBounds({ x, y: b.y, width, height });
    if (b.x !== x) savePos();
  }
});
ipcMain.on('pip:notify', (_e, { title, body, id }) => {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: String(title || 'Pip').slice(0, 120), body: String(body || '').slice(0, 300), icon: path.join(ASSETS, 'icon.png'), silent: false });
  n.on('click', () => { showWindow(); send('pip:focus-session', id); });
  n.show();
});
ipcMain.on('pip:attention', (_e, n) => { lastAttention = n | 0; updateTray(); });
ipcMain.on('pip:hide', () => { if (win) win.hide(); });
ipcMain.handle('pip:hooks', async (_e, { add, target }) => {
  try {
    const t = target === 'codex' ? 'codex' : 'claude';
    if (add && !(nodeOk = await hooks.nodeAvailable())) {
      sendState();
      return { ok: false, msg: 'No encontré "node" en el PATH. Instalá Node.js para que los hooks funcionen.' };
    }
    const bak = add ? hooks.install(t) : hooks.uninstall(t);
    sendState();
    return { ok: true, bak };
  } catch (e) {
    sendState();
    return { ok: false, msg: e.message };
  }
});
ipcMain.handle('pip:focus-app', (_e, name) => focusApp(name === 'codex' ? 'codex' : 'claude'));

/* ---------- arranque ---------- */
app.whenReady().then(async () => {
  hooks.refreshScript();
  createWindow();
  createTray();
  startWatching();
  screen.on('display-metrics-changed', sendState);
  nodeOk = await hooks.nodeAvailable();
  sendState();
});
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { /* sigue en la bandeja */ });
