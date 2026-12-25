//! VideoBox 下载/后处理 worker（sidecar）：
//! - stdin/stdout JSON-lines 协议，无窗口、无控制台；
//! - Range 断点续传、SHA-256 校验、可选 FFmpeg 后处理；
//! - journal 持久化任务状态，崩溃/退出后由 Electron 任务队列重新提交并续传。

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufRead, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const VERSION: &str = "0.1.0";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PostProcess {
    program: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    output: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JobDef {
    id: String,
    url: String,
    dest: String,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    total_bytes: u64,
    #[serde(default)]
    sha256: String,
    #[serde(default)]
    proxy: String,
    #[serde(default)]
    post_process: Option<PostProcess>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct JournalRow {
    def: JobDef,
    status: String,
    downloaded: u64,
    updated_at: u64,
}

#[derive(Default, Serialize, Deserialize)]
struct Journal {
    jobs: HashMap<String, JournalRow>,
}

#[derive(Clone)]
struct Control {
    paused: Arc<AtomicBool>,
    canceled: Arc<AtomicBool>,
}

struct AppState {
    journal_path: PathBuf,
    journal: Journal,
    controls: HashMap<String, Control>,
    running: HashMap<String, bool>,
}

type Shared = Arc<Mutex<AppState>>;
type Out = Arc<Mutex<io::Stdout>>;

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn emit(out: &Out, value: serde_json::Value) {
    if let Ok(mut o) = out.lock() {
        let _ = writeln!(o, "{}", value);
        let _ = o.flush();
    }
}

fn save_journal(state: &Shared) {
    let guard = match state.lock() {
        Ok(g) => g,
        Err(_) => return,
    };
    let path = guard.journal_path.clone();
    if let Ok(text) = serde_json::to_string_pretty(&guard.journal) {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let tmp = path.with_extension("json.tmp");
        if fs::write(&tmp, text).is_ok() {
            let _ = fs::rename(&tmp, &path);
        }
    }
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut f = File::open(path).map_err(|e| format!("无法读取文件：{}", e))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1024 * 1024];
    loop {
        let n = f.read(&mut buf).map_err(|e| format!("读取失败：{}", e))?;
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

fn handle_job(def: JobDef, state: Shared, out: Out) {
    let ctrl = {
        let mut g = match state.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let ctrl = g
            .controls
            .entry(def.id.clone())
            .or_insert_with(|| Control {
                paused: Arc::new(AtomicBool::new(false)),
                canceled: Arc::new(AtomicBool::new(false)),
            })
            .clone();
        ctrl.paused.store(false, Ordering::SeqCst);
        ctrl.canceled.store(false, Ordering::SeqCst);
        g.journal.jobs.insert(
            def.id.clone(),
            JournalRow {
                def: def.clone(),
                status: "downloading".into(),
                downloaded: 0,
                updated_at: now_ms(),
            },
        );
        g.running.insert(def.id.clone(), true);
        ctrl
    };
    save_journal(&state);

    let result = run_download(&def, &state, &out, &ctrl);
    {
        let mut g = match state.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        g.running.insert(def.id.clone(), false);
        match &result {
            Ok(_) => {
                g.journal.jobs.insert(
                    def.id.clone(),
                    JournalRow {
                        def: def.clone(),
                        status: "done".into(),
                        downloaded: fs::metadata(&def.dest).map(|m| m.len()).unwrap_or(0),
                        updated_at: now_ms(),
                    },
                );
            }
            Err(JobErr::Paused) => {
                let dl = part_size(&def);
                g.journal.jobs.insert(
                    def.id.clone(),
                    JournalRow {
                        def: def.clone(),
                        status: "paused".into(),
                        downloaded: dl,
                        updated_at: now_ms(),
                    },
                );
            }
            Err(JobErr::Canceled) => {
                g.journal.jobs.remove(&def.id);
            }
            Err(JobErr::Failed(code, _msg)) => {
                g.journal.jobs.insert(
                    def.id.clone(),
                    JournalRow {
                        def: def.clone(),
                        status: "failed".into(),
                        downloaded: part_size(&def),
                        updated_at: now_ms(),
                    },
                );
                let _ = code;
            }
        }
    }
    save_journal(&state);
    match result {
        Ok(final_path) => emit(
            &out,
            serde_json::json!({
                "event": "done", "id": def.id, "path": final_path,
                "bytes": fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0)
            }),
        ),
        Err(JobErr::Paused) => emit(&out, serde_json::json!({"event":"paused","id":def.id})),
        Err(JobErr::Canceled) => emit(&out, serde_json::json!({"event":"canceled","id":def.id})),
        Err(JobErr::Failed(code, msg)) => emit(
            &out,
            serde_json::json!({"event":"error","id":def.id,"code":code,"message":msg}),
        ),
    }
}

enum JobErr {
    Paused,
    Canceled,
    Failed(String, String),
}

fn part_path(def: &JobDef) -> PathBuf {
    PathBuf::from(format!("{}.worker.part", def.dest))
}

fn part_size(def: &JobDef) -> u64 {
    fs::metadata(part_path(def)).map(|m| m.len()).unwrap_or(0)
}

fn run_download(def: &JobDef, state: &Shared, out: &Out, ctrl: &Control) -> Result<String, JobErr> {
    let dest = PathBuf::from(&def.dest);
    let part = part_path(def);
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| JobErr::Failed("mkdir".into(), format!("无法创建目录：{}", e)))?;
    }
    if dest.exists() {
        if def.sha256.is_empty() || sha256_file(&dest).map(|h| h.eq_ignore_ascii_case(&def.sha256)).unwrap_or(false) {
            return Ok(def.dest.clone());
        }
    }
    let mut existing = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if def.total_bytes > 0 && existing > def.total_bytes {
        let _ = fs::remove_file(&part);
        existing = 0;
    }
    let mut agent_builder = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_millis(20000))
        .timeout_read(Duration::from_millis(20000))
        .timeout_write(Duration::from_millis(20000))
        .redirects(10)
        .user_agent("VideoBox-Worker/0.1");
    if !def.proxy.is_empty() {
        if let Ok(proxy) = ureq::Proxy::new(&def.proxy) {
            agent_builder = agent_builder.proxy(proxy);
        }
    }
    let agent = agent_builder.build();
    let mut req = agent.get(&def.url);
    for (k, v) in &def.headers {
        req = req.set(k, v);
    }
    if existing > 0 {
        req = req.set("Range", &format!("bytes={}-", existing));
    }
    let resp = req.call().map_err(|e| JobErr::Failed("http".into(), format!("{}", e)))?;
    let status = resp.status();
    let append = existing > 0 && status == 206;
    if !append && status != 200 && status != 206 {
        return Err(JobErr::Failed("bad_status".into(), format!("HTTP {}", status)));
    }
    if status == 200 && existing > 0 {
        existing = 0;
    }
    let content_len: u64 = resp
        .header("content-length")
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let total: u64 = if status == 206 {
        existing + content_len
    } else if content_len > 0 {
        content_len
    } else {
        def.total_bytes
    };
    let mut reader = resp.into_reader();
    let mut file = if append {
        OpenOptions::new().append(true).create(true).open(&part)
    } else {
        File::create(&part)
    }
    .map_err(|e| JobErr::Failed("io".into(), format!("无法写入临时文件：{}", e)))?;
    let mut downloaded = if append { existing } else { 0 };
    let mut buf = vec![0u8; 128 * 1024];
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let mut win_start = Instant::now();
    let mut win_bytes = downloaded;
    let mut speed = 0f64;
    loop {
        if ctrl.canceled.load(Ordering::SeqCst) {
            drop(file);
            let _ = fs::remove_file(&part);
            return Err(JobErr::Canceled);
        }
        if ctrl.paused.load(Ordering::SeqCst) {
            let _ = file.flush();
            return Err(JobErr::Paused);
        }
        let n = match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) => {
                let _ = file.flush();
                return Err(JobErr::Failed("read".into(), format!("下载中断：{}", e)));
            }
        };
        if let Err(e) = file.write_all(&buf[..n]) {
            return Err(JobErr::Failed("write".into(), format!("写入失败：{}", e)));
        }
        downloaded += n as u64;
        if win_start.elapsed() >= Duration::from_millis(800) {
            speed = (downloaded - win_bytes) as f64 / win_start.elapsed().as_secs_f64();
            win_start = Instant::now();
            win_bytes = downloaded;
        }
        if last_emit.elapsed() >= Duration::from_millis(300) {
            last_emit = Instant::now();
            if let Ok(mut g) = state.lock() {
                if let Some(row) = g.journal.jobs.get_mut(&def.id) {
                    row.downloaded = downloaded;
                    row.updated_at = now_ms();
                }
            }
            emit(
                out,
                serde_json::json!({
                    "event": "progress",
                    "id": def.id,
                    "downloaded": downloaded,
                    "total": total,
                    "speed": speed.round() as u64,
                    "eta": if speed > 1.0 && total > downloaded { ((total - downloaded) as f64 / speed).round() as u64 } else { 0 }
                }),
            );
        }
    }
    let _ = file.flush();
    drop(file);
    if ctrl.canceled.load(Ordering::SeqCst) {
        let _ = fs::remove_file(&part);
        return Err(JobErr::Canceled);
    }
    if ctrl.paused.load(Ordering::SeqCst) {
        return Err(JobErr::Paused);
    }
    if total > 0 && downloaded < total {
        return Err(JobErr::Failed(
            "incomplete".into(),
            format!("下载不完整 {}/{}", downloaded, total),
        ));
    }
    if !def.sha256.is_empty() {
        let actual = sha256_file(&part).map_err(|e| JobErr::Failed("hash".into(), e))?;
        if !actual.eq_ignore_ascii_case(&def.sha256) {
            let _ = fs::remove_file(&part);
            return Err(JobErr::Failed("sha256_mismatch".into(), "SHA-256 校验不匹配".into()));
        }
    }
    if dest.exists() {
        let _ = fs::remove_file(&dest);
    }
    fs::rename(&part, &dest).map_err(|e| JobErr::Failed("rename".into(), format!("无法保存文件：{}", e)))?;

    // 可选 FFmpeg 后处理：{input}/{output} 占位符替换
    if let Some(pp) = &def.post_process {
        if !pp.program.is_empty() {
            let output_path = if pp.output.is_empty() { def.dest.clone() } else { pp.output.clone() };
            let args: Vec<String> = pp
                .args
                .iter()
                .map(|a| a.replace("{input}", &def.dest).replace("{output}", &output_path))
                .collect();
            let mut cmd = Command::new(&pp.program);
            cmd.args(&args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);
            match cmd.status() {
                Ok(st) if st.success() => {
                    emit(
                        out,
                        serde_json::json!({"event":"postprocess","id":def.id,"output":output_path}),
                    );
                }
                Ok(st) => {
                    return Err(JobErr::Failed(
                        "postprocess".into(),
                        format!("后处理程序退出码 {}", st.code().unwrap_or(-1)),
                    ));
                }
                Err(e) => return Err(JobErr::Failed("postprocess".into(), format!("无法启动后处理：{}", e))),
            }
        }
    }
    Ok(def.dest.clone())
}

