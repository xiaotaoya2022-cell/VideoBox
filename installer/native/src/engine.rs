//! 在线安装引擎：目录规范化/校验、并发探测下载源、断点续传、SHA-256 校验、调用核心 NSIS 安装器。
//! 与旧版 C# InstallEngine 行为保持一致。

use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};
use winreg::enums::*;
use winreg::RegKey;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const APP_GUID: &str = "4e6c9a81-3752-5a0d-98fa-adc85cde2f77";
const INSTALL_KEY: &str = "Software\\4e6c9a81-3752-5a0d-98fa-adc85cde2f77";
const UNINSTALL_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\4e6c9a81-3752-5a0d-98fa-adc85cde2f77";

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub version: String,
    #[serde(default)]
    pub build_id: String,
    #[serde(default)]
    pub core_asset: String,
    #[serde(default)]
    pub sha256: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub core_url: String,
    #[serde(default)]
    pub mirrors: Vec<String>,
    #[serde(default)]
    pub offline_asset: String,
}

#[derive(Clone, Debug)]
pub struct Progress {
    pub phase: String,
    pub percent: f64,
    pub bytes: i64,
    pub total_bytes: i64,
    pub files: i64,
}

impl Progress {
    fn new(phase: &str, percent: f64, bytes: i64, total_bytes: i64, files: i64) -> Self {
        Self { phase: phase.to_string(), percent, bytes, total_bytes, files }
    }
}

#[derive(Clone, Debug)]
pub struct Existing {
    pub version: String,
    pub dir: String,
}

#[derive(Clone, Debug)]
pub struct AppState {
    pub version: String,
    pub default_dir: String,
    pub existing: Option<Existing>,
}

#[derive(Clone, Debug)]
pub struct Normalized {
    pub dir: String,
    pub auto_completed: bool,
}

// ---------- 基础环境 ----------

pub fn local_app_data() -> PathBuf {
    if let Ok(v) = std::env::var("LOCALAPPDATA") {
        if !v.is_empty() {
            return PathBuf::from(v);
        }
    }
    if let Ok(p) = std::env::var("USERPROFILE") {
        return PathBuf::from(p).join("AppData").join("Local");
    }
    PathBuf::from(".")
}

pub fn cache_dir(manifest: &Manifest) -> PathBuf {
    local_app_data()
        .join("VideoBox Setup")
        .join(format!("online-{}", manifest.build_id))
}

pub fn prepare_cache(manifest: &Manifest) -> Result<PathBuf, String> {
    let dir = cache_dir(manifest);
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建缓存目录：{}", e))?;
    Ok(dir)
}

// ---------- 注册表 / 已有安装 ----------

fn reg_value(subkey: &str, name: &str) -> String {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if let Ok(k) = hkcu.open_subkey(subkey) {
        if let Ok(v) = k.get_value::<String, _>(name) {
            return v.trim().to_string();
        }
    }
    String::new()
}

fn valid_existing_dir(dir: &str) -> Option<String> {
    if dir.is_empty() {
        return None;
    }
    Some(full_path(dir))
}

fn full_path(input: &str) -> String {
    match std::path::absolute(Path::new(input)) {
        Ok(p) => clean_path(&p),
        Err(_) => input.to_string(),
    }
}

/// 词法清理 `.` 与 `..`（不访问磁盘，目标目录可以尚不存在）
fn clean_path(p: &Path) -> String {
    use std::path::Component;
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    let s = out.to_string_lossy().to_string();
    if s.is_empty() {
        p.to_string_lossy().to_string()
    } else {
        s
    }
}

fn fallback_dir() -> String {
    full_path(
        &local_app_data()
            .join("Programs")
            .join("videobox")
            .to_string_lossy(),
    )
}

pub fn default_dir() -> String {
    let mut installed = reg_value(INSTALL_KEY, "InstallLocation");
    if installed.is_empty() {
        installed = reg_value(UNINSTALL_KEY, "InstallLocation");
    }
    if !installed.is_empty() {
        return full_path(&installed);
    }
    let fb = fallback_dir();
    if Path::new(&fb).join("VideoBox.exe").exists() {
        return fb;
    }
    fb
}

