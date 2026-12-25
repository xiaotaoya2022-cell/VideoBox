//! VideoBox 在线安装器（Rust 原生 GUI，无 WebView2、无启动过渡层）
//! 首帧即完整安装界面：窗口创建前同步完成清单解析、状态读取与字体/纹理加载。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod engine;
mod tokens_generated;

use tokens_generated as T;

use eframe::egui;
use egui::{
    pos2, vec2, Align2, Color32, CornerRadius, CursorIcon, FontData, FontDefinitions, FontFamily,
    FontId, Id, Pos2, Rect, Response, Sense, Stroke, StrokeKind, TextureHandle, TextureOptions,
    Ui, ViewportCommand,
};
use engine::{Existing, Manifest, Progress};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use std::cell::RefCell;
use std::collections::HashMap;
use std::ffi::c_void;
use std::fs;
use std::path::PathBuf;
use std::sync::mpsc;
use std::sync::Arc;
use std::time::{Duration, Instant};

#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(hwnd: *mut c_void, attr: u32, pv: *const c_void, cb: u32) -> i32;
}
#[link(name = "user32")]
extern "system" {
    fn GetWindowLongPtrW(hwnd: *mut c_void, index: i32) -> isize;
    fn SetWindowLongPtrW(hwnd: *mut c_void, index: i32, value: isize) -> isize;
    fn SetWindowPos(hwnd: *mut c_void, after: *mut c_void, x: i32, y: i32, cx: i32, cy: i32, flags: u32) -> i32;
}

/// 彻底去掉系统标题栏/可缩放边框（双保险，防止个别环境下 winit 的 undecorated 失效）
fn strip_native_frame(hwnd: *mut c_void) {
    const GWL_STYLE: i32 = -16;
    const WS_CAPTION: u32 = 0x00C0_0000;
    const WS_THICKFRAME: u32 = 0x0004_0000;
    const WS_MINIMIZEBOX: u32 = 0x0002_0000;
    const WS_MAXIMIZEBOX: u32 = 0x0001_0000;
    const WS_SYSMENU: u32 = 0x0008_0000;
    const WS_POPUP: u32 = 0x8000_0000;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_FRAMECHANGED: u32 = 0x0020;
    unsafe {
        let mut style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
        style &= !(WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU);
        style |= WS_POPUP;
        SetWindowLongPtrW(hwnd, GWL_STYLE, style as isize);
        SetWindowPos(hwnd, std::ptr::null_mut(), 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_FRAMECHANGED);
    }
}

const W: f32 = 844.0;
const H: f32 = 580.0;
const TB: f32 = 44.0;
const SB: f32 = 236.0;
const CONTENT_PAD: f32 = 34.0;

const MANIFEST_JSON: &str = include_str!(concat!(env!("OUT_DIR"), "/manifest.json"));
const LOGO_PNG: &[u8] = include_bytes!("../../ui/logo.png");

// ---------- 颜色 ----------
fn rgb(r: u8, g: u8, b: u8) -> Color32 {
    Color32::from_rgb(r, g, b)
}
fn rgba(r: u8, g: u8, b: u8, a: u8) -> Color32 {
    Color32::from_rgba_unmultiplied(r, g, b, a)
}
fn rgb3(c: (u8, u8, u8)) -> Color32 {
    Color32::from_rgb(c.0, c.1, c.2)
}
fn ink() -> Color32 { rgb3(T::INSTALLER_INK) }
fn text2() -> Color32 { rgb3(T::INSTALLER_TEXT2) }
fn text3() -> Color32 { rgb3(T::INSTALLER_TEXT3) }
fn text4() -> Color32 { rgb(148, 163, 184) }
fn line() -> Color32 { rgb(232, 236, 243) }
fn line_strong() -> Color32 { rgb(217, 223, 232) }
fn accent() -> Color32 { rgb3(T::BRAND_PRIMARY) }
fn accent2() -> Color32 { rgb3(T::BRAND_PRIMARY_DEEP) }
fn accent_soft() -> Color32 { mix(rgb(251, 252, 255), accent(), 0.085) }
fn err_c() -> Color32 { rgb3(T::INSTALLER_ERROR) }
fn ok_c() -> Color32 { rgb3(T::INSTALLER_SUCCESS) }

/// 在 sRGB 空间混合两个不透明颜色（避免低透明度叠加在 GPU 线性混合下被放大）
fn mix(a: Color32, b: Color32, t: f32) -> Color32 {
    let t = t.clamp(0.0, 1.0);
    let mixc = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * t).round().clamp(0.0, 255.0) as u8;
    rgb(mixc(a.r(), b.r()), mixc(a.g(), b.g()), mixc(a.b(), b.b()))
}

/// 以不透明同心圆模拟径向柔光（由外向内逐渐增强）
fn soft_glow(
    painter: &egui::Painter,
    clip: Rect,
    center: Pos2,
    radius: f32,
    base: Color32,
    tint: Color32,
    strength: f32,
    steps: usize,
) {
    let cp = painter.with_clip_rect(clip);
    for i in (0..steps).rev() {
        let k = i as f32 / (steps - 1).max(1) as f32; // 1 最外层 → 0 最内层
        let r = radius * (0.06 + 0.94 * k);
        let s = strength * (1.0 - k).powf(1.45);
        cp.circle_filled(center, r, mix(base, tint, s));
    }
}

fn fnt(size: f32, bold: bool) -> FontId {
    if bold {
        FontId::new(size, FontFamily::Name("vb-bold".into()))
    } else {
        FontId::new(size, FontFamily::Proportional)
    }
}

fn ease_out(t: f32) -> f32 {
    1.0 - (1.0 - t.clamp(0.0, 1.0)).powi(3)
}

fn fmt_bytes(n: i64) -> String {
    if n <= 0 {
        return "0 B".into();
    }
    let n = n as f64;
    if n < 1024.0 {
        format!("{} B", n.round() as i64)
    } else if n < 1024.0 * 1024.0 {
        let kb = n / 1024.0;
        if kb < 10.0 { format!("{:.1} KB", kb) } else { format!("{:.0} KB", kb) }
    } else {
        format!("{:.1} MB", n / 1024.0 / 1024.0)
    }
}

fn fmt_time(elapsed: Duration) -> String {
    let s = elapsed.as_secs();
    format!("{}:{:02}", s / 60, s % 60)
}

// ---------- 步骤 / 状态 ----------
#[derive(Clone, Copy, PartialEq, Eq)]
enum Step {
    Welcome,
    Installing,
    Done,
    Error,
}

enum Msg {
    Progress(Progress),
    Done(Result<String, String>),
}

struct App {
    manifest: Manifest,
    cache_dir: PathBuf,
    version: String,
    existing: Option<Existing>,
    dir_input: String,
    dir_tip: Option<String>,
    dir_error: Option<String>,
    dir_error_at: Option<Instant>,
    auto_run: bool,
    step: Step,
    step_changed: Instant,
    installing: bool,
    progress: Progress,
    shown_pct: f32,
    started_at: Instant,
    done_path: String,
    error_text: String,
    done_auto_run: bool,
    done_error: Option<String>,
    rx: Option<mpsc::Receiver<Msg>>,
    logo: Option<TextureHandle>,
    logo_small: Option<TextureHandle>,
    btn_cache: RefCell<HashMap<String, TextureHandle>>,
    frames: u32,
    close_shake_at: Option<Instant>,
    close_hover: bool,
    close_enabled: bool,
}

impl App {
    fn new(cc: &eframe::CreationContext<'_>) -> Self {
        setup_fonts(&cc.egui_ctx);
        setup_style(&cc.egui_ctx);
        let (logo, logo_small) = load_logo_textures(&cc.egui_ctx);
        let manifest: Manifest =
            serde_json::from_str(MANIFEST_JSON).unwrap_or_else(|_| Manifest {
                version: "2.0.0".into(),
                build_id: "fallback".into(),
                core_asset: String::new(),
                sha256: String::new(),
                size: 0,
                core_url: String::new(),
                mirrors: vec![],
                offline_asset: String::new(),
            });
        let cache_dir = engine::prepare_cache(&manifest).unwrap_or_else(|_| engine::local_app_data());
        let st = engine::get_state(&manifest);
        Self {
            version: st.version,
            existing: st.existing,
            dir_input: st.default_dir,
            manifest,
            cache_dir,
            dir_tip: None,
            dir_error: None,
            dir_error_at: None,
            auto_run: true,
            step: Step::Welcome,
            step_changed: Instant::now(),
            installing: false,
            progress: Progress { phase: "准备安装环境".into(), percent: 0.0, bytes: 0, total_bytes: 0, files: 0 },
            shown_pct: 0.0,
            started_at: Instant::now(),
            done_path: String::new(),
            error_text: String::new(),
            done_auto_run: true,
            done_error: None,
            rx: None,
            logo,
            logo_small,
            btn_cache: RefCell::new(HashMap::new()),
            frames: 0,
            close_shake_at: None,
            close_hover: false,
            close_enabled: true,
        }
    }

