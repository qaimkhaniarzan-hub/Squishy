import { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, powerMonitor, type Display, type MenuItemConstructorOptions } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { APP_NAME, DEFAULT_PET_NAME, WIN_SIZE } from '../shared/constants';
import type { CursorInfo, DisplayInfo, PetCommand, PetSummary, ReadyPayload, SaveData } from '../shared/types';

app.setAppUserModelId('com.squish.pet');

const IS_MAC = process.platform === 'darwin';
const DEBUG = !!process.env.SQUISH_DEBUG;
const NO_SHOW = !!process.env.SQUISH_DEBUG_NO_SHOW;
function debug(...parts: unknown[]): void {
  if (!DEBUG) return;
  const line = `[${new Date().toISOString()}] ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}\n`;
  if (process.env.SQUISH_DEBUG_LOG) fs.appendFileSync(process.env.SQUISH_DEBUG_LOG, line);
  else process.stderr.write(line);
}

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

let interactive = false;
let focusable = false;

let latestSummary: PetSummary | null = null;
let idleSeconds = 0;
let pollTick = 0;
let lastDisplayKey = '';
let pollTimer: NodeJS.Timeout | null = null;

function savePath(): string {
  return path.join(app.getPath('userData'), 'pet.json');
}

function clamp01(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
}

function sanitizeSave(raw: unknown): SaveData {
  const r = (raw ?? {}) as Record<string, any>;
  const stats = (r.stats ?? {}) as Record<string, unknown>;
  const settings = (r.settings ?? {}) as Record<string, unknown>;
  const pos = r.position as { x?: unknown; y?: unknown } | null | undefined;
  const validPos = pos && typeof pos.x === 'number' && typeof pos.y === 'number' && Number.isFinite(pos.x) && Number.isFinite(pos.y);
  return {
    version: 1,
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 16) : DEFAULT_PET_NAME,
    colorway: 'mint',
    named: !!r.named,
    stats: {
      fullness: clamp01(stats.fullness, 0.75),
      energy: clamp01(stats.energy, 0.9),
      affection: clamp01(stats.affection, 0.5),
    },
    settings: {
      follow: settings.follow !== false,
      paused: !!settings.paused,
    },
    position: validPos ? { x: pos.x as number, y: pos.y as number } : null,
    lastSeenAt: typeof r.lastSeenAt === 'number' && Number.isFinite(r.lastSeenAt) ? r.lastSeenAt : Date.now(),
    savedAt: typeof r.savedAt === 'number' && Number.isFinite(r.savedAt) ? r.savedAt : Date.now(),
  };
}

function defaultSave(): SaveData {
  const now = Date.now();
  return sanitizeSave({ named: false, lastSeenAt: now, savedAt: now });
}

function loadSave(): SaveData {
  try {
    const raw = fs.readFileSync(savePath(), 'utf8');
    return sanitizeSave(JSON.parse(raw));
  } catch {
    return defaultSave();
  }
}

function writeSave(data: SaveData): void {
  try {
    const file = savePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch (err) {
    console.error('[squish] failed to save pet data:', err);
  }
}

function toDisplayInfo(d: Display): DisplayInfo {
  return {
    id: d.id,
    workArea: { x: d.workArea.x, y: d.workArea.y, width: d.workArea.width, height: d.workArea.height },
    scaleFactor: d.scaleFactor,
  };
}

function displayForPoint(x: number, y: number): DisplayInfo {
  return toDisplayInfo(screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }));
}

function displayForWindow(): DisplayInfo {
  if (win && !win.isDestroyed()) {
    const b = win.getBounds();
    return displayForPoint(b.x + b.width / 2, b.y + b.height / 2);
  }
  return toDisplayInfo(screen.getPrimaryDisplay());
}

function currentCursor(): CursorInfo {
  const p = screen.getCursorScreenPoint();
  return { x: p.x, y: p.y, idleSeconds };
}

function pushDisplayIfChanged(): void {
  if (!win || win.isDestroyed()) return;
  const info = displayForWindow();
  const key = `${info.id}:${info.workArea.x},${info.workArea.y},${info.workArea.width},${info.workArea.height}:${info.scaleFactor}`;
  if (key === lastDisplayKey) return;
  lastDisplayKey = key;
  win.webContents.send('squish:display', info);
}

function startCursorPolling(): void {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (!win || win.isDestroyed()) return;
    pollTick++;
    try {
      if (pollTick % 30 === 0) idleSeconds = powerMonitor.getSystemIdleTime();
    } catch {
    }
    const cursor = currentCursor();
    if (!win.webContents.isDestroyed()) {
      win.webContents.send('squish:cursor', cursor);
      pushDisplayIfChanged();
    }
  }, 16);
}

