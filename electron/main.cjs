const { app, BrowserWindow, Menu, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const MAX_PRINT_HTML_BYTES = 10 * 1024 * 1024; // 10 MB safeguard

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
    },
  });

  // شريط القوائم (File/Edit/View) مش محتاجينه في تطبيق إداري داخلي
  Menu.setApplicationMenu(null);

  // تحميل نسخة الـ build النهائية (اللي بيطلعها "npm run build")
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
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

function registerPrintHandlers() {
  ipcMain.handle('print-html', (event, payload) =>
    withHiddenDocumentWindow(event, payload, (hiddenWin) =>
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
    )
  );

  ipcMain.handle('save-pdf', async (event, payload) => {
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
  registerPrintHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