    fn go_step(&mut self, step: Step) {
        self.step = step;
        self.step_changed = Instant::now();
    }

    fn clear_dir_error(&mut self) {
        self.dir_error = None;
    }

    fn complete_dir_for_display(&mut self) {
        if self.dir_input.trim().is_empty() {
            return;
        }
        let norm = engine::normalize_dir(&self.dir_input);
        if norm.dir != self.dir_input {
            self.dir_input = norm.dir.clone();
        }
        if norm.auto_completed {
            self.dir_tip = Some(format!("已自动补全为 {}", norm.dir));
        }
    }

    fn choose_dir(&mut self) {
        if self.installing {
            return;
        }
        self.dir_error = None;
        self.dir_tip = None;
        let current = PathBuf::from(&self.dir_input);
        let start = if current.is_dir() {
            current
        } else {
            current.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| PathBuf::from("C:\\"))
        };
        if let Some(folder) = rfd::FileDialog::new().set_title("选择安装位置").set_directory(start).pick_folder() {
            self.dir_input = folder.to_string_lossy().to_string();
        }
    }

    fn start_install(&mut self) {
        if self.installing {
            return;
        }
        self.clear_dir_error();
        self.dir_tip = None;
        if self.dir_input.trim().is_empty() {
            self.dir_error = Some("请选择安装位置".into());
            self.dir_error_at = Some(Instant::now());
            return;
        }
        let norm = engine::normalize_dir(&self.dir_input);
        if norm.dir != self.dir_input {
            self.dir_input = norm.dir.clone();
        }
        if norm.auto_completed {
            self.dir_tip = Some(format!("已自动补全为 {}", norm.dir));
        }
        let dir = self.dir_input.trim().to_string();
        self.installing = true;
        self.close_enabled = false;
        self.started_at = Instant::now();
        self.shown_pct = 0.0;
        self.progress = Progress { phase: "准备安装环境".into(), percent: 0.0, bytes: 0, total_bytes: 0, files: 0 };
        self.go_step(Step::Installing);

        let (tx, rx) = mpsc::channel::<Msg>();
        let tx_prog = tx.clone();
        let manifest = self.manifest.clone();
        let cache_dir = self.cache_dir.clone();
        let dir_clone = dir.clone();
        std::thread::spawn(move || {
            let res = engine::install(&manifest, &cache_dir, &dir_clone, &mut |p| {
                let _ = tx_prog.send(Msg::Progress(p));
            });
            let _ = tx.send(Msg::Done(res));
        });
        self.rx = Some(rx);
    }

    fn poll_messages(&mut self) {
        let mut msgs = Vec::new();
        if let Some(rx) = self.rx.take() {
            loop {
                match rx.try_recv() {
                    Ok(m) => msgs.push(m),
                    Err(mpsc::TryRecvError::Empty) => {
                        self.rx = Some(rx);
                        break;
                    }
                    Err(mpsc::TryRecvError::Disconnected) => break,
                }
            }
        }
        for msg in msgs {
            match msg {
                Msg::Progress(p) => self.progress = p,
                Msg::Done(res) => {
                    self.installing = false;
                    self.close_enabled = true;
                    self.rx = None;
                    match res {
                        Ok(dir) => {
                            self.done_path = dir;
                            self.done_auto_run = self.auto_run;
                            self.done_error = None;
                            self.go_step(Step::Done);
                        }
                        Err(e) => {
                            self.error_text = if e.is_empty() { "安装未完成，请重试。".into() } else { e };
                            self.go_step(Step::Error);
                        }
                    }
                }
            }
        }
    }

    // ---------- 根布局 ----------
    fn paint(&mut self, ui: &mut Ui, painter: &egui::Painter, rect: Rect) {
        let ox = rect.left();
        let oy = rect.top();
        let p = |x: f32, y: f32| pos2(ox + x, oy + y);

        // 窗口底色（外框圆角由 DWM 原生裁切）
        painter.rect_filled(rect, CornerRadius::ZERO, rgb(248, 250, 253));

        // 内容区底色
        let content_rect = Rect::from_min_size(p(SB, TB), vec2(W - SB, H - TB));
        painter.rect_filled(content_rect, CornerRadius::ZERO, rgb(251, 252, 255));
        // 右上角淡蓝光晕（不透明同心圆，避免线性混合放大）
        soft_glow(
            painter,
            content_rect,
            p(W, TB),
            330.0,
            rgb(251, 252, 255),
            accent(),
            0.042,
            16,
        );

        self.paint_sidebar(ui, painter, &p);
        self.paint_titlebar(ui, painter, &p);

        let t = self.step_changed.elapsed().as_secs_f32() / 0.26;
        let dy = (1.0 - ease_out(t)) * 9.0;
        match self.step {
            Step::Welcome => self.paint_welcome(ui, painter, &p, dy),
            Step::Installing => self.paint_installing(ui, painter, &p, dy),
            Step::Done => self.paint_done(ui, painter, &p, dy),
            Step::Error => self.paint_error(ui, painter, &p, dy),
        }

        // 外描边
        painter.rect_stroke(
            rect,
            CornerRadius::ZERO,
            Stroke::new(1.0, rgb(222, 228, 238)),
            StrokeKind::Inside,
        );
    }

    fn paint_titlebar(&mut self, ui: &Ui, painter: &egui::Painter, p: &dyn Fn(f32, f32) -> Pos2) {
        let tb_rect = Rect::from_min_max(p(0.0, 0.0), p(W, TB));
        painter.rect_filled(tb_rect, CornerRadius::ZERO, rgb(251, 252, 255));
        painter.line_segment([p(0.0, TB - 0.5), p(W, TB - 0.5)], Stroke::new(1.0, rgb(232, 236, 243)));

        // Logo + 标题 + Setup 徽标
        if let Some(tex) = &self.logo_small {
            let lr = Rect::from_min_size(p(16.0, 13.0), vec2(18.0, 18.0));
            painter.image(tex.id(), lr, Rect::from_min_max(pos2(0.0, 0.0), pos2(1.0, 1.0)), Color32::WHITE);
        }
        painter.text(p(42.0, 22.0), Align2::LEFT_CENTER, "VideoBox 安装程序", fnt(12.5, true), text2());
        let badge_pos = p(170.0, 22.0);
        let badge_galley = painter.layout_no_wrap("Setup".into(), fnt(10.0, true), accent2());
        let bw = badge_galley.size().x + 14.0;
        let badge_rect = Rect::from_center_size(pos2(badge_pos.x + bw / 2.0, badge_pos.y), vec2(bw, 18.0));
        painter.rect_filled(badge_rect, CornerRadius::same(9), mix(rgb(251, 252, 255), accent(), 0.085));
        painter.rect_stroke(badge_rect, CornerRadius::same(9), Stroke::new(1.0, mix(rgb(251, 252, 255), accent(), 0.18)), StrokeKind::Inside);
        painter.galley(badge_rect.center() - badge_galley.size() / 2.0, badge_galley, accent2());

        // 关闭按钮
        let mut shake_dx = 0.0;
        if let Some(t0) = self.close_shake_at {
            let s = t0.elapsed().as_secs_f32() / 0.32;
            if s < 1.0 {
                let env = 1.0 - s;
                shake_dx = (s * std::f32::consts::PI * 6.0).sin() * 3.0 * env;
            } else {
                self.close_shake_at = None;
            }
        }
        let close_rect = Rect::from_min_size(p(W - 8.0 - 30.0 + shake_dx, 7.0), vec2(30.0, 30.0));
        let enabled = self.close_enabled && !self.installing;
        let close_resp = ui.interact(close_rect, Id::new("tb-close"), Sense::click());
        self.close_hover = enabled && close_resp.hovered();
        if enabled && close_resp.hovered() {
            painter.rect_filled(close_rect, CornerRadius::same(8), mix(rgb(251, 252, 255), rgb(239, 68, 68), 0.11));
        }
        let c_color = if !enabled {
            rgb(190, 197, 208)
        } else if close_resp.hovered() {
            rgb(220, 38, 38)
        } else {
            text3()
        };
        let cc = close_rect.center();
        let stroke = Stroke::new(1.5, c_color);
        painter.line_segment([cc + vec2(-3.6, -3.6), cc + vec2(3.6, 3.6)], stroke);
        painter.line_segment([cc + vec2(3.6, -3.6), cc + vec2(-3.6, 3.6)], stroke);
        if close_resp.clicked() {
            if self.installing {
                self.close_shake_at = Some(Instant::now());
                ui.ctx().request_repaint();
            } else {
                ui.ctx().send_viewport_cmd(ViewportCommand::Close);
            }
        }

        // 标题栏拖动区（避开关闭按钮）
        let drag_rect = Rect::from_min_max(p(0.0, 0.0), p(W - 50.0, TB));
        let drag_resp = ui.interact(drag_rect, Id::new("tb-drag"), Sense::click_and_drag());
        if drag_resp.drag_started() {
            ui.ctx().send_viewport_cmd(ViewportCommand::StartDrag);
        }
        if drag_resp.hovered() || drag_resp.dragged() {
            ui.ctx().set_cursor_icon(CursorIcon::Default);
        }

        // 自绘悬停提示
        if close_resp.hovered() {
            let tip = if enabled { "关闭" } else { "安装进行中，暂时无法关闭" };
            let galley = painter.layout_no_wrap(tip.into(), fnt(11.0, false), Color32::WHITE);
            let tw = galley.size().x + 16.0;
            let th = 24.0;
            let tr = Rect::from_min_size(p(W - 8.0 - tw, TB + 6.0), vec2(tw, th));
            painter.rect_filled(tr, CornerRadius::same(7), rgb(17, 24, 39));
            painter.galley(tr.center() - galley.size() / 2.0, galley, Color32::WHITE);
        }
    }