function applyMouseMode(): void {
  if (!win || win.isDestroyed()) return;
  if (interactive || focusable) win.setIgnoreMouseEvents(false);
  else win.setIgnoreMouseEvents(true, { forward: true });
}

function createWindow(save: SaveData): void {
  const primary = screen.getPrimaryDisplay();
  const wa = primary.workArea;
  const cx = save.position?.x ?? wa.x + wa.width / 2;
  const cy = save.position?.y ?? wa.y + wa.height - 56;

  win = new BrowserWindow({
    width: WIN_SIZE,
    height: WIN_SIZE,
    x: Math.round(cx - WIN_SIZE / 2),
    y: Math.round(cy - WIN_SIZE / 2),
    useContentSize: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    focusable: false,
    acceptFirstMouse: true,
    show: false,
    title: APP_NAME,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  win.setMenuBarVisibility(false);
  win.setAlwaysOnTop(true, 'screen-saver');
  if (IS_MAC) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });

  win.setMinimumSize(WIN_SIZE, WIN_SIZE);
  win.setMaximumSize(WIN_SIZE, WIN_SIZE);
  const pinned = win.getBounds();
  if (pinned.width !== WIN_SIZE || pinned.height !== WIN_SIZE) {
    win.setBounds({ x: pinned.x, y: pinned.y, width: WIN_SIZE, height: WIN_SIZE }, false);
  }

  win.setIgnoreMouseEvents(true, { forward: true });

  win.once('ready-to-show', () => {
    if (!win || win.isDestroyed()) return;
    if (!NO_SHOW) {
      if (focusable) {
        bringToFront();
      } else {
        win.showInactive();
      }
      win.setAlwaysOnTop(true, 'screen-saver');
      if (IS_MAC) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    }
    debug('ready-to-show', win.getBounds(), 'focusable', focusable);
  });

  win.on('closed', () => {
    win = null;
  });

  if (DEBUG) {
    const w = win;
    const snap = (ev: string): void => {
      if (w.isDestroyed()) return;
      debug('win', ev, 'bounds', w.getBounds(), 'visible', w.isVisible(), 'focused', w.isFocused());
    };
    w.on('resize', () => snap('resize'));
    w.on('move', () => snap('move'));
    w.on('show', () => snap('show'));
    w.on('hide', () => snap('hide'));
    w.on('focus', () => snap('focus'));
    w.on('blur', () => snap('blur'));
    w.webContents.on('console-message', (details) => debug('console', details.level, details.message));
    w.webContents.on('preload-error', (_e, p, err) => debug('preload-error', p, String(err)));
    w.webContents.on('did-fail-load', (_e, code, desc) => debug('did-fail-load', code, desc));
    w.webContents.on('render-process-gone', (_e, details) => debug('render-process-gone', details));
    setTimeout(() => snap('t+2s'), 2000);
    setTimeout(() => snap('t+6s'), 6000);
  }

  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('[squish] renderer gone:', details.reason);
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

function bringToFront(): void {
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) win.show();
  if (IS_MAC) app.focus({ steal: true });
  win.focus();
}

function toggleVisible(): void {
  if (!win || win.isDestroyed()) return;
  if (win.isVisible()) win.hide();
  else win.showInactive();
  refreshTray();
}

function sendCommand(cmd: PetCommand): void {
  if (!win || win.isDestroyed()) return;
  if (cmd === 'rename' && !win.isVisible()) win.showInactive();
  win.webContents.send('squish:command', cmd);
}

function statusLine(): string {
  const s = latestSummary;
  if (!s) return APP_NAME;
  const parts = [`${s.name} — ${Math.round(s.stats.fullness * 100)}% full`, `${Math.round(s.stats.affection * 100)}% happy`];
  if (s.sleeping) parts.push('napping');
  return parts.join(' · ');
}

function buildMenu(): Menu {
  const s = latestSummary;
  const visible = !!win && !win.isDestroyed() && win.isVisible();
  const template: MenuItemConstructorOptions[] = [
    { label: statusLine(), enabled: false },
    { type: 'separator' },
    { label: 'Pet', click: () => sendCommand('pet') },
    { label: 'Feed a cookie', click: () => sendCommand('feed') },
    { label: 'Nap', click: () => sendCommand('nap') },
    { type: 'separator' },
    {
      label: 'Follow cursor',
      type: 'checkbox',
      checked: s?.settings.follow ?? true,
      click: () => sendCommand('toggle-follow'),
    },
    {
      label: 'Pause wandering',
      type: 'checkbox',
      checked: s?.settings.paused ?? false,
      click: () => sendCommand('toggle-pause'),
    },
    { type: 'separator' },
    { label: 'Rename…', click: () => sendCommand('rename') },
    { label: 'Reset position', click: () => sendCommand('reset-position') },
    { label: visible ? 'Hide pet' : 'Show pet', click: () => toggleVisible() },
    { type: 'separator' },
    { label: `Quit ${APP_NAME}`, click: () => app.quit() },
  ];
  return Menu.buildFromTemplate(template);
}

