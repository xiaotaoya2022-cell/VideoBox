/**
 * Electron 主进程入口：窗口、IPC 注册、服务装配。
 */
import { app, BrowserWindow, dialog, ipcMain, net, protocol, screen } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { Readable } from 'stream';
import { pathToFileURL } from 'url';
import { initDb, closeDb, listDownloadTasks } from './services/db';
import { backfillAssets } from './services/assets';
import { workerManager } from './services/worker';
import { registerIpc } from './ipc';
import { taskManager, attachWindow, onTaskChange } from './services/taskQueue';
import { startBridge, stopBridge, bridgeToken } from './services/bridge';
import { getSettings } from './services/settings';
import { createVideoBoxTray, type VideoBoxTrayController } from './services/tray';
import { getAppIcon } from './util/appIcon';
import { registerAdblockIpc, warmUpBrowserAdblock } from './services/browserAdblock';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'vbmedia',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  }
]);

let mainWindow: BrowserWindow | null = null;
let trayController: VideoBoxTrayController | null = null;
let isQuitting = false;
let mainReady = false;
let pendingSecondInstance = false;
let offTaskbarProgress: (() => void) | null = null;

interface SplashBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface SavedWindowState extends SplashBounds {
  maximized?: boolean;
}

interface StartupWindowState {
  bounds: SplashBounds;
  maskBounds: SplashBounds;
  maximized: boolean;
}

let cachedStartupWindowState: StartupWindowState | null = null;
let lastNormalMainBounds: SplashBounds | null = null;
let startupWindowMaximized = false;
let windowStateSaveTimer: ReturnType<typeof setTimeout> | null = null;
const SAVED_WINDOW_STATE_FILE = 'window-state.json';
const MIN_SAVED_WINDOW_WIDTH = 1000;
const MIN_SAVED_WINDOW_HEIGHT = 640;

// 冷启动启动画面：仅当进程完全退出后再次启动时播放；从托盘唤出不会重复播放
let splashWindow: BrowserWindow | null = null;
let splashOverlay: BrowserWindow | null = null;
let startupSplashActive = false;
let splashShownAt = 0;
let splashRevealDone = false;
let splashExpansionStarted = false;
let splashOverlayExpanded = false;
let splashTargetBounds: SplashBounds | null = null;
let bootProgress = 0;
let bootReady = false;
const splashTraceStart = Date.now();
function splashTrace(msg: string): void {
  if (process.env.VIDEOBOX_SPLASH_TRACE !== '1') return;
  console.log('[splash-trace] ' + (Date.now() - splashTraceStart) + 'ms ' + msg);
}
const splashTimers = new Set<ReturnType<typeof setTimeout>>();
const splashIntervals = new Set<ReturnType<typeof setInterval>>();
const SPLASH_LOGO_ENTER_MS = 430;
let splashTriggerResolver: (() => void) | null = null;
// 启动动画停在 Logo 阶段：用户在 overlay 窗口按下鼠标（或按 Enter/Space）→ 触发后续收束/冲击波/展开
ipcMain.on('vb:splash-trigger', () => {
  const fn = splashTriggerResolver;
  splashTriggerResolver = null;
  if (fn) fn();
  else if (splashOverlay && !splashOverlay.isDestroyed()) {
    // 落在非等待阶段（例如已经进入/结束冲击波）的点击直接丢弃
  }
});
const SPLASH_WAVE_MS = 1450;
const SPLASH_EXPAND_END = 0.26;
const SPLASH_MASK_HOLD_MS = 24;
const SPLASH_FADE_OUT_MS = 150;

/** 任务栏下载总进度：按字节加权显示进行中/已暂停任务的进度 */
function updateTaskbarProgress(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const rows = listDownloadTasks();
    const active = rows.filter((r) => r.status === 'downloading' || r.status === 'pending');
    const paused = rows.filter((r) => r.status === 'paused');
    const useRows = active.length > 0 ? active : paused;
    if (useRows.length === 0) {
      mainWindow.setProgressBar(-1);
      return;
    }
    const total = useRows.reduce((sum, r) => sum + (r.totalBytes || 0), 0);
    const done = useRows.reduce((sum, r) => sum + (r.downloadedBytes || 0), 0);
    let progress = total > 0 ? Math.min(1, done / total) : 0;
    if (active.length > 0) progress = Math.min(0.99, Math.max(0.01, progress));
    mainWindow.setProgressBar(progress, { mode: active.length === 0 && paused.length > 0 ? 'paused' : 'normal' });
  } catch {
    // 忽略任务栏进度更新失败
  }
}

// 冒烟模式：VIDEOBOX_SMOKE=1 时 12 秒后自动退出（供 scripts/smoke.sh 判定可启动）
const SMOKE = process.env.VIDEOBOX_SMOKE === '1';
// E2E 链路验证：VIDEOBOX_E2E=1 + VIDEOBOX_E2E_URL=<链接> 时程序化执行 解析→入队→等待完成，
// 结果固定写入系统临时目录（不接受环境变量注入的路径），供自动化脚本读取。
const E2E = process.env.VIDEOBOX_E2E === '1';
const E2E_RESULT_FILE = path.join(os.tmpdir(), 'videobox-e2e-result.json');

app.setAppUserModelId('com.videobox.app');

