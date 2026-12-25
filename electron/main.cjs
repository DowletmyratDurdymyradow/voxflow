const { app, BrowserWindow, Tray, Menu, ipcMain, clipboard, nativeImage, session } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const path = require('path');

const DEFAULT_PORT = Number(process.env.PORT || 3000);
const TARGET_URL = process.env.VOXFLOW_URL || `http://127.0.0.1:${DEFAULT_PORT}/?desktop=1`;

let mainWindow = null;
let tray = null;
let hookProcess = null;
let serverProcess = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function loadEnvOverrides() {
  const candidates = [
    process.env.VOXFLOW_ENV_PATH,
    path.join(app.getPath('userData'), '.env'),
    process.env.PORTABLE_EXECUTABLE_DIR ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, '.env') : null,
    path.join(path.dirname(process.execPath), '.env'),
    process.resourcesPath ? path.join(process.resourcesPath, '.env') : null,
    path.resolve(__dirname, '..', '.env'),
  ].filter(Boolean);

  const parsed = {};
  for (const envFile of candidates) {
    try {
      if (!fs.existsSync(envFile)) continue;
      const lines = fs.readFileSync(envFile, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (key && !(key in parsed) && val && val !== 'MY_GEMINI_API_KEY') {
          parsed[key] = val;
        }
      }
    } catch {
      // ignore unreadable .env
    }
  }
  return parsed;
}