pub fn existing_info(manifest: &Manifest) -> Option<Existing> {
    let mut dir = reg_value(INSTALL_KEY, "InstallLocation");
    if dir.is_empty() {
        dir = reg_value(UNINSTALL_KEY, "InstallLocation");
    }
    let mut version = reg_value(UNINSTALL_KEY, "DisplayVersion");
    if version.is_empty() {
        version = reg_value(INSTALL_KEY, "Version");
    }
    if !dir.is_empty() || !version.is_empty() {
        return Some(Existing {
            version: if version.is_empty() { manifest.version.clone() } else { version },
            dir: valid_existing_dir(&dir).unwrap_or_else(default_dir),
        });
    }
    let fb = fallback_dir();
    if Path::new(&fb).join("VideoBox.exe").exists() {
        return Some(Existing { version: String::new(), dir: fb });
    }
    None
}

pub fn get_state(manifest: &Manifest) -> AppState {
    let existing = existing_info(manifest);
    let def = existing
        .as_ref()
        .map(|e| e.dir.clone())
        .unwrap_or_else(default_dir);
    AppState { version: manifest.version.clone(), default_dir: def, existing }
}

// ---------- 目录规范化 / 校验 ----------

pub fn normalize_dir(input: &str) -> Normalized {
    let replaced = input.trim().replace('\u{FF1A}', ":");
    let chars: Vec<char> = replaced.chars().collect();
    if chars.len() >= 2 && chars[0].is_ascii_alphabetic() && chars[1] == ':' {
        let drive = chars[0].to_ascii_uppercase();
        let rest: String = chars[2..].iter().collect();
        if rest.chars().all(|c| c == '\\' || c == '/') {
            return Normalized { dir: format!("{}:\\VideoBox", drive), auto_completed: true };
        }
        let mut s = String::new();
        s.push(drive);
        s.push(':');
        s.push_str(&rest);
        return Normalized { dir: s, auto_completed: false };
    }
    Normalized { dir: replaced, auto_completed: false }
}

fn can_write_dir(dir: &Path) -> bool {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let probe = dir.join(format!(".vb-write-test-{:08x}", (stamp as u32) & 0xffff_ffff));
    match OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(mut f) => {
            let _ = f.write_all(&[0u8]);
            drop(f);
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

pub struct Validated {
    pub dir: String,
    pub auto_completed: bool,
}

pub fn validate_dir(input: &str, create: bool) -> Result<Validated, String> {
    let norm = normalize_dir(input);
    let auto = norm.auto_completed;
    if norm.dir.is_empty() {
        return Err("请选择安装位置".into());
    }
    let dir = full_path(&norm.dir);
    let path = Path::new(&dir);
    if !path.is_absolute() {
        return Err("请选择绝对路径".into());
    }
    if dir.chars().count() > 180 {
        return Err("路径过长，请选择更短的安装位置".into());
    }
    if path.is_file() {
        return Err("所选位置不是文件夹".into());
    }
    let exists = path.is_dir();
    if exists {
        let entries = fs::read_dir(path).map_err(|_| "无法读取所选目录，请检查权限".to_string())?;
        let mut count = 0usize;
        let mut is_vb = false;
        for entry in entries.flatten() {
            count += 1;
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if name == "videobox.exe" || name == "uninstall videobox.exe" {
                is_vb = true;
            }
        }
        if count > 0 && !is_vb {
            return Err("该文件夹不是空目录，也不是已有的 VideoBox 安装目录，请重新选择".into());
        }
        if !can_write_dir(path) {
            return Err("没有写入该目录的权限，请重新选择".into());
        }
    } else {
        let mut anc: Option<PathBuf> = Some(path.to_path_buf());
        let mut found: Option<PathBuf> = None;
        while let Some(cur) = anc {
            if cur.is_dir() {
                found = Some(cur);
                break;
            }
            match cur.parent() {
                Some(p) if p != cur => anc = Some(p.to_path_buf()),
                _ => break,
            }
        }
        let Some(parent) = found else {
            return Err("找不到可用的父目录，请重新选择".into());
        };
        if !can_write_dir(&parent) {
            return Err("没有写入该位置的权限，请重新选择".into());
        }
        if create {
            fs::create_dir_all(path).map_err(|e| format!("无法创建安装目录：{}", e))?;
        }
    }
    Ok(Validated { dir, auto_completed: auto })
}

// ---------- 目录统计 ----------

fn dir_stats(dir: &Path) -> (u64, i64) {
    let mut files = 0u64;
    let mut bytes = 0i64;
    walk_stats(dir, &mut files, &mut bytes);
    (files, bytes)
}

fn walk_stats(dir: &Path, files: &mut u64, bytes: &mut i64) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        let p = entry.path();
        if let Ok(meta) = entry.metadata() {
            if meta.is_dir() {
                walk_stats(&p, files, bytes);
            } else if meta.is_file() {
                *files += 1;
                *bytes += meta.len() as i64;
            }
        }
    }
}

