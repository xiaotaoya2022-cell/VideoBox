using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace VideoBoxSetupOnline
{
    /// <summary>
    /// 启动加载衬底（独立置顶无激活窗体，覆盖在 WebView2 之上）：
    /// WebView2 在首帧绘制前是空白的，且无法用同窗口内的控件遮挡（airspace），因此用独立窗体绘制品牌化加载画面，
    /// 等 WebView2 页面就绪且已渲染后再关闭衬底，彻底消除启动白屏。
    /// </summary>
    class CoverForm : Form
    {
        readonly Manifest manifest;
        readonly float scale;

        public CoverForm(Manifest manifest, float scale, Rectangle bounds)
        {
            this.manifest = manifest;
            this.scale = scale;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            TopMost = true;
            Bounds = bounds;
            BackColor = Color.FromArgb(247, 249, 253);
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            ApplyRoundedRegion();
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
                return cp;
            }
        }

        void ApplyRoundedRegion()
        {
            try
            {
                int r = (int)Math.Round(16 * scale);
                using (GraphicsPath path = new GraphicsPath())
                {
                    int w = Width, h = Height;
                    path.AddArc(0, 0, r * 2, r * 2, 180, 90);
                    path.AddArc(w - r * 2 - 1, 0, r * 2, r * 2, 270, 90);
                    path.AddArc(w - r * 2 - 1, h - r * 2 - 1, r * 2, r * 2, 0, 90);
                    path.AddArc(0, h - r * 2 - 1, r * 2, r * 2, 90, 90);
                    path.CloseFigure();
                    Region = new Region(path);
                }
            }
            catch { }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            Graphics g = e.Graphics;
            int w = Width, h = Height;
            float s = scale;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Color.FromArgb(247, 249, 253));
            int leftW = (int)Math.Round(276 * s);
            using (LinearGradientBrush br = new LinearGradientBrush(new Rectangle(0, 0, leftW + 1, h), Color.FromArgb(10, 24, 46), Color.FromArgb(6, 16, 34), 90f))
            {
                g.FillRectangle(br, 0, 0, leftW, h);
            }
            // 左侧品牌面板
            try
            {
                using (Icon ic = Icon.ExtractAssociatedIcon(Application.ExecutablePath))
                {
                    if (ic != null)
                    {
                        using (Bitmap bmp = ic.ToBitmap())
                        {
                            int lx = (int)Math.Round(30 * s);
                            int ly = (int)Math.Round(42 * s);
                            int lsize = (int)Math.Round(64 * s);
                            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                            g.DrawImage(bmp, lx, ly, lsize, lsize);
                        }
                    }
                }
            }
            catch { }
            using (Font fBrand = new Font("Segoe UI", 21 * s, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Font fSub = new Font("Microsoft YaHei UI", 11 * s, FontStyle.Regular, GraphicsUnit.Pixel))
            using (Font fTag = new Font("Microsoft YaHei UI", 12 * s, FontStyle.Regular, GraphicsUnit.Pixel))
            using (Font fFoot = new Font("Segoe UI", 10.5f * s, FontStyle.Regular, GraphicsUnit.Pixel))
            using (Font fHint = new Font("Microsoft YaHei UI", 12.5f * s, FontStyle.Regular, GraphicsUnit.Pixel))
            using (SolidBrush white = new SolidBrush(Color.FromArgb(255, 255, 255)))
            using (SolidBrush dim = new SolidBrush(Color.FromArgb(168, 192, 226)))
            using (SolidBrush dimmer = new SolidBrush(Color.FromArgb(120, 148, 190)))
            using (SolidBrush text2 = new SolidBrush(Color.FromArgb(100, 116, 139)))
            {
                int tx = (int)Math.Round(30 * s);
                g.DrawString("VideoBox", fBrand, white, tx, 120 * s);
                using (SolidBrush pill = new SolidBrush(Color.FromArgb(36, 56, 92)))
                using (GraphicsPath pillPath = RoundRect(new Rectangle(tx, (int)(158 * s), (int)(112 * s), (int)(24 * s)), (int)(12 * s)))
                {
                    g.FillPath(pill, pillPath);
                    g.DrawString("v" + manifest.version + " · Windows x64", fFoot, white, tx + 10 * s, 163 * s);
                }
                g.DrawString("把视频装进盒子，", fTag, white, tx, 202 * s);
                g.DrawString("下载、解析与创作随手可用。", fTag, white, tx, 226 * s);
                g.DrawString("VideoBox Setup", fFoot, dimmer, tx, h - 40 * s);
            }
            // 右侧加载提示（与安装界面同底色，不刺眼）
            StringFormat center = new StringFormat();
            center.Alignment = StringAlignment.Center;
            center.LineAlignment = StringAlignment.Center;
            Rectangle rightRect = new Rectangle(leftW, 0, Math.Max(1, w - leftW), h);
            using (Font fHint = new Font("Microsoft YaHei UI", 12.5f * s, FontStyle.Regular, GraphicsUnit.Pixel))
            using (SolidBrush text2 = new SolidBrush(Color.FromArgb(100, 116, 139)))
            {
                g.DrawString("正在准备安装界面…", fHint, text2, rightRect, center);
            }
        }

        static GraphicsPath RoundRect(Rectangle r, int radius)
        {
            GraphicsPath p = new GraphicsPath();
            int d = radius * 2;
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }
    }

    /// <summary>无边框 WebView2 窗口：原样承载 installer/ui 安装界面，经 postMessage RPC 与 InstallEngine 通信。</summary>
    class HostForm : Form
    {
        [DllImport("user32.dll")]
        static extern bool ReleaseCapture();
        [DllImport("user32.dll")]
        static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);
        [DllImport("user32.dll")]
        static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")]
        static extern bool BringWindowToTop(IntPtr hWnd);
        [DllImport("user32.dll")]
        static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
        [DllImport("user32.dll")]
        static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
        [DllImport("user32.dll")]
        static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
        [DllImport("user32.dll")]
        static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")]
        static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
        [DllImport("kernel32.dll")]
        static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")]
        static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        readonly Manifest manifest;
        readonly string uiDir;
        readonly string cacheDir;
        readonly InstallEngine engine;
        readonly JavaScriptSerializer js = new JavaScriptSerializer();
        WebView2 webView;
        float dpiScale = 1f;
        bool initialized = false;
        bool initStarted = false;
        bool coverHidden = false;
        bool paintPolling = false;
        int pollTicks = 0;
        System.Windows.Forms.Timer hideTimer;
        System.Windows.Forms.Timer paintTimer;
        CoverForm cover;
        System.Threading.Timer unTopMostTimer;

        public HostForm(Manifest manifest, string uiDir, string cacheDir)
        {
            this.manifest = manifest;
            this.uiDir = uiDir;
            this.cacheDir = cacheDir;
            this.engine = new InstallEngine(manifest, cacheDir);

            Text = "安装 VideoBox";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            MaximizeBox = false;
            MinimizeBox = false;
            ShowInTaskbar = true;
            BackColor = Color.FromArgb(247, 249, 253);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            try
            {
                using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) { dpiScale = g.DpiX / 96f; }
            }
            catch { dpiScale = 1f; }
            if (dpiScale <= 0.5f || dpiScale > 4f) dpiScale = 1f;
            Size = new Size((int)Math.Round(844 * dpiScale), (int)Math.Round(580 * dpiScale));
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            Location = new Point(wa.Left + (wa.Width - Width) / 2, wa.Top + (wa.Height - Height) / 2);
            SetRoundedRegion();

            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            webView.DefaultBackgroundColor = Color.FromArgb(247, 249, 253);
            Controls.Add(webView);

            FormClosing += OnFormClosing;
            Shown += delegate
            {
                if (!initStarted)
                {
                    initStarted = true;
                    StartInit();
                }
            };
            Resize += delegate { if (!initialized) SetRoundedRegion(); };
        }

        public float ScaleFactor
        {
            get { return dpiScale; }
        }

        public void AttachCover(CoverForm c)
        {
            cover = c;
        }

        void SetRoundedRegion()
        {
            try
            {
                int r = (int)Math.Round(16 * dpiScale);
                using (GraphicsPath path = new GraphicsPath())
                {
                    int w = Width, h = Height;
                    path.AddArc(0, 0, r * 2, r * 2, 180, 90);
                    path.AddArc(w - r * 2 - 1, 0, r * 2, r * 2, 270, 90);
                    path.AddArc(w - r * 2 - 1, h - r * 2 - 1, r * 2, r * 2, 0, 90);
                    path.AddArc(0, h - r * 2 - 1, r * 2, r * 2, 90, 90);
                    path.CloseFigure();
                    Region = new Region(path);
                }
            }
            catch { }
        }

        void StopPaintPolling()
        {
            paintPolling = false;
            try
            {
                if (paintTimer != null) { paintTimer.Stop(); paintTimer.Dispose(); paintTimer = null; }
            }
            catch { }
        }

        void HideCover()
        {
            if (coverHidden || IsDisposed) return;
            coverHidden = true;
            StopPaintPolling();
            try
            {
                if (hideTimer != null) { hideTimer.Stop(); hideTimer.Dispose(); hideTimer = null; }
            }
            catch { }
            try
            {
                if (cover != null)
                {
                    cover.Hide();
                    cover.Dispose();
                    cover = null;
                }
            }
            catch { }
            // 衬底是置顶窗口，撤掉它时主窗口可能落在其他软件窗口后面；强制把主窗口提到最前并抢回前台，随后取消置顶
            try
            {
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                ShowInTaskbar = true;
                Show();
                ForceWindowFront(Handle);
                try { File.AppendAllText(Path.Combine(cacheDir, "front.log"), "HideCover->ForceWindowFront called\n"); } catch { }
            }
            catch (Exception ex)
            {
                try { File.AppendAllText(Path.Combine(cacheDir, "front.log"), "HideCover error: " + ex + "\n"); } catch { }
            }
        }

        void ForceWindowFront(IntPtr h)
        {
            LogFront("ForceWindowFront enter");
            try
            {
                IntPtr fg = GetForegroundWindow();
                uint fgPid;
                uint fgTid = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out fgPid) : 0;
                uint curTid = GetCurrentThreadId();
                if (fgTid != 0 && fgTid != curTid) AttachThreadInput(curTid, fgTid, true);
                ShowWindow(h, 5); // SW_SHOW
                // HWND_TOPMOST = -1；SWP_NOSIZE 0x1 | SWP_NOMOVE 0x2 | SWP_SHOWWINDOW 0x40
                bool topOk = SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
                bool bringOk = BringWindowToTop(h);
                bool fgOk = SetForegroundWindow(h);
                SwitchToThisWindow(h, true);
                Activate();
                if (fgTid != 0 && fgTid != curTid) AttachThreadInput(curTid, fgTid, false);
                LogFront("ForceWindowFront done topOk=" + topOk + " bringOk=" + bringOk + " fgOk=" + fgOk + " stamp=" + GetWindowLongStyle(h).ToString("X"));
            }
            catch (Exception ex) { LogFront("ForceWindowFront first err: " + ex.Message); }
            // 稍后取消置顶（独立线程定时器，必须保存引用防止被 GC 回收）；此时窗口已在最前并持有焦点
            try
            {
                if (unTopMostTimer != null) { try { unTopMostTimer.Dispose(); } catch { } }
                unTopMostTimer = new System.Threading.Timer(delegate
                {
                    try
                    {
                        try { unTopMostTimer.Dispose(); } catch { }
                        unTopMostTimer = null;
                        LogFront("untop timer fired");
                        PostToUi(delegate
                        {
                            try
                            {
                                // HWND_NOTOPMOST = -2；注意不能带 SWP_NOZORDER，否则 hWndInsertAfter 会被忽略无法取消置顶
                                bool ok = SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002);
                                LogFront("untop ok=" + ok + " style=0x" + GetWindowLongStyle(h).ToString("X"));
                            }
                            catch (Exception ex2) { LogFront("untop err: " + ex2.Message); }
                        });
                    }
                    catch (Exception ex3) { LogFront("untop cb err: " + ex3.Message); }
                }, null, 320, System.Threading.Timeout.Infinite);
            }
            catch (Exception ex4) { LogFront("timer create err: " + ex4.Message); }
        }

        void LogFront(string msg)
        {
            try { File.AppendAllText(Path.Combine(cacheDir, "front.log"), "[" + Environment.TickCount + "] " + msg + "\n"); } catch { }
        }

        [DllImport("user32.dll")]
        static extern int GetWindowLong(IntPtr hWnd, int nIndex);

        static int GetWindowLongStyle(IntPtr h)
        {
            try { return GetWindowLong(h, -20); } catch { return 0; }
        }

        /// <summary>轮询 WebView2 预览：确认首帧已经真实绘制出来（预览图不再是空白底色）后再撤掉加载衬底。</summary>
        void StartPaintPolling()
        {
            PostToUi(delegate
            {
                if (coverHidden || paintPolling || IsDisposed) return;
                paintPolling = true;
                pollTicks = 0;
                try
                {
                    paintTimer = new System.Windows.Forms.Timer();
                    paintTimer.Interval = 80;
                    paintTimer.Tick += delegate
                    {
                        pollTicks++;
                        if (pollTicks > 45)
                        {
                            // 兜底：长时间检测不到也撤掉衬底，避免用户一直卡在加载画面
                            StopPaintPolling();
                            HideCover();
                            return;
                        }
                        TryCapturePreview();
                    };
                    paintTimer.Start();
                    TryCapturePreview();
                }
                catch { }
            });
        }

        void TryCapturePreview()
        {
            try
            {
                CoreWebView2 core = webView != null && !webView.IsDisposed ? webView.CoreWebView2 : null;
                if (core == null) return;
                MemoryStream ms = new MemoryStream();
                Task t = core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, ms);
                t.ContinueWith(delegate(Task tt)
                {
                    long len = 0;
                    try { len = ms.Length; } catch { }
                    try { ms.Dispose(); } catch { }
                    if (tt.IsFaulted) return;
                    // 纯色空白帧的 PNG 极小（<8KB）；真实安装界面（含侧栏、文字、图标）PNG 远大于此
                    if (len >= 18000)
                    {
                        PostToUi(delegate
                        {
                            if (!coverHidden) HideCover();
                        });
                    }
                });
            }
            catch { }
        }

        void SchedulePaintCheck(int delayMs)
        {
            PostToUi(delegate
            {
                if (coverHidden || IsDisposed) return;
                if (hideTimer == null)
                {
                    hideTimer = new System.Windows.Forms.Timer();
                    hideTimer.Interval = Math.Max(30, delayMs);
                    hideTimer.Tick += delegate
                    {
                        try { hideTimer.Stop(); hideTimer.Dispose(); } catch { }
                        hideTimer = null;
                        StartPaintPolling();
                    };
                }
                else if (delayMs < hideTimer.Interval)
                {
                    hideTimer.Interval = Math.Max(30, delayMs);
                }
                if (!hideTimer.Enabled) hideTimer.Start();
            });
        }

        void StartInit()
        {
            string udf = Path.Combine(cacheDir, "webview2-data");
            try
            {
                // 关闭 Chromium 原生窗口遮挡节流：即使被加载衬底盖住也持续渲染首帧，撤掉衬底时立即是完整界面
                CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions("--disable-features=CalculateNativeWinOcclusion");
                Task<CoreWebView2Environment> task = CoreWebView2Environment.CreateAsync(null, udf, options);
                task.ContinueWith(delegate(Task<CoreWebView2Environment> t)
                {
                    if (t.IsFaulted)
                    {
                        Exception ex = t.Exception != null ? t.Exception.GetBaseException() : new Exception("未知错误");
                        PostToUi(delegate { FailInit("WebView2 运行时初始化失败：" + ex.Message); });
                        return;
                    }
                    CoreWebView2Environment env = t.Result;
                    PostToUi(delegate
                    {
                        try
                        {
                            webView.CoreWebView2InitializationCompleted += OnWebViewInitialized;
                            webView.EnsureCoreWebView2Async(env);
                        }
                        catch (Exception ex)
                        {
                            FailInit("WebView2 初始化失败：" + ex.Message);
                        }
                    });
                });
            }
            catch (Exception ex)
            {
                FailInit("WebView2 初始化失败：" + ex.Message);
            }
        }

        void FailInit(string message)
        {
            if (IsDisposed) return;
            try
            {
                if (cover != null) { cover.Hide(); cover.Dispose(); cover = null; }
                coverHidden = true;
                StopPaintPolling();
            }
            catch { }
            MessageBox.Show(this, message + "\n\n请确认系统已安装 Microsoft Edge WebView2 运行时（Windows 10/11 通常自带）后重试。", "VideoBox 安装程序", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }

        void OnWebViewInitialized(object sender, CoreWebView2InitializationCompletedEventArgs e)
        {
            if (!e.IsSuccess)
            {
                FailInit("WebView2 控件初始化失败：" + (e.InitializationException != null ? e.InitializationException.Message : "未知错误"));
                return;
            }
            try
            {
                CoreWebView2 core = webView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.WebMessageReceived += OnWebMessage;
                core.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs args)
                {
                    // 兜底：即使页面 ready 消息丢失，导航完成后也会在短暂延迟后开始确认首帧并撤掉衬底
                    SchedulePaintCheck(380);
                };
                string indexPath = Path.Combine(uiDir, "index.html");
                core.Navigate(new Uri(indexPath).AbsoluteUri);
                initialized = true;
            }
            catch (Exception ex)
            {
                FailInit("加载安装界面失败：" + ex.Message);
            }
        }

        void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (engine.Installing)
            {
                e.Cancel = true;
                PostEvent("close-blocked", null);
            }
        }

        void PostToUi(Action action)
        {
            if (IsDisposed) return;
            try
            {
                if (InvokeRequired) BeginInvoke(action);
                else action();
            }
            catch { }
        }

        void PostEvent(string name, object payload)
        {
            if (!engine.Installing && name == "progress") return;
            PostToUi(delegate
            {
                try
                {
                    if (webView == null || webView.IsDisposed || webView.CoreWebView2 == null) return;
                    Dictionary<string, object> msg = new Dictionary<string, object>();
                    msg["type"] = "event";
                    msg["name"] = name;
                    msg["payload"] = payload;
                    webView.CoreWebView2.PostWebMessageAsJson(js.Serialize(msg));
                }
                catch { }
            });
        }

        void Reply(int id, object result)
        {
            PostToUi(delegate
            {
                try
                {
                    if (webView == null || webView.IsDisposed || webView.CoreWebView2 == null) return;
                    Dictionary<string, object> msg = new Dictionary<string, object>();
                    msg["type"] = "rpc-reply";
                    msg["id"] = id;
                    msg["result"] = result;
                    webView.CoreWebView2.PostWebMessageAsJson(js.Serialize(msg));
                }
                catch { }
            });
        }

        void ReplyError(int id, string error)
        {
            PostToUi(delegate
            {
                try
                {
                    if (webView == null || webView.IsDisposed || webView.CoreWebView2 == null) return;
                    Dictionary<string, object> msg = new Dictionary<string, object>();
                    msg["type"] = "rpc-reply";
                    msg["id"] = id;
                    msg["error"] = error;
                    webView.CoreWebView2.PostWebMessageAsJson(js.Serialize(msg));
                }
                catch { }
            });
        }

        void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string raw = null;
            try { raw = e.TryGetWebMessageAsString(); } catch { raw = null; }
            if (string.IsNullOrEmpty(raw)) return;
            Dictionary<string, object> msg;
            try { msg = js.Deserialize<Dictionary<string, object>>(raw); }
            catch { return; }
            if (msg == null) return;
            object typeObj;
            string type = msg.TryGetValue("type", out typeObj) ? Convert.ToString(typeObj) : "";
            if (type == "ready")
            {
                // 页面 load + 两帧绘制完成后再确认 WebView2 已真实绘制出首帧（预览非空白）才撤掉衬底
                SchedulePaintCheck(60);
                return;
            }
            if (type != "rpc") return;
            int id = 0;
            try { id = Convert.ToInt32(msg["id"]); } catch { return; }
            object mObj;
            string method = msg.TryGetValue("method", out mObj) ? Convert.ToString(mObj) : "";
            object[] args = new object[0];
            object aObj;
            if (msg.TryGetValue("args", out aObj) && aObj != null)
            {
                System.Collections.ArrayList al = aObj as System.Collections.ArrayList;
                if (al != null) args = al.ToArray();
                else if (aObj is object[]) args = (object[])aObj;
            }

            try
            {
                switch (method)
                {
                    case "getState":
                        Reply(id, engine.GetState());
                        break;
                    case "normalizeDir":
                        Reply(id, engine.NormalizeDir(StrArg(args, 0)));
                        break;
                    case "chooseDir":
                        Reply(id, ChooseDir(StrArg(args, 0)));
                        break;
                    case "dragWindow":
                        Reply(id, true);
                        ReleaseCapture();
                        SendMessage(Handle, 0xA1, 2, 0);
                        break;
                    case "close":
                        Reply(id, InstallEngine.D("ok", true));
                        if (engine.Installing) PostEvent("close-blocked", null);
                        else BeginInvoke((Action)Close);
                        break;
                    case "launchApp":
                        Reply(id, engine.LaunchApp(StrArg(args, 0)));
                        break;
                    case "install":
                        StartInstallAsync(id, args);
                        break;
                    default:
                        ReplyError(id, "未知方法：" + method);
                        break;
                }
            }
            catch (Exception ex)
            {
                ReplyError(id, ex.Message);
            }
        }

        void StartInstallAsync(int id, object[] args)
        {
            Dictionary<string, object> payloadDict = args.Length > 0 ? args[0] as Dictionary<string, object> : null;
            string dir = "";
            if (payloadDict != null)
            {
                object d;
                if (payloadDict.TryGetValue("dir", out d) && d != null) dir = Convert.ToString(d);
            }
            if (engine.Installing)
            {
                Reply(id, InstallEngine.D("ok", false, "error", "安装正在进行中，请稍候"));
                return;
            }
            Task.Factory.StartNew(delegate
            {
                Dictionary<string, object> result;
                try
                {
                    result = engine.Install(dir, delegate(Dictionary<string, object> p) { PostEvent("progress", p); });
                }
                catch (Exception ex)
                {
                    result = InstallEngine.D("ok", false, "error", "安装过程中出现未知异常：" + ex.Message);
                }
                Reply(id, result);
            });
        }

        Dictionary<string, object> ChooseDir(string currentDir)
        {
            if (engine.Installing) return InstallEngine.D("canceled", true);
            ValidateResult checkedRes = engine.ValidateDir(currentDir ?? "", false);
            string defaultPath = checkedRes.ok ? checkedRes.dir : engine.GetDefaultDir();
            using (FolderBrowserDialog fbd = new FolderBrowserDialog())
            {
                fbd.Description = "选择 VideoBox 安装位置";
                fbd.ShowNewFolderButton = true;
                try
                {
                    if (Directory.Exists(defaultPath)) fbd.SelectedPath = defaultPath;
                }
                catch { }
                if (fbd.ShowDialog(this) != DialogResult.OK) return InstallEngine.D("canceled", true);
                string picked = fbd.SelectedPath;
                Dictionary<string, object> normalized = engine.NormalizeDir(picked);
                string normDir = Convert.ToString(normalized["dir"]);
                bool auto = Convert.ToBoolean(normalized["autoCompleted"]);
                ValidateResult check = engine.ValidateDir(picked, false);
                if (!check.ok)
                {
                    return InstallEngine.D("canceled", false, "path", string.IsNullOrEmpty(check.dir) ? normDir : check.dir,
                                           "error", check.error, "autoCompleted", auto);
                }
                return InstallEngine.D("canceled", false, "path", check.dir, "autoCompleted", auto || check.autoCompleted);
            }
        }

        static string StrArg(object[] args, int index)
        {
            if (args == null || index >= args.Length || args[index] == null) return "";
            return Convert.ToString(args[index]);
        }
    }
}