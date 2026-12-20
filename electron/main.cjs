const { app, BrowserWindow, Menu, ipcMain, dialog, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const MAX_PRINT_HTML_BYTES = 10 * 1024 * 1024; // 10 MB safeguard
const SERVER_CONFIG_PATH = path.join(__dirname, 'server-config.json');
const OFFLINE_HTML_PATH = path.join(__dirname, 'offline.html');
const OFFLINE_FILE_URL = pathToFileURL(OFFLINE_HTML_PATH).href;

const DEFAULT_AUTH_HOSTS = [
  'accounts.google.com',
  'accounts.youtube.com',
  'consent.google.com',
  'myaccount.google.com',
];

function validateServerUrl(rawUrl, allowLocalHttp) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('رابط الخادم غير مُعرّف.');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('صيغة رابط الخادم غير صالحة.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('لا يُسمح بوجود بيانات اعتماد داخل رابط الخادم.');
  }
  const isLocalDevHttp =
    allowLocalHttp &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');

  if (parsed.protocol !== 'https:' && !isLocalDevHttp) {
    throw new Error('يجب أن يبدأ رابط الخادم ببروتوكول HTTPS الآمن.');
  }
  return parsed;
}

function normalizeHostList(list) {
  const hosts = new Set(DEFAULT_AUTH_HOSTS);
  if (Array.isArray(list)) {
    for (const item of list) {
      if (typeof item === 'string' && /^[a-z0-9.-]+$/i.test(item.trim())) {
        hosts.add(item.trim().toLowerCase());
      }
    }
  }
  return hosts;
}

function loadServerConfig() {
  let fileConfig = {};
  if (fs.existsSync(SERVER_CONFIG_PATH)) {
    const raw = fs.readFileSync(SERVER_CONFIG_PATH, 'utf8');
    fileConfig = JSON.parse(raw);
  }
  const candidateUrl =
    (typeof process.env.CSZ_SERVER_URL === 'string' && process.env.CSZ_SERVER_URL.trim()) ||
    fileConfig.serverUrl;
  const allowLocalHttp = !app.isPackaged;
  const parsed = validateServerUrl(candidateUrl, allowLocalHttp);
  const authHosts = normalizeHostList(fileConfig.authHosts);
  return {
    serverUrl: parsed.href,
    serverOrigin: parsed.origin,
    authHosts,
  };
}

let serverConfig = null;
let mainWindow = null;

function parseSafeUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    return new URL(rawUrl);
  } catch {
    return null;
  }
}

function isAllowedAuthUrl(parsed) {
  if (!parsed || !serverConfig) return false;
  if (parsed.origin === serverConfig.serverOrigin) return true;
  if (parsed.protocol !== 'https:') return false;
  return serverConfig.authHosts.has(parsed.hostname.toLowerCase());
}

function getSenderUrl(event) {
  try {
    return event.senderFrame?.url || event.sender?.getURL?.() || '';
  } catch {
    return '';
  }
}

function isTrustedAppSender(event) {
  if (!serverConfig) return false;
  const parsed = parseSafeUrl(getSenderUrl(event));
  if (!parsed) return false;
  return parsed.origin === serverConfig.serverOrigin;
}

function isRetrySenderAllowed(event) {
  const rawUrl = getSenderUrl(event);
  if (rawUrl === OFFLINE_FILE_URL) return true;
  const parsed = parseSafeUrl(rawUrl);
  return Boolean(parsed && serverConfig && parsed.origin === serverConfig.serverOrigin);
}