// ---------- 结束运行中的 VideoBox ----------

fn tasklist_has_videobox() -> bool {
    let mut cmd = Command::new("tasklist");
    cmd.args(["/FI", "IMAGENAME eq VideoBox.exe", "/NH"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    if let Ok(out) = cmd.output() {
        let text = String::from_utf8_lossy(&out.stdout);
        return text.to_ascii_lowercase().contains("videobox.exe");
    }
    false
}

fn taskkill_videobox() {
    let mut cmd = Command::new("taskkill");
    cmd.args(["/IM", "VideoBox.exe", "/F", "/T"])
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    if let Ok(mut child) = cmd.spawn() {
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(8000) {
            if let Ok(Some(_)) = child.try_wait() {
                break;
            }
            thread::sleep(Duration::from_millis(40));
        }
        let _ = child.kill();
    }
}

pub fn stop_running_videobox() -> bool {
    taskkill_videobox();
    let mut cleared = false;
    let deadline = Instant::now() + Duration::from_millis(4000);
    while Instant::now() < deadline {
        if !tasklist_has_videobox() {
            cleared = true;
            break;
        }
        taskkill_videobox();
        thread::sleep(Duration::from_millis(200));
    }
    // 进程刚结束的瞬间 Windows 仍在释放句柄与卸载动态库，留出收尾时间避免核心安装器 0xC0000005
    if cleared {
        thread::sleep(Duration::from_millis(700));
    }
    cleared
}

pub fn clear_legacy_uninstall_registry() {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let _ = hkcu.delete_subkey_all(INSTALL_KEY);
    let _ = hkcu.delete_subkey_all(UNINSTALL_KEY);
}

// ---------- SHA-256 ----------

pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut f = File::open(path).map_err(|e| format!("无法读取文件：{}", e))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1024 * 1024];
    loop {
        let n = f.read(&mut buf).map_err(|e| format!("读取文件失败：{}", e))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let hash = hasher.finalize();
    let mut s = String::with_capacity(hash.len() * 2);
    for b in hash {
        s.push_str(&format!("{:02x}", b));
    }
    Ok(s)
}

// ---------- 下载源探测与下载 ----------

fn is_china_preferred() -> bool {
    // 系统区域/界面语言（近似 RegionInfo + CurrentUICulture）
    let lang = reg_value("Control Panel\\International", "LocaleName");
    if lang.to_ascii_lowercase().starts_with("zh") {
        return true;
    }
    let geo = reg_value("Control Panel\\International\\Geo", "Nation");
    geo.eq_ignore_ascii_case("45") || geo.eq_ignore_ascii_case("CN")
}

fn build_source_urls(m: &Manifest) -> Vec<String> {
    let mut urls = Vec::new();
    if !m.core_url.is_empty() {
        urls.push(m.core_url.clone());
    }
    for mirror in &m.mirrors {
        if mirror.is_empty() {
            continue;
        }
        let prefix = if mirror.ends_with('/') { mirror.clone() } else { format!("{}/", mirror) };
        urls.push(format!("{}{}", prefix, m.core_url));
    }
    urls
}

fn probe_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_millis(3200))
        .timeout_read(Duration::from_millis(3200))
        .timeout_write(Duration::from_millis(3200))
        .redirects(10)
        .user_agent("VideoBoxSetup/Online")
        .build()
}

fn probe_source(url: &str) -> Option<u128> {
    let start = Instant::now();
    let agent = probe_agent();
    match agent.get(url).set("Range", "bytes=0-0").call() {
        Ok(resp) => {
            let code = resp.status();
            if code == 200 || code == 206 {
                Some(start.elapsed().as_millis())
            } else {
                None
            }
        }
        Err(_) => None,
    }
}