// 全局安全守卫：禁止任何页面通过外部协议（bitbrowser://、weixin:// 等）触发系统“选择应用打开”弹窗
const SAFE_NAV_PROTOCOLS = new Set(['http:', 'https:', 'file:', 'blob:', 'data:', 'devtools:']);
function isSafeNavigationUrl(raw: string): boolean {
  try {
    return SAFE_NAV_PROTOCOLS.has(new URL(raw).protocol);
  } catch {
    return false;
  }
}
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event, url) => {
    if (!isSafeNavigationUrl(url)) event.preventDefault();
  });
  contents.on('will-redirect', (event, url) => {
    if (!isSafeNavigationUrl(url)) event.preventDefault();
  });
  contents.on('will-frame-navigate', (details) => {
    if (!isSafeNavigationUrl(details.url)) details.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (SMOKE || E2E) {
      app.exit(0);
      return;
    }
    // 主进程尚未完成数据库/窗口初始化时（如安装器拉起后用户立刻再次双击），先排队，
    // 等启动流程完成后再恢复/创建主窗口，避免在 initDb 之前调用 getSettings 触发 "db not initialized"。
    if (!mainReady) {
      pendingSecondInstance = true;
      return;
    }
    showMainWindow();
  });

  app.whenReady().then(() => {
    // 不再播放冷启动动画：主界面直接展示
    const useSplash = false;
    if (useSplash) startColdSplash();
    initDb();
    ipcMain.handle('window:capture-snapshot', async (event) => {
      if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return null;
      try {
        const snap = await mainWindow.webContents.capturePage();
        if (snap.isEmpty()) return null;
        const size = mainWindow.getContentSize();
        return {
          dataUrl: 'data:image/jpeg;base64,' + snap.toJPEG(92).toString('base64'),
          width: size[0],
          height: size[1]
        };
      } catch {
        return null;
      }
    });
    // 安全本地媒体流协议（完整支持 HTTP Range / 206，视频预览拖拽进度条定位不再失效）
    const MEDIA_MIME: Record<string, string> = {
      '.mp4': 'video/mp4',
      '.m4v': 'video/mp4',
      '.mov': 'video/quicktime',
      '.webm': 'video/webm',
      '.mkv': 'video/x-matroska',
      '.ts': 'video/mp2t',
      '.avi': 'video/x-msvideo',
      '.flv': 'video/x-flv',
      '.mp3': 'audio/mpeg',
      '.m4a': 'audio/mp4',
      '.aac': 'audio/aac',
      '.wav': 'audio/wav',
      '.flac': 'audio/flac',
      '.ogg': 'audio/ogg',
      '.opus': 'audio/ogg; codecs=opus',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.bmp': 'image/bmp',
      '.svg': 'image/svg+xml',
      '.txt': 'text/plain; charset=utf-8',
      '.md': 'text/markdown; charset=utf-8'
    };
    protocol.handle('vbmedia', (request) => {
      try {
        const u = new URL(request.url);
        const rawPath = u.searchParams.get('path') ?? '';
        if (!rawPath) return new Response('Missing path', { status: 400 });
        const abs = path.resolve(rawPath);
        if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          return new Response('Not found', { status: 404 });
        }
        const stat = fs.statSync(abs);
        const size = stat.size;
        const mime = MEDIA_MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream';
        const rangeHeader = request.headers.get('range') || request.headers.get('Range');
        const baseHeaders: Record<string, string> = {
          'Content-Type': mime,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store'
        };
        if (rangeHeader) {
          const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
          if (!m || (m[1] === '' && m[2] === '')) {
            return new Response(null, {
              status: 416,
              headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` }
            });
          }
          let start: number;
          let end: number;
          if (m[1] === '') {
            // 后缀范围：bytes=-N（最后 N 字节）
            const suffix = Number(m[2]);
            start = Math.max(0, size - suffix);
            end = size - 1;
          } else {
            start = Number(m[1]);
            end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
          }
          if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) {
            return new Response(null, {
              status: 416,
              headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` }
            });
          }
          const length = end - start + 1;
          const headers: Record<string, string> = {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Content-Length': String(length)
          };
          if (request.method === 'HEAD') return new Response(null, { status: 206, headers });
          const stream = fs.createReadStream(abs, { start, end });
          return new Response(Readable.toWeb(stream) as unknown as ReadableStream, { status: 206, headers });
        }
        const headers: Record<string, string> = { ...baseHeaders, 'Content-Length': String(size) };
        if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
        const stream = fs.createReadStream(abs);
        return new Response(Readable.toWeb(stream) as unknown as ReadableStream, { status: 200, headers });
      } catch {
        return new Response('Bad request', { status: 400 });
      }
    });
    registerIpc();
    registerAdblockIpc();
    ipcMain.on('app:bootProgress', (event, payload) => {
      if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
      const percent = Number(payload && (payload as { percent?: unknown }).percent);
      if (Number.isFinite(percent)) setBootProgress(percent);
    });
    if (useSplash) {
      createWindow({ deferShow: true });
    } else {
      createWindow();
    }
    initTray();
    taskManager.recoverOnBoot();
    try {
      backfillAssets();
    } catch {
      // 历史下载回填失败不影响启动
    }
    if (!offTaskbarProgress) offTaskbarProgress = onTaskChange(updateTaskbarProgress);
    updateTaskbarProgress();
    // 非关键预热延后执行，避免抢占启动画面与首屏资源
    setTimeout(() => {
      warmUpBrowserAdblock();
    }, 450);
    // 本地桥（M4）：失败不阻塞主流程（如实记日志）
    startBridge()
      .then((port) => console.log('[bridge] listening 127.0.0.1:' + port))
      .catch((e) => console.error('[bridge] 启动失败:', e));

    if (SMOKE) {
      timeout(() => {
        app.exit(0);
      }, 12000);
    }
    if (E2E) {
      void runE2E();
    }
    // M5 E2E：程序化跑一个 trim 作业验证媒体处理队列
    if (process.env.VIDEOBOX_E2E_MEDIA === '1') {
      void runMediaE2E();
    }
    // M6 E2E：本地转写（faster-whisper）
    if (process.env.VIDEOBOX_E2E_ASR === '1') {
      void runAsrE2E();
    }
    // M6 E2E：LLM 链路（配合本地 mock：node scripts/llm-mock-for-e2e.js <port>）
    if (process.env.VIDEOBOX_E2E_LLM) {
      void runLlmE2E();
    }

    app.on('activate', () => {
      if (!mainReady) return;
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showMainWindow();
    });

    mainReady = true;
    if (pendingSecondInstance) {
      pendingSecondInstance = false;
      showMainWindow();
    }
  }).catch((err: unknown) => {
    // 启动阶段（数据库原生模块、DDL、IPC 注册等）失败时明确提示并退出，
    // 不再留下无窗口但占用单实例锁的“僵尸”进程。
    const msg = err instanceof Error ? `${err.message}\n\n${err.stack ?? ''}` : String(err);
    try {
      dialog.showErrorBox('VideoBox 启动失败', msg);
    } catch {
      // ignore dialog failure
    }
    try {
      closeDb();
    } catch {
      // ignore
    }
    app.quit();
  });
}

