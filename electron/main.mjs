import { app, BrowserWindow, Tray, Menu, ipcMain, dialog, shell, nativeImage } from 'electron';
import path from 'node:path';
import fsSync from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DockDaemon } from '../core/daemon.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const ICON_PATH = path.join(ROOT_DIR, 'build', 'icon.png');
const ICO_PATH = path.join(ROOT_DIR, 'build', 'icon.ico');

app.setName('Project Dock');
if (process.platform === 'win32') {
  app.setAppUserModelId('com.cicigodd.projectdock');
}

// Single instance lock to avoid duplicate daemons & port conflicts
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let tray = null;
let daemon = null;
let daemonInfo = null;
let isQuitting = false;

function getAppIcon() {
  if (fsSync.existsSync(ICON_PATH)) {
    return nativeImage.createFromPath(ICON_PATH);
  }
  if (fsSync.existsSync(ICO_PATH)) {
    return nativeImage.createFromPath(ICO_PATH);
  }
  return nativeImage.createEmpty();
}

function getTrayIcon() {
  const img = getAppIcon();
  return img.isEmpty() ? img : img.resize({ width: 16, height: 16 });
}

function updateTrayMenu() {
  if (!tray || !daemon) return;
  const projects = daemon.processManager.listProjectsWithState();
  const runningServices = projects.reduce((acc, p) => acc + (p.runningServices || 0), 0);
  const runningProjects = projects.filter((p) => ['running', 'partial', 'starting'].includes(p.status)).length;

  tray.setToolTip(`Project Dock — ${runningProjects} 个项目运行中 (${runningServices} 个服务)`);

  const menu = Menu.buildFromTemplate([
    {
      label: `Project Dock — ${runningServices} 个服务运行中`,
      enabled: false
    },
    { type: 'separator' },
    {
      label: '打开控制面板',
      click: () => showMainWindow()
    },
    {
      label: '在浏览器中打开',
      click: () => {
        if (daemonInfo?.url) shell.openExternal(daemonInfo.url);
      }
    },
    {
      label: '启动全部自启项目',
      click: () => {
        daemon.processManager.startAutoStartProjects().catch(() => {});
      }
    },
    { type: 'separator' },
    {
      label: '退出 Project Dock',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
}

function showMainWindow() {
  if (!mainWindow) {
    createMainWindow(false);
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createMainWindow(startHidden = false) {
  const settings = daemon.store.getSettings();
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 1000,
    minHeight: 660,
    show: !startHidden,
    title: 'Project Dock',
    icon: getAppIcon(),
    backgroundColor: settings.theme === 'light' ? '#f6f7f9' : '#0d1117',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  const reveal = () => {
    if (!startHidden && mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.moveTop?.();
      mainWindow.focus();
    }
  };

  mainWindow.once('ready-to-show', () => {
    console.log('[Project Dock] ready-to-show');
    reveal();
  });

  mainWindow.webContents.once('did-finish-load', () => {
    console.log('[Project Dock] did-finish-load:', mainWindow.webContents.getURL());
    reveal();
  });

  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error('[Project Dock] did-fail-load:', code, desc, url);
  });

  if (process.env.ELECTRON_DEV === '1') {
    mainWindow.loadURL('http://127.0.0.1:5179');
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else if (daemonInfo?.url) {
    mainWindow.loadURL(daemonInfo.url);
  } else {
    const distHtml = path.join(ROOT_DIR, 'dist', 'renderer', 'index.html');
    if (fsSync.existsSync(distHtml)) {
      mainWindow.loadFile(distHtml);
    }
  }

  mainWindow.on('close', (event) => {
    const curSettings = daemon?.store?.getSettings();
    if (!isQuitting && curSettings?.minimizeToTray !== false) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpc() {
  ipcMain.handle('dock:getBootstrap', () => ({
    apiBaseUrl: daemonInfo?.url || 'http://127.0.0.1:18080',
    mcpUrl: daemonInfo?.mcpUrl || 'http://127.0.0.1:18080/mcp',
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform
  }));

  ipcMain.handle('dock:pickDirectory', async (_evt, defaultPath) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择目录',
      defaultPath: defaultPath || undefined,
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths?.length) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('dock:pickFile', async (_evt, opts = {}) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: opts.title || '选择文件',
      defaultPath: opts.defaultPath || undefined,
      filters: opts.filters || [
        { name: 'Project Dock 迁移文件', extensions: ['gz', 'json'] },
        { name: '所有文件', extensions: ['*'] }
      ],
      properties: ['openFile']
    });
    if (result.canceled || !result.filePaths?.length) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('dock:saveFile', async (_evt, opts = {}) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: opts.title || '保存迁移归档文件',
      defaultPath: opts.defaultPath || 'project-dock-backup.dockpack.tar.gz',
      filters: opts.filters || [
        { name: 'Project Dock 整包归档 (*.dockpack.tar.gz)', extensions: ['gz'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
    if (result.canceled || !result.filePath) return null;
    return result.filePath;
  });

  ipcMain.handle('dock:openExternal', async (_evt, targetUrl) => {
    const str = String(targetUrl || '');
    if (/^https?:\/\//i.test(str)) {
      await shell.openExternal(str);
      return true;
    }
    return false;
  });

  ipcMain.handle('dock:openPath', async (_evt, targetPath) => {
    if (targetPath && fsSync.existsSync(targetPath)) {
      await shell.openPath(targetPath);
      return true;
    }
    return false;
  });
}

app.on('second-instance', () => {
  showMainWindow();
});

app.whenReady().then(async () => {
  const startHidden = process.argv.includes('--hidden');

  daemon = new DockDaemon({
    rendererDistDir: path.join(ROOT_DIR, 'dist', 'renderer'),
    onSetAppAutoStart: async (enabled) => {
      app.setLoginItemSettings({
        openAtLogin: Boolean(enabled),
        args: ['--hidden']
      });
    }
  });

  daemonInfo = await daemon.start({ autoStartProjects: true });

  // Sync login item setting with persisted setting if packaged
  const settings = daemon.store.getSettings();
  if (app.isPackaged) {
    try {
      app.setLoginItemSettings({
        openAtLogin: Boolean(settings.autoStartApp),
        args: ['--hidden']
      });
    } catch {}
  }

  registerIpc();
  createMainWindow(startHidden);

  try {
    tray = new Tray(getTrayIcon());
    tray.on('click', () => showMainWindow());
    tray.on('double-click', () => showMainWindow());
    updateTrayMenu();
  } catch (err) {
    console.warn('[Project Dock] Tray unavailable:', err?.message || err);
  }

  daemon.processManager.on('state', () => updateTrayMenu());
});

app.on('window-all-closed', () => {
  // Keep running in system tray on Windows
});

app.on('before-quit', async (event) => {
  if (!daemon) return;
  if (!isQuitting) isQuitting = true;
  event.preventDefault();
  const stopManaged = Boolean(daemon.store.getSettings().stopProjectsOnQuit);
  const d = daemon;
  daemon = null;
  await d.stop({ stopManagedProjects: stopManaged }).catch(() => {});
  app.exit(0);
});