fn paint_sidebar(&self, _ui: &Ui, painter: &egui::Painter, p: &dyn Fn(f32, f32) -> Pos2) {
        let side = Rect::from_min_max(p(0.0, TB), p(SB, H));
        painter.rect_filled(side, CornerRadius::ZERO, rgb(11, 22, 44));
        let base_top = rgb3(T::INSTALLER_SIDEBAR_TOP);
        let base_mid = rgb3(T::INSTALLER_SIDEBAR_MID);
        let base_bot = rgb3(T::INSTALLER_SIDEBAR_BOTTOM);
        // 纵向渐变分层（不透明）
        let n = 64;
        for i in 0..n {
            let t = i as f32 / (n - 1) as f32;
            let col = if t < 0.5 {
                mix(base_top, base_mid, t * 2.0)
            } else {
                mix(base_mid, base_bot, (t - 0.5) * 2.0)
            };
            let top = TB + (H - TB) * i as f32 / n as f32;
            let bot = TB + (H - TB) * (i + 1) as f32 / n as f32 + 0.5;
            painter.rect_filled(Rect::from_min_max(p(0.0, top), p(SB, bot)), CornerRadius::ZERO, col);
        }
        // 顶部右侧蓝光 / 底部左侧淡蓝光（不透明同心圆）
        soft_glow(painter, side, p(208.0, 66.0), 240.0, rgb(12, 24, 46), rgb(59, 130, 246), 0.30, 26);
        soft_glow(painter, side, p(0.0, H), 210.0, rgb(16, 33, 63), rgb(14, 165, 233), 0.10, 16);

        // 网格线（只出现在侧栏上 70%，向下渐隐；不透明混合色）
        let grid_clip = Rect::from_min_max(p(0.0, TB), p(SB, TB + (H - TB) * 0.70));
        let clipped = painter.with_clip_rect(grid_clip);
        let grid_bottom = TB + (H - TB) * 0.70;
        let mut y = TB + 2.0;
        while y < grid_bottom {
            let fade = (1.0 - (y - TB) / (grid_bottom - TB)).clamp(0.0, 1.0);
            let col = mix(rgb(15, 30, 57), rgb(255, 255, 255), 0.024 * (0.22 + 0.78 * fade));
            clipped.line_segment([p(0.0, y), p(SB, y)], Stroke::new(1.0, col));
            y += 28.0;
        }
        let mut x = 0.0;
        while x < SB {
            clipped.line_segment([p(x, TB), p(x, grid_bottom)], Stroke::new(1.0, mix(rgb(13, 26, 51), rgb(255, 255, 255), 0.018)));
            x += 28.0;
        }
        // 右下角同心圆环（极淡，不抢底部文字）
        let clip_side = painter.with_clip_rect(side);
        let ring_c = p(246.0, H - 4.0);
        clip_side.circle_stroke(ring_c, 118.0, Stroke::new(1.0, mix(rgb(16, 33, 63), rgb(147, 197, 253), 0.075)));
        clip_side.circle_stroke(ring_c, 148.0, Stroke::new(1.0, mix(rgb(16, 33, 63), rgb(147, 197, 253), 0.028)));
        clip_side.circle_stroke(ring_c, 180.0, Stroke::new(1.0, mix(rgb(16, 33, 63), rgb(147, 197, 253), 0.014)));

        // Logo
        if let Some(tex) = &self.logo {
            let lr = Rect::from_min_size(p(20.0, 74.0), vec2(60.0, 60.0));
            painter.rect_stroke(
                lr.expand(1.0),
                CornerRadius::same(16),
                Stroke::new(1.0, mix(rgb(12, 24, 46), rgb(255, 255, 255), 0.1)),
                StrokeKind::Inside,
            );
            painter.image(tex.id(), lr, Rect::from_min_max(pos2(0.0, 0.0), pos2(1.0, 1.0)), Color32::WHITE);
        }
        painter.text(p(20.0, 148.0), Align2::LEFT_TOP, "VideoBox", fnt(24.0, true), Color32::WHITE);
        // 版本胶囊
        let ver = format!("v{} · Windows x64", self.version);
        let vg = painter.layout_no_wrap(ver, fnt(10.8, false), rgb(196, 211, 242));
        let vw = vg.size().x + 18.0;
        let vr = Rect::from_min_size(p(20.0, 190.0), vec2(vw, 24.0));
        painter.rect_filled(vr, CornerRadius::same(12), mix(rgb(13, 26, 51), rgb(255, 255, 255), 0.085));
        painter.rect_stroke(
            vr,
            CornerRadius::same(12),
            Stroke::new(1.0, mix(rgb(13, 26, 51), rgb(255, 255, 255), 0.14)),
            StrokeKind::Inside,
        );
        painter.galley(vr.center() - vg.size() / 2.0, vg, rgb(196, 211, 242));

        // 标语
        let tagline = "把视频装进盒子，\n下载、解析与创作随手可用。";
        let tagline_col = rgb(209, 217, 232);
        let tg = painter.layout(tagline.into(), fnt(13.8, false), tagline_col, 200.0);
        painter.galley(p(20.0, 228.0), tg, tagline_col);

        // 特性列表（贴近底部）
        let features = [
            "多平台视频解析与下载",
            "内置浏览器 · 强力去广告",
            "AI 总结 · 字幕 · 音视频工具",
        ];
        let row_h = 34.0;
        let gap = 8.0;
        let list_bottom = H - 62.0;
        let list_top = list_bottom - (row_h * 3.0 + gap * 2.0);
        for (i, feat) in features.iter().enumerate() {
            let y = list_top + i as f32 * (row_h + gap);
            let rr = Rect::from_min_size(p(20.0, y), vec2(SB - 40.0, row_h));
            painter.rect_filled(rr, CornerRadius::same(10), mix(rgb(16, 33, 63), rgb(255, 255, 255), 0.038));
            painter.rect_stroke(
                rr,
                CornerRadius::same(10),
                Stroke::new(1.0, mix(rgb(16, 33, 63), rgb(255, 255, 255), 0.045)),
                StrokeKind::Inside,
            );
            let ic = p(20.0 + 10.0 + 9.0, y + row_h / 2.0);
            let icon_rect = Rect::from_center_size(ic, vec2(18.0, 18.0));
            painter.rect_filled(icon_rect, CornerRadius::same(6), mix(rgb(16, 33, 63), rgb(147, 197, 253), 0.13));
            painter.rect_stroke(
                icon_rect,
                CornerRadius::same(6),
                Stroke::new(1.0, mix(rgb(16, 33, 63), rgb(147, 197, 253), 0.17)),
                StrokeKind::Inside,
            );
            let ic_col = rgb(147, 197, 253);
            painter.line_segment([ic + vec2(-3.4, 0.3), ic + vec2(-0.8, 2.6)], Stroke::new(1.6, ic_col));
            painter.line_segment([ic + vec2(-0.8, 2.6), ic + vec2(3.7, -2.4)], Stroke::new(1.6, ic_col));
            painter.text(
                p(20.0 + 37.0, y + row_h / 2.0),
                Align2::LEFT_CENTER,
                *feat,
                fnt(12.2, false),
                rgb(198, 208, 225),
            );
        }
        // footer
        painter.line_segment(
            [p(20.0, H - 46.0), p(SB - 20.0, H - 46.0)],
            Stroke::new(1.0, mix(rgb(16, 33, 63), rgb(255, 255, 255), 0.085)),
        );
        painter.text(
            p(20.0, H - 32.0),
            Align2::LEFT_CENTER,
            "VideoBox Setup",
            fnt(10.5, false),
            mix(rgb(16, 33, 63), rgb(255, 255, 255), 0.33),
        );
    }    // ---------- 欢迎页 ----------
    fn paint_welcome(&mut self, ui: &mut Ui, painter: &egui::Painter, p: &dyn Fn(f32, f32) -> Pos2, dy: f32) {
        let x0 = SB + CONTENT_PAD;
        let w = W - SB - CONTENT_PAD * 2.0;
        let mut y = TB + 28.0 + dy;

        // eyebrow
        let pill_text = format!("VideoBox {} · 适用于 Windows 10 / 11 x64", self.version);
        let pg = painter.layout_no_wrap(pill_text, fnt(11.2, true), accent2());
        let pw = pg.size().x + 22.0;
        let pr = Rect::from_min_size(p(x0, y), vec2(pw, 25.0));
        let bg = rgb(251, 252, 255);
        painter.rect_filled(pr, CornerRadius::same(13), accent_soft());
        painter.rect_stroke(pr, CornerRadius::same(13), Stroke::new(1.0, mix(bg, accent(), 0.18)), StrokeKind::Inside);
        painter.galley(pr.center() - pg.size() / 2.0, pg, accent2());
        y += 25.0 + 12.0;

        painter.text(p(x0, y), Align2::LEFT_TOP, "安装 VideoBox", fnt(28.0, true), ink());
        y += 36.0;

        let lede = "视频解析下载、内置嗅探浏览器、AI 总结与音视频工具，一次装好，马上开始使用。";
        let lg = painter.layout(lede.into(), fnt(13.2, false), text2(), 322.0);
        let lh = lg.size().y.max(44.0);
        painter.galley(p(x0, y), lg, text2());
        y += lh + 15.0;

        // 已安装提示
        if let Some(ex) = self.existing.clone() {
            let ver = if ex.version.is_empty() { "旧版本".to_string() } else { format!("v{}", ex.version) };
            let note = format!("检测到已安装 {}，将直接覆盖升级，并保留你的配置、下载记录与登录状态。", ver);
            let ng = painter.layout_no_wrap(note, fnt(12.2, false), rgb(30, 64, 175));
            let nh = (ng.size().y + 20.0).max(40.0);
            let nr = Rect::from_min_size(p(x0, y), vec2(w, nh));
            let bg = rgb(251, 252, 255);
            painter.rect_filled(nr, CornerRadius::same(10), mix(bg, accent(), 0.055));
            painter.rect_stroke(nr, CornerRadius::same(10), Stroke::new(1.0, mix(bg, accent(), 0.17)), StrokeKind::Inside);
            // info 图标
            let ic = p(x0 + 12.0 + 7.5, y + 10.0 + 8.0);
            painter.circle_stroke(ic, 6.2, Stroke::new(1.4, rgb(59, 130, 246)));
            painter.line_segment([ic + vec2(0.0, -0.6), ic + vec2(0.0, 3.8)], Stroke::new(1.6, rgb(59, 130, 246)));
            painter.circle_filled(ic + vec2(0.0, -3.2), 0.9, rgb(59, 130, 246));
            painter.galley(p(x0 + 12.0 + 15.0 + 8.0, y + (nh - ng.size().y) / 2.0), ng, rgb(30, 64, 175));
            y += nh + 20.0;
        } else {
            y += 5.0;
        }

        // 字段标签
        painter.text(p(x0, y), Align2::LEFT_TOP, "安装位置", fnt(12.4, true), text2());
        y += 24.0;

        // 路径卡片
        let mut shake_dx = 0.0;
        if let Some(t0) = self.dir_error_at {
            let s = t0.elapsed().as_secs_f32() / 0.3;
            if s < 1.0 {
                shake_dx = (s * std::f32::consts::PI * 4.0).sin() * 4.0 * (1.0 - s);
            }
        }
        let card_rect = Rect::from_min_size(p(x0 + shake_dx, y), vec2(w, 46.0));
        painter.rect_filled(card_rect, CornerRadius::same(12), Color32::WHITE);
        // 文件夹图标
        let fi = p(x0 + shake_dx + 14.0, y + 15.0);
        let folder_rect = Rect::from_min_size(fi, vec2(16.0, 15.0));
        painter.rect_stroke(folder_rect, CornerRadius::same(2), Stroke::new(1.3, text3()), StrokeKind::Inside);
        painter.line_segment([fi + vec2(2.0, -2.0), fi + vec2(6.5, -2.0)], Stroke::new(1.3, text3()));
        painter.line_segment([fi + vec2(6.5, -2.0), fi + vec2(8.0, 0.0)], Stroke::new(1.3, text3()));

        // 更改按钮（先绘制，输入框占其余宽度）
        let change_w = 68.0;
        let change_rect = Rect::from_min_size(p(x0 + shake_dx + w - 9.0 - change_w, y + 8.0), vec2(change_w, 30.0));
        let change_resp = self.soft_button(ui, painter, change_rect, "change-dir", "更改…", 12.0);
        if change_resp.clicked() {
            self.choose_dir();
        }

        // 输入框
        let text_x = x0 + shake_dx + 40.0;
        let text_w = w - 40.0 - 9.0 - change_w - 12.0 - 9.0;
        let text_rect = Rect::from_min_size(p(text_x, y + 11.0), vec2(text_w, 24.0));
        let te_resp = ui.put(
            text_rect,
            egui::TextEdit::singleline(&mut self.dir_input)
                .frame(false)
                .font(fnt(12.6, false))
                .text_color(ink())
                .vertical_align(egui::Align::Center)
                .margin(egui::Margin::same(0)),
        );
        if te_resp.changed() {
            self.clear_dir_error();
            self.dir_tip = None;
        }
        let enter = ui.input(|i| i.key_pressed(egui::Key::Enter));
        if te_resp.lost_focus() && enter && !self.installing {
            self.complete_dir_for_display();
        } else if te_resp.lost_focus() && !self.installing && self.dir_error.is_none() {
            // 失焦时同样补齐盘符根目录
            let norm = engine::normalize_dir(&self.dir_input);
            if norm.auto_completed {
                self.dir_input = norm.dir.clone();
                self.dir_tip = Some(format!("已自动补全为 {}", norm.dir));
            }
        }
        if te_resp.has_focus() {
            ui.ctx().set_cursor_icon(CursorIcon::Text);
        }

        // 路径卡片描边
        let bg = rgb(251, 252, 255);
        let border = if self.dir_error.is_some() {
            Stroke::new(1.5, mix(bg, err_c(), 0.5))
        } else if te_resp.has_focus() {
            Stroke::new(1.5, mix(bg, accent(), 0.35))
        } else {
            Stroke::new(1.0, line_strong())
        };
        if self.dir_error.is_some() {
            painter.rect_stroke(card_rect.expand(3.0), CornerRadius::same(15), Stroke::new(3.0, mix(bg, err_c(), 0.075)), StrokeKind::Inside);
        } else if te_resp.has_focus() {
            painter.rect_stroke(card_rect.expand(3.0), CornerRadius::same(15), Stroke::new(3.0, mix(bg, accent(), 0.095)), StrokeKind::Inside);
        }
        painter.rect_stroke(card_rect, CornerRadius::same(12), border, StrokeKind::Inside);
        y += 46.0 + 9.0;

        let hint = "自动关闭正在运行的 VideoBox · 升级安装保留配置、下载记录与登录状态 · 选择磁盘根目录（如 E:）自动补全为 E:\\VideoBox";
        let hg = painter.layout(hint.into(), fnt(11.4, false), text3(), w);
        let hh = hg.size().y;
        painter.galley(p(x0, y), hg, text3());
        y += hh + 6.0;

        if let Some(tip) = self.dir_tip.clone() {
            let tg = painter.layout(tip, fnt(11.8, false), accent2(), w);
            let th = tg.size().y;
            painter.galley(p(x0, y), tg, accent2());
            y += th + 2.0;
        }
        if let Some(err) = self.dir_error.clone() {
            let eg = painter.layout(err, fnt(11.8, false), err_c(), w);
            let eh = eg.size().y;
            painter.galley(p(x0, y), eg, err_c());
            y += eh + 2.0;
        }
        let _ = y;

        // 底部操作条
        let foot_line_y = H - 22.0 - 42.0 - 14.0;
        painter.line_segment([p(x0, foot_line_y), p(x0 + w, foot_line_y)], Stroke::new(1.0, line()));
        let cy = H - 22.0 - 21.0;
        // 复选框
        let check_label = "安装完成后立即运行 VideoBox";
        let check_resp = Self::checkbox(ui, painter, p(x0, cy), "auto-run", &mut self.auto_run, check_label);
        let _ = check_resp;

        // 按钮
        let primary_label = if self.existing.is_some() { "升级 VideoBox" } else { "安装 VideoBox" };
        let pw = self.primary_button_width(painter, primary_label, 13.0);
        let primary_rect = Rect::from_min_size(p(x0 + w - pw, H - 22.0 - 42.0), vec2(pw, 42.0));
        let primary_resp = self.primary_button(ui, painter, primary_rect, "install-btn", primary_label, 13.0);
        let gw = 76.0;
        let ghost_rect = Rect::from_min_size(p(x0 + w - pw - 9.0 - gw, H - 22.0 - 38.0 - 2.0), vec2(gw, 38.0));
        let ghost_resp = self.ghost_button(ui, painter, ghost_rect, "cancel-btn", "取消", 12.8);
        if primary_resp.clicked() {
            self.start_install();
        }
        if ghost_resp.clicked() {
            ui.ctx().send_viewport_cmd(ViewportCommand::Close);
        }
    }

    // ---------- 安装中 ----------
    fn paint_installing(&mut self, ui: &Ui, painter: &egui::Painter, p: &dyn Fn(f32, f32) -> Pos2, dy: f32) {
        let x0 = SB + CONTENT_PAD;
        let w = W - SB - CONTENT_PAD * 2.0;
        let mut y = TB + 28.0 + dy;
        let now = ui.input(|i| i.time) as f32;

        // eyebrow 胶囊（带脉冲点）
        let pill_text = "正在安装";
        let pg = painter.layout_no_wrap(pill_text.into(), fnt(11.2, true), accent2());
        let pw = pg.size().x + 34.0;
        let pr = Rect::from_min_size(p(x0, y), vec2(pw, 25.0));
        let bg = rgb(251, 252, 255);
        painter.rect_filled(pr, CornerRadius::same(13), accent_soft());
        painter.rect_stroke(pr, CornerRadius::same(13), Stroke::new(1.0, mix(bg, accent(), 0.18)), StrokeKind::Inside);
        let dot_c = p(x0 + 12.0 + 3.0, y + 12.5);
        painter.circle_filled(dot_c, 3.0, accent());
        let pulse = (now * 0.625) % 1.0;
        painter.circle_stroke(dot_c, 3.0 + pulse * 6.0, Stroke::new(1.2, mix(bg, accent(), 0.37 * (1.0 - pulse))));
        painter.galley(
            pos2(p(x0 + 12.0 + 6.0 + 6.0, y).x, y + (25.0 - pg.size().y) / 2.0),
            pg,
            accent2(),
        );
        y += 25.0 + 12.0;

        painter.text(p(x0, y), Align2::LEFT_TOP, "正在把 VideoBox 装好", fnt(24.0, true), ink());
        y += 33.0;

        let phase_text = if self.progress.phase.is_empty() {
            "准备安装环境…".to_string()
        } else if self.progress.phase.ends_with('…') || self.progress.phase.contains("准备") {
            self.progress.phase.clone()
        } else {
            format!("{}…", self.progress.phase)
        };
        painter.text(p(x0, y), Align2::LEFT_TOP, phase_text, fnt(13.2, false), text2());
        y += 22.0 + 24.0;

        // 进度轨道
        let track = Rect::from_min_size(p(x0, y), vec2(w, 8.0));
        painter.rect_filled(track, CornerRadius::same(4), mix(rgb(251, 252, 255), ink(), 0.075));
        let fill_w = w * (self.shown_pct / 100.0).clamp(0.0, 1.0);
        if fill_w > 1.0 {
            let fill = Rect::from_min_size(track.min, vec2(fill_w.max(8.0), 8.0));
            painter.rect_filled(fill, CornerRadius::same(4), rgb(37, 99, 235));
            // 三段渐变（#3b82f6 → #2563eb → #60a5fa），用不透明竖条带实现
            if fill.width() > 14.0 {
                let inner_l = fill.left() + 4.0;
                let inner_r = fill.right() - 4.0;
                let iw = inner_r - inner_l;
                let n = 28;
                for i in 0..n {
                    let t0 = i as f32 / n as f32;
                    let t1 = (i + 1) as f32 / n as f32;
                    let t = (t0 + t1) * 0.5;
                    let col = if t < 0.55 {
                        mix(rgb(59, 130, 246), rgb(37, 99, 235), t / 0.55)
                    } else {
                        mix(rgb(37, 99, 235), rgb(96, 165, 250), (t - 0.55) / 0.45)
                    };
                    let strip = Rect::from_min_max(
                        pos2(inner_l + iw * t0, fill.top()),
                        pos2(inner_l + iw * t1 + 0.4, fill.bottom()),
                    );
                    painter.rect_filled(strip, CornerRadius::ZERO, col);
                }
            }
            // 柔和流光扫过（由多段不透明混色带组成渐变，避免硬边色块）
            let cp = painter.with_clip_rect(fill);
            let sh = (now * 0.66) % 1.0;
            let span = 96.0;
            let center = fill.left() - span * 0.5 + sh * (fill.width() + span);
            let n = 16;
            for i in 0..n {
                let t = (i as f32 + 0.5) / n as f32;
                let peak = (1.0 - (2.0 * t - 1.0).abs()).powf(1.4);
                let col = mix(rgb(37, 99, 235), Color32::WHITE, 0.30 * peak);
                let sx = center - span * 0.5 + span * (i as f32 / n as f32);
                let band = Rect::from_min_size(pos2(sx, fill.top()), vec2(span / n as f32 + 0.5, fill.height()));
                cp.rect_filled(band, CornerRadius::ZERO, col);
            }
        }
        y += 8.0 + 10.0;

        // 百分比 + 已用时
        let pct_text = format!("{}", self.shown_pct.floor() as i32);
        let pct_g = painter.layout_no_wrap(pct_text, fnt(22.0, true), ink());
        let sign_g = painter.layout_no_wrap("%".into(), fnt(12.0, true), text3());
        let pct_size = pct_g.size();
        let sign_h = sign_g.size().y;
        painter.galley(p(x0, y), pct_g, ink());
        painter.galley(p(x0 + pct_size.x + 2.0, y + pct_size.y - sign_h - 2.0), sign_g, text3());

        let mut meta = format!("已用时 {}", fmt_time(self.started_at.elapsed()));
        let ph = self.progress.phase.as_str();
        if self.progress.bytes > 0 {
            let is_dl = ph.contains("下载") || ph.contains("连接") || ph.contains("校验") || ph.contains("获取安装包");
            if is_dl {
                if self.progress.total_bytes > 0 {
                    meta.push_str(&format!(
                        " · 已下载 {} / {}",
                        fmt_bytes(self.progress.bytes),
                        fmt_bytes(self.progress.total_bytes)
                    ));
                } else {
                    meta.push_str(&format!(" · 已下载 {}", fmt_bytes(self.progress.bytes)));
                }
            } else {
                meta.push_str(&format!(" · 已写入 {}", fmt_bytes(self.progress.bytes)));
            }
        }
        painter.text(p(x0 + w, y + 14.0), Align2::RIGHT_TOP, meta, fnt(11.6, false), text3());
        y += 28.0 + 18.0;

        // 安装位置框
        let box_r = Rect::from_min_size(p(x0, y), vec2(w, 58.0));
        painter.rect_filled(box_r, CornerRadius::same(12), Color32::WHITE);
        painter.rect_stroke(box_r, CornerRadius::same(12), Stroke::new(1.0, line()), StrokeKind::Inside);
        painter.text(p(x0 + 14.0, y + 10.0), Align2::LEFT_TOP, "安装位置", fnt(11.0, true), text3());
        let dg = painter.layout(self.dir_input.clone(), fnt(12.6, false), text2(), w - 28.0);
        painter.galley(p(x0 + 14.0, y + 27.0), dg, text2());
        let _ = y;

        // 底部提示
        let note_line_y = H - 22.0 - 50.0;
        painter.line_segment([p(x0, note_line_y), p(x0 + w, note_line_y)], Stroke::new(1.0, line()));
        let lock = p(x0 + 4.0, note_line_y + 18.0);
        painter.rect_stroke(Rect::from_min_size(lock, vec2(10.0, 6.5)), CornerRadius::same(2), Stroke::new(1.3, text3()), StrokeKind::Inside);
        painter.circle_stroke(lock + vec2(5.0, 0.0), 3.0, Stroke::new(1.3, text3()));
        let note = "请保持窗口打开，安装程序正在完成写入与收尾，通常需要几十秒。";
        let ng = painter.layout(note.into(), fnt(11.5, false), text3(), w - 24.0);
        painter.galley(p(x0 + 20.0, note_line_y + 12.0), ng, text3());

        ui.ctx().request_repaint_after(Duration::from_millis(50));
    }

    // ---------- 完成页 ----------
    fn paint_done(&mut self, ui: &Ui, painter: &egui::Painter, p: &dyn Fn(f32, f32) -> Pos2, dy: f32) {
        let x0 = SB + CONTENT_PAD;
        let w = W - SB - CONTENT_PAD * 2.0;
        let mut y = TB + 28.0 + dy;

        // 对勾徽章
        let bc = p(x0 + 28.0, y + 28.0);
        painter.circle_filled(bc, 28.0, rgb(236, 253, 245));
        painter.circle_stroke(bc, 27.5, Stroke::new(1.5, mix(rgb(251, 252, 255), ok_c(), 0.2)));
        let s = Stroke::new(3.0, ok_c());
        painter.line_segment([bc + vec2(-10.0, 0.0), bc + vec2(-2.5, 7.5)], s);
        painter.line_segment([bc + vec2(-2.5, 7.5), bc + vec2(11.0, -7.0)], s);
        y += 56.0 + 12.0;

        painter.text(p(x0, y), Align2::LEFT_TOP, "安装完成", fnt(24.0, true), ink());
        y += 34.0;
        painter.text(
            p(x0, y),
            Align2::LEFT_TOP,
            "VideoBox 已准备就绪，现在可以启动使用了。",
            fnt(13.2, false),
            text2(),
        );
        y += 22.0 + 16.0;

        // 已安装路径
        let box_r = Rect::from_min_size(p(x0, y), vec2(w, 58.0));
        painter.rect_filled(box_r, CornerRadius::same(12), Color32::WHITE);
        painter.rect_stroke(box_r, CornerRadius::same(12), Stroke::new(1.0, line()), StrokeKind::Inside);
        painter.text(p(x0 + 14.0, y + 10.0), Align2::LEFT_TOP, "已安装到", fnt(11.0, true), text3());
        let dg = painter.layout(self.done_path.clone(), fnt(12.6, false), text2(), w - 28.0);
        painter.galley(p(x0 + 14.0, y + 27.0), dg, text2());
        y += 58.0 + 12.0;

        // 绿色提示
        let gc = p(x0 + 7.0, y + 8.0);
        painter.circle_stroke(gc, 6.2, Stroke::new(1.4, ok_c()));
        painter.line_segment([gc + vec2(-2.8, 0.2), gc + vec2(-0.9, 2.1)], Stroke::new(1.6, ok_c()));
        painter.line_segment([gc + vec2(-0.9, 2.1), gc + vec2(2.9, -2.0)], Stroke::new(1.6, ok_c()));
        painter.text(
            p(x0 + 20.0, y + 8.0),
            Align2::LEFT_CENTER,
            "桌面快捷方式已创建，随时可以从桌面或开始菜单启动。",
            fnt(11.8, false),
            text3(),
        );
        let _ = y;

        if let Some(err) = self.done_error.clone() {
            painter.text(p(x0, H - 22.0 - 42.0 - 28.0), Align2::LEFT_BOTTOM, err, fnt(11.8, false), err_c());
        }

        let foot_line_y = H - 22.0 - 42.0 - 14.0;
        painter.line_segment([p(x0, foot_line_y), p(x0 + w, foot_line_y)], Stroke::new(1.0, line()));
        let cy = H - 22.0 - 21.0;
        Self::checkbox(ui, painter, p(x0, cy), "done-run", &mut self.done_auto_run, "立即运行 VideoBox");

        let pw = self.primary_button_width(painter, "完成", 13.0);
        let pr = Rect::from_min_size(p(x0 + w - pw, H - 22.0 - 42.0), vec2(pw, 42.0));
        if self.primary_button(ui, painter, pr, "done-btn", "完成", 13.0).clicked() {
            if self.done_auto_run {
                let exe = std::path::Path::new(&self.done_path).join("VideoBox.exe");
                if !exe.exists() {
                    self.done_error = Some("未找到 VideoBox.exe，请重新安装".into());
                } else {
                    // 先派发一个无窗口的自身副本作为延迟启动器，再立即关闭安装器：
                    // 用户感知为“点完即关”，由后台启动器在安装器退出后拉起 VideoBox
                    spawn_launch_helper(&self.done_path);
                    ui.ctx().send_viewport_cmd(ViewportCommand::Close);
                }
            } else {
                ui.ctx().send_viewport_cmd(ViewportCommand::Close);
            }
        }
    }

    // ---------- 失败页 ----------
    fn paint_error(&mut self, ui: &Ui, painter: &egui::Painter, p: &dyn Fn(f32, f32) -> Pos2, dy: f32) {
        let x0 = SB + CONTENT_PAD;
        let w = W - SB - CONTENT_PAD * 2.0;
        let mut y = TB + 28.0 + dy;

        let bc = p(x0 + 28.0, y + 28.0);
        painter.circle_filled(bc, 28.0, rgb(254, 242, 242));
        painter.circle_stroke(bc, 27.5, Stroke::new(1.5, mix(rgb(251, 252, 255), err_c(), 0.2)));
        painter.line_segment([bc + vec2(0.0, -8.0), bc + vec2(0.0, 2.5)], Stroke::new(2.4, err_c()));
        painter.circle_filled(bc + vec2(0.0, 7.2), 1.3, err_c());
        y += 56.0 + 12.0;

        painter.text(p(x0, y), Align2::LEFT_TOP, "安装未完成", fnt(24.0, true), ink());
        y += 34.0;
        let msg = if self.error_text.is_empty() { "安装过程中出现异常，请重试。" } else { self.error_text.as_str() };
        let eg = painter.layout(msg.to_string(), fnt(13.2, false), text2(), w);
        let eh = eg.size().y;
        painter.galley(p(x0, y), eg, text2());
        y += eh + 10.0;

        let foot_line_y = H - 22.0 - 42.0 - 14.0;
        painter.line_segment([p(x0, foot_line_y), p(x0 + w, foot_line_y)], Stroke::new(1.0, line()));
        let pw = self.primary_button_width(painter, "重试", 13.0);
        let pr = Rect::from_min_size(p(x0 + w - pw, H - 22.0 - 42.0), vec2(pw, 42.0));
        if self.primary_button(ui, painter, pr, "retry-btn", "重试", 13.0).clicked() {
            self.cleanup_retry();
        }
        let gw = 76.0;
        let gr = Rect::from_min_size(p(x0 + w - pw - 9.0 - gw, H - 22.0 - 38.0 - 2.0), vec2(gw, 38.0));
        if self.ghost_button(ui, painter, gr, "error-close-btn", "关闭", 12.8).clicked() {
            ui.ctx().send_viewport_cmd(ViewportCommand::Close);
        }
        let _ = y;
    }

    fn cleanup_retry(&mut self) {
        self.error_text.clear();
        self.dir_error = None;
        self.dir_tip = None;
        self.progress = Progress { phase: "准备安装环境".into(), percent: 0.0, bytes: 0, total_bytes: 0, files: 0 };
        self.shown_pct = 0.0;
        self.go_step(Step::Welcome);
    }

    // ---------- 控件 ----------
    fn primary_button_width(&self, painter: &egui::Painter, label: &str, size: f32) -> f32 {
        let g = painter.layout_no_wrap(label.into(), fnt(size, true), Color32::WHITE);
        (g.size().x + 44.0).max(124.0)
    }

    /// 生成圆角抗锯齿的 135° 渐变按钮贴图（按物理像素 1:1 光栅化，圆角边缘平滑、无拼接缝）
    fn primary_texture(&self, ctx: &egui::Context, rect: Rect, hovered: bool) -> TextureHandle {
        let ppp = ctx.pixels_per_point();
        let w = (rect.width() * ppp).round().max(8.0) as u32;
        let h = (rect.height() * ppp).round().max(8.0) as u32;
        let key = format!("{}x{}:{}", w, h, if hovered { 1 } else { 0 });
        if let Some(t) = self.btn_cache.borrow().get(&key) {
            return t.clone();
        }
        let radius = 10.0 * ppp;
        let top = if hovered { rgb(47, 109, 240) } else { rgb(37, 99, 235) };
        let bot = if hovered { rgb(30, 79, 216) } else { rgb(29, 78, 216) };
        let mut rgba = vec![0u8; (w * h * 4) as usize];
        let wf = w as f32;
        let hf = h as f32;
        for y in 0..h {
            for x in 0..w {
                let px = x as f32 + 0.5;
                let py = y as f32 + 0.5;
                // 圆角矩形 SDF
                let qx = (px - wf * 0.5).abs() - (wf * 0.5 - radius);
                let qy = (py - hf * 0.5).abs() - (hf * 0.5 - radius);
                let ax = qx.max(0.0);
                let ay = qy.max(0.0);
                let dist = (ax * ax + ay * ay).sqrt() + qx.max(qy).min(0.0) - radius;
                let cov = (0.5 - dist).clamp(0.0, 1.0);
                if cov <= 0.0 {
                    continue;
                }
                // 135° 线性渐变（左上亮 → 右下深）
                let t = ((px / wf) + (py / hf)) * 0.5;
                let mut col = mix(top, bot, t);
                // 顶部内高光 & 底部轻微压暗，增加材质感
                if py < 1.0 * ppp {
                    col = mix(col, Color32::WHITE, 0.18);
                } else if py > hf - 1.0 * ppp {
                    col = mix(col, bot, 0.55);
                }
                let idx = ((y * w + x) * 4) as usize;
                rgba[idx] = col.r();
                rgba[idx + 1] = col.g();
                rgba[idx + 2] = col.b();
                rgba[idx + 3] = (cov * 255.0).round() as u8;
            }
        }
        let image = egui::ColorImage::from_rgba_unmultiplied([w as usize, h as usize], &rgba);
        let tex = ctx.load_texture(format!("vb-btn-{}", key), image, TextureOptions::LINEAR);
        self.btn_cache.borrow_mut().insert(key, tex.clone());
        tex
    }

    fn primary_button(
        &self,
        ui: &Ui,
        painter: &egui::Painter,
        rect: Rect,
        id: &str,
        label: &str,
        size: f32,
    ) -> Response {
        let resp = ui.interact(rect, Id::new(id), Sense::click());
        let hovered = resp.hovered();
        let pressed = resp.is_pointer_button_down_on();
        if resp.hovered() {
            ui.ctx().set_cursor_icon(CursorIcon::PointingHand);
        }
        let off = if pressed { 1.0 } else { 0.0 };
        let r = rect.translate(vec2(0.0, off));
        if !pressed {
            // 柔和蓝色投影（低强度不透明混色，收敛在按钮下方，不产生硬边色块）
            let bg = rgb(251, 252, 255);
            let strengths = [0.050, 0.034, 0.020, 0.010, 0.004];
            for (i, s) in strengths.iter().enumerate() {
                let dy = 1.0 + i as f32 * 1.1;
                let rr = Rect::from_min_max(pos2(r.left(), r.top() + dy), pos2(r.right(), r.bottom() + dy));
                painter.rect_filled(rr, CornerRadius::same(10), mix(bg, accent(), *s));
            }
        }
        let tex = self.primary_texture(ui.ctx(), r, hovered && !pressed);
        painter.image(tex.id(), r, Rect::from_min_max(pos2(0.0, 0.0), pos2(1.0, 1.0)), Color32::WHITE);
        let g = painter.layout_no_wrap(label.into(), fnt(size, true), Color32::WHITE);
        painter.galley(r.center() - g.size() / 2.0, g, Color32::WHITE);
        resp
    }

    fn ghost_button(
        &self,
        ui: &Ui,
        painter: &egui::Painter,
        rect: Rect,
        id: &str,
        label: &str,
        size: f32,
    ) -> Response {
        let resp = ui.interact(rect, Id::new(id), Sense::click());
        let hovered = resp.hovered();
        let pressed = resp.is_pointer_button_down_on();
        if resp.hovered() {
            ui.ctx().set_cursor_icon(CursorIcon::PointingHand);
        }
        let off = if pressed { 1.0 } else { 0.0 };
        let r = rect.translate(vec2(0.0, off));
        if hovered {
            painter.rect_filled(r, CornerRadius::same(10), rgb(241, 245, 253));
        }
        painter.rect_stroke(
            r,
            CornerRadius::same(10),
            Stroke::new(1.0, if hovered { mix(rgb(251, 252, 255), ink(), 0.2) } else { line_strong() }),
            StrokeKind::Inside,
        );
        let col = if hovered { ink() } else { text2() };
        let g = painter.layout_no_wrap(label.into(), fnt(size, true), col);
        painter.galley(r.center() - g.size() / 2.0, g, col);
        resp
    }

    fn soft_button(
        &self,
        ui: &Ui,
        painter: &egui::Painter,
        rect: Rect,
        id: &str,
        label: &str,
        size: f32,
    ) -> Response {
        let resp = ui.interact(rect, Id::new(id), Sense::click());
        let hovered = resp.hovered();
        let pressed = resp.is_pointer_button_down_on();
        if resp.hovered() {
            ui.ctx().set_cursor_icon(CursorIcon::PointingHand);
        }
        let off = if pressed { 0.8 } else { 0.0 };
        let r = rect.translate(vec2(0.0, off));
        let fill = if hovered { rgb(243, 247, 255) } else { Color32::WHITE };
        let border = if hovered { mix(rgb(243, 247, 255), accent(), 0.32) } else { line_strong() };
        let col = if hovered { accent2() } else { ink() };
        painter.rect_filled(r, CornerRadius::same(8), fill);
        painter.rect_stroke(r, CornerRadius::same(8), Stroke::new(1.0, border), StrokeKind::Inside);
        let g = painter.layout_no_wrap(label.into(), fnt(size, true), col);
        painter.galley(r.center() - g.size() / 2.0, g, col);
        resp
    }

    fn checkbox(
        ui: &Ui,
        painter: &egui::Painter,
        pos: Pos2,
        id: &str,
        value: &mut bool,
        label: &str,
    ) -> Response {
        let g = painter.layout_no_wrap(label.into(), fnt(12.2, false), text2());
        let rect = Rect::from_min_size(pos2(pos.x, pos.y - 11.0), vec2(24.0 + g.size().x, 22.0));
        let resp = ui.interact(rect, Id::new(id), Sense::click());
        if resp.hovered() {
            ui.ctx().set_cursor_icon(CursorIcon::PointingHand);
        }
        if resp.clicked() {
            *value = !*value;
        }
        let box_rect = Rect::from_min_size(pos2(pos.x, pos.y - 8.0), vec2(16.0, 16.0));
        if *value {
            painter.rect_filled(box_rect, CornerRadius::same(5), accent());
            let s = Stroke::new(1.7, Color32::WHITE);
            painter.line_segment([box_rect.left_top() + vec2(3.6, 8.2), box_rect.left_top() + vec2(6.7, 11.2)], s);
            painter.line_segment([box_rect.left_top() + vec2(6.7, 11.2), box_rect.left_top() + vec2(12.3, 4.9)], s);
        } else {
            painter.rect_filled(box_rect, CornerRadius::same(5), Color32::WHITE);
            painter.rect_stroke(box_rect, CornerRadius::same(5), Stroke::new(1.5, rgb(203, 213, 225)), StrokeKind::Inside);
        }
        painter.galley(pos2(pos.x + 24.0, pos.y - g.size().y / 2.0), g, text2());
        resp
    }
}