function checkServerHealth(port) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/api/health`, { timeout: 900 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function ensureLocalServerRunning() {
  if (process.env.VOXFLOW_URL) return;
  if (await checkServerHealth(DEFAULT_PORT)) return;

  const resourceServer = process.resourcesPath
    ? path.join(process.resourcesPath, 'backend', 'server.cjs')
    : null;
  const localServer = path.join(__dirname, 'backend', 'server.cjs');
  const serverScript = [resourceServer, localServer].find((p) => p && fs.existsSync(p));
  if (!serverScript) return;

  const resourceDist = process.resourcesPath
    ? path.join(process.resourcesPath, 'app-dist')
    : null;
  const localDist = path.join(__dirname, 'app-dist');
  const rootDist = path.resolve(__dirname, '..', 'dist');
  const distDir = [resourceDist, localDist, rootDist].find((p) => p && fs.existsSync(p));

  const envFromFiles = loadEnvOverrides();
  serverProcess = spawn(process.execPath, [serverScript], {
    env: {
      ...process.env,
      ...envFromFiles,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      NODE_USE_ENV_PROXY: '1',
      PORT: String(DEFAULT_PORT),
      ...(distDir ? { VOXFLOW_DIST_DIR: distDir } : {}),
    },
    windowsHide: true,
    stdio: 'ignore',
  });

  for (let i = 0; i < 40; i++) {
    if (await checkServerHealth(DEFAULT_PORT)) return;
    await new Promise((r) => setTimeout(r, 150));
  }
}

function getAppIcon() {
  const iconPath = path.join(__dirname, 'icon.png');
  if (fs.existsSync(iconPath)) {
    return nativeImage.createFromPath(iconPath);
  }
  return nativeImage.createEmpty();
}

function createWindow() {
  const appIcon = getAppIcon();
  mainWindow = new BrowserWindow({
    width: 1140,
    height: 780,
    minWidth: 420,
    minHeight: 560,
    title: 'VoxFlow',
    icon: appIcon.isEmpty() ? undefined : appIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadURL(TARGET_URL);

  mainWindow.webContents.on('did-fail-load', () => {
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL(TARGET_URL);
      }
    }, 600);
  });

  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function startWindowsGlobalCtrlWinHook() {
  if (process.platform !== 'win32') return;

  const psScript = `
Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class VoxWinHook {
    private const int WH_KEYBOARD_LL = 13;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYUP = 0x0105;
    private const int VK_LWIN = 0x5B;
    private const int VK_RWIN = 0x5C;
    private const int VK_CONTROL = 0x11;
    private const int VK_LCONTROL = 0xA2;
    private const int VK_RCONTROL = 0xA3;

    private static LowLevelKeyboardProc _proc = HookCallback;
    private static IntPtr _hookID = IntPtr.Zero;
    private static bool _chordActive = false;
    private static bool _suppressWinUp = false;

    public static void Start() {
        using (Process curProcess = Process.GetCurrentProcess())
        using (ProcessModule curModule = curProcess.MainModule) {
            _hookID = SetWindowsHookEx(WH_KEYBOARD_LL, _proc, GetModuleHandle(curModule.ModuleName), 0);
        }
        Application.Run();
    }

    private delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

    private static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode >= 0) {
            int vkCode = Marshal.ReadInt32(lParam);
            bool isDown = (wParam == (IntPtr)WM_KEYDOWN || wParam == (IntPtr)WM_SYSKEYDOWN);
            bool isUp = (wParam == (IntPtr)WM_KEYUP || wParam == (IntPtr)WM_SYSKEYUP);
            bool ctrlDown = (GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0;
            bool winDown = ((GetAsyncKeyState(VK_LWIN) & 0x8000) != 0) || ((GetAsyncKeyState(VK_RWIN) & 0x8000) != 0);
            bool winKey = (vkCode == VK_LWIN || vkCode == VK_RWIN);
            bool ctrlKey = (vkCode == VK_LCONTROL || vkCode == VK_RCONTROL || vkCode == VK_CONTROL);

            if (isDown && ((winKey && ctrlDown) || (ctrlKey && winDown))) {
                if (!_chordActive) {
                    _chordActive = true;
                    Console.Out.WriteLine("TOGGLE");
                    Console.Out.Flush();
                }
                if (winKey) {
                    _suppressWinUp = true;
                    return (IntPtr)1;
                }
            }
            if (isDown && _chordActive && winKey) {
                _suppressWinUp = true;
                return (IntPtr)1;
            }
            if (isUp && _chordActive && (winKey || ctrlKey)) {
                _chordActive = false;
                Console.Out.WriteLine("RELEASE");
                Console.Out.Flush();
            }
            if (isUp && winKey && _suppressWinUp) {
                _suppressWinUp = false;
                return (IntPtr)1;
            }
        }
        return CallNextHookEx(_hookID, nCode, wParam, lParam);
    }

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string lpModuleName);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);
}
"@ -ReferencedAssemblies System.Windows.Forms
[VoxWinHook]::Start()
`;

  hookProcess = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', psScript], {
    windowsHide: true,
  });

  hookProcess.stdout.on('data', (chunk) => {
    const lines = chunk.toString('utf8').split(/\r?\n/);
    for (const line of lines) {
      const cmd = line.trim();
      if (cmd === 'TOGGLE' || cmd === 'RELEASE') {
        mainWindow?.webContents.send('voxflow-global-hotkey', cmd);
      }
    }
  });
}

function pasteIntoActiveWindowsApp(text) {
  clipboard.writeText(text);
  if (process.platform !== 'win32') return;
  spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-STA',
      '-Command',
      'Add-Type -AssemblyName System.Windows.Forms; Start-Sleep -Milliseconds 60; [System.Windows.Forms.SendKeys]::SendWait("^v")',
    ],
    { windowsHide: true },
  );
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return permission === 'media' || permission === 'microphone' || permission === 'clipboard-read';
  });
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media' || permission === 'microphone' || permission === 'clipboard-sanitized-write');
  });

  await ensureLocalServerRunning();
  createWindow();
  startWindowsGlobalCtrlWinHook();

  const icon = getAppIcon();
  const trayIcon = icon.isEmpty() ? icon : icon.resize({ width: 16, height: 16 });
  tray = new Tray(trayIcon);
  tray.setToolTip('VoxFlow — Ctrl + Win');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: 'Открыть VoxFlow',
        click: () => {
          mainWindow?.show();
          mainWindow?.focus();
        },
      },
      {
        label: 'Запустить / остановить (Ctrl + Win)',
        click: () => {
          mainWindow?.webContents.send('voxflow-global-hotkey', 'TOGGLE');
        },
      },
      { type: 'separator' },
      {
        label: 'Выход',
        click: () => {
          app.isQuitting = true;
          hookProcess?.kill();
          serverProcess?.kill();
          app.quit();
        },
      },
    ]),
  );

  tray.on('double-click', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
});

ipcMain.on('voxflow-paste-text', (_event, text) => {
  if (typeof text === 'string' && text.trim()) {
    pasteIntoActiveWindowsApp(text);
  }
});

app.on('before-quit', () => {
  app.isQuitting = true;
  hookProcess?.kill();
  serverProcess?.kill();
});