fn order_sources(m: &Manifest) -> Vec<String> {
    let urls = build_source_urls(m);
    let n = urls.len();
    if n <= 1 {
        return urls;
    }
    let cn = is_china_preferred();
    let (tx, rx) = mpsc::channel::<(usize, Option<u128>)>();
    for (i, url) in urls.iter().enumerate() {
        let tx = tx.clone();
        let url = url.clone();
        thread::spawn(move || {
            let r = probe_source(&url);
            let _ = tx.send((i, r));
        });
    }
    drop(tx);
    let mut probes: Vec<Option<u128>> = vec![None; n];
    let deadline = Instant::now() + Duration::from_millis(4200);
    loop {
        let remain = deadline.saturating_duration_since(Instant::now());
        if remain.is_zero() {
            break;
        }
        match rx.recv_timeout(remain) {
            Ok((i, r)) => probes[i] = r,
            Err(_) => break,
        }
    }
    let score = |idx: usize, ms: u128| -> i128 {
        let mut s = ms as i128;
        if idx == 0 {
            s += if cn { 2800 } else { 0 };
        } else {
            s += if cn { 0 } else { 1200 };
        }
        s
    };
    let mut good: Vec<(usize, u128)> = probes
        .iter()
        .enumerate()
        .filter_map(|(i, p)| p.map(|ms| (i, ms)))
        .collect();
    if good.is_empty() {
        // 全部探测失败：按地区优先级兜底顺序逐个尝试
        let mut idxs: Vec<usize> = (0..n).collect();
        idxs.sort_by_key(|&i| {
            let pri = if i == 0 { if cn { 1 } else { 0 } } else if cn { 0 } else { 1 };
            (pri, i)
        });
        return idxs.into_iter().map(|i| urls[i].clone()).collect();
    }
    good.sort_by_key(|&(i, ms)| (score(i, ms), i));
    good.into_iter().map(|(i, _)| urls[i].clone()).collect()
}

fn download_from(
    url: &str,
    temp_path: &Path,
    total: u64,
    on_progress: &mut dyn FnMut(f64, i64),
) -> Result<(), String> {
    let mut existing: u64 = fs::metadata(temp_path).map(|m| m.len()).unwrap_or(0);
    if existing > total {
        let _ = fs::remove_file(temp_path);
        existing = 0;
    }
    if total > 0 && existing == total {
        // 可能是上次下载完成但校验失败：重置重新下载
        let _ = fs::remove_file(temp_path);
        existing = 0;
    }
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_millis(15000))
        .timeout_read(Duration::from_millis(20000))
        .timeout_write(Duration::from_millis(20000))
        .redirects(10)
        .user_agent("VideoBoxSetup/Online")
        .build();
    let req = if existing > 0 {
        agent.get(url).set("Range", &format!("bytes={}-", existing))
    } else {
        agent.get(url)
    };
    let resp = req.call().map_err(|e| format!("{}", e))?;
    let status = resp.status();
    let append = existing > 0 && status == 206;
    if !append && status != 200 && status != 206 {
        return Err(format!("HTTP {}", status));
    }
    let mut reader = resp.into_reader();
    let mut file = if append {
        OpenOptions::new().append(true).create(true).open(temp_path)
    } else {
        File::create(temp_path)
    }
    .map_err(|e| format!("无法写入临时文件：{}", e))?;
    let mut written: i64 = if append { existing as i64 } else { 0 };
    let mut buf = vec![0u8; 128 * 1024];
    let mut last_report = Instant::now();
    let mut win_start = Instant::now();
    let mut win_bytes = written;
    loop {
        let n = match reader.read(&mut buf) {
            Ok(n) => n,
            Err(e) => return Err(format!("下载中断：{}", e)),
        };
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n]).map_err(|e| format!("写入失败：{}", e))?;
        written += n as i64;
        if last_report.elapsed() >= Duration::from_millis(160) {
            last_report = Instant::now();
            let pct = if total > 0 {
                ((5 + (written as i128) * 55 / total as i128) as f64).min(60.0)
            } else {
                5.0
            };
            on_progress(pct, written);
        }
        if win_start.elapsed() >= Duration::from_millis(10000) {
            let speed = (written - win_bytes) as f64 * 1000.0 / win_start.elapsed().as_millis().max(1) as f64;
            if speed < 18000.0 {
                return Err("下载速度过慢".into());
            }
            win_start = Instant::now();
            win_bytes = written;
        }
    }
    let _ = file.flush();
    if total > 0 && written as u64 != total {
        return Err(format!("安装包大小不完整（{} / {}）", written, total));
    }
    Ok(())
}

enum DlEvent<'a> {
    Progress(f64, i64),
    Switch(&'a str, f64),
}