function hardenAuthPopup(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    const parsed = parseSafeUrl(url);
    if (parsed && isAllowedAuthUrl(parsed)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
          },
        },
      };
    }
    return { action: 'deny' };
  });

  contents.on('will-navigate', (navEvent, navUrl) => {
    const parsed = parseSafeUrl(navUrl);
    if (!parsed || !isAllowedAuthUrl(parsed)) {
      navEvent.preventDefault();
    }
  });
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.ico');

  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    autoHideMenuBar: true,
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      navigateOnDragDrop: false,
    },
  });

  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  // شريط القوائم (File/Edit/View) مش محتاجينه في تطبيق إداري داخلي
  Menu.setApplicationMenu(null);

  // Restrict popups strictly to trusted Google/Firebase auth popups; open other HTTPS links externally
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Firebase Auth opens an empty popup synchronously before redirecting to the auth handler
    if (!url || url === 'about:blank') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: win,
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
          },
        },
      };
    }

    const parsed = parseSafeUrl(url);
    if (!parsed) return { action: 'deny' };

    if (isAllowedAuthUrl(parsed)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: win,
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
          },
        },
      };
    }

    if (parsed.protocol === 'https:') {
      void shell.openExternal(parsed.href);
    }
    return { action: 'deny' };
  });

  // Restrict main window navigation strictly to the configured HTTPS server origin
  win.webContents.on('will-navigate', (navEvent, navUrl) => {
    if (navUrl === OFFLINE_FILE_URL) return;
    const parsed = parseSafeUrl(navUrl);
    if (parsed && parsed.origin === serverConfig.serverOrigin) return;

    navEvent.preventDefault();
    if (parsed && parsed.protocol === 'https:') {
      void shell.openExternal(parsed.href);
    }
  });

  // Keep every child popup window hardened with no unexpected navigation
  win.webContents.on('did-create-window', (childWin) => {
    childWin.setMenuBarVisibility(false);
    hardenAuthPopup(childWin.webContents);
  });

  // Show built-in Arabic offline screen when remote HTTPS server is unreachable
  win.webContents.on('did-fail-load', (_event, errorCode, _errorDescription, _validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    void win.loadFile(OFFLINE_HTML_PATH).catch(() => {});
  });

  void win.loadURL(serverConfig.serverUrl).catch(() => {});
}

function sanitizePdfFileName(rawName) {
  const fallback = 'document.pdf';
  if (typeof rawName !== 'string' || !rawName.trim()) return fallback;
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '-')
    .replace(/\s+/g, '-')
    .slice(0, 100);
  if (!cleaned) return fallback;
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

async function withHiddenDocumentWindow(event, payload, task) {
  if (!payload || typeof payload.html !== 'string' || !payload.html.trim()) {
    return { ok: false, error: 'محتوى المستند غير صالح.' };
  }

  if (Buffer.byteLength(payload.html, 'utf8') > MAX_PRINT_HTML_BYTES) {
    return { ok: false, error: 'حجم المستند أكبر من الحد المسموح به.' };
  }

  const parentWindow = BrowserWindow.fromWebContents(event.sender) || null;
  const tempDir = path.resolve(app.getPath('temp'));
  const safeName = `csz-print-${crypto.randomUUID()}.html`;
  const tempFilePath = path.resolve(tempDir, safeName);

  if (!tempFilePath.startsWith(tempDir + path.sep)) {
    return { ok: false, error: 'تعذّر إنشاء ملف المستند المؤقت بأمان.' };
  }

  let hiddenWin = null;

  const cleanup = () => {
    if (hiddenWin && !hiddenWin.isDestroyed()) {
      hiddenWin.close();
    }
    hiddenWin = null;

    try {
      if (fs.existsSync(tempFilePath)) {
        fs.unlinkSync(tempFilePath);
      }
    } catch {
      // Ignore cleanup errors for transient temp files
    }
  };

  try {
    await fs.promises.writeFile(tempFilePath, payload.html, 'utf8');

    hiddenWin = new BrowserWindow({
      show: false,
      width: 794,
      height: 1123,
      parent: parentWindow || undefined,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        javascript: false,
      },
    });

    hiddenWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    hiddenWin.webContents.on('will-navigate', (navEvent) => {
      navEvent.preventDefault();
    });

    const docTitle = typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim().slice(0, 120)
      : 'مستند للطباعة';
    hiddenWin.setTitle(docTitle);

    await hiddenWin.loadFile(tempFilePath);

    // Give webfonts a brief moment to settle when online
    await new Promise((resolve) => setTimeout(resolve, 250));

    const result = await task(hiddenWin, parentWindow);
    cleanup();
    return result;
  } catch (err) {
    cleanup();
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء تجهيز المستند.',
    };
  }
}