/** E2E：解析 → 入队下载 → 轮询终态 → 写结果文件退出；支持 pause_resume / direct 模式 */
async function runE2E(): Promise<void> {
  const fs = require('fs') as typeof import('fs');
  const url = process.env.VIDEOBOX_E2E_URL ?? '';
  const mode = process.env.VIDEOBOX_E2E_MODE ?? 'basic';
  const startMs = Date.now();
  const result: Record<string, unknown> = { url, mode, startedAt: new Date().toISOString() };
  let ok = false;
  const db = require('./services/db') as typeof import('./services/db');
  try {
    let taskId = '';
    if (mode === 'direct') {
      const enq = await taskManager.enqueueDirectDownload(url);
      if (!('id' in enq)) throw new Error(enq.error);
      taskId = enq.id;
    } else {
      const parsed = await taskManager.parse(url);
      result.parseStatus = parsed.task.status;
      result.parseError = parsed.error ?? null;
      if (!parsed.result) throw new Error(String(result.parseError));
      result.title = parsed.result.title;
      result.variantCount = parsed.result.variants.length;
      let idx = parsed.result.variants.findIndex((v) => v.quality.toLowerCase() !== 'audio');
      if (idx < 0) idx = 0;
      if (mode === 'pause_resume') {
        // 选最大的视频变体，保证有暂停窗口
        let maxSize = -1;
        parsed.result.variants.forEach((v, i) => {
          if (v.quality.toLowerCase() !== 'audio' && (v.sizeBytes ?? 0) > maxSize) {
            maxSize = v.sizeBytes ?? 0;
            idx = i;
          }
        });
      }
      const enq = taskManager.enqueueDownload(parsed.task.id, idx);
      if (!('id' in enq)) throw new Error(enq.error);
      taskId = enq.id;
    }
    result.taskId = taskId;
    let row = db.getDownloadTask(taskId);
    let pausedOnce = false;
    while (row && row.status !== 'done' && row.status !== 'failed' && Date.now() - startMs < 360000) {
      await new Promise((r) => setTimeout(r, 500));
      row = db.getDownloadTask(taskId);
      if (mode === 'pause_resume' && !pausedOnce && row?.status === 'downloading' && (row?.downloadedBytes ?? 0) > 1024 * 512) {
        taskManager.pause(taskId);
        pausedOnce = true;
        result.pausedAtBytes = row?.downloadedBytes ?? 0;
        await new Promise((r) => setTimeout(r, 1500));
        const afterPause = db.getDownloadTask(taskId);
        result.statusAfterPause = afterPause?.status;
        result.partExisted = afterPause
          ? fs.existsSync(afterPause.savePath + '.part') ||
            fs.existsSync(afterPause.savePath.replace(/\.[^.]+$/, '') + '.part')
          : false;
        if (afterPause?.status === 'paused') {
          taskManager.resume(taskId);
          result.resumed = true;
        }
      }
    }
    result.downloadStatus = row?.status ?? 'missing';
    result.savePath = row?.savePath ?? null;
    result.downloadError = row?.error ?? null;
    result.pausedOnce = mode === 'pause_resume' ? pausedOnce : undefined;
    result.taskRowsAfter = db.listDownloadTasks().length;
    ok =
      result.downloadStatus === 'done' &&
      typeof result.savePath === 'string' &&
      fs.existsSync(result.savePath) &&
      (mode !== 'pause_resume' || (result.resumed === true && pausedOnce));
  } catch (e) {
    result.fatal = e instanceof Error ? e.message : String(e);
  }
  result.ok = ok;
  result.elapsedSec = Math.round((Date.now() - startMs) / 1000);
  result.bridgeToken = bridgeToken(); // 供自动化正向测试本地桥
  try {
    fs.writeFileSync(E2E_RESULT_FILE, JSON.stringify(result, null, 2), 'utf-8');
  } catch {
    console.error('[e2e] 写结果文件失败');
  }
  console.log('[e2e] ' + JSON.stringify(result));
  // 桥接测试挂钩：VIDEOBOX_BRIDGE_HOLD=1 时保持存活 20s 供外部 curl 正向验证
  if (process.env.VIDEOBOX_BRIDGE_HOLD === '1') {
    await new Promise((r) => setTimeout(r, 20000));
  }
  app.exit(ok ? 0 : 1);
}

function timeout(fn: () => void, ms: number): void {
  setTimeout(fn, ms);
}

/** M6 E2E：LLM 链路（summarize → 校验 mock 返回内容） */
async function runLlmE2E(): Promise<void> {
  const fs = require('fs') as typeof import('fs');
  const result: Record<string, unknown> = { startedAt: new Date().toISOString() };
  let ok = false;
  try {
    const llm = require('./services/llm') as typeof import('./services/llm');
    const text = await llm.summarizeTranscript('这是一个测试转写文本，包含一句关键内容：VideoBox 支持多平台视频下载。');
    result.reply = text.slice(0, 120);
    ok = typeof text === 'string' && text.includes('MOCK_SUMMARY');
  } catch (e) {
    result.fatal = e instanceof Error ? e.message : String(e);
  }
  result.ok = ok;
  const outFile = path.join(os.tmpdir(), 'videobox-llm-e2e-result.json');
  try {
    fs.writeFileSync(outFile, JSON.stringify(result, null, 2), 'utf-8');
  } catch {
    // ignore
  }
  console.log('[llm-e2e] ' + JSON.stringify(result));
  app.exit(ok ? 0 : 1);
}

/** M6 E2E：本地转写固定样例（下载目录内 TTS 生成的 wav），校验转写文本 */
async function runAsrE2E(): Promise<void> {
  const fs = require('fs') as typeof import('fs');
  const downloadDir = path.resolve(require('./services/settings').getSettings().downloadDir);
  const sample = path.join(downloadDir, 'media', 'tts-sample.wav');
  const result: Record<string, unknown> = { sample, startedAt: new Date().toISOString() };
  let ok = false;
  try {
    if (!fs.existsSync(sample)) throw new Error('样例不存在：' + sample);
    const { transcribeLocal } = require('./services/transcribe') as typeof import('./services/transcribe');
    const r = await transcribeLocal(sample, { language: 'zh' }, (pct) => {
      process.stdout.write('[asr-e2e] progress ' + pct + '%\n');
    });
    result.text = r.text;
    result.provider = r.provider;
    result.segments = r.segments.length;
    // 关键词模糊校验（TTS 发音清晰，base 模型应能命中）
    const keywords = ['VideoBox', '视频', '转写'];
    const hit = keywords.filter((k) => (r.text ?? '').includes(k));
    result.keywordHits = hit;
    ok = hit.length >= 2;
  } catch (e) {
    result.fatal = e instanceof Error ? e.message : String(e);
  }
  result.ok = ok;
  const outFile = path.join(os.tmpdir(), 'videobox-asr-e2e-result.json');
  try {
    fs.writeFileSync(outFile, JSON.stringify(result, null, 2), 'utf-8');
  } catch {
    // ignore
  }
  console.log('[asr-e2e] ' + JSON.stringify(result));
  app.exit(ok ? 0 : 1);
}
async function runMediaE2E(): Promise<void> {
  const fs = require('fs') as typeof import('fs');
  const { submitMediaJob, listMediaJobs, generateTestSample } = require('./services/media') as typeof import('./services/media');
  const downloadDir = path.resolve(require('./services/settings').getSettings().downloadDir);
  const sample = path.join(downloadDir, 'media', 'e2e-sample.mp4');
  const result: Record<string, unknown> = { sample, startedAt: new Date().toISOString() };
  let ok = false;
  try {
    fs.mkdirSync(path.dirname(sample), { recursive: true });
    await new Promise<void>((resolve, reject) => {
      const child = generateTestSample(sample);
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error('样例生成失败 code=' + code))));
    });
    const trim = submitMediaJob('trim', sample, { startSec: 1, endSec: 3 });
    if ('error' in trim) throw new Error(trim.error);
    const t0 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 500));
      const row = listMediaJobs().find((j) => j.id === trim.id);
      if (!row) throw new Error('作业丢失');
      if (row.status === 'done' || row.status === 'failed') {
        result.trimStatus = row.status;
        result.trimOutput = row.output;
        result.trimError = row.error ?? null;
        break;
      }
      if (Date.now() - t0 > 120000) throw new Error('trim 超时');
    }
    ok =
      result.trimStatus === 'done' &&
      typeof result.trimOutput === 'string' &&
      fs.existsSync(result.trimOutput);
  } catch (e) {
    result.fatal = e instanceof Error ? e.message : String(e);
  }
  result.ok = ok;
  const outFile = path.join(os.tmpdir(), 'videobox-media-e2e-result.json');
  try {
    fs.writeFileSync(outFile, JSON.stringify(result, null, 2), 'utf-8');
  } catch {
    // ignore
  }
  console.log('[media-e2e] ' + JSON.stringify(result));
  app.exit(ok ? 0 : 1);
}

