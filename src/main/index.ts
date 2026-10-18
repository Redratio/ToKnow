import { app, BrowserWindow, dialog, ipcMain, safeStorage } from 'electron';
import path from 'node:path';
import { createSecretStore } from './ai/secretStore';
import { closeDb, createDb, setDb } from './db/connection';
import { createHandlers, registerIpc } from './ipc';

// 打包后 productName 是 ToKnow，会把 userData 指到 %APPDATA%\ToKnow；开发模式用的是
// package.json 的 name（toknow）。这里固定成 toknow，保证两种运行方式共用同一份数据，
// 不会出现「装了正式版之后数据不见」的情况。
app.setName('toknow');

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: 'ToKnow',
    backgroundColor: '#F7F3EA',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  return win;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    try {
      const userData = app.getPath('userData');
      const dbPath = path.join(userData, 'toknow.db');
      const backupDir = path.join(userData, 'backups');
      const db = createDb(dbPath);
      setDb(db);

      // safeStorage is injected here so modules imported by tests never need
      // an Electron runtime.
      const secrets = createSecretStore({
        available: () => safeStorage.isEncryptionAvailable(),
        encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
        decrypt: (cipher) =>
          safeStorage.decryptString(Buffer.from(cipher, 'base64'))
      });

      registerIpc(
        ipcMain,
        createHandlers({
          db,
          dbPath,
          backupDir,
          version: app.getVersion(),
          secrets
        })
      );

      createWindow();
      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
      });
    } catch (error) {
      dialog.showErrorBox('ToKnow 启动失败', String(error));
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    closeDb();
  });
}