function registerHandlers() {
  ipcMain.handle('retry-connect', async (event) => {
    if (!isRetrySenderAllowed(event) || !serverConfig || !mainWindow || mainWindow.isDestroyed()) {
      return { ok: false };
    }
    try {
      await mainWindow.loadURL(serverConfig.serverUrl);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('print-html', (event, payload) => {
    if (!isTrustedAppSender(event)) {
      return { ok: false, error: 'مصدر الطلب غير مصرح له بالطباعة.' };
    }
    return withHiddenDocumentWindow(event, payload, (hiddenWin) =>
      new Promise((resolve) => {
        if (!hiddenWin || hiddenWin.isDestroyed()) {
          resolve({ ok: false, error: 'تم إغلاق نافذة الطباعة قبل بدء الطباعة.' });
          return;
        }

        hiddenWin.webContents.print(
          {
            silent: false,
            printBackground: true,
            pageSize: 'A4',
            margins: { marginType: 'none' },
          },
          (success, failureReason) => {
            if (success) {
              resolve({ ok: true });
            } else if (failureReason === 'cancelled') {
              resolve({ ok: true, cancelled: true });
            } else {
              resolve({
                ok: false,
                error: failureReason ? `تعذّرت الطباعة: ${failureReason}` : 'تعذّرت عملية الطباعة.',
              });
            }
          }
        );
      })
    );
  });

  ipcMain.handle('save-pdf', async (event, payload) => {
    if (!isTrustedAppSender(event)) {
      return { ok: false, error: 'مصدر الطلب غير مصرح له بحفظ PDF.' };
    }

    const parentWindow = BrowserWindow.fromWebContents(event.sender) || null;
    const defaultFileName = sanitizePdfFileName(payload?.fileName || payload?.title);

    const saveDialogOptions = {
      title: 'حفظ المستند كملف PDF',
      defaultPath: path.join(app.getPath('documents'), defaultFileName),
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    };

    const saveDialogResult = parentWindow
      ? await dialog.showSaveDialog(parentWindow, saveDialogOptions)
      : await dialog.showSaveDialog(saveDialogOptions);

    if (saveDialogResult.canceled || !saveDialogResult.filePath) {
      return { ok: true, cancelled: true };
    }

    const targetPath = saveDialogResult.filePath;

    return withHiddenDocumentWindow(event, payload, async (hiddenWin) => {
      const pdfBuffer = await hiddenWin.webContents.printToPDF({
        pageSize: 'A4',
        printBackground: true,
        preferCSSPageSize: true,
      });

      await fs.promises.writeFile(targetPath, pdfBuffer);
      shell.showItemInFolder(targetPath);
      return { ok: true, filePath: targetPath };
    });
  });
}

app.whenReady().then(() => {
  try {
    serverConfig = loadServerConfig();
  } catch (err) {
    dialog.showErrorBox(
      'خطأ في إعدادات الخادم',
      err instanceof Error ? err.message : 'تعذّر قراءة رابط الخادم الآمن.'
    );
    app.quit();
    return;
  }

  // Deny unnecessary browser hardware/location permissions by default
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const parsed = parseSafeUrl(webContents?.getURL?.() || '');
    const isAppOrigin = Boolean(parsed && serverConfig && parsed.origin === serverConfig.serverOrigin);
    if (isAppOrigin && permission === 'clipboard-sanitized-write') {
      callback(true);
      return;
    }
    callback(false);
  });

  registerHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