function initTray(): void {
  if (SMOKE || E2E || process.env.VIDEOBOX_DISABLE_TRAY === '1') return;
  trayController = createVideoBoxTray({
    getWindow: () => mainWindow,
    showWindow: (space, subTab) => showMainWindow(space, subTab),
    hideWindow: () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
    },
    quit: () => {
      isQuitting = true;
      app.quit();
    }
  });
}

function sendTrayNavigate(win: BrowserWindow, space: string, subTab?: string): void {
  const send = (): void => {
    if (!win.isDestroyed()) {
      win.webContents.send('app:trayNavigate', { space, subTab });
    }
  };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
  else send();
}

function scheduleSplash(fn: () => void, ms: number): void {
  const timer = setTimeout(() => {
    splashTimers.delete(timer);
    fn();
  }, ms);
  splashTimers.add(timer);
}

function clearSplashDynamics(): void {
  for (const t of splashTimers) clearTimeout(t);
  splashTimers.clear();
  for (const iv of splashIntervals) clearInterval(iv);
  splashIntervals.clear();
}

/** 读取并校验上次关闭前保存的主窗口大小与位置，供主窗口与启动遮罩共同使用 */
function computeStartupWindowState(): StartupWindowState {
  const primary = screen.getPrimaryDisplay().workArea;
  const minW = MIN_SAVED_WINDOW_WIDTH;
  const minH = MIN_SAVED_WINDOW_HEIGHT;
  const defW = Math.max(minW, Math.min(1360, primary.width));
  const defH = Math.max(minH, Math.min(860, primary.height));
  const fallbackBounds: SplashBounds = {
    x: Math.round(primary.x + (primary.width - defW) / 2),
    y: Math.round(primary.y + (primary.height - defH) / 2),
    width: defW,
    height: defH
  };
  let saved: SavedWindowState | null = null;
  try {
    const file = path.join(app.getPath('userData'), SAVED_WINDOW_STATE_FILE);
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<SavedWindowState>;
      if (
        parsed &&
        [parsed.x, parsed.y, parsed.width, parsed.height].every(
          (n) => typeof n === 'number' && Number.isFinite(n)
        )
      ) {
        saved = {
          x: parsed.x as number,
          y: parsed.y as number,
          width: parsed.width as number,
          height: parsed.height as number,
          maximized: Boolean(parsed.maximized)
        };
      }
    }
  } catch {
    saved = null;
  }
  if (saved && saved.width >= minW && saved.height >= minH) {
    const rect: SplashBounds = {
      x: Math.round(saved.x),
      y: Math.round(saved.y),
      width: Math.round(saved.width),
      height: Math.round(saved.height)
    };
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      const ix = Math.max(0, Math.min(rect.x + rect.width, a.x + a.width) - Math.max(rect.x, a.x));
      const iy = Math.max(0, Math.min(rect.y + rect.height, a.y + a.height) - Math.max(rect.y, a.y));
      return ix >= 200 && iy >= 120;
    });
    if (visible) {
      const display = screen.getDisplayMatching(rect);
      const area = display.workArea;
      const width = Math.min(rect.width, area.width);
      const height = Math.min(rect.height, area.height);
      const bounds: SplashBounds = {
        x: Math.max(area.x, Math.min(rect.x, area.x + area.width - width)),
        y: Math.max(area.y, Math.min(rect.y, area.y + area.height - height)),
        width,
        height
      };
      const maskBounds: SplashBounds = saved.maximized
        ? { x: area.x, y: area.y, width: area.width, height: area.height }
        : bounds;
      return { bounds, maskBounds, maximized: Boolean(saved.maximized) };
    }
  }
  return { bounds: fallbackBounds, maskBounds: fallbackBounds, maximized: false };
}

function getStartupWindowState(): StartupWindowState {
  if (!cachedStartupWindowState) cachedStartupWindowState = computeStartupWindowState();
  return cachedStartupWindowState;
}

function writeSavedWindowState(bounds: SplashBounds, maximized: boolean): void {
  try {
    const file = path.join(app.getPath('userData'), SAVED_WINDOW_STATE_FILE);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
        maximized: Boolean(maximized)
      })
    );
  } catch {
    /* 忽略窗口状态写入失败 */
  }
}

function saveMainWindowStateNow(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  try {
    const maximized = win.isMaximized();
    if (!maximized && win.isVisible() && !win.isMinimized() && !win.isFullScreen()) {
      lastNormalMainBounds = win.getBounds();
    }
    const normal = lastNormalMainBounds || (typeof win.getNormalBounds === 'function' ? win.getNormalBounds() : win.getBounds());
    if (normal.width >= MIN_SAVED_WINDOW_WIDTH && normal.height >= MIN_SAVED_WINDOW_HEIGHT) {
      writeSavedWindowState(normal, maximized);
    }
  } catch {
    /* ignore */
  }
}

function scheduleSaveMainWindowState(): void {
  if (windowStateSaveTimer) clearTimeout(windowStateSaveTimer);
  windowStateSaveTimer = setTimeout(() => {
    windowStateSaveTimer = null;
    saveMainWindowStateNow();
  }, 260);
}

function setBootProgress(percent: number): void {
  if (!Number.isFinite(percent)) return;
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  if (clamped > bootProgress) {
    bootProgress = clamped;
    splashTrace('boot ' + bootProgress);
  }
  if (bootProgress >= 100 && !bootReady) {
    bootReady = true;
    splashTrace('bootReady(100)');
  }
}

