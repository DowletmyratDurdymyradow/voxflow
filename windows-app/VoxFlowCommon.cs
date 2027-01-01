using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Text;
using Microsoft.Win32;

[assembly: AssemblyVersion(VoxFlowDesktop.VoxFlowCommon.AppVersion)]
[assembly: AssemblyFileVersion(VoxFlowDesktop.VoxFlowCommon.AppVersion)]

namespace VoxFlowDesktop
{
    internal static class VoxFlowCommon
    {
        public const string AppVersion = "1.0.1";
        public const string UninstallRegistrySubKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\VoxFlow";
        public const int DefaultServerPort = 3000;
        public const int DefaultBridgePort = 38421;

        public static string GetDefaultInstallDir()
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "VoxFlow"
            );
        }

        public static string NormalizePath(string path)
        {
            if (string.IsNullOrEmpty(path)) return string.Empty;
            try
            {
                return Path.GetFullPath(path.Trim()).TrimEnd('\\', '/');
            }
            catch
            {
                return path.Trim().TrimEnd('\\', '/');
            }
        }

        public static bool PathsEqual(string a, string b)
        {
            return string.Equals(NormalizePath(a), NormalizePath(b), StringComparison.OrdinalIgnoreCase);
        }

        public static bool IsPathInsideDir(string filePath, string dirPath)
        {
            string normFile = NormalizePath(filePath);
            string normDir = NormalizePath(dirPath);
            if (normFile.Length == 0 || normDir.Length == 0) return false;
            return normFile.Equals(normDir, StringComparison.OrdinalIgnoreCase) ||
                   normFile.StartsWith(normDir + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
        }

        public static string GetBridgePortFilePath(string baseDir)
        {
            return Path.Combine(baseDir, "bridge-port.txt");
        }

        public static int ReadBridgePortFromDir(string baseDir)
        {
            try
            {
                string portFile = GetBridgePortFilePath(baseDir);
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

        public static void TrySignalBridgeAction(string baseDir, string endpoint, int timeoutMs)
        {
            int port = ReadBridgePortFromDir(baseDir);
            TrySignalBridgePort(port, endpoint, timeoutMs);
        }

        public static bool TrySignalBridgePort(int port, string endpoint, int timeoutMs)
        {
            try
            {
                string url = string.Format("http://127.0.0.1:{0}{1}", port, endpoint);
                var req = (HttpWebRequest)WebRequest.Create(url);
                req.Method = "POST";
                req.Headers.Add("X-VoxFlow-Native", "1");
                req.ContentLength = 0;
                req.Proxy = null;
                req.Timeout = timeoutMs;
                using (var resp = req.GetResponse())
                {
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        public static bool IsRegisteredInstallation(string dir)
        {
            using (var key = Registry.CurrentUser.OpenSubKey(UninstallRegistrySubKey))
            {
                return key != null && PathsEqual(key.GetValue("InstallLocation") as string, dir);
            }
        }

        public static bool HasReparsePoint(string path)
        {
            return (File.Exists(path) || Directory.Exists(path)) &&
                (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0;
        }

        public static void TerminateProcessesInDir(string dirPath)
        {
            string normDir = NormalizePath(dirPath);
            if (normDir.Length == 0) return;

            if (File.Exists(GetBridgePortFilePath(normDir)))
            {
                TrySignalBridgeAction(normDir, "/quit", 700);
                System.Threading.Thread.Sleep(250);
            }

            int currentPid = Process.GetCurrentProcess().Id;
            foreach (Process proc in Process.GetProcesses())
            {
                try
                {
                    if (proc.Id == currentPid) continue;
                    string exePath = null;
                    try
                    {
                        if (proc.MainModule != null)
                        {
                            exePath = proc.MainModule.FileName;
                        }
                    }
                    catch { }

                    if (PathsEqual(exePath, Path.Combine(normDir, "VoxFlow.exe")) ||
                        PathsEqual(exePath, Path.Combine(normDir, @"runtime\node.exe")))
                    {
                        proc.Kill();
                        proc.WaitForExit(2000);
                    }
                }
                catch { }
                finally
                {
                    try { proc.Dispose(); } catch { }
                }
            }
        }

        public static string[] GetDesktopDirectories()
        {
            var dirs = new List<string>();
            AddUniqueExistingOrValidDir(dirs, Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders"))
                {
                    if (key != null)
                    {
                        object val = key.GetValue("Desktop");
                        if (val != null)
                        {
                            string expanded = Environment.ExpandEnvironmentVariables(val.ToString());
                            AddUniqueExistingOrValidDir(dirs, expanded);
                        }
                    }
                }
            }
            catch { }
            return dirs.ToArray();
        }

        public static string[] GetAllShortcutLocations()
        {
            var list = new List<string>();
            string programsDir = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            if (!string.IsNullOrEmpty(programsDir))
            {
                list.Add(Path.Combine(programsDir, "VoxFlow.lnk"));
                list.Add(Path.Combine(programsDir, @"VoxFlow\VoxFlow.lnk"));
            }

            foreach (string desktopDir in GetDesktopDirectories())
            {
                list.Add(Path.Combine(desktopDir, "VoxFlow.lnk"));
            }
            return list.ToArray();
        }

        private static void AddUniqueExistingOrValidDir(List<string> dirs, string candidate)
        {
            if (string.IsNullOrEmpty(candidate)) return;
            string norm = NormalizePath(candidate);
            foreach (string existing in dirs)
            {
                if (PathsEqual(existing, norm)) return;
            }
            dirs.Add(norm);
        }

        public static void CreateShortcut(string lnkPath, string targetPath, string workingDir, string iconLocation, string description)
        {
            string parent = Path.GetDirectoryName(lnkPath);
            if (!string.IsNullOrEmpty(parent))
            {
                Directory.CreateDirectory(parent);
            }

            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null)
            {
                throw new InvalidOperationException("WScript.Shell COM interface is not available.");
            }

            object shell = Activator.CreateInstance(shellType);
            object shortcut = shellType.InvokeMember(
                "CreateShortcut",
                BindingFlags.InvokeMethod,
                null,
                shell,
                new object[] { lnkPath }
            );
            Type scType = shortcut.GetType();
            scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath });
            scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workingDir });
            if (!string.IsNullOrEmpty(iconLocation))
            {
                scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { iconLocation });
            }
            if (!string.IsNullOrEmpty(description))
            {
                scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { description });
            }
            scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
        }

        public static string GetShortcutTarget(string lnkPath)
        {
            if (!File.Exists(lnkPath)) return string.Empty;
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return string.Empty;
                object shell = Activator.CreateInstance(shellType);
                object shortcut = shellType.InvokeMember(
                    "CreateShortcut",
                    BindingFlags.InvokeMethod,
                    null,
                    shell,
                    new object[] { lnkPath }
                );
                object target = shortcut.GetType().InvokeMember(
                    "TargetPath",
                    BindingFlags.GetProperty,
                    null,
                    shortcut,
                    null
                );
                return target != null ? target.ToString() : string.Empty;
            }
            catch
            {
                return string.Empty;
            }
        }
    }
}
