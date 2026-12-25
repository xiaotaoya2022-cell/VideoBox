using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using Microsoft.Win32;

namespace VideoBoxSetupOnline
{
    public class InstallException : Exception
    {
        public InstallException(string message) : base(message) { }
    }

    public class ValidateResult
    {
        public bool ok;
        public string error;
        public string dir;
        public bool autoCompleted;
    }

    /// <summary>在线安装器宿主逻辑：目录规范化 / 校验、镜像探测与下载、SHA-256 校验、调用核心 NSIS 安装器。</summary>
    public class InstallEngine
    {
        const string APP_GUID = "4e6c9a81-3752-5a0d-98fa-adc85cde2f77";
        const string INSTALL_KEY = "Software\\" + APP_GUID;
        const string UNINSTALL_KEY = "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + APP_GUID;

        readonly Manifest manifest;
        readonly string cacheDir;
        volatile bool installing;

        public InstallEngine(Manifest manifest, string cacheDir)
        {
            this.manifest = manifest;
            this.cacheDir = cacheDir;
        }

        public bool Installing { get { return installing; } }

        public static Dictionary<string, object> D(params object[] kv)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            for (int i = 0; i + 1 < kv.Length; i += 2)
            {
                d[Convert.ToString(kv[i])] = kv[i + 1];
            }
            return d;
        }

        // ---------- 状态 ----------
        public Dictionary<string, object> GetState()
        {
            Dictionary<string, object> existing = GetExistingInfo();
            string defaultDir = existing != null ? Convert.ToString(existing["dir"]) : GetDefaultDir();
            return D(
                "version", manifest.version,
                "defaultDir", defaultDir,
                "existing", existing,
                "mode", "online"
            );
        }