function animateSplashOpacity(
  target: BrowserWindow,
  from: number,
  to: number,
  durationMs: number,
  onDone?: () => void
): void {
  if (!target || target.isDestroyed()) {
    onDone?.();
    return;
  }
  const setOpacity = (v: number): void => {
    if (target.isDestroyed()) return;
    try {
      target.setOpacity(Math.max(0, Math.min(1, v)));
    } catch {
      /* 忽略平台差异 */
    }
  };
  setOpacity(from);
  if (durationMs <= 0) {
    setOpacity(to);
    onDone?.();
    return;
  }
  const started = Date.now();
  const timer = setInterval(() => {
    if (target.isDestroyed()) {
      clearInterval(timer);
      splashIntervals.delete(timer);
      return;
    }
    const t = Math.min(1, (Date.now() - started) / durationMs);
    const eased = to > from ? 1 - Math.pow(1 - t, 3) : 1 - Math.pow(1 - t, 2);
    setOpacity(from + (to - from) * eased);
    if (t >= 1) {
      clearInterval(timer);
      splashIntervals.delete(timer);
      onDone?.();
    }
  }, 16);
  splashIntervals.add(timer);
}

function bringMainToFront(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  try {
    if (startupWindowMaximized && !win.isMaximized()) win.maximize();
  } catch {
    /* ignore */
  }
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  try {
    win.setIgnoreMouseEvents(false);
    win.setOpacity(1);
  } catch {
    /* ignore */
  }
  win.focus();
  try {
    win.moveTop();
  } catch {
    /* ignore */
  }
}

/** 释放启动期对页面入场动画的冻结：已挂载的元素停在最终态，后续新挂载页面照常播入场动画 */
function releaseSplashIntroFreeze(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return;
  void win.webContents
    .executeJavaScript(
      `(function () {
        var h = document.documentElement;
        if (!h || !h.classList.contains('vb-splash-still')) return 0;
        h.classList.remove('vb-splash-still');
        var els = document.querySelectorAll('.sg-container > *, .sg-container .sg-glass');
        var n = 0;
        for (var i = 0; i < els.length; i++) {
          var el = els[i];
          if (getComputedStyle(el).animationName === 'vb-rise-in') {
            el.style.animation = 'none';
            n++;
          }
        }
        return n;
      })()`
    )
    .catch(() => undefined);
}

/** 遮罩/Logo 全部销毁后，把主窗口提到最上层并重新激活，接棒启动层占据的最顶层位置 */
function ensureMainForeground(): void {
  bringMainToFront();
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  releaseSplashIntroFreeze(win);
  try {
    win.webContents.setBackgroundThrottling(true);
  } catch {
    /* ignore */
  }
  // 启动层已全部销毁，此时短暂置顶 + 重新聚焦不会再盖住光效层，能稳妥把主窗口提到最上层
  try {
    win.setAlwaysOnTop(true);
    if (!win.isVisible()) win.show();
    win.focus();
    try {
      app.focus({ steal: true });
    } catch {
      /* ignore */
    }
    win.moveTop();
  } catch {
    /* ignore */
  }
  scheduleSplash(() => {
    const w = mainWindow;
    if (!w || w.isDestroyed()) return;
    try {
      w.setAlwaysOnTop(false);
    } catch {
      /* ignore */
    }
    try {
      w.focus();
      w.moveTop();
    } catch {
      /* ignore */
    }
  }, 90);
}

/**
 * 冷启动启动层入口：不再单独创建 Logo 窗口——Logo 直接画在带边框的热浪玻璃层里，
 * Logo、边框、玻璃、背后真实主界面始终同层同帧亮相，不存在多窗口层级错乱或 Logo 闪回。
 */
function startColdSplash(): void {
  clearSplashDynamics();
  startupSplashActive = true;
  splashRevealDone = false;
  splashShownAt = 0;
  splashExpansionStarted = false;
  splashOverlayExpanded = false;
  bootProgress = 0;
  bootReady = false;
  splashTargetBounds = getStartupWindowState().maskBounds;
  scheduleSplash(() => startSplashExpansion(), 0);
}

function cleanupSplashWindowsOnly(): void {
  const overlay = splashOverlay;
  splashOverlay = null;
  if (overlay && !overlay.isDestroyed()) {
    try {
      overlay.destroy();
    } catch {
      /* ignore */
    }
  }
}

/**
 * 热浪冲刷层（透明层 + 边框，无毛玻璃面板）：
 * - 与主窗口等大，四周一圈边框即主窗口轮廓；
 * - 主界面始终真实地运行在最底层，热浪层只在波前及未冲刷区域显示热扰动折射（不规则热气团，
 *   无标准圆环；带透镜式径向伸缩、红蓝 ±8% 内的轻微色散、极淡四色色带，边线抵达时短暂提亮）；
 * - 冲击波从 Logo 向四周扩散，波前扫过之处 alpha 归零变为完全透明，直接露出真实主界面；
 * - 抵达窗口最远角后整层只剩边框，随后边框与 Logo 淡出，主窗口提到最上层无缝接棒。
 */
