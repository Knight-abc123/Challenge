const { app, BrowserWindow, Menu, shell, nativeTheme, session } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');

const TARGET_URL = process.env.CHALLENGE_URL || 'https://Challenge.FaresFares.org';
const ALLOWED_ORIGIN = new URL(TARGET_URL).origin;

let mainWindow = null;
let pendingDeepLink = findDeepLink(process.argv);

function findDeepLink(argv) {
  return (argv || []).find(arg => typeof arg === 'string' && arg.startsWith('challengesapp://')) || null;
}

function registerProtocols() {
  if (process.defaultApp) {
    if (process.argv.length >= 2) {
      app.setAsDefaultProtocolClient('challengesapp', process.execPath, [path.resolve(process.argv[1])]);
    }
  } else {
    app.setAsDefaultProtocolClient('challengesapp');
  }

  // Register .desktop entry when running as an un-integrated Linux AppImage
  if (process.platform === 'linux' && process.env.APPIMAGE) {
    try {
      const xdgData = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
      const appsDir = path.join(xdgData, 'applications');
      fs.mkdirSync(appsDir, { recursive: true });
      const desktopPath = path.join(appsDir, 'challenge-desktop.desktop');
      const desktopEntry = [
        '[Desktop Entry]',
        'Name=Challenge',
        'Comment=Real-time interactive MCQ challenges and written quizzes',
        `Exec="${process.env.APPIMAGE}" %U`,
        'Terminal=false',
        'Type=Application',
        'Categories=Education;',
        'MimeType=x-scheme-handler/challengesapp;'
      ].join('\n') + '\n';
      fs.writeFileSync(desktopPath, desktopEntry, 'utf8');
      execFile('xdg-mime', ['default', 'challenge-desktop.desktop', 'x-scheme-handler/challengesapp'], () => {});
    } catch {}
  }
}

function isOAuthStart(urlStr) {
  try {
    const u = new URL(urlStr);
    return u.origin === ALLOWED_ORIGIN &&
      u.pathname.startsWith('/api/auth/oauth/') &&
      !u.pathname.endsWith('/callback');
  } catch {
    return false;
  }
}

function isInternalUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    return u.origin === ALLOWED_ORIGIN && !isOAuthStart(urlStr);
  } catch {
    return false;
  }
}

function openExternalHandled(urlStr) {
  try {
    const u = new URL(urlStr);
    if (isOAuthStart(urlStr)) {
      u.searchParams.set('app', '1');
      shell.openExternal(u.toString());
      return;
    }
    if (['http:', 'https:', 'mailto:'].includes(u.protocol)) {
      shell.openExternal(urlStr);
    }
  } catch {}
}

async function handleDeepLink(rawUrl) {
  if (!rawUrl || !rawUrl.startsWith('challengesapp://')) return;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname !== 'auth') return;

    const token = parsed.searchParams.get('token') || '';
    const role = parsed.searchParams.get('role') || 'teacher';
    const name = parsed.searchParams.get('name') || '';
    const dest = parsed.searchParams.get('dest') || (role === 'student' ? '/student' : '/challenges');
    if (!token) return;

    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();

    const cur = mainWindow.webContents.getURL() || '';
    if (!cur.startsWith(ALLOWED_ORIGIN)) {
      await mainWindow.loadURL(TARGET_URL);
    }

    const safeDest = dest.startsWith('/') ? dest : (role === 'student' ? '/student' : '/challenges');
    await mainWindow.webContents.executeJavaScript(`
      (function() {
        localStorage.setItem('authToken', ${JSON.stringify(token)});
        localStorage.setItem('hasLoggedInBefore', 'true');
        localStorage.setItem('lastRole', ${JSON.stringify(role)});
        if (${JSON.stringify(role)} === 'student') {
          localStorage.setItem('studentAuthMode', 'account');
          if (${JSON.stringify(name)}) localStorage.setItem('studentName', ${JSON.stringify(name)});
        }
        window.location.replace(${JSON.stringify(ALLOWED_ORIGIN + safeDest)});
      })();
    `);
  } catch {}
}

function loadOfflinePage(win, errDesc) {
  const dark = nativeTheme.shouldUseDarkColors;
  const bg = dark ? '#09090b' : '#f4f4f6';
  const card = dark ? '#121215' : '#ffffff';
  const text = dark ? '#fafafa' : '#09090b';
  const muted = dark ? '#a1a1aa' : '#52525b';
  const border = dark ? '#27272a' : '#e4e4e7';
  const btnBg = dark ? '#ffffff' : '#09090b';
  const btnTxt = dark ? '#09090b' : '#ffffff';

  const html = `<!doctype html><html><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:${bg};color:${text};padding:24px;">
    <div style="max-width:420px;width:100%;background:${card};border:1px solid ${border};border-radius:20px;padding:28px;text-align:center;">
      <h2 style="margin:0 0 8px;">Unable to Connect</h2>
      <p style="margin:0 0 18px;font-size:14px;color:${muted};">Could not reach Challenge (${String(errDesc || 'offline')}).</p>
      <button onclick="location.replace('${TARGET_URL}')" style="border:none;background:${btnBg};color:${btnTxt};padding:10px 22px;border-radius:999px;font-weight:700;cursor:pointer;">Retry</button>
    </div>
  </body></html>`;
  win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
}

function createWindow() {
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 380,
    minHeight: 540,
    title: 'Challenge',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#09090b' : '#f4f4f6',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isInternalUrl(url)) {
      mainWindow.loadURL(url);
    } else {
      openExternalHandled(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('data:')) return;
    if (!isInternalUrl(url)) {
      event.preventDefault();
      openExternalHandled(url);
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDesc, validatedUrl, isMainFrame) => {
    if (isMainFrame && errorCode !== -3 && !String(validatedUrl).startsWith('data:')) {
      loadOfflinePage(mainWindow, errorDesc);
    }
  });

  mainWindow.webContents.once('did-finish-load', () => {
    if (pendingDeepLink) {
      const link = pendingDeepLink;
      pendingDeepLink = null;
      handleDeepLink(link);
    }
  });

  mainWindow.loadURL(TARGET_URL);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    const link = findDeepLink(argv);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    if (link) handleDeepLink(link);
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    if (app.isReady()) handleDeepLink(url);
    else pendingDeepLink = url;
  });

  app.whenReady().then(() => {
    registerProtocols();
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === 'notifications' || permission === 'clipboard-read');
    });
    createWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}