function refreshTray(): void {
  if (!tray) return;
  tray.setToolTip(`${APP_NAME} — ${statusLine()}`);
  tray.setContextMenu(buildMenu());
}

function createTray(): void {
  const iconPath = path.join(app.getAppPath(), 'assets', IS_MAC ? 'trayTemplate.png' : 'tray.png');
  let image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) {
    console.warn('[squish] tray icon missing at', iconPath);
    image = nativeImage.createEmpty();
  }
  if (IS_MAC) image.setTemplateImage(true);
  tray = new Tray(image);
  tray.setToolTip(APP_NAME);
  tray.setContextMenu(buildMenu());
  if (!IS_MAC) {
    tray.on('click', () => toggleVisible());
    tray.on('double-click', () => toggleVisible());
  }
}

function setupMacMenu(): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: APP_NAME,
      submenu: [
        { role: 'about', label: `About ${APP_NAME}` },
        { type: 'separator' },
        { role: 'hide', label: `Hide ${APP_NAME}` },
        { type: 'separator' },
        { role: 'quit', label: `Quit ${APP_NAME}` },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc(): void {
  ipcMain.handle('squish:ready', (): ReadyPayload => {
    const save = loadSave();
    const display = save.position ? displayForPoint(save.position.x, save.position.y) : toDisplayInfo(screen.getPrimaryDisplay());
    debug('ipc ready ->', { savePos: save.position, display, winBounds: win && !win.isDestroyed() ? win.getBounds() : null });
    return { save, cursor: currentCursor(), display, now: Date.now() };
  });

  ipcMain.handle('squish:display', (_e, point: { x: number; y: number }): DisplayInfo => {
    return displayForPoint(Number(point?.x) || 0, Number(point?.y) || 0);
  });

  ipcMain.on('squish:save', (_e, data: unknown) => {
    writeSave(sanitizeSave(data));
  });

  ipcMain.on('squish:move', (_e, pos: { x: number; y: number }) => {
    if (!win || win.isDestroyed()) return;
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return;
    if (DEBUG) debug('ipc move', pos);
    win.setBounds({ x: Math.round(pos.x), y: Math.round(pos.y), width: WIN_SIZE, height: WIN_SIZE }, false);
  });

  ipcMain.on('squish:interactive', (_e, value: boolean) => {
    interactive = !!value;
    debug('ipc interactive', interactive, win && !win.isDestroyed() ? win.getBounds() : null);
    applyMouseMode();
  });

  ipcMain.on('squish:focus', (_e, value: boolean) => {
    focusable = !!value;
    if (!win || win.isDestroyed()) return;
    debug('ipc focus', focusable, 'before', win.getBounds());
    win.setFocusable(focusable);
    if (focusable) {
      bringToFront();
    } else {
      win.blur();
    }
    debug('ipc focus after', win.getBounds(), 'visible', win.isVisible());
    applyMouseMode();
  });

  ipcMain.on('squish:context-menu', () => {
    if (!win || win.isDestroyed()) return;
    buildMenu().popup({ window: win });
  });

  ipcMain.on('squish:state', (_e, summary: PetSummary) => {
    if (!summary || typeof summary !== 'object') return;
    latestSummary = {
      name: String(summary.name ?? DEFAULT_PET_NAME).slice(0, 16),
      stats: {
        fullness: clamp01(summary.stats?.fullness, 0),
        energy: clamp01(summary.stats?.energy, 0),
        affection: clamp01(summary.stats?.affection, 0),
      },
      settings: { follow: summary.settings?.follow !== false, paused: !!summary.settings?.paused },
      sleeping: !!summary.sleeping,
    };
    refreshTray();
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      win.showInactive();
      refreshTray();
    }
  });

  app.whenReady().then(() => {
    const save = loadSave();
    if (IS_MAC) {
      setupMacMenu();
      app.dock?.hide();
    }
    registerIpc();
    createWindow(save);
    createTray();
    startCursorPolling();

    const notifyDisplay = (): void => {
      if (!win || win.isDestroyed()) return;
      lastDisplayKey = '';
      pushDisplayIfChanged();
    };
    screen.on('display-added', notifyDisplay);
    screen.on('display-removed', notifyDisplay);
    screen.on('display-metrics-changed', notifyDisplay);
  });

  app.on('before-quit', () => {
    quitting = true;
    if (pollTimer) clearInterval(pollTimer);
  });

  app.on('window-all-closed', () => {
    if (quitting) app.quit();
  });

  app.on('activate', () => {
    if (win && !win.isDestroyed()) win.showInactive();
  });
}