fn download_core(
    m: &Manifest,
    temp_path: &Path,
    on_event: &mut dyn FnMut(DlEvent),
) -> Result<(), String> {
    let sources = order_sources(m);
    if sources.is_empty() {
        return Err("安装清单缺少下载地址，请重新下载 VideoBox 安装包".into());
    }
    let mut last_err = String::new();
    for (idx, url) in sources.iter().enumerate() {
        if idx > 0 {
            on_event(DlEvent::Switch("当前线路不可用或较慢，正在切换备用下载源…", 5.0));
        }
        let res = download_from(url, temp_path, m.size, &mut |pct, written| {
            on_event(DlEvent::Progress(pct, written));
        });
        match res {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = e;
                // 校验失败/残缺文件必须丢弃，避免半成品污染下一次尝试
                if let Ok(meta) = fs::metadata(temp_path) {
                    if meta.len() >= m.size {
                        let _ = fs::remove_file(temp_path);
                    }
                }
            }
        }
    }
    Err(format!(
        "安装包下载失败：已尝试所有下载源仍未成功（{}）。请检查网络后重试，或前往 GitHub Releases 下载离线安装包。",
        last_err
    ))
}

fn ensure_core_cached(
    m: &Manifest,
    cache_dir: &Path,
    emit: &mut dyn FnMut(Progress),
) -> Result<PathBuf, String> {
    let short_sha: String = m.sha256.chars().take(16).collect();
    let core_path = cache_dir.join(format!("core-{}.exe", short_sha));
    let temp_path = cache_dir.join(format!("core-{}.exe.part", short_sha));
    emit(Progress::new("正在获取安装包", 2.0, 0, m.size as i64, 0));
    if core_path.exists() {
        if let Ok(meta) = fs::metadata(&core_path) {
            if meta.len() == m.size {
                if let Ok(hash) = sha256_file(&core_path) {
                    if hash.eq_ignore_ascii_case(&m.sha256) {
                        return Ok(core_path);
                    }
                }
            }
        }
        let _ = fs::remove_file(&core_path);
    }
    emit(Progress::new("正在探测下载源", 3.0, 0, m.size as i64, 0));
    download_core(m, &temp_path, &mut |ev| match ev {
        DlEvent::Progress(pct, written) => {
            emit(Progress::new("正在下载安装包", pct, written, m.size as i64, 0));
        }
        DlEvent::Switch(msg, pct) => {
            emit(Progress::new(msg, pct, 0, m.size as i64, 0));
        }
    })?;
    emit(Progress::new("正在校验安装包", 62.0, m.size as i64, m.size as i64, 0));
    let actual = sha256_file(&temp_path)?;
    if !actual.eq_ignore_ascii_case(&m.sha256) {
        let _ = fs::remove_file(&temp_path);
        return Err(
            "安装包完整性校验失败（SHA-256 不匹配），已终止安装以保护你的电脑；请重试或前往 GitHub Releases 下载离线安装包。"
                .into(),
        );
    }
    if core_path.exists() {
        let _ = fs::remove_file(&core_path);
    }
    fs::rename(&temp_path, &core_path).map_err(|e| format!("无法保存安装包：{}", e))?;
    emit(Progress::new("安装包校验通过", 65.0, m.size as i64, m.size as i64, 0));
    Ok(core_path)
}

// ---------- 核心安装 ----------