        static string RegValue(string subKey, string valueName)
        {
            try
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(subKey))
                {
                    if (k != null)
                    {
                        object v = k.GetValue(valueName);
                        if (v != null) return Convert.ToString(v).Trim();
                    }
                }
            }
            catch { }
            return "";
        }

        static string GetShortcutInstallDir()
        {
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return "";
                object shell = Activator.CreateInstance(shellType);
                string[] paths = new string[]
                {
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "VideoBox.lnk"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonDesktopDirectory), "VideoBox.lnk"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "VideoBox.lnk"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonPrograms), "VideoBox.lnk")
                };
                foreach (string p in paths)
                {
                    if (!File.Exists(p)) continue;
                    object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { p });
                    string target = Convert.ToString(shortcut.GetType().InvokeMember("TargetPath", BindingFlags.GetProperty, null, shortcut, null));
                    if (!string.IsNullOrEmpty(target))
                    {
                        string dir = Path.GetDirectoryName(target);
                        if (!string.IsNullOrEmpty(dir) && File.Exists(Path.Combine(dir, "VideoBox.exe"))) return dir;
                    }
                }
            }
            catch { }
            return "";
        }

        public string GetDefaultDir()
        {
            string installed = RegValue(INSTALL_KEY, "InstallLocation");
            if (string.IsNullOrEmpty(installed)) installed = RegValue(UNINSTALL_KEY, "InstallLocation");
            if (!string.IsNullOrEmpty(installed)) return Path.GetFullPath(installed);
            string viaShortcut = GetShortcutInstallDir();
            if (!string.IsNullOrEmpty(viaShortcut)) return Path.GetFullPath(viaShortcut);
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "videobox");
        }

        public Dictionary<string, object> GetExistingInfo()
        {
            string dir = RegValue(INSTALL_KEY, "InstallLocation");
            if (string.IsNullOrEmpty(dir)) dir = RegValue(UNINSTALL_KEY, "InstallLocation");
            string version = RegValue(UNINSTALL_KEY, "DisplayVersion");
            if (string.IsNullOrEmpty(version)) version = RegValue(INSTALL_KEY, "Version");
            if (!string.IsNullOrEmpty(dir) || !string.IsNullOrEmpty(version))
            {
                return D("version", string.IsNullOrEmpty(version) ? manifest.version : version,
                         "dir", Path.GetFullPath(string.IsNullOrEmpty(dir) ? GetDefaultDir() : dir));
            }
            string viaShortcut = GetShortcutInstallDir();
            if (!string.IsNullOrEmpty(viaShortcut)) return D("version", "", "dir", Path.GetFullPath(viaShortcut));
            string fallback = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "videobox");
            if (File.Exists(Path.Combine(fallback, "VideoBox.exe"))) return D("version", "", "dir", fallback);
            return null;
        }

        // ---------- 目录规范化 / 校验 ----------
        public Dictionary<string, object> NormalizeDir(string input)
        {
            string dir;
            bool auto;
            Normalize(input, out dir, out auto);
            if (!string.IsNullOrEmpty(dir))
            {
                try { dir = Path.GetFullPath(dir); } catch { }
            }
            return D("dir", dir ?? "", "autoCompleted", auto);
        }

        static void Normalize(string input, out string dir, out bool autoCompleted)
        {
            autoCompleted = false;
            if (input == null) { dir = ""; return; }
            string s = input.Trim().Replace('\uFF1A', ':');
            if (s.Length >= 2 && char.IsLetter(s[0]) && s[1] == ':')
            {
                s = char.ToUpperInvariant(s[0]) + s.Substring(1);
                bool onlyRoot = true;
                for (int i = 2; i < s.Length; i++)
                {
                    if (s[i] != '\\' && s[i] != '/') { onlyRoot = false; break; }
                }
                if (onlyRoot)
                {
                    dir = char.ToUpperInvariant(s[0]) + ":\\VideoBox";
                    autoCompleted = true;
                    return;
                }
            }
            dir = s;
        }

        public ValidateResult ValidateDir(string input, bool create)
        {
            ValidateResult r = new ValidateResult();
            string dir;
            bool auto;
            Normalize(input, out dir, out auto);
            r.autoCompleted = auto;
            if (string.IsNullOrEmpty(dir)) { r.ok = false; r.error = "请选择安装位置"; return r; }
            try { dir = Path.GetFullPath(dir); }
            catch { r.ok = false; r.error = "安装位置格式无效"; return r; }
            r.dir = dir;
            if (!Path.IsPathRooted(dir)) { r.ok = false; r.error = "请选择绝对路径"; return r; }
            if (dir.Length > 180) { r.ok = false; r.error = "路径过长，请选择更短的安装位置"; return r; }

            bool exists = Directory.Exists(dir);
            if (File.Exists(dir)) { r.ok = false; r.error = "所选位置不是文件夹"; return r; }
            if (exists)
            {
                string[] entries;
                try { entries = Directory.GetFileSystemEntries(dir); }
                catch { r.ok = false; r.error = "无法读取所选目录，请检查权限"; return r; }
                if (entries.Length > 0)
                {
                    bool isVb = false;
                    foreach (string e in entries)
                    {
                        string n = Path.GetFileName(e);
                        if (string.Equals(n, "VideoBox.exe", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(n, "Uninstall VideoBox.exe", StringComparison.OrdinalIgnoreCase)) { isVb = true; break; }
                    }
                    if (!isVb) { r.ok = false; r.error = "该文件夹不是空目录，也不是已有的 VideoBox 安装目录，请重新选择"; return r; }
                }
                if (!CanWriteDirectory(dir)) { r.ok = false; r.error = "没有写入该目录的权限，请重新选择"; return r; }
            }
            else
            {
                string anc = dir;
                while (!string.IsNullOrEmpty(anc) && !Directory.Exists(anc))
                {
                    string parent = Path.GetDirectoryName(anc);
                    if (parent == anc) break;
                    anc = parent;
                }
                if (string.IsNullOrEmpty(anc) || !Directory.Exists(anc)) { r.ok = false; r.error = "找不到可用的父目录，请重新选择"; return r; }
                if (!CanWriteDirectory(anc)) { r.ok = false; r.error = "没有写入该位置的权限，请重新选择"; return r; }
            }
            if (create && !exists)
            {
                try { Directory.CreateDirectory(dir); }
                catch (Exception ex) { r.ok = false; r.error = "无法创建安装目录：" + ex.Message; return r; }
            }
            r.ok = true;
            return r;
        }

        static bool CanWriteDirectory(string dir)
        {
            try
            {
                string probe = Path.Combine(dir, ".vb-write-test-" + Guid.NewGuid().ToString("N").Substring(0, 8));
                using (FileStream fs = new FileStream(probe, FileMode.CreateNew, FileAccess.Write)) { fs.WriteByte(0); }
                File.Delete(probe);
                return true;
            }
            catch { return false; }
        }

        // ---------- 目录统计 ----------
        class DirStats { public long files; public long bytes; }

        static DirStats GetDirStats(string dir)
        {
            DirStats st = new DirStats();
            if (!Directory.Exists(dir)) return st;
            Walk(dir, st);
            return st;
        }

        static void Walk(string dir, DirStats st)
        {
            string[] entries;
            try { entries = Directory.GetFileSystemEntries(dir); } catch { return; }
            foreach (string full in entries)
            {
                try
                {
                    if (Directory.Exists(full)) Walk(full, st);
                    else
                    {
                        FileInfo fi = new FileInfo(full);
                        if (fi.Exists) { st.files++; st.bytes += fi.Length; }
                    }
                }
                catch { }
            }
        }

        // ---------- 结束运行中的 VideoBox ----------
        static void Sleep(int ms) { Thread.Sleep(Math.Max(0, ms)); }

        static bool TasklistHasVideoBox()
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("tasklist", "/FI \"IMAGENAME eq VideoBox.exe\" /NH");
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                using (Process p = Process.Start(psi))
                {
                    string outText = p.StandardOutput.ReadToEnd();
                    p.WaitForExit(2500);
                    return outText.IndexOf("VideoBox.exe", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch { return false; }
        }

        static void TaskkillVideoBox()
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("taskkill", "/IM VideoBox.exe /F /T");
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                using (Process p = Process.Start(psi)) { p.WaitForExit(8000); }
            }
            catch { }
        }

        public static bool StopRunningVideoBox()
        {
            TaskkillVideoBox();
            bool cleared = false;
            int waitUntil = Environment.TickCount + 4000;
            while (Environment.TickCount < waitUntil)
            {
                if (!TasklistHasVideoBox()) { cleared = true; break; }
                TaskkillVideoBox();
                Sleep(200);
            }
            // 进程刚结束的瞬间 Windows 仍在释放句柄与卸载动态库，留出收尾时间避免核心安装器 0xC0000005
            if (cleared) Sleep(700);
            return cleared;
        }

        public static void ClearLegacyUninstallRegistry()
        {
            try { Registry.CurrentUser.DeleteSubKeyTree(INSTALL_KEY, false); } catch { }
            try { Registry.CurrentUser.DeleteSubKeyTree(UNINSTALL_KEY, false); } catch { }
        }

        // ---------- SHA-256 ----------
        public static string Sha256File(string path)
        {
            using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 1024 * 1024))
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(fs);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++) sb.Append(hash[i].ToString("x2"));
                return sb.ToString();
            }
        }

        // ---------- 下载源探测与下载 ----------
        class SourceInfo
        {
            public string url;
            public bool reachable;
            public int ms;
            public int index;
        }

        static bool IsChinaPreferred()
        {
            try
            {
                RegionInfo ri = RegionInfo.CurrentRegion;
                if (ri != null && string.Equals(ri.TwoLetterISORegionName, "CN", StringComparison.OrdinalIgnoreCase)) return true;
                string ui = CultureInfo.CurrentUICulture.Name;
                if (!string.IsNullOrEmpty(ui) && ui.StartsWith("zh", StringComparison.OrdinalIgnoreCase)) return true;
            }
            catch { }
            return false;
        }

        List<string> BuildSourceUrls()
        {
            List<string> list = new List<string>();
            if (!string.IsNullOrEmpty(manifest.coreUrl)) list.Add(manifest.coreUrl);
            if (manifest.mirrors != null)
            {
                foreach (string m in manifest.mirrors)
                {
                    if (string.IsNullOrEmpty(m)) continue;
                    string prefix = m.EndsWith("/") ? m : m + "/";
                    list.Add(prefix + manifest.coreUrl);
                }
            }
            return list;
        }

        List<string> OrderSources(bool emitProgress)
        {
            List<string> urls = BuildSourceUrls();
            if (urls.Count <= 1) return urls;
            bool cn = IsChinaPreferred();
            List<SourceInfo> infos = new List<SourceInfo>();
            List<Thread> threads = new List<Thread>();
            for (int i = 0; i < urls.Count; i++)
            {
                SourceInfo info = new SourceInfo();
                info.url = urls[i];
                info.index = i;
                info.reachable = false;
                info.ms = 99999;
                infos.Add(info);
                SourceInfo captured = info;
                Thread t = new Thread(delegate() { ProbeSource(captured); });
                t.IsBackground = true;
                t.Start();
                threads.Add(t);
            }
            int deadline = Environment.TickCount + 4200;
            foreach (Thread t in threads)
            {
                int remain = deadline - Environment.TickCount;
                if (remain > 0) t.Join(remain);
            }
            List<SourceInfo> good = new List<SourceInfo>();
            foreach (SourceInfo s in infos) { if (s.reachable) good.Add(s); }
            if (good.Count == 0)
            {
                // 全部探测失败：按地区优先级兜底顺序逐个尝试
                List<SourceInfo> fallback = new List<SourceInfo>(infos);
                fallback.Sort(delegate(SourceInfo a, SourceInfo b)
                {
                    int pa = a.index == 0 ? (cn ? 1 : 0) : (cn ? 0 : 1);
                    int pb = b.index == 0 ? (cn ? 1 : 0) : (cn ? 0 : 1);
                    if (pa != pb) return pa.CompareTo(pb);
                    return a.index.CompareTo(b.index);
                });
                List<string> result = new List<string>();
                foreach (SourceInfo s in fallback) result.Add(s.url);
                return result;
            }
            good.Sort(delegate(SourceInfo a, SourceInfo b)
            {
                int sa = a.ms + (a.index == 0 ? (cn ? 2800 : 0) : (cn ? 0 : 1200));
                int sb = b.ms + (b.index == 0 ? (cn ? 2800 : 0) : (cn ? 0 : 1200));
                if (sa != sb) return sa.CompareTo(sb);
                return a.index.CompareTo(b.index);
            });
            List<string> ordered = new List<string>();
            foreach (SourceInfo s in good) ordered.Add(s.url);
            return ordered;
        }

        static void ProbeSource(SourceInfo info)
        {
            Stopwatch sw = Stopwatch.StartNew();
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(info.url);
                req.Method = "GET";
                req.Timeout = 3200;
                req.ReadWriteTimeout = 3200;
                req.AllowAutoRedirect = true;
                req.UserAgent = "VideoBoxSetup/Online";
                req.AddRange(0, 0);
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    int code = (int)resp.StatusCode;
                    if (code == 200 || code == 206)
                    {
                        info.reachable = true;
                        info.ms = (int)sw.ElapsedMilliseconds;
                    }
                }
            }
            catch
            {
                info.reachable = false;
            }
        }

        void DownloadCore(string tempPath, Action<int, long> onProgress, Action<string, int> onSwitchSource)
        {
            long total = manifest.size;
            List<string> sources = OrderSources(true);
            if (sources.Count == 0) throw new InstallException("安装清单缺少下载地址，请重新下载 VideoBox 安装包");
            string lastErr = "";
            int tried = 0;
            foreach (string url in sources)
            {
                if (tried > 0)
                {
                    onSwitchSource("当前线路不可用或较慢，正在切换备用下载源…", 5);
                }
                tried++;
                try
                {
                    DownloadFrom(url, tempPath, total, onProgress);
                    return;
                }
                catch (Exception ex)
                {
                    lastErr = ex.Message;
                    // 校验失败的文件必须丢弃，避免半成品污染下一次尝试
                    try
                    {
                        if (File.Exists(tempPath))
                        {
                            long len = new FileInfo(tempPath).Length;
                            if (len > total || len == total) File.Delete(tempPath);
                        }
                    }
                    catch { }
                }
            }
            throw new InstallException("安装包下载失败：已尝试所有下载源仍未成功（" + lastErr + "）。请检查网络后重试，或前往 GitHub Releases 下载离线安装包。");
        }

        void DownloadFrom(string url, string tempPath, long total, Action<int, long> onProgress)
        {
            long existing = File.Exists(tempPath) ? new FileInfo(tempPath).Length : 0;
            if (existing > total) { try { File.Delete(tempPath); } catch { } existing = 0; }
            if (existing == total && total > 0)
            {
                // 可能是上次下载完成但校验失败：重置重新下载
                try { File.Delete(tempPath); } catch { }
                existing = 0;
            }

            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET";
            req.Timeout = 15000;
            req.ReadWriteTimeout = 20000;
            req.AllowAutoRedirect = true;
            req.UserAgent = "VideoBoxSetup/Online";
            if (existing > 0) req.AddRange(existing);

            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            {
                bool append = existing > 0 && resp.StatusCode == HttpStatusCode.PartialContent;
                if (!append)
                {
                    int code = (int)resp.StatusCode;
                    if (code != 200 && code != 206) throw new IOException("HTTP " + code);
                }
                long written = append ? existing : 0;
                long lastReport = 0;
                long winStart = Environment.TickCount;
                long winBytes = written;
                using (Stream stream = resp.GetResponseStream())
                using (FileStream fs = new FileStream(tempPath, append ? FileMode.Append : FileMode.Create, FileAccess.Write, FileShare.None, 128 * 1024))
                {
                    byte[] buf = new byte[128 * 1024];
                    while (true)
                    {
                        int n = stream.Read(buf, 0, buf.Length);
                        if (n <= 0) break;
                        fs.Write(buf, 0, n);
                        written += n;
                        long now = Environment.TickCount;
                        if (now - lastReport >= 160)
                        {
                            lastReport = now;
                            int pct = total > 0 ? (int)(5 + written * 55 / total) : 5;
                            if (pct > 60) pct = 60;
                            onProgress(pct, written);
                        }
                        if (now - winStart >= 10000)
                        {
                            double speed = (written - winBytes) * 1000.0 / Math.Max(1, now - winStart);
                            if (speed < 18000) throw new IOException("下载速度过慢");
                            winStart = now;
                            winBytes = written;
                        }
                    }
                    fs.Flush();
                }
                if (total > 0 && written != total)
                {
                    throw new IOException("安装包大小不完整（" + written + " / " + total + "）");
                }
            }
        }

        string EnsureCoreCached(Action<Dictionary<string, object>> emit)
        {
            string shortSha = manifest.sha256.Length >= 16 ? manifest.sha256.Substring(0, 16) : manifest.sha256;
            string corePath = Path.Combine(cacheDir, "core-" + shortSha + ".exe");
            string tempPath = corePath + ".part";
            emit(D("phase", "正在获取安装包", "percent", 2, "bytes", 0L, "totalBytes", manifest.size, "files", 0L));

            if (File.Exists(corePath))
            {
                try
                {
                    if (new FileInfo(corePath).Length == manifest.size && Sha256File(corePath) == manifest.sha256)
                    {
                        return corePath;
                    }
                }
                catch { }
                try { File.Delete(corePath); } catch { }
            }

            emit(D("phase", "正在探测下载源", "percent", 3, "bytes", 0L, "totalBytes", manifest.size, "files", 0L));
            DownloadCore(
                tempPath,
                delegate(int pct, long written)
                {
                    emit(D("phase", "正在下载安装包", "percent", pct, "bytes", written, "totalBytes", manifest.size, "files", 0L));
                },
                delegate(string msg, int pct)
                {
                    emit(D("phase", msg, "percent", pct, "bytes", 0L, "totalBytes", manifest.size, "files", 0L));
                });

            emit(D("phase", "正在校验安装包", "percent", 62, "bytes", manifest.size, "totalBytes", manifest.size, "files", 0L));
            string actual = Sha256File(tempPath);
            if (!string.Equals(actual, manifest.sha256, StringComparison.OrdinalIgnoreCase))
            {
                try { File.Delete(tempPath); } catch { }
                throw new InstallException("安装包完整性校验失败（SHA-256 不匹配），已终止安装以保护你的电脑；请重试或前往 GitHub Releases 下载离线安装包。");
            }
            if (File.Exists(corePath)) { try { File.Delete(corePath); } catch { } }
            File.Move(tempPath, corePath);
            emit(D("phase", "安装包校验通过", "percent", 65, "bytes", manifest.size, "totalBytes", manifest.size, "files", 0L));
            return corePath;
        }

        // ---------- 核心安装 ----------
        public Dictionary<string, object> Install(string dirInput, Action<Dictionary<string, object>> emit)
        {
            if (installing) return D("ok", false, "error", "安装正在进行中，请稍候");
            ValidateResult check = ValidateDir(dirInput, true);
            if (!check.ok) return D("ok", false, "error", check.error);
            string dir = check.dir;

            installing = true;
            int startedAt = Environment.TickCount;
            string corePath = null;
            string currentPhase = "正在准备安装环境";
            long currentPercent = 4;
            try
            {
                DirStats initialStats = GetDirStats(dir);
                DirStats latestStats = initialStats;
                Action<string, double> send = delegate(string phase, double percent)
                {
                    currentPhase = phase;
                    currentPercent = (long)Math.Round(percent);
                    DirStats st = GetDirStats(dir);
                    latestStats = st;
                    long deltaBytes = Math.Max(0, st.bytes - initialStats.bytes);
                    emit(D("phase", phase, "percent", percent, "bytes", deltaBytes, "totalBytes", st.bytes, "files", st.files));
                };

                send("正在获取安装包", 2);
                corePath = EnsureCoreCached(emit);

                send("正在准备安装环境", 67);
                bool stopped = StopRunningVideoBox();
                if (!stopped) return D("ok", false, "error", "检测到正在运行的 VideoBox 无法自动关闭（可能以管理员身份运行），请手动退出后重试");
                ClearLegacyUninstallRegistry();

                string exePath = Path.Combine(dir, "VideoBox.exe");
                int attempt = 0;
                int installStarted = Environment.TickCount;
                while (true)
                {
                    attempt++;
                    ProcessStartInfo psi = new ProcessStartInfo(corePath, "/S");
                    psi.UseShellExecute = false;
                    psi.CreateNoWindow = true;
                    psi.WorkingDirectory = Path.GetDirectoryName(corePath);
                    psi.EnvironmentVariables["VB_INSTALL_DIR"] = dir;
                    Process proc = Process.Start(psi);
                    if (proc == null) return D("ok", false, "error", "无法启动核心安装程序：未知错误");

                    DirStats beforeTick = latestStats;
                    while (!proc.WaitForExit(350))
                    {
                        DirStats st = GetDirStats(dir);
                        latestStats = st;
                        int elapsed = Environment.TickCount - installStarted;
                        double percent = Math.Min(97.0, 68 + 29 * (1 - Math.Exp(-elapsed / 13000.0)));
                        bool wrote = st.files > beforeTick.files || st.bytes != beforeTick.bytes;
                        string phase = elapsed < 450 ? "准备安装环境" : (wrote ? "正在写入程序文件" : "正在关闭运行中的 VideoBox");
                        emit(D("phase", phase, "percent", Math.Round(percent * 10) / 10.0,
                               "bytes", Math.Max(0, st.bytes - initialStats.bytes), "totalBytes", st.bytes, "files", st.files));
                        beforeTick = st;
                    }
                    int code = proc.ExitCode;
                    latestStats = GetDirStats(dir);
                    if (code == 0 && File.Exists(exePath))
                    {
                        emit(D("phase", "安装完成", "percent", 100, "bytes", Math.Max(0, latestStats.bytes - initialStats.bytes),
                               "totalBytes", latestStats.bytes, "files", latestStats.files));
                        try { if (File.Exists(corePath)) File.Delete(corePath); } catch { }
                        return D("ok", true, "dir", dir);
                    }
                    if (code == 0)
                    {
                        return D("ok", false, "error", "安装程序已结束，但未找到 VideoBox.exe，请重试或更换安装位置");
                    }
                    if (attempt < 3)
                    {
                        emit(D("phase", "正在重试安装", "percent", Math.Min(97, 68 + attempt * 6), "bytes", 0L, "totalBytes", latestStats.bytes, "files", latestStats.files));
                        Sleep(1100 * attempt);
                        StopRunningVideoBox();
                        ClearLegacyUninstallRegistry();
                        continue;
                    }
                    string errMsg = (code == unchecked((int)3221225477) || code == -1073741819)
                        ? "核心安装程序异常退出（访问冲突 0xC0000005），已自动重试 " + attempt + " 次仍未成功；请重启电脑后再试"
                        : "核心安装程序异常退出（代码 " + code + "），已自动重试 " + attempt + " 次仍未成功，请稍后重试";
                    emit(D("phase", currentPhase, "percent", currentPercent, "bytes", 0L, "totalBytes", latestStats.bytes, "files", latestStats.files));
                    return D("ok", false, "error", errMsg);
                }
            }
            catch (InstallException ex)
            {
                return D("ok", false, "error", ex.Message);
            }
            catch (Exception ex)
            {
                return D("ok", false, "error", "安装过程中出现未知异常：" + ex.Message);
            }
            finally
            {
                installing = false;
            }
        }

        public Dictionary<string, object> LaunchApp(string dirInput)
        {
            ValidateResult check = ValidateDir(dirInput, false);
            if (!check.ok) return D("ok", false, "error", check.error);
            string exe = Path.Combine(check.dir, "VideoBox.exe");
            if (!File.Exists(exe)) return D("ok", false, "error", "未找到 VideoBox.exe，请重新安装");
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo(exe);
                psi.UseShellExecute = true;
                psi.WorkingDirectory = check.dir;
                Process.Start(psi);
                return D("ok", true);
            }
            catch (Exception ex)
            {
                return D("ok", false, "error", "无法启动 VideoBox：" + ex.Message);
            }
        }
    }
}