impl eframe::App for App {
    fn clear_color(&self, _visuals: &egui::Visuals) -> [f32; 4] {
        [251.0 / 255.0, 252.0 / 255.0, 255.0 / 255.0, 1.0]
    }

    fn update(&mut self, ctx: &egui::Context, frame: &mut eframe::Frame) {
        self.frames += 1;

        // 隐藏状态下先完成首帧绘制（frame 1/2 在不可见窗口上呈现），再显示窗口：
        // 圆角交给 DWM 原生抗锯齿圆角（不再用 SetWindowRgn，避免硬切锯齿）
        if self.frames < 3 {
            ctx.request_repaint();
        }
        if self.frames == 2 || self.frames == 3 {
            if let Ok(handle) = frame.window_handle() {
                if let RawWindowHandle::Win32(w) = handle.as_raw() {
                    let hwnd = w.hwnd.get() as *mut c_void;
                    strip_native_frame(hwnd);
                    let pref: u32 = 2; // DWMWCP_ROUND
                    let _ = unsafe {
                        DwmSetWindowAttribute(hwnd, 33, &pref as *const u32 as *const c_void, 4)
                    };
                    let no_trans: u32 = 1; // DWMWA_TRANSITIONS_FORCEDISABLED
                    let _ = unsafe {
                        DwmSetWindowAttribute(hwnd, 3, &no_trans as *const u32 as *const c_void, 4)
                    };
                }
            }
        }
        if self.frames == 3 {
            let mon = ctx.input(|i| i.viewport().monitor_size).unwrap_or(vec2(1920.0, 1080.0));
            let pos = pos2(((mon.x - W) / 2.0).max(0.0), ((mon.y - H) / 2.0).max(0.0));
            ctx.send_viewport_cmd(ViewportCommand::OuterPosition(pos));
            ctx.send_viewport_cmd(ViewportCommand::Visible(true));
            ctx.send_viewport_cmd(ViewportCommand::Focus);
        }

        self.poll_messages();

        if self.installing {
            let target = self.progress.percent as f32;
            self.shown_pct += (target - self.shown_pct) * 0.28;
            if (target - self.shown_pct).abs() < 0.05 {
                self.shown_pct = target;
            }
            ctx.request_repaint_after(Duration::from_millis(33));
        } else if self.step == Step::Installing {
            ctx.request_repaint_after(Duration::from_millis(33));
        }
        if self.step_changed.elapsed() < Duration::from_millis(280) || self.close_shake_at.is_some() {
            ctx.request_repaint_after(Duration::from_millis(16));
        }

        // 关闭拦截：安装进行中、或 Esc 在安装中
        if ctx.input(|i| i.viewport().close_requested()) && self.installing {
            ctx.send_viewport_cmd(ViewportCommand::CancelClose);
            self.close_shake_at = Some(Instant::now());
        }
        if ctx.input(|i| i.key_pressed(egui::Key::Escape)) {
            if self.installing {
                self.close_shake_at = Some(Instant::now());
            } else {
                ctx.send_viewport_cmd(ViewportCommand::Close);
            }
        }

        egui::CentralPanel::default()
            .frame(egui::Frame::NONE)
            .show(ctx, |ui| {
                let rect = ui.max_rect();
                let painter = ui.painter().clone();
                self.paint(ui, &painter, rect);
            });
    }
}