function startSplashExpansion(): void {
  if (splashExpansionStarted || splashRevealDone || !startupSplashActive) return;
  splashExpansionStarted = true;
  const target = splashTargetBounds || getStartupWindowState().maskBounds;
  splashTargetBounds = target;
  const dark = getSettings().uiTheme === 'dark';
  splashTrace('palette dark=' + String(dark));

  const revealFallback = (): void => {
    if (splashRevealDone) return;
    splashRevealDone = true;
    startupSplashActive = false;
    cleanupSplashWindowsOnly();
    const logo = splashWindow;
    splashWindow = null;
    if (logo && !logo.isDestroyed()) logo.destroy();
    ensureMainForeground();
  };

  // 光效层尽早并行创建并加载，和主界面启动重叠，避免额外等待
  let overlay: BrowserWindow;
  try {
    overlay = new BrowserWindow({
      x: Math.round(target.x),
      y: Math.round(target.y),
      width: Math.round(target.width),
      height: Math.round(target.height),
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      focusable: true,
      show: false,
      title: 'VideoBox',
      webPreferences: {
        preload: path.join(app.getAppPath(), 'build', 'splash-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: false
      }
    });
    overlay.setIgnoreMouseEvents(true);
  } catch {
    revealFallback();
    return;
  }
  splashOverlay = overlay;
  overlay.on('closed', () => {
    if (splashOverlay === overlay) splashOverlay = null;
  });

  let overlayReady = false;
  const markOverlayReady = (): void => {
    if (overlayReady) return;
    overlayReady = true;
    splashTrace('overlay ready');
  };
  overlay.webContents.once('did-fail-load', revealFallback);
  overlay.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2 || message.includes('[aura]')) splashTrace('overlay console: ' + message);
  });
  overlay.once('ready-to-show', markOverlayReady);
  overlay.webContents.once('did-finish-load', () => {
    scheduleSplash(markOverlayReady, 60);
  });

  const waitUntil = (cond: () => boolean, timeoutMs: number): Promise<boolean> =>
    new Promise((resolve) => {
      if (cond()) {
        resolve(true);
        return;
      }
      const start = Date.now();
      const timer = setInterval(() => {
        if (cond()) {
          clearInterval(timer);
          splashIntervals.delete(timer);
          resolve(true);
          return;
        }
        if (splashRevealDone || overlay.isDestroyed() || Date.now() - start > timeoutMs) {
          clearInterval(timer);
          splashIntervals.delete(timer);
          resolve(false);
        }
      }, 24);
      splashIntervals.add(timer);
    });

  const auraHtml = path.join(app.getAppPath(), 'build', 'splash-mask.html');
  const pushAuraProgress = (p: number): void => {
    if (overlay.isDestroyed()) return;
    const v = Math.max(0, Math.min(1, p)).toFixed(4);
    void overlay.webContents
      .executeJavaScript(`window.__vbAuraProgress && window.__vbAuraProgress(${v})`)
      .catch(() => undefined);
  };

  // 首次启动（该用户目录还没有记录过）显示一行极轻的“点击任意处开始”提示，只出现一次
  let showClickHint = false;
  try {
    const hintMarker = path.join(app.getPath('userData'), '.splash-hint-shown');
    if (!fs.existsSync(hintMarker)) {
      showClickHint = true;
      fs.writeFileSync(hintMarker, String(Date.now()));
    }
  } catch {
    /* ignore */
  }

  void overlay.loadFile(auraHtml, {
    query: {
      theme: dark ? 'dark' : 'light',
      palette: dark ? 'dark' : 'light',
      fx: 'shader-v4',
      hint: showClickHint ? '1' : '0',
      // 防止 file:// 本地光效页被 Chromium 磁盘缓存旧版资源
      ts: String(Date.now())
    }
  });

  scheduleSplash(() => {
    if (!overlayReady && !splashRevealDone) revealFallback();
  }, 8000);

  void (async () => {
    // 1) 等主界面完成真实渲染（最多 2.2 秒兜底），此时才有完整页面可做快照
    await waitUntil(() => bootReady, 2200);
    if (splashRevealDone || !startupSplashActive || overlay.isDestroyed()) return;
    const win = mainWindow;
    if (!win || win.isDestroyed()) {
      revealFallback();
      return;
    }
    splashTrace('beginExpansion');

    // 1.5) 页面级入场动画自 did-finish-load 起已被冻结为最终完整状态；
    //     再等两帧 rAF 让合成器把这一帧真正画出来，避免 capturePage 拿到更早的过渡帧
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    try {
      await Promise.race([
        win.webContents
          .executeJavaScript(
            'new Promise(function (r) { requestAnimationFrame(function () { requestAnimationFrame(function () { r(true); }); }); })'
          )
          .catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, 700))
      ]);
    } catch {
      /* ignore */
    }

    // 2) 页面快照：抓取已完成渲染的 VideoBox 主页面作为热扰动折射底图（JPEG 编码更快，玻璃折射下无感）。
    let snapshotUrl = '';
    try {
      const snap = await win.webContents.capturePage();
      if (!snap.isEmpty()) {
        snapshotUrl = 'data:image/jpeg;base64,' + snap.toJPEG(88).toString('base64');
      }
    } catch {
      /* 快照失败不影响光效：页面会退回透明纯光效渲染 */
    }
    if (splashRevealDone || !startupSplashActive || overlay.isDestroyed()) return;
    splashTrace('snapshot ' + (snapshotUrl ? snapshotUrl.length + 'B' : 'EMPTY'));

    // 3) 等预加载的光效页就绪，再上传快照
    const okOverlay = await waitUntil(() => overlayReady, 6000);
    if (!okOverlay || splashRevealDone || overlay.isDestroyed()) {
      if (!splashRevealDone) revealFallback();
      return;
    }
    if (snapshotUrl) {
      await overlay.webContents
        .executeJavaScript(
          `(async()=>{ if(window.__vbSetSnapshot) await window.__vbSetSnapshot(${JSON.stringify(snapshotUrl)}); })()`
        )
        .catch((err) => {
          splashTrace('upload error ' + String(err));
        });
    }
    if (splashRevealDone || overlay.isDestroyed()) return;

    // 4) 冷启动三段式编排（全部在同一个 overlay 窗口内完成，无多窗口层级问题）：
    //    A. Logo 阶段：overlay 全窗透明，只画居中的 Logo（260ms 入场 + 短暂停留）；
    //    B. Logo 消失的瞬间起波：Logo 原位放大淡出，同时冲击波从中心起波，
    //       且主窗口以 Logo 图块同尺寸（160×160）为起点向四周 easeOutCubic 展开到整窗；
    //       展开阶段由 overlay 内的快照渲染“缩小的主界面 + 圆角边框 + 投影”，真实主窗口保持 opacity 0 藏在下面；
    //    C. 展开完成（p ≥ SPLASH_EXPAND_END）时真实主界面在下方显形（与快照逐像素一致），
    //       冲击波继续把外围热浪玻璃冲刷成完全透明直达四角；收尾只淡出 overlay 的边框层。
    try {
      await Promise.race([
        overlay.webContents.executeJavaScript('window.__vbAuxReady || true').catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, 400))
      ]);
    } catch {
      /* ignore */
    }
    if (splashRevealDone || overlay.isDestroyed()) return;
    try {
      overlay.setOpacity(1);
    } catch {
      /* ignore */
    }
    overlay.setIgnoreMouseEvents(false);
    overlay.showInactive();
    try {
      overlay.setAlwaysOnTop(true, 'screen-saver');
      overlay.moveTop();
    } catch {
      /* ignore */
    }
    // 等 overlay 画出 Logo 首帧
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        try {
          if (!overlay.isDestroyed()) overlay.webContents.endFrameSubscription();
        } catch {
          /* ignore */
        }
        resolve();
      };
      try {
        overlay.webContents.beginFrameSubscription(false, () => {
          setTimeout(finish, 36);
        });
      } catch {
        setTimeout(finish, 90);
      }
      setTimeout(finish, 280);
    });
    if (splashRevealDone || overlay.isDestroyed()) return;
    splashShownAt = Date.now();
    splashTrace('logo shown');
    void overlay.webContents
      .executeJavaScript('window.__vbLogoIn && window.__vbLogoIn()')
      .catch(() => undefined);
    // 入场动画结束（约 430ms）后才进入待机呼吸态，避免与入场回弹打架
    scheduleSplash(() => {
      if (overlay.isDestroyed()) return;
      void overlay.webContents
        .executeJavaScript("document.documentElement.classList.add('stay'); true")
        .catch(() => undefined);
    }, SPLASH_LOGO_ENTER_MS);

    // A→等待：停在 Logo 停留态，不自动推进；鼠标按下（pointerdown，无需抬起）或 Enter/Space 触发后续效果
    splashTrace('waiting for click');
    await new Promise<void>((resolve) => {
      let settled = false;
      let watch: ReturnType<typeof setInterval> | null = null;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        if (splashTriggerResolver === finish) splashTriggerResolver = null;
        if (watch) {
          clearInterval(watch);
          splashIntervals.delete(watch);
          watch = null;
        }
        resolve();
      };
      splashTriggerResolver = finish;
      watch = setInterval(() => {
        if (splashRevealDone || overlay.isDestroyed() || !startupSplashActive) finish();
      }, 120);
      splashIntervals.add(watch);
    });
    if (splashRevealDone || overlay.isDestroyed()) return;
    splashTrace('click trigger');
    // B：按下瞬间 Logo 向内收束消失（logo-out 240ms），同帧起波 + 主窗口开始从 Logo 尺寸向四周展开
    splashTrace('wave start');
    void overlay.webContents
      .executeJavaScript('window.__vbPhaseB && window.__vbPhaseB()')
      .catch(() => undefined);

    const mainWin = mainWindow;
    let mainRevealed = false;
    const revealMainUnderGlass = (): void => {
      if (mainRevealed || splashRevealDone) return;
      mainRevealed = true;
      bringMainToFront();
      // 冲刷期间主窗口也先置顶（层级低于 screen-saver 的 overlay），
      // 确保即使桌面上有全屏播放器等窗口，显形的也始终是真实主界面
      if (mainWin && !mainWin.isDestroyed()) {
        try {
          mainWin.setAlwaysOnTop(true, 'screen-saver');
          mainWin.moveTop();
        } catch {
          /* ignore */
        }
      }
      try {
        if (!overlay.isDestroyed()) overlay.moveTop();
      } catch {
        /* ignore */
      }
      if (!overlay.isDestroyed()) {
        void overlay.webContents
          .executeJavaScript('window.__vbSetLive && window.__vbSetLive(1)')
          .catch(() => undefined);
      }
      splashTrace('window expanded, main revealed');
    };

    const startedAt = Date.now();
    let current = 0;
    let velocity = 0;
    let lastTick = startedAt;
    let done = false;
    let settleSent = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const clearExpansionTimer = (): void => {
      if (timer) {
        clearInterval(timer);
        splashIntervals.delete(timer);
        timer = null;
      }
    };
    const finishExpansion = (): void => {
      if (done) return;
      done = true;
      clearExpansionTimer();
      if (overlay.isDestroyed()) return;
      if (!mainRevealed) revealMainUnderGlass();
      pushAuraProgress(1);
      splashOverlayExpanded = true;
      splashTrace('wave finish');
      scheduleSplash(() => beginSplashFadeOut(overlay), SPLASH_MASK_HOLD_MS);
    };

    timer = setInterval(() => {
      if (overlay.isDestroyed()) {
        clearExpansionTimer();
        return;
      }
      const now = Date.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTick) / 1000));
      lastTick = now;
      const elapsed = now - startedAt;
      if (elapsed > 15000 && !bootReady) {
        // 安全兜底：避免异常情况下永久停在启动光效
        bootProgress = 100;
        bootReady = true;
      }
      const timeP = Math.min(1, elapsed / SPLASH_WAVE_MS);
      // 纯动效：冲击波只跟随自己的时间轴推进
      const easedTime = timeP * timeP * (3 - 2 * timeP);
      const desired = easedTime;
      // 时间基阻尼弹簧（更柔和，波前推进连贯清晰）
      const stiffness = 180;
      const damping = 20;
      velocity += ((desired - current) * stiffness - velocity * damping) * dt;
      current += velocity * dt;
      if (current > 1) {
        current = 1;
        if (velocity > 0) velocity = 0;
      } else if (current < 0) {
        current = 0;
        if (velocity < 0) velocity = 0;
      }
      pushAuraProgress(current);
      if (!mainRevealed && current >= SPLASH_EXPAND_END) revealMainUnderGlass();
      // 波前接近四角时给真实主界面一下极轻的“落定”回弹（scale 1.004 → 1，240ms）
      if (!settleSent && mainRevealed && current >= 0.82) {
        settleSent = true;
        if (mainWin && !mainWin.isDestroyed()) {
          void mainWin.webContents
            .executeJavaScript(
              '(function(){var r=document.getElementById("root");if(!r)return false;r.style.transition="none";r.style.transform="scale(1.004)";void r.offsetWidth;r.style.transition="transform 240ms cubic-bezier(0.22,0.9,0.32,1)";r.style.transform="scale(1)";setTimeout(function(){r.style.transition="";r.style.transform="";},280);return true;})()'
            )
            .catch(() => undefined);
        }
      }
      if (bootReady && timeP >= 1 && current >= 0.99) {
        finishExpansion();
      }
    }, 16);
    splashIntervals.add(timer);
  })();
}

