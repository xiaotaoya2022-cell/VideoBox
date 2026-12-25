using System;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace VideoBoxSetupOnline
{
    static class Program
    {
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool SetDllDirectory(string lpPathName);
        [DllImport("user32.dll")]
        static extern bool SetProcessDPIAware();

        [STAThread]
        static int Main(string[] args)
        {
            // 调试/自动化验证：VB_SETUP_AUTOTEST_DIR 指定目录时不显示界面，直接执行一遍下载校验与安装，把结果写入同目录 autotest.result
            string autoTestDir = Environment.GetEnvironmentVariable("VB_SETUP_AUTOTEST_DIR");
            if (!string.IsNullOrEmpty(autoTestDir))
            {
                return RunAutoTest(autoTestDir);
            }

            bool createdNew;
            using (Mutex mutex = new Mutex(true, "VideoBoxSetupOnline_SingleInstance", out createdNew))
            {
                if (!createdNew) return 0;
                AppDomain.CurrentDomain.AssemblyResolve += OnAssemblyResolve;
                try { SetProcessDPIAware(); } catch { }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                try
                {
                    RunForm();
                }
                catch (Exception ex)
                {
                    MessageBox.Show("安装程序启动失败：" + ex.Message, "VideoBox 安装程序", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return 1;
                }
            }
            return 0;
        }

        static string PrepareCacheDir(Manifest manifest)
        {
            string cacheDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "VideoBox Setup",
                "online-" + manifest.buildId);
            Directory.CreateDirectory(cacheDir);
            string uiDir = Path.Combine(cacheDir, "ui");
            if (!File.Exists(Path.Combine(uiDir, "index.html")))
            {
                if (Directory.Exists(uiDir)) Directory.Delete(uiDir, true);
                ExtractZipResource("ui.zip", uiDir);
            }
            string loaderPath = Path.Combine(cacheDir, "WebView2Loader.dll");
            if (!File.Exists(loaderPath))
            {
                File.WriteAllBytes(loaderPath, ReadResource("WebView2Loader.dll"));
            }
            SetDllDirectory(cacheDir);
            return cacheDir;
        }

        static int RunAutoTest(string dir)
        {
            try
            {
                Manifest manifest = Manifest.Parse(ReadResource("manifest.json"));
                string cacheDir = PrepareCacheDir(manifest);
                InstallEngine engine = new InstallEngine(manifest, cacheDir);
                string logPath = Path.Combine(cacheDir, "autotest.result");
                string lastPhase = "";
                double lastPercent = -1;
                System.Collections.Generic.Dictionary<string, object> res = engine.Install(dir, delegate(System.Collections.Generic.Dictionary<string, object> p)
                {
                    string phase = Convert.ToString(p["phase"]);
                    double pct = Convert.ToDouble(p["percent"]);
                    if (phase != lastPhase || Math.Abs(pct - lastPercent) >= 5)
                    {
                        lastPhase = phase;
                        lastPercent = pct;
                        try { File.AppendAllText(Path.Combine(cacheDir, "autotest.log"), "[" + pct.ToString("0.0") + "%] " + phase + "\n"); } catch { }
                    }
                });
                string outcome = "ok=" + res["ok"] + "\ndir=" + (res.ContainsKey("dir") ? res["dir"] : "") + "\nerror=" + (res.ContainsKey("error") ? res["error"] : "");
                File.WriteAllText(logPath, outcome);
                return Convert.ToBoolean(res["ok"]) ? 0 : 2;
            }
            catch (Exception ex)
            {
                try
                {
                    string cacheDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "VideoBox Setup");
                    File.WriteAllText(Path.Combine(cacheDir, "autotest.result"), "fatal=" + ex.ToString());
                }
                catch { }
                return 3;
            }
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        static void RunForm()
        {
            Manifest manifest = Manifest.Parse(ReadResource("manifest.json"));
            string cacheDir = PrepareCacheDir(manifest);

            bool hasRuntime = true;
            try
            {
                string ver = Microsoft.Web.WebView2.Core.CoreWebView2Environment.GetAvailableBrowserVersionString();
                if (string.IsNullOrEmpty(ver)) hasRuntime = false;
            }
            catch { hasRuntime = false; }
            if (!hasRuntime)
            {
                DialogResult r = MessageBox.Show(
                    "未检测到 Microsoft Edge WebView2 运行时（Windows 10/11 通常已自带）。\n是否打开微软官方页面下载运行时后再安装 VideoBox？",
                    "VideoBox 安装程序", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
                if (r == DialogResult.Yes)
                {
                    try { System.Diagnostics.Process.Start("https://go.microsoft.com/fwlink/p/?LinkId=2124703"); } catch { }
                }
                return;
            }

            HostForm form = new HostForm(manifest, Path.Combine(cacheDir, "ui"), cacheDir);
            // 先把品牌化加载衬底（置顶无激活）显示出来，再显示主窗体；主窗体的 WebView2 在衬底后方完成首帧后撤掉衬底
            CoverForm cover = new CoverForm(manifest, form.ScaleFactor, form.Bounds);
            form.AttachCover(cover);
            cover.Show();
            Application.Run(form);
        }

        static Assembly OnAssemblyResolve(object sender, ResolveEventArgs args)
        {
            string name = new AssemblyName(args.Name).Name + ".dll";
            if (name == "Microsoft.Web.WebView2.Core.dll" || name == "Microsoft.Web.WebView2.WinForms.dll")
            {
                try
                {
                    using (Stream s = typeof(Program).Assembly.GetManifestResourceStream(name))
                    {
                        if (s != null)
                        {
                            byte[] buf = new byte[s.Length];
                            int off = 0;
                            while (off < buf.Length)
                            {
                                int n = s.Read(buf, off, buf.Length - off);
                                if (n <= 0) break;
                                off += n;
                            }
                            return Assembly.Load(buf);
                        }
                    }
                }
                catch { }
            }
            return null;
        }

        public static byte[] ReadResource(string name)
        {
            using (Stream s = typeof(Program).Assembly.GetManifestResourceStream(name))
            {
                if (s == null) throw new Exception("缺少内嵌资源：" + name);
                using (MemoryStream ms = new MemoryStream())
                {
                    s.CopyTo(ms);
                    return ms.ToArray();
                }
            }
        }

        static void ExtractZipResource(string resName, string destDir)
        {
            string zipPath = destDir + ".zip";
            File.WriteAllBytes(zipPath, ReadResource(resName));
            Directory.CreateDirectory(destDir);
            System.IO.Compression.ZipFile.ExtractToDirectory(zipPath, destDir);
            try { File.Delete(zipPath); } catch { }
        }
    }
}