fn setup_fonts(ctx: &egui::Context) {
    let mut fonts = FontDefinitions::default();
    let load = |name: &str| fs::read(format!("C:\\Windows\\Fonts\\{}", name)).unwrap_or_default();
    let seg = load("segoeui.ttf");
    let seg_b = load("segoeuib.ttf");
    let regular = load("msyh.ttc");
    let regular = if regular.is_empty() { load("simhei.ttf") } else { regular };
    let bold = load("msyhbd.ttc");
    let bold = if bold.is_empty() { load("simhei.ttf") } else { bold };

    let mut prop: Vec<String> = Vec::new();
    let mut mono: Vec<String> = Vec::new();
    let mut bold_family: Vec<String> = Vec::new();
    if !seg.is_empty() {
        fonts
            .font_data
            .insert("vb-segoe".to_owned(), Arc::new(FontData::from_owned(seg)));
        prop.push("vb-segoe".into());
        mono.push("vb-segoe".into());
    }
    if !seg_b.is_empty() {
        fonts
            .font_data
            .insert("vb-segoe-bold".to_owned(), Arc::new(FontData::from_owned(seg_b)));
        bold_family.push("vb-segoe-bold".into());
    }
    if !regular.is_empty() {
        fonts
            .font_data
            .insert("vb-regular".to_owned(), Arc::new(FontData::from_owned(regular)));
        prop.push("vb-regular".into());
        mono.push("vb-regular".into());
    }
    if !bold.is_empty() {
        fonts
            .font_data
            .insert("vb-bold-face".to_owned(), Arc::new(FontData::from_owned(bold)));
        bold_family.push("vb-bold-face".into());
    }
    // 默认字体作为兜底（emoji 等）
    for f in ["Ubuntu-Light", "NotoEmoji-Regular", "emoji-icon-font"] {
        if fonts.families.get(&FontFamily::Proportional).map(|v| v.contains(&f.to_string())).unwrap_or(false) {
            prop.push(f.into());
        }
    }
    if bold_family.is_empty() {
        bold_family = prop.clone();
    } else {
        bold_family.extend(prop.iter().cloned());
    }
    if !prop.is_empty() {
        fonts.families.insert(FontFamily::Proportional, prop);
    }
    if !mono.is_empty() {
        fonts.families.insert(FontFamily::Monospace, mono);
    }
    fonts
        .families
        .insert(FontFamily::Name("vb-bold".into()), bold_family);
    ctx.set_fonts(fonts);
}