fn load_journal(path: &Path) -> Journal {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Journal>(&s).ok())
        .unwrap_or_default()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut journal_path = std::env::temp_dir().join("videobox-worker-journal.json");
    let mut i = 1;
    while i < args.len() {
        if args[i] == "--journal" && i + 1 < args.len() {
            journal_path = PathBuf::from(&args[i + 1]);
        }
        i += 1;
    }
    let mut journal = load_journal(&journal_path);
    // 启动时把上次未完成的任务标为 paused，等待 Electron 队列重新 submit 后按 .part 续传
    for row in journal.jobs.values_mut() {
        if row.status != "done" {
            row.status = "paused".into();
            row.downloaded = fs::metadata(format!("{}.worker.part", row.def.dest))
                .map(|m| m.len())
                .unwrap_or(row.downloaded);
        }
    }
    let state: Shared = Arc::new(Mutex::new(AppState {
        journal_path: journal_path.clone(),
        journal,
        controls: HashMap::new(),
        running: HashMap::new(),
    }));
    save_journal(&state);
    let out: Out = Arc::new(Mutex::new(io::stdout()));
    emit(
        &out,
        serde_json::json!({
            "event": "ready", "version": VERSION,
            "journal": journal_path.to_string_lossy()
        }),
    );

    let stdin = io::stdin();
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(l) => l,
            Err(_) => break,
        };
        let text = line.trim();
        if text.is_empty() {
            continue;
        }
        let val: serde_json::Value = match serde_json::from_str(text) {
            Ok(v) => v,
            Err(e) => {
                emit(&out, serde_json::json!({"event":"protocol_error","message":format!("无效 JSON：{}", e)}));
                continue;
            }
        };
        let cmd = val.get("cmd").and_then(|v| v.as_str()).unwrap_or("");
        match cmd {
            "submit" => {
                let def: JobDef = match serde_json::from_value(val.clone()) {
                    Ok(d) => d,
                    Err(e) => {
                        emit(&out, serde_json::json!({"event":"protocol_error","message":format!("submit 参数无效：{}", e)}));
                        continue;
                    }
                };
                let already_running = state
                    .lock()
                    .ok()
                    .and_then(|g| g.running.get(&def.id).copied())
                    .unwrap_or(false);
                if already_running {
                    if let Ok(g) = state.lock() {
                        if let Some(c) = g.controls.get(&def.id) {
                            c.paused.store(false, Ordering::SeqCst);
                        }
                    }
                    continue;
                }
                let st = state.clone();
                let o = out.clone();
                std::thread::spawn(move || handle_job(def, st, o));
            }
            "pause" => {
                let id = val.get("id").and_then(|v| v.as_str()).unwrap_or("");
                let paused_any = state.lock().ok().map(|g| {
                    if let Some(c) = g.controls.get(id) {
                        c.paused.store(true, Ordering::SeqCst);
                        true
                    } else {
                        false
                    }
                }).unwrap_or(false);
                emit(&out, serde_json::json!({"event":"pause_ack","id":id,"running":paused_any}));
            }
            "resume" | "restart" => {
                let id = val.get("id").and_then(|v| v.as_str()).unwrap_or("");
                let row = state.lock().ok().and_then(|g| g.journal.jobs.get(id).cloned());
                if let Some(row) = row {
                    let running = state.lock().ok().and_then(|g| g.running.get(id).copied()).unwrap_or(false);
                    if running {
                        if let Ok(g) = state.lock() {
                            if let Some(c) = g.controls.get(id) {
                                c.paused.store(false, Ordering::SeqCst);
                            }
                        }
                    } else {
                        let st = state.clone();
                        let o = out.clone();
                        std::thread::spawn(move || handle_job(row.def, st, o));
                    }
                }
            }
            "cancel" => {
                let id = val.get("id").and_then(|v| v.as_str()).unwrap_or("");
                let canceled_any = state.lock().ok().map(|mut g| {
                    let found = if let Some(c) = g.controls.get(id) {
                        c.canceled.store(true, Ordering::SeqCst);
                        true
                    } else {
                        false
                    };
                    if !found {
                        g.journal.jobs.remove(id);
                    }
                    found
                }).unwrap_or(false);
                if !canceled_any {
                    save_journal(&state);
                }
                emit(&out, serde_json::json!({"event":"cancel_ack","id":id,"running":canceled_any}));
            }
            "status" => {
                let rows: Vec<serde_json::Value> = state
                    .lock()
                    .ok()
                    .map(|g| {
                        g.journal
                            .jobs
                            .values()
                            .map(|r| serde_json::json!({"id": r.def.id, "status": r.status, "downloaded": r.downloaded}))
                            .collect()
                    })
                    .unwrap_or_default();
                emit(&out, serde_json::json!({"event":"status","jobs":rows}));
            }
            "shutdown" => break,
            other => emit(&out, serde_json::json!({"event":"protocol_error","message":format!("未知命令：{}", other)})),
        }
    }
}

// 让 unused import 警告安静（Seek 用于未来分段写入扩展）
#[allow(dead_code)]
fn _touch_seek(f: &mut File) -> io::Result<u64> {
    f.seek(SeekFrom::Current(0))
}