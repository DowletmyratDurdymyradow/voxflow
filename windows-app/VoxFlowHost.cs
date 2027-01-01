using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

namespace VoxFlowDesktop
{
    internal static class Program
    {
        private const string MutexName = @"Local\VoxFlow_NativeDesktopHost_Mutex";
        private const int DefaultServerPort = 3000;
        private const int DefaultBridgePort = 38421;
        private const string UninstallRegistrySubKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\VoxFlow";

        private static int _serverPort = DefaultServerPort;
        private static readonly string BackendInstance = Guid.NewGuid().ToString("N");
        private static int _bridgePort = DefaultBridgePort;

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
        private const int VK_SHIFT = 0x10;
        private const int VK_MENU = 0x12;
        private const int VK_V = 0x56;
        private const int VK_NONAME = 0xFC;
        private const uint INPUT_KEYBOARD = 1;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const int SW_RESTORE = 9;
        private const int SWP_NOSIZE = 0x0001;
        private const int SWP_NOMOVE = 0x0002;
        private const int SWP_NOACTIVATE = 0x0010;
        private const int SWP_SHOWWINDOW = 0x0040;
        private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);

        private sealed class SseClient
        {
            public readonly HttpListenerResponse Response;
            public readonly object SyncRoot = new object();
            public readonly Queue<string> Queue = new Queue<string>();
            public readonly AutoResetEvent Signal = new AutoResetEvent(false);
            public volatile bool Closed = false;

            public SseClient(HttpListenerResponse response)
            {
                Response = response;
            }
        }