fn setup_style(ctx: &egui::Context) {
    let mut style = (*ctx.style()).clone();
    style.visuals = egui::Visuals::light();
    style.visuals.panel_fill = Color32::TRANSPARENT;
    style.visuals.window_fill = Color32::TRANSPARENT;
    style.visuals.extreme_bg_color = Color32::TRANSPARENT;
    style.visuals.selection.bg_fill = rgb(226, 234, 253);
    style.visuals.selection.stroke = Stroke::new(1.0, accent());
    style.spacing.item_spacing = vec2(0.0, 0.0);
    style.spacing.window_margin = egui::Margin::same(0);
    ctx.set_style(style);
}

fn load_logo_textures(ctx: &egui::Context) -> (Option<TextureHandle>, Option<TextureHandle>) {
    let Ok(img) = image::load_from_memory(LOGO_PNG) else { return (None, None) };
    let img = img.to_rgba8();
    let ppp = ctx.pixels_per_point().max(1.0);
    // 按实际物理像素预缩放（Lanczos3），以 1:1 像素贴图，避免 GL 直接缩小 256px 源图导致的糊/锯齿
    let make = |logical: f32, name: &str| -> Option<TextureHandle> {
        let n = (logical * ppp).round().max(8.0) as u32;
        let resized = image::imageops::resize(&img, n, n, image::imageops::FilterType::Lanczos3);
        let color_image = egui::ColorImage::from_rgba_unmultiplied([n as usize, n as usize], resized.as_raw());
        Some(ctx.load_texture(name, color_image, TextureOptions::LINEAR))
    };
    let logo = make(60.0, "vb-logo");
    let logo_small = make(18.0, "vb-logo-small");
    (logo, logo_small)
}

