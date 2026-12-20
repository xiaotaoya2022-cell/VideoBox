/**
 * Electron 主进程入口：窗口、IPC 注册、服务装配。
 */
import { app, BrowserWindow, net, protocol } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { pathToFileURL } from 'url';
import { initDb, closeDb } from './services/db';
import { registerIpc } from './ipc';
import { taskManager, attachWindow } from './services/taskQueue';
import { startBridge, stopBridge, bridgeToken } from './services/bridge';
import { getAppIcon } from './util/appIcon';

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

// 冒烟模式：VIDEOBOX_SMOKE=1 时 12 秒后自动退出（供 scripts/smoke.sh 判定可启动）
const SMOKE = process.env.VIDEOBOX_SMOKE === '1';
// E2E 链路验证：VIDEOBOX_E2E=1 + VIDEOBOX_E2E_URL=<链接> 时程序化执行 解析→入队→等待完成，
// 结果固定写入系统临时目录（不接受环境变量注入的路径），供自动化脚本读取。
const E2E = process.env.VIDEOBOX_E2E === '1';
const E2E_RESULT_FILE = path.join(os.tmpdir(), 'videobox-e2e-result.json');

app.setAppUserModelId('com.videobox.app');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (SMOKE || E2E) {
      app.exit(0);
      return;
    }
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    initDb();
    // 安全本地媒体流协议（支持 Range 播放与本地图片/截帧预览）
    protocol.handle('vbmedia', (request) => {
      try {
        const u = new URL(request.url);
        const rawPath = u.searchParams.get('path') ?? '';
        if (!rawPath) return new Response('Missing path', { status: 400 });
        const abs = path.resolve(rawPath);
        if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          return new Response('Not found', { status: 404 });
        }
        return net.fetch(pathToFileURL(abs).toString(), {
          headers: request.headers
        });
      } catch {
        return new Response('Bad request', { status: 400 });
      }
    });
    registerIpc();
    createWindow();
    taskManager.recoverOnBoot();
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
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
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

function createWindow(): void {
  const preloadPath = path.join(__dirname, '..', 'preload', 'bridge.js');
  const rendererEntry = path.join(__dirname, '..', 'renderer', 'index.html');
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1000,
    minHeight: 640,
    title: 'VideoBox',
    icon: getAppIcon(),
    autoHideMenuBar: true,
    backgroundColor: '#0e0f12',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  });
  attachWindow(mainWindow);
  mainWindow.webContents.on('did-fail-load', (_e, code, desc) => {
    if (SMOKE || E2E) {
      console.error(`[smoke] did-fail-load ${code} ${desc}`);
      app.exit(1);
    }
  });
  mainWindow.webContents.on('render-process-gone', () => {
    if (SMOKE || E2E) app.exit(1);
  });
  void mainWindow.loadFile(rendererEntry);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.on('before-quit', () => {
  taskManager.shutdown();
});

app.on('window-all-closed', () => {
  taskManager.shutdown();
  stopBridge();
  closeDb();
  app.quit();
});