/** 收幕：热浪已全部冲刷完毕（画布全透明、只剩边框），边框层快速淡出；Logo 已在冲刷末段淡出，不再二次动画 */
function beginSplashFadeOut(overlay: BrowserWindow): void {
  if (splashRevealDone) return;
  splashRevealDone = true;
  startupSplashActive = false;
  // 主窗口从起浪起就在最底层真实显示并持续渲染，这里不能再对主窗口 show()/moveTop()：
  // 否则主窗口会被提到边框层之上，产生“主界面闪一下消失再出现”的断裂感
  const logo = splashWindow;
  splashWindow = null;
  const mask = overlay;

  if (mask && !mask.isDestroyed()) {
    animateSplashOpacity(mask, 1, 0, SPLASH_FADE_OUT_MS, () => {
      if (!mask.isDestroyed()) mask.destroy();
    });
  }
  if (logo && !logo.isDestroyed()) {
    try {
      logo.setOpacity(0);
    } catch {
      /* ignore */
    }
  }
  const total = SPLASH_FADE_OUT_MS + 70;
  scheduleSplash(() => {
    for (const target of [mask, logo]) {
      if (target && !target.isDestroyed()) target.destroy();
    }
    if (splashOverlay === mask) splashOverlay = null;
    ensureMainForeground();
  }, total);
}