fn run_core(core_path: &Path, dir: &str) -> std::io::Result<std::process::Child> {
    let mut cmd = Command::new(core_path);
    cmd.arg("/S")
        .current_dir(core_path.parent().unwrap_or_else(|| Path::new(".")))
        .env("VB_INSTALL_DIR", dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.spawn()
}

pub fn install(
    m: &Manifest,
    cache_dir: &Path,
    dir_input: &str,
    emit: &mut dyn FnMut(Progress),
) -> Result<String, String> {
    let check = validate_dir(dir_input, true)?;
    let dir = check.dir;
    let dir_path = Path::new(&dir);
    let (mut latest_files, initial_bytes) = dir_stats(dir_path);
    let mut latest_bytes = initial_bytes;

    emit(Progress::new("正在获取安装包", 2.0, 0, latest_bytes, 0));
    let core_path = ensure_core_cached(m, cache_dir, emit)?;

    emit(Progress::new("正在准备安装环境", 67.0, 0, latest_bytes, 0));
    if !stop_running_videobox() {
        return Err("检测到正在运行的 VideoBox 无法自动关闭（可能以管理员身份运行），请手动退出后重试".into());
    }
    clear_legacy_uninstall_registry();

    let exe_path = dir_path.join("VideoBox.exe");
    let mut attempt = 0u32;
    let install_started = Instant::now();
    loop {
        attempt += 1;
        let mut child = run_core(&core_path, &dir).map_err(|e| format!("无法启动核心安装程序：{}", e))?;
        let mut before_files = latest_files;
        let mut before_bytes = latest_bytes;
        let code: i32;
        loop {
            match child.try_wait() {
                Ok(Some(status)) => {
                    code = status.code().unwrap_or(-1);
                    break;
                }
                _ => {
                    let (files, bytes) = dir_stats(dir_path);
                    latest_files = files;
                    latest_bytes = bytes;
                    let elapsed_ms = install_started.elapsed().as_millis() as f64;
                    let percent = (68.0 + 29.0 * (1.0 - (-elapsed_ms / 13000.0).exp())).min(97.0);
                    let percent = (percent * 10.0).round() / 10.0;
                    let wrote = files > before_files || bytes != before_bytes;
                    let phase = if elapsed_ms < 450.0 {
                        "准备安装环境"
                    } else if wrote {
                        "正在写入程序文件"
                    } else {
                        "正在关闭运行中的 VideoBox"
                    };
                    emit(Progress::new(
                        phase,
                        percent,
                        (bytes - initial_bytes).max(0),
                        bytes,
                        files as i64,
                    ));
                    before_files = files;
                    before_bytes = bytes;
                    thread::sleep(Duration::from_millis(350));
                }
            }
        }
        let (files, bytes) = dir_stats(dir_path);
        latest_files = files;
        latest_bytes = bytes;
        if code == 0 && exe_path.exists() {
            emit(Progress::new(
                "安装完成",
                100.0,
                (bytes - initial_bytes).max(0),
                bytes,
                files as i64,
            ));
            let _ = fs::remove_file(&core_path);
            return Ok(dir);
        }
        if code == 0 {
            return Err("安装程序已结束，但未找到 VideoBox.exe，请重试或更换安装位置".into());
        }
        if attempt < 3 {
            let pct = (68.0 + attempt as f64 * 6.0).min(97.0);
            emit(Progress::new("正在重试安装", pct, 0, bytes, files as i64));
            thread::sleep(Duration::from_millis(1100 * attempt as u64));
            stop_running_videobox();
            clear_legacy_uninstall_registry();
            continue;
        }
        let msg = if code == -1073741819 || code == 0xC0000005u32 as i32 {
            format!("核心安装程序异常退出（访问冲突 0xC0000005），已自动重试 {} 次仍未成功；请重启电脑后再试", attempt)
        } else {
            format!("核心安装程序异常退出（代码 {}），已自动重试 {} 次仍未成功，请稍后重试", code, attempt)
        };
        return Err(msg);
    }
}

pub fn launch_app(dir_input: &str) -> Result<(), String> {
    let check = validate_dir(dir_input, false)?;
    let exe = Path::new(&check.dir).join("VideoBox.exe");
    if !exe.exists() {
        return Err("未找到 VideoBox.exe，请重新安装".into());
    }
    let mut cmd = Command::new(&exe);
    cmd.current_dir(&check.dir);
    #[cfg(windows)]
    cmd.creation_flags(0);
    cmd.spawn().map(|_| ()).map_err(|e| format!("无法启动 VideoBox：{}", e))
}

// ---------- 无界面自测入口 ----------

pub fn run_autotest(m: &Manifest, dir: &str) -> i32 {
    let cache = match prepare_cache(m) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("{}", e);
            return 3;
        }
    };
    let mut last_phase = String::new();
    let mut last_pct = -100.0f64;
    let log_path = cache.join("autotest.log");
    let res = install(m, &cache, dir, &mut |p| {
        if p.phase != last_phase || (p.percent - last_pct).abs() >= 5.0 {
            last_phase = p.phase.clone();
            last_pct = p.percent;
            let line = format!("[{:.1}%] {}\n", p.percent, p.phase);
            if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&log_path) {
                let _ = f.write_all(line.as_bytes());
            }
        }
    });
    let result_path = cache.join("autotest.result");
    let (outcome, code) = match res {
        Ok(dir) => (format!("ok=true\ndir={}\nerror=", dir), 0),
        Err(e) => (format!("ok=false\ndir=\nerror={}", e), 2),
    };
    let _ = fs::write(&result_path, outcome);
    code
}