fn window_icon() -> Option<egui::IconData> {
    let img = image::load_from_memory(LOGO_PNG).ok()?.to_rgba8();
    let (w, h) = img.dimensions();
    Some(egui::IconData { rgba: img.into_raw(), width: w, height: h })
}

fn spawn_launch_helper(dir: &str) {
    if let Ok(exe) = std::env::current_exe() {
        let mut cmd = std::process::Command::new(exe);
        cmd.arg("--launch-helper")
            .arg(dir)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000 | 0x0000_0008); // CREATE_NO_WINDOW | DETACHED_PROCESS
        }
        let _ = cmd.spawn();
    }
}

fn main() -> eframe::Result<()> {
    // 延迟启动器模式：安装器关闭后由这个无界面副本拉起已安装的 VideoBox
    let args: Vec<String> = std::env::args().collect();
    if args.len() >= 3 && args[1] == "--launch-helper" {
        std::thread::sleep(Duration::from_millis(420));
        let _ = engine::launch_app(&args[2]);
        return Ok(());
    }

    let manifest: Manifest = serde_json::from_str(MANIFEST_JSON).unwrap_or_else(|e| {
        eprintln!("安装清单解析失败：{}", e);
        std::process::exit(3);
    });

    // 自动化验证：VB_SETUP_AUTOTEST_DIR 时无界面直接执行下载校验与安装
    if let Ok(dir) = std::env::var("VB_SETUP_AUTOTEST_DIR") {
        if !dir.is_empty() {
            let code = engine::run_autotest(&manifest, &dir);
            std::process::exit(code);
        }
    }

    let mut viewport = egui::ViewportBuilder::default()
        .with_title("VideoBox 安装程序")
        .with_inner_size([W, H])
        .with_min_inner_size([W, H])
        .with_max_inner_size([W, H])
        .with_resizable(false)
        .with_decorations(false)
        .with_transparent(false)
        .with_visible(false)
        .with_taskbar(true);
    if let Some(icon) = window_icon() {
        viewport = viewport.with_icon(icon);
    }
    let options = eframe::NativeOptions {
        viewport,
        centered: false,
        ..Default::default()
    };
    eframe::run_native(
        "VideoBox 安装程序",
        options,
        Box::new(|cc| Ok(Box::new(App::new(cc)))),
    )
}