function cleanupSplashLayers(): void {
  clearSplashDynamics();
  if (windowStateSaveTimer) {
    clearTimeout(windowStateSaveTimer);
    windowStateSaveTimer = null;
  }
  for (const w of [splashWindow, splashOverlay]) {
    if (w && !w.isDestroyed()) {
      try {
        w.destroy();
      } catch {
        /* ignore */
      }
    }
  }
  splashWindow = null;
  splashOverlay = null;
  startupSplashActive = false;
}

/** 恢复并聚焦主窗口；可携带托盘菜单的空间跳转指令 */
function showMainWindow(space?: string, subTab?: string): void {
  if (startupSplashActive) {
    // 启动动画尚未结束：不提前展示主窗口，等启动流程自然完成
    if (space && mainWindow && !mainWindow.isDestroyed()) sendTrayNavigate(mainWindow, space, subTab);
    return;
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    if (space && mainWindow) sendTrayNavigate(mainWindow, space, subTab);
    trayController?.refresh();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  console.log('[tray] 主窗口已恢复');
  if (space) sendTrayNavigate(mainWindow, space, subTab);
  trayController?.refresh();
}

function createWindow(opts: { deferShow?: boolean } = {}): void {
  const deferShow = Boolean(opts.deferShow);
  const preloadPath = path.join(__dirname, '..', 'preload', 'bridge.js');
  const rendererEntry = path.join(__dirname, '..', 'renderer', 'index.html');
  const initialDark = getSettings().uiTheme === 'dark';
  const startupState = getStartupWindowState();
  startupWindowMaximized = startupState.maximized;
  lastNormalMainBounds = { ...startupState.bounds };
  const win = new BrowserWindow({
    x: startupState.bounds.x,
    y: startupState.bounds.y,
    width: startupState.bounds.width,
    height: startupState.bounds.height,
    minWidth: 1000,
    minHeight: 640,
    title: 'VideoBox',
    icon: getAppIcon(),
    frame: false,
    thickFrame: true,
    autoHideMenuBar: true,
    show: !deferShow,
    backgroundColor: initialDark ? '#0e0f12' : '#f1f5f9',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      // 冷启动时主窗口隐藏加载，避免 rAF 被节流导致首屏就绪拖慢 1 秒
      backgroundThrottling: !deferShow
    }
  });
  mainWindow = win;
  attachWindow(mainWindow);
  if (deferShow) {
    // 启动动画阶段：主窗口以完全透明状态提前进入合成器持续绘制（不抢焦点、不挡鼠标、不露白屏），
    // 界面从第一刻就在热浪玻璃背后真实渲染，亮相时直接把透明度调回 1，不会出现空白首帧
    try {
      win.setOpacity(0);
      win.setIgnoreMouseEvents(true);
      win.showInactive();
    } catch {
      /* ignore */
    }
  }
  if (!deferShow && startupState.maximized) {
    try {
      win.maximize();
    } catch {
      /* ignore */
    }
  }
  win.webContents.on('dom-ready', () => {
    if (startupSplashActive) setBootProgress(12);
  });
  win.webContents.on('did-fail-load', (_e, code, desc) => {
    if (startupSplashActive) setBootProgress(100);
    if (SMOKE || E2E) {
      console.error(`[smoke] did-fail-load ${code} ${desc}`);
      app.exit(1);
    }
  });
  win.webContents.on('render-process-gone', () => {
    if (SMOKE || E2E) app.exit(1);
  });
  void win.loadFile(rendererEntry);

  win.on('close', (e) => {
    saveMainWindowStateNow();
    if (isQuitting || !trayController || SMOKE || E2E) return;
    if (getSettings().closeToTray === false) {
      // 用户关闭了「关闭到托盘」：放行本次关闭并让应用正常退出
      isQuitting = true;
      return;
    }
    // 关闭按钮默认收起到系统托盘，下载与转写任务继续在后台运行
    e.preventDefault();
    win.hide();
    console.log('[tray] 主窗口已收起到系统托盘');
    trayController.refresh();
  });
  win.on('show', () => trayController?.refresh());
  win.on('hide', () => trayController?.refresh());
  win.on('minimize', () => trayController?.refresh());
  win.on('restore', () => trayController?.refresh());

  // 记住主窗口实际大小与位置：下次冷启动时主窗口与启动遮罩共同使用该尺寸
  const rememberWindowGeometry = (): void => {
    if (win.isDestroyed()) return;
    if (!win.isVisible() && !win.isMinimized()) return;
    if (!win.isMaximized() && !win.isFullScreen() && !win.isMinimized()) {
      lastNormalMainBounds = win.getBounds();
    }
    scheduleSaveMainWindowState();
  };
  win.on('resize', rememberWindowGeometry);
  // Windows 无边框窗口连续缩放时强制整窗失效重绘，避免 DWM 残留旧帧/条带
  win.on('resize', () => {
    if (!win.isDestroyed()) {
      try {
        win.webContents.invalidate();
      } catch {
        /* ignore */
      }
    }
  });
  win.on('move', rememberWindowGeometry);
  win.on('maximize', () => scheduleSaveMainWindowState());
  win.on('unmaximize', () => {
    if (!win.isMinimized()) lastNormalMainBounds = win.getBounds();
    scheduleSaveMainWindowState();
  });

  const sendWindowState = (): void => {
    if (win.isDestroyed()) return;
    win.webContents.send('app:windowState', {
      maximized: win.isMaximized(),
      fullscreen: win.isFullScreen()
    });
  };
  win.on('maximize', sendWindowState);
  win.on('unmaximize', sendWindowState);
  win.on('enter-full-screen', sendWindowState);
  win.on('leave-full-screen', sendWindowState);
  win.on('resize', sendWindowState);
  win.webContents.on('did-finish-load', () => {
    sendWindowState();
    if (startupSplashActive) {
      setBootProgress(28);
      // 冷启动阶段页面一挂载就冻结页面级入场动画：界面直接以最终完整状态渲染在隐藏窗口里，
      // 等快照时无需再抢帧，热浪玻璃里永远是完整、不透明、与真实界面一致的画面
      if (deferShow) {
        void win.webContents
          .executeJavaScript("document.documentElement.classList.add('vb-splash-still'); true")
          .catch(() => undefined);
      }
    }
  });

  win.on('closed', () => {
    mainWindow = null;
    trayController?.refresh();
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  saveMainWindowStateNow();
  cleanupSplashLayers();
  if (offTaskbarProgress) {
    offTaskbarProgress();
    offTaskbarProgress = null;
  }
  trayController?.destroy();
  trayController = null;
  taskManager.shutdown();
  workerManager.shutdown();
});

app.on('window-all-closed', () => {
  if (trayController && !isQuitting) return;
  taskManager.shutdown();
  stopBridge();
  closeDb();
  app.quit();
});
