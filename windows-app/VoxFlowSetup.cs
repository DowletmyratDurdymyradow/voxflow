using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace VoxFlowDesktop
{
    internal static class SetupProgram
    {
        private const string PayloadResourceName = "VoxFlowSetup.payload.zip";
        private const string LogoResourceName = "VoxFlowSetup.icon.png";

        [STAThread]
        private static int Main(string[] args)
        {
            bool silent = false;
            bool noLaunch = false;
            bool extractOnly = false;
            string customDir = null;

            for (int i = 0; i < args.Length; i++)
            {
                string arg = args[i] ?? string.Empty;
                if (string.Equals(arg, "--silent", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(arg, "/S", StringComparison.OrdinalIgnoreCase))
                {
                    silent = true;
                }
                else if (string.Equals(arg, "--extract-only", StringComparison.OrdinalIgnoreCase))
                {
                    extractOnly = true;
                }
                else if (string.Equals(arg, "--no-launch", StringComparison.OrdinalIgnoreCase))
                {
                    noLaunch = true;
                }
                else if (arg.StartsWith("--dir=", StringComparison.OrdinalIgnoreCase))
                {
                    customDir = arg.Substring(6).Trim().Trim('"');
                }
                else if (string.Equals(arg, "--dir", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    customDir = (args[++i] ?? string.Empty).Trim().Trim('"');
                }
            }

            if (extractOnly)
            {
                try
                {
                    if (string.IsNullOrWhiteSpace(customDir)) return 2;
                    string dir = VoxFlowCommon.NormalizePath(customDir);
                    if (!IsSafeDirectory(dir) ||
                        (Directory.Exists(dir) && Directory.GetFileSystemEntries(dir).Length != 0)) return 2;
                    ExtractPayload(dir, null);
                    return 0;
                }
                catch { return 1; }
            }

            string targetDir = string.IsNullOrEmpty(customDir)
                ? VoxFlowCommon.GetDefaultInstallDir()
                : VoxFlowCommon.NormalizePath(customDir);

            if (silent)
            {
                try
                {
                    InstallFilesAndShortcuts(targetDir, true, !noLaunch, null);
                    return 0;
                }
                catch
                {
                    return 1;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var form = new SetupWizardForm(targetDir, !noLaunch))
            {
                Application.Run(form);
                return form.InstallSucceeded ? 0 : 1;
            }
        }

        private static Stream OpenEmbeddedResource(string resourceName)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            Stream s = asm.GetManifestResourceStream(resourceName);
            if (s != null) return s;

            foreach (string name in asm.GetManifestResourceNames())
            {
                if (name.EndsWith("payload.zip", StringComparison.OrdinalIgnoreCase) &&
                    resourceName == PayloadResourceName)
                {
                    return asm.GetManifestResourceStream(name);
                }
                if (name.EndsWith("icon.png", StringComparison.OrdinalIgnoreCase) &&
                    resourceName == LogoResourceName)
                {
                    return asm.GetManifestResourceStream(name);
                }
            }
            return null;
        }

        private static void ExtractEntryWithRetry(ZipArchiveEntry entry, string destPath)
        {
            string parent = Path.GetDirectoryName(destPath);
            if (!string.IsNullOrEmpty(parent))
            {
                Directory.CreateDirectory(parent);
            }

            Exception lastErr = null;
            for (int attempt = 0; attempt < 4; attempt++)
            {
                try
                {
                    using (Stream src = entry.Open())
                    using (FileStream dst = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None))
                    {
                        src.CopyTo(dst);
                    }
                    return;
                }
                catch (Exception ex)
                {
                    lastErr = ex;
                    Thread.Sleep(200);
                }
            }
            if (lastErr != null) throw lastErr;
        }

        private static int CalculateInstallSizeKb(string dirPath)
        {
            try
            {
                long bytes = 0;
                foreach (string file in Directory.GetFiles(dirPath, "*", SearchOption.AllDirectories))
                {
                    try
                    {
                        bytes += new FileInfo(file).Length;
                    }
                    catch { }
                }
                return (int)Math.Max(1024, bytes / 1024);
            }
            catch
            {
                return 95000;
            }
        }

        public static void InstallFilesAndShortcuts(
            string targetDir,
            bool createDesktopShortcut,
            bool launchAfterInstall,
            Action<int, string> reportProgress)
        {
            targetDir = VoxFlowCommon.NormalizePath(targetDir);
            if (!IsSafeDirectory(targetDir))
            {
                throw new InvalidOperationException("Выберите отдельную папку установки VoxFlow.");
            }

            if (VoxFlowCommon.IsRegisteredInstallation(targetDir))
            {
                if (reportProgress != null) reportProgress(5, "Остановка предыдущей версии VoxFlow...");
                VoxFlowCommon.TerminateProcessesInDir(targetDir);
            }
            else if (Directory.Exists(targetDir))
            {
                foreach (string entry in Directory.GetFileSystemEntries(targetDir))
                {
                    string name = Path.GetFileName(entry);
                    if (name.Equals(".env", StringComparison.OrdinalIgnoreCase) ||
                        name.Equals("EdgeProfile", StringComparison.OrdinalIgnoreCase)) continue;
                    throw new InvalidOperationException("Выберите пустую папку для новой установки VoxFlow.");
                }
            }
            ExtractPayload(targetDir, reportProgress);

            if (reportProgress != null) reportProgress(86, "Создание ярлыков в меню «Пуск» и на Рабочем столе...");

            string exePath = Path.Combine(targetDir, "VoxFlow.exe");
            string iconPath = Path.Combine(targetDir, "icon.ico");
            string iconLoc = File.Exists(iconPath) ? iconPath + ",0" : exePath + ",0";
            string description = "VoxFlow — Голос в текст для Windows (Ctrl + Win)";

            string programsDir = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            if (!string.IsNullOrEmpty(programsDir))
            {
                string startMenuLnk = Path.Combine(programsDir, "VoxFlow.lnk");
                VoxFlowCommon.CreateShortcut(startMenuLnk, exePath, targetDir, iconLoc, description);
            }

            if (createDesktopShortcut)
            {
                foreach (string desktopDir in VoxFlowCommon.GetDesktopDirectories())
                {
                    if (!Directory.Exists(desktopDir)) continue;
                    string desktopLnk = Path.Combine(desktopDir, "VoxFlow.lnk");
                    VoxFlowCommon.CreateShortcut(desktopLnk, exePath, targetDir, iconLoc, description);
                }
            }

            if (reportProgress != null) reportProgress(94, "Регистрация приложения в Windows...");

            using (RegistryKey regKey = Registry.CurrentUser.CreateSubKey(VoxFlowCommon.UninstallRegistrySubKey))
            {
                if (regKey != null)
                {
                    regKey.SetValue("DisplayName", "VoxFlow");
                    regKey.SetValue("DisplayVersion", VoxFlowCommon.AppVersion);
                    regKey.SetValue("Publisher", "VoxFlow");
                    regKey.SetValue("DisplayIcon", iconLoc);
                    regKey.SetValue("InstallLocation", targetDir);
                    regKey.SetValue("UninstallString", "\"" + exePath + "\" --uninstall");
                    regKey.SetValue("QuietUninstallString", "\"" + exePath + "\" --uninstall --silent");
                    regKey.SetValue("EstimatedSize", CalculateInstallSizeKb(targetDir), RegistryValueKind.DWord);
                    regKey.SetValue("NoModify", 1, RegistryValueKind.DWord);
                    regKey.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                }
            }

            if (reportProgress != null) reportProgress(100, "Готово! VoxFlow установлен.");

            if (launchAfterInstall && File.Exists(exePath))
            {
                var psi = new ProcessStartInfo();
                psi.FileName = exePath;
                psi.WorkingDirectory = targetDir;
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
        }

        private static bool IsSafeDirectory(string path)
        {
            if (string.IsNullOrEmpty(path) || !Path.IsPathRooted(path) ||
                path.StartsWith(@"\\", StringComparison.Ordinal)) return false;
            if (VoxFlowCommon.PathsEqual(path, Path.GetPathRoot(path))) return false;
            for (var dir = new DirectoryInfo(path); dir != null; dir = dir.Parent)
            {
                if (VoxFlowCommon.HasReparsePoint(dir.FullName)) return false;
            }
            return true;
        }

        private static void ExtractPayload(string targetDir, Action<int, string> reportProgress)
        {
            Directory.CreateDirectory(targetDir);

            string normRootWithSep = targetDir + Path.DirectorySeparatorChar;
            using (Stream payloadStream = OpenEmbeddedResource(PayloadResourceName))
            {
                if (payloadStream == null)
                {
                    throw new InvalidOperationException("В установщике отсутствует пакет файлов VoxFlow.");
                }

                using (var archive = new ZipArchive(payloadStream, ZipArchiveMode.Read))
                {
                    int total = 0;
                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        if (!string.IsNullOrEmpty(entry.Name)) total++;
                    }
                    if (total == 0) total = 1;

                    int processed = 0;
                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        if (string.IsNullOrEmpty(entry.Name)) continue;

                        string relPath = entry.FullName.Replace('/', Path.DirectorySeparatorChar).TrimStart(Path.DirectorySeparatorChar);
                        if (string.Equals(relPath, ".env", StringComparison.OrdinalIgnoreCase))
                        {
                            processed++;
                            continue;
                        }
                        if (relPath.StartsWith("EdgeProfile" + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(relPath, "EdgeProfile", StringComparison.OrdinalIgnoreCase))
                        {
                            processed++;
                            continue;
                        }

                        string destPath = Path.GetFullPath(Path.Combine(targetDir, relPath));
                        if (!destPath.StartsWith(normRootWithSep, StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }

                        if (!IsSafeDirectory(Path.GetDirectoryName(destPath)) || VoxFlowCommon.HasReparsePoint(destPath))
                            throw new IOException("Путь установки перенаправлен на другую папку.");
                        ExtractEntryWithRetry(entry, destPath);
                        processed++;

                        if (reportProgress != null)
                        {
                            int pct = 10 + (processed * 72) / total;
                            reportProgress(pct, "Распаковка: " + entry.Name);
                        }
                    }
                }
            }
        }

        private sealed class SetupWizardForm : Form
        {
            private readonly TextBox _dirBox;
            private readonly Button _browseBtn;
            private readonly CheckBox _desktopCheck;
            private readonly CheckBox _launchCheck;
            private readonly ProgressBar _progressBar;
            private readonly Label _statusLabel;
            private readonly Button _installBtn;
            private readonly Button _cancelBtn;
            private bool _installing = false;

            public bool InstallSucceeded { get; private set; }

            public SetupWizardForm(string initialDir, bool defaultLaunch)
            {
                Text = "Установка VoxFlow v" + VoxFlowCommon.AppVersion;
                FormBorderStyle = FormBorderStyle.FixedDialog;
                MaximizeBox = false;
                MinimizeBox = true;
                StartPosition = FormStartPosition.CenterScreen;
                ClientSize = new Size(500, 390);
                Font = new Font("Segoe UI", 9.5f);
                BackColor = Color.FromArgb(248, 250, 252);

                try
                {
                    Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                }
                catch { }

                var headerPanel = new Panel();
                headerPanel.BackColor = Color.FromArgb(15, 23, 42);
                headerPanel.Location = new Point(0, 0);
                headerPanel.Size = new Size(500, 82);

                var logoBox = new PictureBox();
                logoBox.Location = new Point(20, 17);
                logoBox.Size = new Size(48, 48);
                logoBox.SizeMode = PictureBoxSizeMode.Zoom;
                try
                {
                    using (Stream iconStream = OpenEmbeddedResource(LogoResourceName))
                    {
                        if (iconStream != null)
                        {
                            logoBox.Image = new Bitmap(iconStream);
                        }
                    }
                }
                catch { }
                headerPanel.Controls.Add(logoBox);

                var titleLabel = new Label();
                titleLabel.Text = "VoxFlow v" + VoxFlowCommon.AppVersion;
                titleLabel.Font = new Font("Segoe UI", 14f, FontStyle.Bold);
                titleLabel.ForeColor = Color.White;
                titleLabel.AutoSize = true;
                titleLabel.Location = new Point(82, 16);
                headerPanel.Controls.Add(titleLabel);

                var subLabel = new Label();
                subLabel.Text = "Голос в текст для Windows — работает во всех программах";
                subLabel.Font = new Font("Segoe UI", 9f);
                subLabel.ForeColor = Color.FromArgb(148, 163, 184);
                subLabel.AutoSize = true;
                subLabel.Location = new Point(83, 46);
                headerPanel.Controls.Add(subLabel);

                Controls.Add(headerPanel);

                var infoLabel = new Label();
                infoLabel.Text =
                    "Что будет установлено:\n" +
                    "• Приложение VoxFlow + локальный сервер Node.js (без внешней настройки)\n" +
                    "• Глобальная диктовка по клавишам Ctrl + Win в любом окне\n" +
                    "• Ярлык в меню «Пуск» и поддержка удаления через «Приложения Windows»";
                infoLabel.Location = new Point(22, 98);
                infoLabel.Size = new Size(456, 72);
                infoLabel.ForeColor = Color.FromArgb(51, 65, 85);
                Controls.Add(infoLabel);

                var dirTitle = new Label();
                dirTitle.Text = "Папка установки:";
                dirTitle.Font = new Font("Segoe UI", 9f, FontStyle.Bold);
                dirTitle.Location = new Point(22, 178);
                dirTitle.AutoSize = true;
                Controls.Add(dirTitle);

                _dirBox = new TextBox();
                _dirBox.Text = initialDir;
                _dirBox.Location = new Point(22, 202);
                _dirBox.Size = new Size(358, 26);
                Controls.Add(_dirBox);

                _browseBtn = new Button();
                _browseBtn.Text = "Обзор...";
                _browseBtn.Location = new Point(388, 200);
                _browseBtn.Size = new Size(90, 28);
                _browseBtn.Click += delegate
                {
                    using (var dlg = new FolderBrowserDialog())
                    {
                        dlg.Description = "Выберите папку для установки VoxFlow";
                        dlg.SelectedPath = _dirBox.Text;
                        if (dlg.ShowDialog(this) == DialogResult.OK && !string.IsNullOrEmpty(dlg.SelectedPath))
                        {
                            string picked = dlg.SelectedPath.Trim();
                            if (!picked.EndsWith("VoxFlow", StringComparison.OrdinalIgnoreCase))
                            {
                                picked = Path.Combine(picked, "VoxFlow");
                            }
                            _dirBox.Text = picked;
                        }
                    }
                };
                Controls.Add(_browseBtn);

                _desktopCheck = new CheckBox();
                _desktopCheck.Text = "Создать ярлык на Рабочем столе";
                _desktopCheck.Checked = true;
                _desktopCheck.AutoSize = true;
                _desktopCheck.Location = new Point(22, 240);
                Controls.Add(_desktopCheck);

                _launchCheck = new CheckBox();
                _launchCheck.Text = "Запустить VoxFlow сразу после установки";
                _launchCheck.Checked = defaultLaunch;
                _launchCheck.AutoSize = true;
                _launchCheck.Location = new Point(22, 266);
                Controls.Add(_launchCheck);

                _progressBar = new ProgressBar();
                _progressBar.Location = new Point(22, 300);
                _progressBar.Size = new Size(456, 18);
                _progressBar.Minimum = 0;
                _progressBar.Maximum = 100;
                Controls.Add(_progressBar);

                _statusLabel = new Label();
                _statusLabel.Text = "Нажмите «Установить», чтобы начать установку.";
                _statusLabel.Location = new Point(22, 324);
                _statusLabel.Size = new Size(275, 22);
                _statusLabel.ForeColor = Color.FromArgb(71, 85, 105);
                Controls.Add(_statusLabel);

                _installBtn = new Button();
                _installBtn.Text = "Установить";
                _installBtn.Location = new Point(304, 344);
                _installBtn.Size = new Size(100, 32);
                _installBtn.BackColor = Color.FromArgb(37, 99, 235);
                _installBtn.ForeColor = Color.White;
                _installBtn.FlatStyle = FlatStyle.Flat;
                _installBtn.FlatAppearance.BorderSize = 0;
                _installBtn.Click += OnInstallClick;
                Controls.Add(_installBtn);

                _cancelBtn = new Button();
                _cancelBtn.Text = "Отмена";
                _cancelBtn.Location = new Point(410, 344);
                _cancelBtn.Size = new Size(68, 32);
                _cancelBtn.Click += delegate
                {
                    if (!_installing) Close();
                };
                Controls.Add(_cancelBtn);
            }

            private void OnInstallClick(object sender, EventArgs e)
            {
                if (InstallSucceeded)
                {
                    Close();
                    return;
                }
                if (_installing) return;

                string chosenDir = (_dirBox.Text ?? string.Empty).Trim();
                if (string.IsNullOrEmpty(chosenDir))
                {
                    MessageBox.Show(this, "Укажите папку для установки.", "VoxFlow", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }

                bool desktopShortcut = _desktopCheck.Checked;
                bool launchNow = _launchCheck.Checked;

                _installing = true;
                _installBtn.Enabled = false;
                _cancelBtn.Enabled = false;
                _browseBtn.Enabled = false;
                _dirBox.Enabled = false;
                _desktopCheck.Enabled = false;
                _launchCheck.Enabled = false;

                var worker = new Thread(delegate()
                {
                    try
                    {
                        InstallFilesAndShortcuts(chosenDir, desktopShortcut, launchNow, delegate(int pct, string msg)
                        {
                            if (!IsDisposed && IsHandleCreated)
                            {
                                BeginInvoke((MethodInvoker)delegate
                                {
                                    _progressBar.Value = Math.Max(0, Math.Min(100, pct));
                                    _statusLabel.Text = msg;
                                });
                            }
                        });

                        if (!IsDisposed && IsHandleCreated)
                        {
                            BeginInvoke((MethodInvoker)delegate
                            {
                                _installing = false;
                                InstallSucceeded = true;
                                _progressBar.Value = 100;
                                _statusLabel.Text = "Установка завершена!";
                                if (launchNow)
                                {
                                    Close();
                                }
                                else
                                {
                                    _installBtn.Text = "Готово";
                                    _installBtn.Enabled = true;
                                }
                            });
                        }
                    }
                    catch (Exception ex)
                    {
                        if (!IsDisposed && IsHandleCreated)
                        {
                            BeginInvoke((MethodInvoker)delegate
                            {
                                _installing = false;
                                _installBtn.Enabled = true;
                                _cancelBtn.Enabled = true;
                                _browseBtn.Enabled = true;
                                _dirBox.Enabled = true;
                                _desktopCheck.Enabled = true;
                                _launchCheck.Enabled = true;
                                _statusLabel.Text = "Ошибка установки.";
                                MessageBox.Show(
                                    this,
                                    "Не удалось установить VoxFlow:\n\n" + ex.Message,
                                    "Ошибка установки VoxFlow",
                                    MessageBoxButtons.OK,
                                    MessageBoxIcon.Error
                                );
                            });
                        }
                    }
                });
                worker.IsBackground = true;
                worker.Start();
            }
        }
    }
}