        private delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);
        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        private static readonly LowLevelKeyboardProc _hookProc = HookCallback;
        private static IntPtr _hookId = IntPtr.Zero;
        private static bool _chordActive = false;
        private static bool _suppressWinUp = false;

        private static readonly ConcurrentQueue<string> _events = new ConcurrentQueue<string>();
        private static readonly object _sseLock = new object();
        private static readonly List<SseClient> _sseClients = new List<SseClient>();
        private static readonly JavaScriptSerializer _json = new JavaScriptSerializer();

        private static Form _uiDispatcher;
        private static StatusHudForm _statusHud;
        private static System.Windows.Forms.Timer _hudAutoHideTimer;
        private static NotifyIcon _trayIcon;
        private static HttpListener _listener;
        private static Process _serverProcess;
        private static volatile bool _shuttingDown = false;
        private static DateTime _lastWindowLaunch = DateTime.MinValue;
        private static DateTime _lastClientActivityUtc = DateTime.UtcNow;

        [STAThread]
        private static void Main(string[] args)
        {
            if (args.Length == 3 && args[0] == "--finish-uninstall")
            {
                int parentId;
                if (int.TryParse(args[1], out parentId)) FinishUninstall(parentId, args[2]);
                return;
            }

            if (HasArg(args, "--uninstall"))
            {
                bool silent = HasArg(args, "--silent");
                RunUninstall(silent);
                return;
            }

            bool createdNew;
            using (var singleInstanceMutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    SignalExistingOpen();
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);

                try
                {
                    _serverPort = ResolveServerPort();
                    if (!EnsureBackendRunning())
                    {
                        Cleanup();
                        return;
                    }
                    StartHttpBridge();
                }
                catch
                {
                    Cleanup();
                    MessageBox.Show("Не удалось запустить локальные компоненты VoxFlow.", "VoxFlow",
                        MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }

                _uiDispatcher = new Form();
                _uiDispatcher.ShowInTaskbar = false;
                _uiDispatcher.WindowState = FormWindowState.Minimized;
                _uiDispatcher.FormBorderStyle = FormBorderStyle.None;
                _uiDispatcher.Opacity = 0;
                IntPtr handle = _uiDispatcher.Handle;

                Application.ApplicationExit += delegate { Cleanup(); };
                try
                {
                    InstallKeyboardHook();
                    SetupTrayIcon();
                    if (_hookId == IntPtr.Zero)
                    {
                        MessageBox.Show("Глобальная клавиша недоступна. Запись можно запустить в окне VoxFlow.",
                            "VoxFlow", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    }
                    OpenOrFocusVoxFlowWindow();
                    Application.Run();
                }
                finally { Cleanup(); }
            }
        }

        private static bool HasArg(string[] args, string flag)
        {
            if (args == null) return false;
            foreach (string arg in args)
            {
                if (string.Equals(arg, flag, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
            return false;
        }

        private static string GetBridgePortFilePath()
        {
            return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "bridge-port.txt");
        }

        private static int ReadActiveBridgePort()
        {
            try
            {
                string portFile = GetBridgePortFilePath();
                if (File.Exists(portFile))
                {
                    int parsed;
                    if (int.TryParse(File.ReadAllText(portFile, Encoding.UTF8).Trim(), out parsed) && parsed > 0)
                    {
                        return parsed;
                    }
                }
            }
            catch { }
            return DefaultBridgePort;
        }

        private static void SignalExistingOpen()
        {
            VoxFlowCommon.TrySignalBridgePort(ReadActiveBridgePort(), "/open", 1500);
        }

        private static bool IsVoxFlowBackendHealthy(int port)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(string.Format("http://127.0.0.1:{0}/api/health", port));
                req.Timeout = 800;
                req.Proxy = null;
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    if (resp.StatusCode != HttpStatusCode.OK) return false;
                    using (var reader = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    {
                        string body = reader.ReadToEnd();
                        var status = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(body);
                        object id;
                        return status != null && status.TryGetValue("instance", out id) &&
                            string.Equals(id as string, BackendInstance, StringComparison.Ordinal);
                    }
                }
            }
            catch
            {
                return false;
            }
        }

        private static bool IsTcpPortFree(int port)
        {
            TcpListener probe = null;
            try
            {
                probe = new TcpListener(IPAddress.Loopback, port);
                probe.Start();
                return true;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (probe != null)
                {
                    try { probe.Stop(); } catch { }
                }
            }
        }

        private static int FindFreeEphemeralPort()
        {
            var probe = new TcpListener(IPAddress.Loopback, 0);
            probe.Start();
            int port = ((IPEndPoint)probe.LocalEndpoint).Port;
            probe.Stop();
            return port;
        }

        private static int ResolveServerPort()
        {
            for (int port = DefaultServerPort; port <= DefaultServerPort + 15; port++)
            {
                if (IsTcpPortFree(port)) return port;
            }
            return FindFreeEphemeralPort();
        }

        private static bool EnsureBackendRunning()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string nodeExe = Path.Combine(baseDir, @"runtime\node.exe");
            if (!File.Exists(nodeExe))
            {
                nodeExe = @"C:\Program Files\nodejs\node.exe";
            }
            string serverScript = Path.Combine(baseDir, @"backend\server.cjs");
            string distDir = Path.Combine(baseDir, "app-dist");

            if (!File.Exists(nodeExe) || !File.Exists(serverScript))
            {
                MessageBox.Show(
                    "Не найден локальный сервер VoxFlow (" + serverScript + "). Переустановите приложение.",
                    "VoxFlow",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return false;
            }

            var psi = new ProcessStartInfo();
            psi.FileName = nodeExe;
            psi.Arguments = "\"" + serverScript + "\"";
            psi.WorkingDirectory = baseDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WindowStyle = ProcessWindowStyle.Hidden;

            psi.EnvironmentVariables["NODE_ENV"] = "production";
            psi.EnvironmentVariables["NODE_USE_ENV_PROXY"] = "1";
            psi.EnvironmentVariables["HOST"] = "127.0.0.1";
            psi.EnvironmentVariables["PORT"] = _serverPort.ToString();
            if (Directory.Exists(distDir))
            {
                psi.EnvironmentVariables["VOXFLOW_DIST_DIR"] = distDir;
            }

            psi.EnvironmentVariables["VOXFLOW_INSTANCE"] = BackendInstance;
            _serverProcess = Process.Start(psi);

            for (int i = 0; i < 45; i++)
            {
                if (_serverProcess == null || _serverProcess.HasExited) break;
                if (IsVoxFlowBackendHealthy(_serverPort)) return true;
                Thread.Sleep(150);
            }

            MessageBox.Show("Локальный сервер VoxFlow не ответил. Перезапустите приложение или переустановите его.",
                "VoxFlow", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return false;
        }

        private static string FindEdgeOrChrome()
        {
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

            string[] candidates = new string[]
            {
                Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(local, @"Google\Chrome\Application\chrome.exe")
            };

            foreach (string path in candidates)
            {
                if (!string.IsNullOrEmpty(path) && File.Exists(path))
                {
                    return path;
                }
            }
            return null;
        }

        private static bool IsVoxFlowBrowserWindow(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero) return false;
            int len = GetWindowTextLength(hWnd);
            if (len <= 0) return false;
            var sb = new StringBuilder(len + 1);
            GetWindowText(hWnd, sb, sb.Capacity);
            string title = sb.ToString();
            if (!title.StartsWith("VoxFlow", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            try
            {
                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                if (pid != 0)
                {
                    using (var proc = Process.GetProcessById((int)pid))
                    {
                        string pname = proc.ProcessName ?? string.Empty;
                        return pname.Equals("msedge", StringComparison.OrdinalIgnoreCase) ||
                               pname.Equals("chrome", StringComparison.OrdinalIgnoreCase);
                    }
                }
            }
            catch { }
            return title.StartsWith("VoxFlow —", StringComparison.OrdinalIgnoreCase);
        }

        private static IntPtr FindExistingVoxFlowWindow()
        {
            IntPtr found = IntPtr.Zero;
            EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
            {
                if (!IsWindowVisible(hWnd)) return true;
                if (IsVoxFlowBrowserWindow(hWnd))
                {
                    found = hWnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        private static string GetEdgeProfileDir()
        {
            string profileDir = Environment.GetEnvironmentVariable("VOXFLOW_PROFILE_DIR");
            if (!string.IsNullOrWhiteSpace(profileDir))
            {
                profileDir = Path.GetFullPath(profileDir);
                Directory.CreateDirectory(profileDir);
                return profileDir;
            }
            profileDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                @"VoxFlow\EdgeProfile"
            );
            Directory.CreateDirectory(profileDir);
            return profileDir;
        }

        private static string BuildAppUrl(bool unlockMic)
        {
            var sb = new StringBuilder();
            sb.AppendFormat("http://127.0.0.1:{0}/?desktop=1", _serverPort);
            if (unlockMic)
            {
                sb.Append("&unlock_mic=1");
            }
            if (_bridgePort != DefaultBridgePort)
            {
                sb.AppendFormat("&bridge={0}", _bridgePort);
            }
            return sb.ToString();
        }

        private static void LaunchBrowserWithProfile(string argsWithProfilePlaceholder, string fallbackUrl)
        {
            string browserExe = FindEdgeOrChrome();
            if (browserExe != null)
            {
                string profileDir = GetEdgeProfileDir();
                var psi = new ProcessStartInfo();
                psi.FileName = browserExe;
                psi.Arguments = string.Format(argsWithProfilePlaceholder, profileDir);
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            else if (!string.IsNullOrEmpty(fallbackUrl))
            {
                Process.Start(new ProcessStartInfo(fallbackUrl) { UseShellExecute = true });
            }
        }

        private static void OpenOrFocusVoxFlowWindow()
        {
            IntPtr existing = FindExistingVoxFlowWindow();
            if (existing != IntPtr.Zero)
            {
                if (IsIconic(existing)) ShowWindow(existing, SW_RESTORE);
                SetForegroundWindow(existing);
                return;
            }

            if ((DateTime.UtcNow - _lastWindowLaunch).TotalSeconds < 2)
            {
                return;
            }
            _lastWindowLaunch = DateTime.UtcNow;

            string targetUrl = BuildAppUrl(false);
            string args = string.Format("--app=\"{0}\" --window-size=1140,780 --user-data-dir=\"{{0}}\"", targetUrl);
            LaunchBrowserWithProfile(args, targetUrl);
        }

        private static void OpenMicUnlockWindow()
        {
            string targetUrl = BuildAppUrl(true);
            string args = string.Format("--new-window \"{0}\" --user-data-dir=\"{{0}}\"", targetUrl);
            LaunchBrowserWithProfile(args, targetUrl);
        }

        private static void OpenNewBrowserTab()
        {
            LaunchBrowserWithProfile("--new-window --user-data-dir=\"{0}\"", null);
        }

        private static void OpenWindowsMicSettings()
        {
            try
            {
                Process.Start(new ProcessStartInfo("ms-settings:privacy-microphone") { UseShellExecute = true });
            }
            catch { }
        }

        private static void EnqueueBridgeEvent(string ev)
        {
            string payload = _json.Serialize(new
            {
                action = ev,
                target = ev == "toggle" ? GetForegroundWindow().ToInt64().ToString() : null
            });
            bool deliveredToSse = false;
            int activeClients = 0;

            lock (_sseLock)
            {
                for (int i = _sseClients.Count - 1; i >= 0; i--)
                {
                    var c = _sseClients[i];
                    if (c.Closed)
                    {
                        _sseClients.RemoveAt(i);
                        continue;
                    }
                    activeClients++;
                    lock (c.SyncRoot)
                    {
                        if (c.Queue.Count >= 8) c.Queue.Dequeue();
                        c.Queue.Enqueue(payload);
                    }
                    try
                    {
                        c.Signal.Set();
                        deliveredToSse = true;
                    }
                    catch
                    {
                        c.Closed = true;
                    }
                }
            }

            if (!deliveredToSse)
            {
                while (_events.Count >= 8)
                {
                    string discarded;
                    if (!_events.TryDequeue(out discarded)) break;
                }
                _events.Enqueue(payload);
            }

            // If user closed the app window completely and presses Ctrl + Win, relaunch VoxFlow so the hotkey works
            if (ev == "toggle" && activeClients == 0 && (DateTime.UtcNow - _lastClientActivityUtc).TotalSeconds > 3.5)
            {
                if (_uiDispatcher != null && _uiDispatcher.IsHandleCreated)
                {
                    _uiDispatcher.BeginInvoke((MethodInvoker)delegate
                    {
                        if (FindExistingVoxFlowWindow() == IntPtr.Zero)
                        {
                            OpenOrFocusVoxFlowWindow();
                            UpdateFloatingStatus("opening", "Открываю VoxFlow...", 2500);
                        }
                    });
                }
            }
        }

        private static string GetForegroundWindowTitle()
        {
            IntPtr fg = GetForegroundWindow();
            if (fg == IntPtr.Zero) return string.Empty;
            int len = GetWindowTextLength(fg);
            if (len <= 0) return string.Empty;
            var sb = new StringBuilder(len + 1);
            GetWindowText(fg, sb, sb.Capacity);
            return sb.ToString();
        }

        private static void WaitModifiersReleased(int maxWaitMs)
        {
            int waited = 0;
            while (waited < maxWaitMs)
            {
                bool busy =
                    (GetAsyncKeyState(VK_LWIN) & 0x8000) != 0 ||
                    (GetAsyncKeyState(VK_RWIN) & 0x8000) != 0 ||
                    (GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0 ||
                    (GetAsyncKeyState(VK_LCONTROL) & 0x8000) != 0 ||
                    (GetAsyncKeyState(VK_RCONTROL) & 0x8000) != 0 ||
                    (GetAsyncKeyState(VK_SHIFT) & 0x8000) != 0 ||
                    (GetAsyncKeyState(VK_MENU) & 0x8000) != 0;
                if (!busy) break;
                Thread.Sleep(15);
                waited += 15;
            }
        }

        private static INPUT MakeKeyInput(ushort vk, bool keyUp)
        {
            var input = new INPUT();
            input.type = INPUT_KEYBOARD;
            input.U.ki.wVk = vk;
            input.U.ki.wScan = (ushort)MapVirtualKey(vk, 0);
            input.U.ki.dwFlags = keyUp ? KEYEVENTF_KEYUP : 0;
            input.U.ki.time = 0;
            input.U.ki.dwExtraInfo = IntPtr.Zero;
            return input;
        }

        private static void SendKeyTapNoHook(ushort vk)
        {
            INPUT[] inputs = new INPUT[2];
            inputs[0] = MakeKeyInput(vk, false);
            inputs[1] = MakeKeyInput(vk, true);
            SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        }

        private static bool PasteIntoActiveWindow(string pasteText, IntPtr target)
        {
            if (string.IsNullOrEmpty(pasteText)) return false;

            if (target == IntPtr.Zero || GetForegroundWindow() != target || IsVoxFlowBrowserWindow(target))
            {
                return false;
            }

            WaitModifiersReleased(320);
            if (GetForegroundWindow() != target) return false;

            bool copied = false;
            if (_uiDispatcher != null && _uiDispatcher.IsHandleCreated)
            {
                _uiDispatcher.Invoke((MethodInvoker)delegate
                {
                    try
                    {
                        Clipboard.SetDataObject(pasteText, true, 10, 40);
                        copied = true;
                    }
                    catch
                    {
                        try
                        {
                            Clipboard.SetText(pasteText);
                            copied = true;
                        }
                        catch { }
                    }
                });
            }
            if (!copied) return false;

            Thread.Sleep(65);
            if (GetForegroundWindow() != target) return false;

            INPUT[] inputs = new INPUT[4];
            inputs[0] = MakeKeyInput((ushort)VK_LCONTROL, false);
            inputs[1] = MakeKeyInput((ushort)VK_V, false);
            inputs[2] = MakeKeyInput((ushort)VK_V, true);
            inputs[3] = MakeKeyInput((ushort)VK_LCONTROL, true);
            uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));

            if (sent == (uint)inputs.Length && _uiDispatcher != null && _uiDispatcher.IsHandleCreated)
            {
                _uiDispatcher.BeginInvoke((MethodInvoker)delegate
                {
                    UpdateFloatingStatus("pasted", "Текст вставлен в активное окно", 1400);
                });
            }

            return sent == (uint)inputs.Length;
        }

        private static void UpdateFloatingStatus(string phase, string message, int autoHideMs)
        {
            if (_uiDispatcher == null || !_uiDispatcher.IsHandleCreated || _shuttingDown) return;

            Action apply = delegate
            {
                if (_hudAutoHideTimer != null)
                {
                    _hudAutoHideTimer.Stop();
                }

                if (_trayIcon != null)
                {
                    if (phase == "listening") _trayIcon.Text = "VoxFlow — Идёт запись (Ctrl + Win)";
                    else if (phase == "processing") _trayIcon.Text = "VoxFlow — Обработка речи...";
                    else _trayIcon.Text = "VoxFlow — Голос в текст (Ctrl + Win)";
                }

                if (string.IsNullOrEmpty(phase) || phase == "idle")
                {
                    if (_statusHud != null && _statusHud.Visible)
                    {
                        _statusHud.Hide();
                    }
                    return;
                }

                if (_statusHud == null || _statusHud.IsDisposed)
                {
                    _statusHud = new StatusHudForm();
                }

                _statusHud.SetStatus(phase, message);

                if (autoHideMs > 0)
                {
                    if (_hudAutoHideTimer == null)
                    {
                        _hudAutoHideTimer = new System.Windows.Forms.Timer();
                        _hudAutoHideTimer.Tick += delegate
                        {
                            _hudAutoHideTimer.Stop();
                            if (_statusHud != null && !_statusHud.IsDisposed)
                            {
                                _statusHud.Hide();
                            }
                        };
                    }
                    _hudAutoHideTimer.Interval = autoHideMs;
                    _hudAutoHideTimer.Start();
                }
            };

            if (_uiDispatcher.InvokeRequired)
            {
                _uiDispatcher.BeginInvoke((MethodInvoker)delegate { apply(); });
            }
            else
            {
                apply();
            }
        }

        private sealed class StatusHudForm : Form
        {
            private string _phase = "listening";
            private string _text = "Слушаю...";

            public StatusHudForm()
            {
                FormBorderStyle = FormBorderStyle.None;
                StartPosition = FormStartPosition.Manual;
                ShowInTaskbar = false;
                TopMost = true;
                DoubleBuffered = true;
                BackColor = Color.FromArgb(15, 23, 42);
                Size = new Size(390, 44);
                Opacity = 0.94;
                Reposition();
            }

            protected override bool ShowWithoutActivation
            {
                get { return true; }
            }

            protected override CreateParams CreateParams
            {
                get
                {
                    CreateParams cp = base.CreateParams;
                    cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
                    cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW
                    cp.ExStyle |= 0x00000008; // WS_EX_TOPMOST
                    return cp;
                }
            }

            private void Reposition()
            {
                Rectangle wa = Screen.PrimaryScreen.WorkingArea;
                Location = new Point(wa.Left + (wa.Width - Width) / 2, wa.Bottom - Height - 18);
                using (var path = new GraphicsPath())
                {
                    int r = Height;
                    path.AddArc(0, 0, r, r, 90, 180);
                    path.AddArc(Width - r, 0, r, r, 270, 180);
                    path.CloseFigure();
                    Region = new Region(path);
                }
            }

            public void SetStatus(string phase, string message)
            {
                _phase = string.IsNullOrEmpty(phase) ? "listening" : phase;
                string fallback =
                    _phase == "listening" ? "Слушаю... (Ctrl + Win — готово)" :
                    _phase == "processing" ? "Оформляю текст..." :
                    _phase == "pasted" ? "Текст вставлен" :
                    _phase == "error" ? "Проверьте окно VoxFlow" :
                    "VoxFlow";
                _text = string.IsNullOrEmpty(message) ? fallback : message.Trim();
                if (_text.Length > 46) _text = _text.Substring(0, 45) + "…";

                Reposition();
                if (!Visible)
                {
                    Show();
                    SetWindowPos(Handle, HWND_TOPMOST, Left, Top, Width, Height, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
                }
                Invalidate();
            }

            protected override void OnPaint(PaintEventArgs e)
            {
                base.OnPaint(e);
                e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;

                Color dotColor =
                    _phase == "listening" ? Color.FromArgb(239, 68, 68) :
                    _phase == "processing" ? Color.FromArgb(59, 130, 246) :
                    _phase == "pasted" ? Color.FromArgb(16, 185, 129) :
                    Color.FromArgb(245, 158, 11);

                using (var borderPen = new Pen(Color.FromArgb(51, 65, 85), 1.5f))
                using (var path = new GraphicsPath())
                {
                    int r = Height - 2;
                    path.AddArc(1, 1, r, r, 90, 180);
                    path.AddArc(Width - r - 1, 1, r, r, 270, 180);
                    path.CloseFigure();
                    e.Graphics.DrawPath(borderPen, path);
                }

                using (var dotBrush = new SolidBrush(dotColor))
                {
                    e.Graphics.FillEllipse(dotBrush, 18, 16, 12, 12);
                }

                using (var font = new Font("Segoe UI", 9.5f, FontStyle.Bold))
                using (var textBrush = new SolidBrush(Color.FromArgb(248, 250, 252)))
                {
                    var rect = new RectangleF(38, 0, Width - 52, Height);
                    var fmt = new StringFormat();
                    fmt.LineAlignment = StringAlignment.Center;
                    fmt.Trimming = StringTrimming.EllipsisCharacter;
                    fmt.FormatFlags = StringFormatFlags.NoWrap;
                    e.Graphics.DrawString(_text, font, textBrush, rect, fmt);
                }
            }
        }

        private static void StartHttpBridge()
        {
            int[] candidates = new int[]
            {
                DefaultBridgePort,
                FindFreeEphemeralPort(),
                FindFreeEphemeralPort()
            };

            Exception lastError = null;
            foreach (int candidate in candidates)
            {
                HttpListener listener = null;
                try
                {
                    listener = new HttpListener();
                    listener.Prefixes.Add(string.Format("http://127.0.0.1:{0}/", candidate));
                    listener.Start();
                    _listener = listener;
                    _bridgePort = candidate;
                    lastError = null;
                    break;
                }
                catch (Exception ex)
                {
                    lastError = ex;
                    if (listener != null)
                    {
                        try { listener.Close(); } catch { }
                    }
                }
            }

            if (_listener == null)
            {
                throw lastError ?? new InvalidOperationException("Не удалось запустить локальный мост VoxFlow.");
            }

            try
            {
                File.WriteAllText(GetBridgePortFilePath(), _bridgePort.ToString(), Encoding.UTF8);
            }
            catch { }

            var worker = new Thread(BridgeLoop);
            worker.IsBackground = true;
            worker.Start();
        }

        private static void BridgeLoop()
        {
            while (!_shuttingDown && _listener != null && _listener.IsListening)
            {
                HttpListenerContext ctx = null;
                try
                {
                    ctx = _listener.GetContext();
                }
                catch
                {
                    if (_shuttingDown) break;
                    continue;
                }

                ThreadPool.QueueUserWorkItem(delegate(object state)
                {
                    HandleClient((HttpListenerContext)state);
                }, ctx);
            }
        }

        private static void HandleSseStream(HttpListenerContext ctx)
        {
            var resp = ctx.Response;
            resp.StatusCode = 200;
            resp.ContentType = "text/event-stream; charset=utf-8";
            resp.Headers.Add("Cache-Control", "no-cache");
            resp.Headers.Add("X-Accel-Buffering", "no");

            var client = new SseClient(resp);
            lock (_sseLock)
            {
                _sseClients.Add(client);
            }

            try
            {
                byte[] hello = Encoding.UTF8.GetBytes(": connected\n\n");
                resp.OutputStream.Write(hello, 0, hello.Length);
                resp.OutputStream.Flush();

                string pending;
                while (_events.TryDequeue(out pending))
                {
                    byte[] initBytes = Encoding.UTF8.GetBytes("data: " + pending + "\n\n");
                    resp.OutputStream.Write(initBytes, 0, initBytes.Length);
                }
                resp.OutputStream.Flush();

                while (!_shuttingDown && !client.Closed && _listener != null && _listener.IsListening)
                {
                    _lastClientActivityUtc = DateTime.UtcNow;
                    client.Signal.WaitOne(15000);
                    if (_shuttingDown || client.Closed) break;

                    bool sentAny = false;
                    while (true)
                    {
                        string nextEv = null;
                        lock (client.SyncRoot)
                        {
                            if (client.Queue.Count > 0)
                            {
                                nextEv = client.Queue.Dequeue();
                            }
                        }
                        if (nextEv == null) break;

                        byte[] evBytes = Encoding.UTF8.GetBytes("data: " + nextEv + "\n\n");
                        resp.OutputStream.Write(evBytes, 0, evBytes.Length);
                        sentAny = true;
                    }

                    if (!sentAny)
                    {
                        byte[] ping = Encoding.UTF8.GetBytes(": ping\n\n");
                        resp.OutputStream.Write(ping, 0, ping.Length);
                    }
                    resp.OutputStream.Flush();
                }
            }
            catch
            {
                // Client disconnected
            }
            finally
            {
                client.Closed = true;
                lock (_sseLock)
                {
                    _sseClients.Remove(client);
                }
                try { client.Signal.Close(); } catch { }
                try { resp.Close(); } catch { }
            }
        }

        private static string ReadBodyUtf8(HttpListenerRequest req)
        {
            using (var reader = new StreamReader(req.InputStream, Encoding.UTF8))
            {
                return reader.ReadToEnd();
            }
        }

        private static void HandleClient(HttpListenerContext ctx)
        {
            try
            {
                var req = ctx.Request;
                var resp = ctx.Response;
                string path = req.Url.AbsolutePath;
                string origin = req.Headers["Origin"];
                string expectedOrigin = string.Format("http://127.0.0.1:{0}", _serverPort);
                bool nativeCommand = path == "/open" || path == "/quit";
                bool browserRequest = string.Equals(origin, expectedOrigin, StringComparison.Ordinal);
                bool nativeRequest = origin == null && req.Headers["X-VoxFlow-Native"] == "1" &&
                    req.HttpMethod == "POST";
                resp.Headers.Add("Cache-Control", "no-store");

                if (nativeCommand ? !nativeRequest : !browserRequest)
                {
                    resp.StatusCode = 403;
                    resp.Close();
                    return;
                }

                if (browserRequest)
                {
                    resp.Headers.Add("Access-Control-Allow-Origin", expectedOrigin);
                    resp.Headers.Add("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
                    resp.Headers.Add("Access-Control-Allow-Headers", "Content-Type");
                    resp.Headers.Add("Access-Control-Allow-Private-Network", "true");
                    resp.Headers.Add("Vary", "Origin");
                }

                if (req.HttpMethod == "OPTIONS")
                {
                    resp.StatusCode = 204;
                    resp.Close();
                    return;
                }

                bool readOnly = path == "/events" || path == "/events-stream";
                if (req.HttpMethod != (readOnly ? "GET" : "POST"))
                {
                    resp.StatusCode = 405;
                    resp.Close();
                    return;
                }

                if ((path == "/paste" || path == "/status") &&
                    (req.ContentType != "application/json" || req.ContentLength64 < 0 ||
                     req.ContentLength64 > 256 * 1024))
                {
                    resp.StatusCode = 400;
                    resp.Close();
                    return;
                }

                if (path == "/events-stream")
                {
                    HandleSseStream(ctx);
                    return;
                }

                string outJson = "{\"ok\":true}";

                if (path == "/events")
                {
                    _lastClientActivityUtc = DateTime.UtcNow;
                    string ev;
                    if (_events.TryDequeue(out ev))
                    {
                        outJson = ev;
                    }
                    else
                    {
                        outJson = "{\"action\":\"none\"}";
                    }
                }
                else if (path == "/open" || path == "/focus")
                {
                    if (_uiDispatcher != null && _uiDispatcher.IsHandleCreated)
                    {
                        _uiDispatcher.BeginInvoke((MethodInvoker)delegate { OpenOrFocusVoxFlowWindow(); });
                    }
                    outJson = "{\"opened\":true}";
                }
                else if (path == "/mic-settings")
                {
                    if (_uiDispatcher != null && _uiDispatcher.IsHandleCreated)
                    {
                        _uiDispatcher.BeginInvoke((MethodInvoker)delegate { OpenMicUnlockWindow(); });
                    }
                    outJson = "{\"openedMicWindow\":true}";
                }
                else if (path == "/new-tab")
                {
                    if (_uiDispatcher != null && _uiDispatcher.IsHandleCreated)
                    {
                        _uiDispatcher.BeginInvoke((MethodInvoker)delegate { OpenNewBrowserTab(); });
                    }
                    outJson = "{\"openedTab\":true}";
                }
                else if (path == "/win-mic-settings")
                {
                    if (_uiDispatcher != null && _uiDispatcher.IsHandleCreated)
                    {
                        _uiDispatcher.BeginInvoke((MethodInvoker)delegate { OpenWindowsMicSettings(); });
                    }
                    outJson = "{\"openedWinSettings\":true}";
                }
                else if (path == "/status" && req.HttpMethod == "POST")
                {
                    _lastClientActivityUtc = DateTime.UtcNow;
                    string body = ReadBodyUtf8(req);
                    var dict = _json.Deserialize<Dictionary<string, object>>(body);
                    string phase = "idle";
                    string msg = "";
                    object pObj;
                    object mObj;
                    if (dict != null && dict.TryGetValue("phase", out pObj) && pObj != null)
                    {
                        phase = pObj.ToString();
                    }
                    if (dict != null && dict.TryGetValue("message", out mObj) && mObj != null)
                    {
                        msg = mObj.ToString();
                    }
                    int hideMs = (phase == "error") ? 2600 : 0;
                    UpdateFloatingStatus(phase, msg, hideMs);
                    outJson = "{\"updated\":true}";
                }
                else if (path == "/paste" && req.HttpMethod == "POST")
                {
                    string body = ReadBodyUtf8(req);
                    var dict = _json.Deserialize<Dictionary<string, object>>(body);
                    object rawText;
                    long target;
                    object targetValue;
                    bool pasted = false;
                    if (dict != null && dict.TryGetValue("text", out rawText) && rawText is string &&
                        dict.TryGetValue("target", out targetValue) && long.TryParse(targetValue as string, out target))
                    {
                        string pasteText = rawText.ToString();
                        pasted = PasteIntoActiveWindow(pasteText, new IntPtr(target));
                    }
                    outJson = pasted ? "{\"pasted\":true}" : "{\"pasted\":false}";
                }
                else if (path == "/quit")
                {
                    outJson = "{\"quitting\":true}";
                    if (_uiDispatcher != null && _uiDispatcher.IsHandleCreated)
                    {
                        _uiDispatcher.BeginInvoke((MethodInvoker)delegate { Application.Exit(); });
                    }
                }

                else
                {
                    resp.StatusCode = 404;
                    resp.Close();
                    return;
                }

                byte[] bytes = Encoding.UTF8.GetBytes(outJson);
                resp.ContentType = "application/json; charset=utf-8";
                resp.ContentLength64 = bytes.Length;
                resp.OutputStream.Write(bytes, 0, bytes.Length);
                resp.Close();
            }
            catch
            {
                try { ctx.Response.Abort(); } catch { }
            }
        }

        private static void SetupTrayIcon()
        {
            Icon appIcon = SystemIcons.Application;
            try
            {
                string pngPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "icon.png");
                if (File.Exists(pngPath))
                {
                    using (var rawBmp = new Bitmap(pngPath))
                    using (var trayBmp = new Bitmap(rawBmp, new Size(32, 32)))
                    {
                        appIcon = Icon.FromHandle(trayBmp.GetHicon());
                    }
                }
            }
            catch
            {
                appIcon = SystemIcons.Application;
            }

            _trayIcon = new NotifyIcon();
            _trayIcon.Icon = appIcon;
            _trayIcon.Text = "VoxFlow — Голос в текст (Ctrl + Win)";
            _trayIcon.Visible = true;

            var menu = new ContextMenuStrip();
            menu.Items.Add("Открыть VoxFlow", null, delegate { OpenOrFocusVoxFlowWindow(); });
            menu.Items.Add("Запись / Пауза (Ctrl + Win)", null, delegate { EnqueueBridgeEvent("toggle"); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Разрешить микрофон в Edge...", null, delegate { OpenMicUnlockWindow(); });
            menu.Items.Add("Микрофон Windows...", null, delegate { OpenWindowsMicSettings(); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Выход", null, delegate { Application.Exit(); });

            _trayIcon.ContextMenuStrip = menu;
            _trayIcon.DoubleClick += delegate { OpenOrFocusVoxFlowWindow(); };
        }

        private static void InstallKeyboardHook()
        {
            using (Process curProcess = Process.GetCurrentProcess())
            using (ProcessModule curModule = curProcess.MainModule)
            {
                _hookId = SetWindowsHookEx(WH_KEYBOARD_LL, _hookProc, GetModuleHandle(curModule.ModuleName), 0);
            }
        }

        private static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0)
            {
                int flags = Marshal.ReadInt32(lParam, 8);
                if ((flags & 0x10) != 0) // LLKHF_INJECTED
                {
                    return CallNextHookEx(_hookId, nCode, wParam, lParam);
                }

                int vkCode = Marshal.ReadInt32(lParam);
                bool isDown = (wParam == (IntPtr)WM_KEYDOWN || wParam == (IntPtr)WM_SYSKEYDOWN);
                bool isUp = (wParam == (IntPtr)WM_KEYUP || wParam == (IntPtr)WM_SYSKEYUP);
                bool ctrlDown = (GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0;
                bool winDown = ((GetAsyncKeyState(VK_LWIN) & 0x8000) != 0) || ((GetAsyncKeyState(VK_RWIN) & 0x8000) != 0);
                bool winKey = (vkCode == VK_LWIN || vkCode == VK_RWIN);
                bool ctrlKey = (vkCode == VK_LCONTROL || vkCode == VK_RCONTROL || vkCode == VK_CONTROL);

                bool extraModifiers = (GetAsyncKeyState(VK_MENU) & 0x8000) != 0 ||
                    (GetAsyncKeyState(VK_SHIFT) & 0x8000) != 0;
                if (isDown && !extraModifiers && ((winKey && ctrlDown) || (ctrlKey && winDown)))
                {
                    if (!_chordActive)
                    {
                        _chordActive = true;
                        EnqueueBridgeEvent("toggle");
                        if (!winKey && winDown)
                        {
                            SendKeyTapNoHook((ushort)VK_NONAME);
                        }
                    }
                    if (winKey)
                    {
                        _suppressWinUp = true;
                        return (IntPtr)1;
                    }
                }
                if (isDown && _chordActive && winKey)
                {
                    _suppressWinUp = true;
                    return (IntPtr)1;
                }
                if (isUp && _chordActive && (winKey || ctrlKey))
                {
                    _chordActive = false;
                    EnqueueBridgeEvent("release");
                }
                if (isUp && winKey && _suppressWinUp)
                {
                    _suppressWinUp = false;
                    return (IntPtr)1;
                }
            }
            return CallNextHookEx(_hookId, nCode, wParam, lParam);
        }

        private static void Cleanup()
        {
            if (_shuttingDown) return;
            _shuttingDown = true;

            try
            {
                lock (_sseLock)
                {
                    for (int i = 0; i < _sseClients.Count; i++)
                    {
                        _sseClients[i].Closed = true;
                        try { _sseClients[i].Signal.Set(); } catch { }
                    }
                }
            }
            catch { }

            try
            {
                if (_statusHud != null && !_statusHud.IsDisposed)
                {
                    _statusHud.Close();
                    _statusHud.Dispose();
                    _statusHud = null;
                }
            }
            catch { }

            try
            {
                if (_hookId != IntPtr.Zero)
                {
                    UnhookWindowsHookEx(_hookId);
                    _hookId = IntPtr.Zero;
                }
            }
            catch { }

            try
            {
                if (_trayIcon != null)
                {
                    _trayIcon.Visible = false;
                    _trayIcon.Dispose();
                    _trayIcon = null;
                }
            }
            catch { }

            try
            {
                if (_listener != null)
                {
                    _listener.Stop();
                    _listener.Close();
                    _listener = null;
                }
            }
            catch { }

            try
            {
                if (_serverProcess != null && !_serverProcess.HasExited)
                {
                    _serverProcess.Kill();
                }
            }
            catch { }

            try
            {
                string portFile = VoxFlowCommon.GetBridgePortFilePath(AppDomain.CurrentDomain.BaseDirectory);
                if (File.Exists(portFile))
                {
                    File.Delete(portFile);
                }
            }
            catch { }
        }

        private static void RunUninstall(bool silent)
        {
            string baseDir = VoxFlowCommon.NormalizePath(AppDomain.CurrentDomain.BaseDirectory);

            if (!VoxFlowCommon.IsRegisteredInstallation(baseDir))
            {
                if (!silent) MessageBox.Show("Эта копия VoxFlow не зарегистрирована в Windows.", "VoxFlow");
                return;
            }
            if (!silent)
            {
                DialogResult confirm = MessageBox.Show(
                    "Удалить программные файлы VoxFlow из папки:\n" + baseDir +
                    "?\nНастройки и личные данные сохранятся.",
                    "Удаление VoxFlow",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question
                );
                if (confirm != DialogResult.Yes) return;
            }

            string defaultInstallDir = VoxFlowCommon.GetDefaultInstallDir();
            if (VoxFlowCommon.PathsEqual(baseDir, defaultInstallDir))
            {
                IntPtr browserWin = FindExistingVoxFlowWindow();
                if (browserWin != IntPtr.Zero)
                {
                    PostMessage(browserWin, 0x0010, IntPtr.Zero, IntPtr.Zero);
                    Thread.Sleep(400);
                }
            }

            VoxFlowCommon.TerminateProcessesInDir(baseDir);

            foreach (string lnkPath in VoxFlowCommon.GetAllShortcutLocations())
            {
                try
                {
                    if (!File.Exists(lnkPath)) continue;
                    string target = VoxFlowCommon.GetShortcutTarget(lnkPath);
                    if (VoxFlowCommon.IsPathInsideDir(target, baseDir))
                    {
                        File.Delete(lnkPath);
                    }
                }
                catch { }
            }

            try
            {
                string programsDir = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                string startSubDir = string.IsNullOrEmpty(programsDir) ? string.Empty : Path.Combine(programsDir, "VoxFlow");
                if (!string.IsNullOrEmpty(startSubDir) && Directory.Exists(startSubDir) &&
                    Directory.GetFileSystemEntries(startSubDir).Length == 0)
                {
                    Directory.Delete(startSubDir, false);
                }
            }
            catch { }

            try
            {
                string helper = Path.Combine(Path.GetTempPath(), "VoxFlow-remove-" + Guid.NewGuid().ToString("N") + ".exe");
                File.Copy(Application.ExecutablePath, helper);
                var psi = new ProcessStartInfo(helper);
                psi.Arguments = "--finish-uninstall " + Process.GetCurrentProcess().Id + " \"" + baseDir + "\"";
                psi.WorkingDirectory = Path.GetTempPath();
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(psi);
            }
            catch
            {
                if (!silent) MessageBox.Show("Не удалось запустить удаление VoxFlow.", "VoxFlow");
            }
        }

        private static void FinishUninstall(int parentId, string path)
        {
            string baseDir = VoxFlowCommon.NormalizePath(path);
            if (!VoxFlowCommon.IsRegisteredInstallation(baseDir) || !Directory.Exists(baseDir) ||
                VoxFlowCommon.HasReparsePoint(baseDir)) return;
            try
            {
                using (Process parent = Process.GetProcessById(parentId))
                {
                    if (!parent.WaitForExit(10000)) return;
                }
            }
            catch (ArgumentException) { }

            try
            {
                string[] files = { "VoxFlow.exe", "bridge-port.txt", "icon.ico", "icon.png",
                    "LICENSE", ".env.example", @"runtime\node.exe", @"runtime\LICENSE",
                    @"backend\server.cjs", @"app-dist\index.html", @"app-dist\icon.png" };
                foreach (string file in files) DeleteProgramFile(baseDir, file);
                string assets = Path.Combine(baseDir, @"app-dist\assets");
                if (Directory.Exists(assets) && !VoxFlowCommon.HasReparsePoint(assets) &&
                    !VoxFlowCommon.HasReparsePoint(Path.GetDirectoryName(assets)))
                {
                    foreach (string file in Directory.GetFiles(assets, "index-*"))
                    {
                        if (System.Text.RegularExpressions.Regex.IsMatch(Path.GetFileName(file),
                            @"^index-[A-Za-z0-9_-]+\.(js|css)$")) File.Delete(file);
                    }
                }
                foreach (string name in new[] { @"app-dist\assets", "app-dist", "runtime", "backend", "" })
                {
                    string dir = Path.Combine(baseDir, name);
                    if (Directory.Exists(dir) && !VoxFlowCommon.HasReparsePoint(dir) &&
                        !VoxFlowCommon.HasReparsePoint(Path.GetDirectoryName(dir)) &&
                        Directory.GetFileSystemEntries(dir).Length == 0) Directory.Delete(dir, false);
                }
                Registry.CurrentUser.DeleteSubKeyTree(VoxFlowCommon.UninstallRegistrySubKey, false);
            }
            catch
            {
                MessageBox.Show("Некоторые файлы VoxFlow не удалось удалить. Закройте приложение и повторите.",
                    "VoxFlow", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        private static void DeleteProgramFile(string baseDir, string file)
        {
            string target = Path.Combine(baseDir, file);
            if (!VoxFlowCommon.HasReparsePoint(Path.GetDirectoryName(target))) File.Delete(target);
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct INPUT
        {
            public uint type;
            public InputUnion U;
        }

        [StructLayout(LayoutKind.Explicit)]
        private struct InputUnion
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamR;
        }

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern IntPtr GetModuleHandle(string lpModuleName);

        [DllImport("user32.dll")]
        private static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        private static extern uint MapVirtualKey(uint uCode, uint uMapType);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    }
}
