/**
 * 任务编排：解析队列 + 下载队列（并发可配）+ 主子任务 + SQLite 持久化 + IPC 广播。
 * 下载执行器分两路：ytdlpBridge（子进程 JSON-lines）与 direct（HTTP Range 断点续传）。
 */
import { BrowserWindow, Notification } from 'electron';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as http from 'http';
import {
  getDownloadTask,
  getParseCache,
  getParseTask,
  insertDownloadTask,
  insertParseTask,
  listDownloadTasks,
  setParseCache,
  updateDownloadTask,
  updateParseTask,
  clearFinishedTasks,
  deleteDownloadTask
} from './db';
import { getSettings } from './settings';
import { registerAssetFromDownload } from './assets';
import { workerManager, type WorkerEvent } from './worker';
import { dedupePath, insertSubfolder, renderRelativePath } from './naming';
import { parseWithFallback, detectPlatform } from '../engines/registry';
import { douyinParse, DouyinServiceError } from '../engines/douyinApi/client';
import { bridgeParse, BridgeDownload, BridgeError, buildChildEnv } from '../engines/ytdlp/bridge';
import { requestValidated, httpErrCode, httpErrMsg, HttpRequestError } from '../net/http';
import { validatePublicHttpUrl } from '../net/ssrf';
import { pickCookiesForHost, writeTempCookieFile } from './cookies';
import { resolveProxyForPlatform } from './proxy';
import { M3u8Downloader } from '../engines/m3u8/downloader';
import { Aria2Rpc } from '../engines/aria2';
import { createHttpsProxyConnectionFactory } from '../net/proxyTunnel';
import type {
  DownloadTaskRow,
  ParseResult,
  ParseTaskRow,
  Variant
} from '../../shared/types';
import { IPC } from '../../shared/types';

const PROGRESS_EMIT_INTERVAL = 400;
const DIRECT_MAX_RETRIES = 3;

// ---------------------------------------------------------------------------
// 广播
// ---------------------------------------------------------------------------

const windows = new Set<BrowserWindow>();

export function attachWindow(win: BrowserWindow): void {
  windows.add(win);
  win.on('closed', () => windows.delete(win));
}

function broadcast(channel: string, payload: unknown): void {
  for (const w of windows) {
    if (!w.isDestroyed()) w.webContents.send(channel, payload);
  }
}

function emitTask(row: DownloadTaskRow): void {
  broadcast(IPC.taskUpdate, row);
  for (const listener of taskChangeListeners) {
    try {
      listener(row);
    } catch {
      // listener 异常不影响下载主流程
    }
  }
}

type TaskChangeListener = (row: DownloadTaskRow) => void;
const taskChangeListeners = new Set<TaskChangeListener>();

/** 主进程内部订阅任务状态变化（系统托盘状态刷新等）；返回取消订阅函数 */
export function onTaskChange(listener: TaskChangeListener): () => void {
  taskChangeListeners.add(listener);
  return () => {
    taskChangeListeners.delete(listener);
  };
}

function emitParse(row: ParseTaskRow): void {
  broadcast(IPC.parseUpdate, row);
}

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

function ensureDir(p: string): void {
  fs.mkdirSync(p, { recursive: true });
}

function fileTypeOf(v: Variant): string {
  const q = v.quality.toLowerCase();
  if (q === 'audio') return 'audio';
  if (q === 'cover' || v.ext.match(/^(jpg|jpeg|png|webp|gif)$/i)) return 'image';
  if (v.ext.match(/^(srt|vtt|ass|ssa)$/i)) return 'subtitle';
  if (v.ext.match(/^(md|markdown|txt)$/i) || q.startsWith('article')) return 'text';
  return 'video';
}

function settingsSnapshot() {
  const s = getSettings();
  return {
    downloadDir: s.downloadDir,
    tempDir: s.tempDir,
    maxDownloadQueue: s.maxDownloadQueue,
    chunkConcurrency: s.chunkConcurrency,
    namingTemplate: s.namingTemplate,
    proxyMode: s.proxyMode,
    proxyUrl: s.proxyUrl,
    settings: s,
    parseServiceUrl: s.parseServiceUrl,
    parseServiceToken: s.parseServiceToken
  };
}

/** 按平台解析分流代理 */
function proxyFor(platform: string): { ytdlpProxy?: string; clientProxy?: string } {
  return resolveProxyForPlatform(getSettings(), platform);
}

/** magnet: URI 的显示名（dn 参数或 info hash） */
function magnetTitle(url: string): string {
  try {
    const u = new URL(url.replace(/^magnet:/i, 'magnet://x/?'));
    const dn = u.searchParams.get('dn');
    if (dn) return dn;
  } catch {
    // fallthrough
  }
  const m = url.match(/btih:([0-9a-zA-Z]+)/i);
  return m ? `magnet-${m[1].slice(0, 16)}` : 'magnet_download';
}

/** 从 parse_task 的 result_json 找回完整解析结果 */
function getParseResult(parseTaskId: string | null): ParseResult | null {
  if (!parseTaskId) return null;
  const pt = getParseTask(parseTaskId);
  if (!pt?.resultJson) return null;
  try {
    return JSON.parse(pt.resultJson) as ParseResult;
  } catch {
    return null;
  }
}

/** 变体quality/URL 匹配：从 parse_task 的 result_json 里找回变体元数据 */
function findVariant(parseTaskId: string | null, quality: string, url: string): Variant | null {
  const result = getParseResult(parseTaskId);
  if (!result) return null;
  const hit =
    result.variants.find((v) => v.url === url) ??
    result.variants.find((v) => v.quality === quality);
  return hit ?? null;
}

function computeSavePath(result: ParseResult, variant: Variant, batchIndex?: number): string {
  const s = settingsSnapshot();
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  // 图集：每张图带稳定序号后缀（-图1 / -图2 …），避免多张图片共用同一路径互相覆盖
  const imageSeq = /^image(\d+)$/i.exec(variant.quality);
  const vars = {
    platform: result.platform,
    user_name: result.uploader ?? 'unknown',
    content: result.title,
    aweme_id: result.videoId ?? '',
    link_id: result.videoId ?? '',
    date_published: result.uploadDate ?? '',
    current_time: stamp,
    index: batchIndex !== undefined ? String(batchIndex) : '',
    quality: variant.quality,
    extension: variant.ext
  };
  const rel = renderRelativePath(s.namingTemplate, vars);
  let abs: string;
  if (variant.subfolder) {
    // 同作品多资产归档：在平台目录下新建「作品名」子文件夹，全部图片/原声放进去，
    // 避免一次性下载几十张图后与其他图文作品混在同一目录；自定义模板没有平台段时补上平台目录
    abs = path.join(s.downloadDir, insertSubfolder(rel, result.platform, variant.subfolder));
  } else {
    abs = path.join(s.downloadDir, rel);
  }
  if (imageSeq) {
    // 序号加在截断之后，长标题也不会把“-图N”截掉
    const ext = path.extname(abs);
    abs = `${abs.slice(0, abs.length - ext.length)}-图${Number(imageSeq[1])}${ext}`;
  }
  ensureDir(path.dirname(abs));
  // 除了磁盘已有文件，还要避开下载队列里占用但尚未落盘的路径（批量入队时尤其重要）
  const reserved = new Set(
    listDownloadTasks()
      .filter((t) => t.status !== 'failed' && t.status !== 'canceled')
      .map((t) => t.savePath.toLowerCase())
  );
  return dedupePath(abs, (p) => reserved.has(p.toLowerCase()));
}

function notifyDone(row: DownloadTaskRow): void {
  if (!Notification.isSupported()) return;
  const n = new Notification({
    title: '下载完成',
    body: path.basename(row.savePath),
    silent: false
  });
  n.on('click', () => {
    for (const w of windows) {
      if (!w.isDestroyed()) {
        w.show();
        break;
      }
    }
  });
  n.show();
}

// ---------------------------------------------------------------------------
// 直链执行器（Range 断点续传 + 重定向逐跳复检 + 重试）
// ---------------------------------------------------------------------------

class DirectRunner {
  private res: http.IncomingMessage | null = null;
  private paused = false;
  private canceled = false;
  private finished = false;

  constructor(
    private readonly task: DownloadTaskRow,
    private readonly variant: Variant | null,
    private readonly onUpdate: (patch: Partial<DownloadTaskRow>) => void,
    private readonly onDone: (finalPath: string) => void,
    private readonly onError: (code: string, message: string) => void,
    private readonly connectionFactory?: (target: URL) => Promise<import('net').Socket>
  ) {}

  async run(): Promise<void> {
    const partPath = this.task.savePath + '.part';
    let attempt = 0;
    while (attempt < DIRECT_MAX_RETRIES && !this.canceled && !this.finished) {
      try {
        await this.downloadOnce(partPath);
        if (!this.paused && !this.canceled) {
          this.finished = true;
          const finalPath = this.task.savePath;
          fs.renameSync(partPath, finalPath);
          this.onDone(finalPath);
        }
        return;
      } catch (e) {
        if (this.paused || this.canceled) return;
        attempt += 1;
        if (attempt >= DIRECT_MAX_RETRIES) {
          this.onError(httpErrCode(e), httpErrMsg(e));
          return;
        }
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
  }

  private async downloadOnce(partPath: string): Promise<void> {
    let start = 0;
    if (fs.existsSync(partPath)) {
      start = fs.statSync(partPath).size;
    }
    const totalKnown = this.task.totalBytes;
    if (totalKnown > 0 && start >= totalKnown) {
      // 已完整：直接收尾
      this.finished = true;
      fs.renameSync(partPath, this.task.savePath);
      this.onDone(this.task.savePath);
      return;
    }
    const headers: Record<string, string> = {
      'User-Agent': DEFAULT_UA_CACHE,
      ...(this.variant?.headers ?? {})
    };
    if (start > 0) headers.Range = `bytes=${start}-`;
    const res = await requestValidated(this.task.variantUrl, {
      headers,
      timeoutMs: 30000,
      connectionFactory: this.connectionFactory
    });
    this.res = res.res;
    const status = res.status;
    if (status === 200 && start > 0) {
      // 服务端忽略 Range：重下
      start = 0;
      fs.rmSync(partPath, { force: true });
    }
    if (status !== 200 && status !== 206) {
      res.res.destroy();
      throw new HttpRequestError('bad_status', `HTTP ${status}`);
    }
    const lenHeader = res.headers['content-length'];
    const contentLen = lenHeader ? Number(lenHeader) : 0;
    const total = status === 206 ? start + contentLen : contentLen || totalKnown || 0;

    let downloaded = start;
    let lastEmit = 0;
    let lastBytes = downloaded;
    let lastTime = Date.now();
    let speed = 0;

    const out = fs.createWriteStream(partPath, { flags: start > 0 ? 'append' : 'w' });
    await new Promise<void>((resolve, reject) => {
      res.res.on('data', (chunk: Buffer) => {
        downloaded += chunk.length;
        const now = Date.now();
        if (now - lastEmit >= PROGRESS_EMIT_INTERVAL) {
          const dt = (now - lastTime) / 1000;
          if (dt > 0.2) {
            speed = (downloaded - lastBytes) / dt;
            lastBytes = downloaded;
            lastTime = now;
          }
          lastEmit = now;
          const eta = speed > 0 && total > 0 ? Math.round((total - downloaded) / speed) : 0;
          this.onUpdate({
            status: 'downloading',
            progress: total > 0 ? Math.min(99.9, (downloaded / total) * 100) : 0,
            downloadedBytes: downloaded,
            totalBytes: total,
            speed: Math.round(speed),
            eta
          });
        }
      });
      res.res.on('error', reject);
      out.on('error', reject);
      res.res.on('end', () => {
        out.end(() => resolve());
      });
      res.res.pipe(out);
    });
    this.res = null;
    if (this.paused || this.canceled) return;
    if (total > 0 && downloaded < total) {
      throw new HttpRequestError('incomplete', `下载不完整 ${downloaded}/${total}`);
    }
  }

  pause(): void {
    this.paused = true;
    this.res?.destroy();
  }

  cancel(): void {
    this.canceled = true;
    this.res?.destroy();
    const partPath = this.task.savePath + '.part';
    try {
      fs.rmSync(partPath, { force: true });
    } catch {
      // 忽略清理失败
    }
  }
}

const DEFAULT_UA_CACHE =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// ---------------------------------------------------------------------------
// ytdlp 执行器
// ---------------------------------------------------------------------------

class YtdlpRunner {
  private runner: BridgeDownload | null = null;
  private paused = false;
  private canceled = false;
  private succeeded = false;

  constructor(
    private readonly task: DownloadTaskRow,
    private readonly variant: Variant | null,
    private readonly bridgeOpts: { cookiesFile?: string; proxy?: string },
    private readonly onUpdate: (patch: Partial<DownloadTaskRow>) => void,
    private readonly onDone: (finalPath: string) => void,
    private readonly onError: (code: string, message: string) => void
  ) {}

  run(): void {
    const s = settingsSnapshot();
    const outputBase = this.task.savePath.replace(/\.[^./\\]+$/, ''); // 去扩展名，python 端补 .%(ext)s
    const formatSelector =
      this.variant?.formatSelector ??
      (this.task.variantQuality.toLowerCase() === 'audio' ? 'bestaudio/best' : 'bv*+ba/b');
    // ytdlp 引擎必须用"页面 URL"重新解析下载（变体直链会过期/被格式匹配拒绝）
    const result = getParseResult(this.task.parseTaskId);
    const pageUrl = result?.canonicalUrl ?? this.task.variantUrl;
    const runner = new BridgeDownload();
    this.runner = runner;
    runner.events.on('event', (ev: { event: string } & Record<string, unknown>) => {
      if (this.paused || this.canceled) return;
      if (ev.event === 'progress') {
        this.onUpdate({
          status: 'downloading',
          progress: Math.min(99.9, Number(ev.percent ?? 0)),
          speed: Math.round(Number(ev.speed ?? 0)),
          eta: Math.round(Number(ev.eta ?? 0)),
          downloadedBytes: Number(ev.downloadedBytes ?? 0),
          totalBytes: Number(ev.totalBytes ?? 0)
        });
      } else if (ev.event === 'done') {
        this.succeeded = true;
        const finalPath = String(ev.filepath ?? this.task.savePath);
        this.onDone(finalPath);
      } else if (ev.event === 'error') {
        this.onError(String(ev.code ?? 'download_failed'), String(ev.message ?? 'unknown'));
      }
    });
    runner.events.on('exit', () => {
      // done/error 已结算（或暂停/取消）时不把 close 误报为失败
      if (!this.succeeded && !this.paused && !this.canceled) {
        const err = runner.getError();
        if (err) {
          this.onError(err instanceof BridgeError ? err.code : 'bridge_exit', err.message);
        } else {
          this.onError('bridge_exit', 'yt-dlp 进程退出但未产生结果');
        }
      }
    });
    ensureDir(s.downloadDir);
    runner.start(pageUrl, {
      formatSelector,
      outputBase,
      proxy: this.bridgeOpts.proxy
    });
  }

  pause(): void {
    this.paused = true;
    this.runner?.pause();
  }

  cancel(): void {
    this.canceled = true;
    this.runner?.pause();
    const part = this.task.savePath + '.part';
    try {
      fs.rmSync(part, { force: true });
    } catch {
      // 忽略
    }
    // ytdlp 合并中间产物
    try {
      const dir = path.dirname(this.task.savePath);
      const stem = path.basename(this.task.savePath).replace(/\.[^.]+$/, '');
      for (const f of fs.readdirSync(dir)) {
        if (f.startsWith(stem + '.') && (f.endsWith('.part') || /-part\d+\.f\d+/.test(f) || f.endsWith('.ytdlp_temp'))) {
          fs.rmSync(path.join(dir, f), { force: true });
        }
      }
    } catch {
      // 忽略
    }
  }
}

// ---------------------------------------------------------------------------
// m3u8 执行器（分片并发 + ffmpeg 合并；暂停=停发新分片，续传跳过已完成分片）
// ---------------------------------------------------------------------------

class M3u8Runner {
  private downloader: M3u8Downloader | null = null;
  private paused = false;
  private canceled = false;
  private succeeded = false;
  private merging = false;

  constructor(
    private readonly task: DownloadTaskRow,
    private readonly variant: Variant | null,
    private readonly onUpdate: (patch: Partial<DownloadTaskRow>) => void,
    private readonly onDone: (finalPath: string) => void,
    private readonly onError: (code: string, message: string) => void
  ) {}

  async run(): Promise<void> {
    const s = settingsSnapshot();
    const tmpDir = path.join(s.tempDir, 'm3u8', this.task.id);
    ensureDir(tmpDir);
    const headers = { 'User-Agent': DEFAULT_UA_CACHE, ...(this.variant?.headers ?? {}) };
    for (;;) {
      if (this.canceled) return;
      const downloader = new M3u8Downloader(
        this.task.variantUrl,
        {
          headers,
          chunkConcurrency: s.chunkConcurrency,
          onProgress: (p: M3u8ProgressLike) => {
            if (this.paused || this.canceled) return;
            this.onUpdate({
              status: 'downloading',
              progress: p.percent,
              downloadedBytes: 0,
              totalBytes: 0,
              speed: p.speed,
              eta: p.eta
            });
          },
          shouldStop: () => this.paused || this.canceled
        },
        tmpDir
      );
      this.downloader = downloader;
      try {
        await downloader.downloadAll();
        if (this.paused) return; // 等待 resume 重新 run()
        if (this.canceled) return;
        this.merging = true;
        this.onUpdate({ status: 'downloading', progress: 99.5, eta: 0, speed: 0 });
        const outputBase = this.task.savePath.replace(/\.[^./\\]+$/, '');
        const finalPath = await downloader.merge(outputBase);
        this.succeeded = true;
        this.onDone(finalPath);
        return;
      } catch (e) {
        if (this.paused || this.canceled) return;
        this.onError(httpErrCode(e), httpErrMsg(e));
        return;
      } finally {
        this.downloader = null;
      }
    }
  }

  pause(): void {
    this.paused = true;
    this.downloader?.requestStop();
  }

  cancel(): void {
    this.canceled = true;
    this.downloader?.requestStop();
    try {
      fs.rmSync(path.join(settingsSnapshot().tempDir, 'm3u8', this.task.id), {
        recursive: true,
        force: true
      });
    } catch {
      // ignore
    }
  }
}

interface M3u8ProgressLike {
  percent: number;
  downloadedSegments: number;
  totalSegments: number;
  speed: number;
  eta: number;
}

// ---------------------------------------------------------------------------
// aria2 执行器（每任务一个 aria2c 进程；BT/磁力/大文件）
// ---------------------------------------------------------------------------

class Aria2Runner {
  private rpc: Aria2Rpc | null = null;
  private gid: string | null = null;
  private paused = false;
  private canceled = false;
  private succeeded = false;
  private stopPoll = false;

  constructor(
    private readonly task: DownloadTaskRow,
    private readonly onUpdate: (patch: Partial<DownloadTaskRow>) => void,
    private readonly onDone: (finalPath: string) => void,
    private readonly onError: (code: string, message: string) => void
  ) {}

  async run(): Promise<void> {
    const s = settingsSnapshot();
    const platform = getParseResult(this.task.parseTaskId)?.platform ?? 'magnet';
    const proxy = proxyFor(platform).clientProxy;
    try {
      const rpc = await Aria2Rpc.launch({ dir: path.dirname(this.task.savePath), proxy, userAgent: DEFAULT_UA_CACHE });
      this.rpc = rpc;
      const gid = await rpc.addUri(this.task.variantUrl, {
        dir: path.dirname(this.task.savePath),
        out: path.basename(this.task.savePath),
        'continue': 'true'
      });
      this.gid = gid;
      const startAt = Date.now();
      for (;;) {
        if (this.canceled || this.stopPoll) break;
        const st = await rpc.tellStatus(gid);
        if (!st) {
          if (!this.paused && !this.canceled) {
            this.onError('aria2_lost', 'aria2 任务状态丢失');
          }
          return;
        }
        if (st.status === 'complete') {
          this.succeeded = true;
          const file = st.files[0]?.path ?? this.task.savePath;
          this.onDone(file);
          break;
        }
        if (st.status === 'error') {
          this.onError('aria2_error', 'aria2 下载失败（详见任务状态）');
          break;
        }
        if (st.status === 'removed') break;
        if (st.status === 'paused') {
          // 被外部暂停：等待 unpause
          await sleepAria(600);
          continue;
        }
        this.onUpdate({
          status: 'downloading',
          progress: st.totalLength > 0 ? Math.min(99.9, (st.completedLength / st.totalLength) * 100) : 0,
          downloadedBytes: st.completedLength,
          totalBytes: st.totalLength,
          speed: st.downloadSpeed,
          eta: st.downloadSpeed > 0 && st.totalLength > 0 ? Math.round((st.totalLength - st.completedLength) / st.downloadSpeed) : 0
        });
        await sleepAria(700);
      }
    } catch (e) {
      if (!this.paused && !this.canceled && !this.succeeded) {
        this.onError(httpErrCode(e), httpErrMsg(e));
      }
    } finally {
      this.stopPoll = true;
      await this.rpc?.shutdown().catch(() => undefined);
      this.rpc = null;
    }
  }

  pause(): void {
    this.paused = true;
    this.stopPoll = true;
    void this.rpc?.forcePause(this.gid ?? '');
  }

  resumeHint(): void {
    this.paused = false;
    this.stopPoll = false;
    void this.rpc?.unpause(this.gid ?? '');
  }

  cancel(): void {
    this.canceled = true;
    this.stopPoll = true;
    void this.rpc?.remove(this.gid ?? '');
  }
}

function sleepAria(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------------------------------------------------------------------------
// Rust Worker 执行器（直链下载：续传 / SHA-256 / 后处理 / journal 崩溃恢复）
// ---------------------------------------------------------------------------
class WorkerRunner {
  private paused = false;
  private canceled = false;
  private off: (() => void) | null = null;

  constructor(
    private readonly task: DownloadTaskRow,
    private readonly variant: Variant | null,
    private readonly onUpdate: (patch: Partial<DownloadTaskRow>) => void,
    private readonly onDone: (finalPath: string) => void,
    private readonly onError: (code: string, message: string) => void,
    private readonly proxy?: string
  ) {}

  private cleanup(): void {
    if (this.off) {
      this.off();
      this.off = null;
    }
  }

  run(): void {
    this.off = workerManager.onEvent((ev: WorkerEvent) => {
      if (ev.id !== this.task.id) return;
      if (ev.event === 'progress') {
        if (this.paused || this.canceled) return;
        const downloaded = Number(ev.downloaded ?? 0);
        const total = Number(ev.total ?? this.task.totalBytes ?? 0);
        this.onUpdate({
          status: 'downloading',
          progress: total > 0 ? Math.min(99.9, (downloaded / total) * 100) : 0,
          downloadedBytes: downloaded,
          totalBytes: total,
          speed: Number(ev.speed ?? 0),
          eta: Number(ev.eta ?? 0)
        });
      } else if (ev.event === 'done') {
        if (this.paused || this.canceled) return;
        this.cleanup();
        this.onDone(ev.path || this.task.savePath);
      } else if (ev.event === 'error') {
        if (this.paused || this.canceled) return;
        this.cleanup();
        this.onError(ev.code || 'worker_error', ev.message || 'Worker 下载失败');
      } else if (ev.event === 'canceled' || ev.event === 'paused') {
        // 暂停后任务由 TaskManager 释放并发槽位；恢复时会新建 Runner 重新监听，旧监听及时解绑
        this.cleanup();
      }
    });
    const headers: Record<string, string> = {
      'User-Agent': DEFAULT_UA_CACHE,
      ...(this.variant?.headers ?? {})
    };
    const ok = workerManager.submit({
      id: this.task.id,
      url: this.task.variantUrl,
      dest: this.task.savePath,
      headers,
      totalBytes: this.task.totalBytes > 0 ? this.task.totalBytes : undefined,
      proxy: this.proxy
    });
    if (!ok) {
      this.cleanup();
      this.onError('worker_unavailable', 'Rust Worker 启动失败');
    }
  }

  pause(): void {
    this.paused = true;
    workerManager.pause(this.task.id);
  }

  cancel(): void {
    this.canceled = true;
    workerManager.cancel(this.task.id);
    this.cleanup();
  }
}

// ---------------------------------------------------------------------------
// TaskManager
// ---------------------------------------------------------------------------

type Runner = DirectRunner | YtdlpRunner | M3u8Runner | Aria2Runner | WorkerRunner;

class TaskManagerImpl {
  private queue: string[] = [];
  private active = new Map<string, Runner>();
  private lastEmitAt = new Map<string, number>();
  private finishing = new Set<string>();

  async parse(rawUrl: string): Promise<{ task: ParseTaskRow; result?: ParseResult; error?: string }> {
    const s = settingsSnapshot();
    const urlHash = crypto.createHash('sha256').update(rawUrl.trim()).digest('hex');
    const cached = getParseCache(urlHash);
    if (cached) {
      const result = JSON.parse(cached) as ParseResult;
      const task = insertParseTask({
        id: newId(),
        batchId: null,
        sourceUrl: rawUrl,
        platform: result.platform,
        status: 'done',
        resultJson: cached,
        error: null
      });
      emitParse(task);
      return { task, result };
    }
    const task = insertParseTask({
      id: newId(),
      batchId: null,
      sourceUrl: rawUrl,
      platform: null,
      status: 'parsing',
      resultJson: null,
      error: null
    });
    emitParse(task);
    // BT/磁力：交给 aria2 引擎（BT URI 非 http 请求，SSRF 校验器不适用，见 DECISIONS#9）
    if (rawUrl.trim().toLowerCase().startsWith('magnet:')) {
      const result: ParseResult = {
        platform: 'magnet',
        canonicalUrl: rawUrl.trim(),
        title: magnetTitle(rawUrl),
        variants: [
          {
            quality: 'source',
            url: rawUrl.trim(),
            ext: 'mp4',
            engine: 'aria2'
          }
        ]
      };
      const json = JSON.stringify(result);
      setParseCache(urlHash, json, 10 * 60 * 1000);
      updateParseTask(task.id, { status: 'done', platform: 'magnet', resultJson: json });
      emitParse(getParseTask(task.id)!);
      return { task, result };
    }
    // 输入 URL 校验（SSRF）
    const check = await validatePublicHttpUrl(rawUrl);
    if (!check.ok) {
      const err = `URL 校验未通过(${check.reason})`;
      updateParseTask(task.id, { status: 'failed', error: err });
      emitParse(getParseTask(task.id)!);
      return { task, error: err };
    }
    try {
      const platform = detectPlatform(rawUrl);
      const proxy = proxyFor(platform).ytdlpProxy;
      const outcome = await parseWithFallback(
        rawUrl,
        {},
        { proxy },
        (shareUrl) => douyinParse(shareUrl, { baseUrl: s.parseServiceUrl, token: s.parseServiceToken })
      );
      const json = JSON.stringify(outcome.result);
      setParseCache(urlHash, json, 10 * 60 * 1000);
      updateParseTask(task.id, {
        status: 'done',
        platform: outcome.result.platform,
        resultJson: json
      });
      emitParse(getParseTask(task.id)!);
      return { task, result: outcome.result };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      updateParseTask(task.id, { status: 'failed', error: msg.slice(0, 800) });
      emitParse(getParseTask(task.id)!);
      return { task, error: msg };
    }
  }

  enqueueDownload(parseTaskId: string, variantIndex: number): DownloadTaskRow | { error: string } {
    const pt = getParseTask(parseTaskId);
    if (!pt?.resultJson) return { error: '解析任务不存在或无结果' };
    let result: ParseResult;
    try {
      result = JSON.parse(pt.resultJson) as ParseResult;
    } catch {
      return { error: '解析结果损坏' };
    }
    const variant = result.variants[variantIndex];
    if (!variant) return { error: `画质序号越界: ${variantIndex}` };
    const savePath = computeSavePath(result, variant);
    const row = insertDownloadTask({
      id: newId(),
      masterId: null,
      parseTaskId,
      engine: variant.engine,
      variantQuality: variant.quality,
      variantUrl: variant.url,
      title: result.title,
      savePath,
      fileType: fileTypeOf(variant),
      status: 'pending',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: variant.sizeBytes ?? 0,
      speed: 0,
      eta: 0,
      error: null,
      coverUrl: result.coverUrl ?? null,
      sourceUrl: result.canonicalUrl || pt.sourceUrl
    });
    emitTask(row);
    this.queue.push(row.id);
    this.pump();
    return row;
  }

  /** 任意直链：探测 → 建解析任务 → 入队下载（direct 引擎，Range 断点续传）；magnet 走 aria2 */
  async enqueueDirectDownload(rawUrl: string): Promise<DownloadTaskRow | { error: string }> {
    if (rawUrl.trim().toLowerCase().startsWith('magnet:')) {
      const parsed = await this.parse(rawUrl.trim());
      if (parsed.error || !parsed.result) return { error: parsed.error ?? 'magnet 解析失败' };
      return this.enqueueDownload(parsed.task.id, 0);
    }
    const check = await validatePublicHttpUrl(rawUrl);
    if (!check.ok) return { error: `URL 校验未通过(${check.reason})` };
    const { directEngine } = require('../engines/direct') as typeof import('../engines/direct');
    let result: ParseResult;
    try {
      result = await directEngine.parse(rawUrl, {});
    } catch (e) {
      return { error: `直链探测失败: ${httpErrMsg(e)}` };
    }
    const task = insertParseTask({
      id: newId(),
      batchId: null,
      sourceUrl: rawUrl,
      platform: 'direct',
      status: 'done',
      resultJson: JSON.stringify(result),
      error: null
    });
    emitParse(task);
    return this.enqueueDownload(task.id, 0);
  }

  /** 主子任务：一次解析的多个变体/多条目共用 master_id */
  enqueueDownloadBatch(parseTaskId: string, variantIndexes: number[], masterId?: string): DownloadTaskRow[] | { error: string } {
    const mid = masterId ?? newId();
    const rows: DownloadTaskRow[] = [];
    for (const idx of variantIndexes) {
      const r = this.enqueueDownload(parseTaskId, idx);
      if (!('id' in r)) continue;
      const withMaster = updateDownloadTask(r.id, { masterId: mid });
      if (withMaster) rows.push(withMaster);
    }
    if (rows.length === 0) return { error: '没有任何可创建的下载任务' };
    return rows;
  }

  /** 封面图资产入队（direct 引擎下载，走下载队列统一生命周期） */
  enqueueCoverAsset(parseTaskId: string): DownloadTaskRow | { error: string } {
    const result = getParseResult(parseTaskId);
    if (!result) return { error: '解析任务不存在或无结果' };
    if (!result.coverUrl) return { error: '该内容没有可用封面' };
    const variant: Variant = {
      quality: 'cover',
      url: result.coverUrl,
      ext: (result.coverUrl.split('?')[0].match(/\.(\w{3,4})$/)?.[1] ?? 'jpg').toLowerCase(),
      engine: 'direct'
    };
    const savePath = computeSavePath(result, variant);
    const row = insertDownloadTask({
      id: newId(),
      masterId: null,
      parseTaskId,
      engine: 'direct',
      variantQuality: 'cover',
      variantUrl: variant.url,
      title: result.title + '（封面）',
      savePath,
      fileType: 'image',
      status: 'pending',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      speed: 0,
      eta: 0,
      error: null,
      coverUrl: result.coverUrl ?? null,
      sourceUrl: result.canonicalUrl
    });
    emitTask(row);
    this.queue.push(row.id);
    this.pump();
    return row;
  }

  /** 重新下载：已完成任务按原解析结果找回变体重建入队（B6 快捷动作） */
  redo(id: string): DownloadTaskRow | { error: string } {
    const row = getDownloadTask(id);
    if (!row) return { error: '任务不存在' };
    const result = getParseResult(row.parseTaskId);
    if (!result) return { error: '解析记录已清理，请重新解析后下载' };
    const idx = result.variants.findIndex(
      (v) => v.url === row.variantUrl || v.quality === row.variantQuality
    );
    if (idx < 0) return { error: '原画质已不在解析结果中，请重新解析' };
    return this.enqueueDownload(row.parseTaskId!, idx);
  }

  private pump(): void {
    const s = settingsSnapshot();
    while (this.active.size < s.maxDownloadQueue && this.queue.length > 0) {
      const id = this.queue.shift()!;
      const row = getDownloadTask(id);
      if (!row || row.status !== 'pending') continue;
      this.startRunner(row);
    }
  }

  private startRunner(row: DownloadTaskRow): void {
    const variant = findVariant(row.parseTaskId, row.variantQuality, row.variantUrl);
    const result = getParseResult(row.parseTaskId);
    const platform = result?.platform ?? 'generic';
    const s = settingsSnapshot();
    let runner: Runner;
    const onUpdate = (patch: Partial<DownloadTaskRow>): void => {
      this.throttledUpdate(row.id, patch);
    };
    const onDone = (finalPath: string): void => {
      this.active.delete(row.id);
      const updated = updateDownloadTask(row.id, {
        status: 'done',
        progress: 100,
        eta: 0,
        speed: 0,
        savePath: finalPath,
        error: null
      });
      if (updated) emitTask(updated);
      try {
        registerAssetFromDownload(updated ?? row);
      } catch {
        // 素材入库失败不影响下载收尾
      }
      notifyDone(updated ?? row);
      this.pump();
    };
    const onError = (code: string, message: string): void => {
      this.active.delete(row.id);
      const updated = updateDownloadTask(row.id, {
        status: 'failed',
        error: `[${code}] ${message}`.slice(0, 800)
      });
      if (updated) emitTask(updated);
      this.pump();
    };
    // 自带正文的文本变体（抖音长文章 Markdown / TXT）：直接写盘，不走网络下载
    if (variant && typeof variant.textContent === 'string') {
      try {
        ensureDir(path.dirname(row.savePath));
        fs.writeFileSync(row.savePath, variant.textContent, 'utf-8');
        const bytes = Buffer.byteLength(variant.textContent, 'utf-8');
        onUpdate({ status: 'downloading', progress: 99, downloadedBytes: bytes, totalBytes: bytes, speed: 0, eta: 0 });
        onDone(row.savePath);
      } catch (e) {
        onError('write_failed', `写入文件失败：${e instanceof Error ? e.message : String(e)}`);
      }
      return;
    }
    if (row.engine === 'ytdlp') {
      // Cookie：按页面 host 挑选 + 临时 cookiefile（yt-dlp 会回写，不能复用同一路径）
      let cookiesFile: string | undefined;
      try {
        const host = new URL(result?.canonicalUrl ?? row.variantUrl).hostname;
        cookiesFile = writeTempCookieFile(pickCookiesForHost(s.settings.cookies, host));
      } catch {
        cookiesFile = undefined;
      }
      const proxy = proxyFor(platform).ytdlpProxy;
      runner = new YtdlpRunner(row, variant, { cookiesFile, proxy }, onUpdate, onDone, onError);
      this.active.set(row.id, runner);
      (runner as YtdlpRunner).run();
      return;
    }
    if (row.engine === 'm3u8') {
      runner = new M3u8Runner(row, variant, onUpdate, onDone, onError);
      this.active.set(row.id, runner);
      void (runner as M3u8Runner).run();
      return;
    }
    if (row.engine === 'aria2') {
      runner = new Aria2Runner(row, onUpdate, onDone, onError);
      this.active.set(row.id, runner);
      void (runner as Aria2Runner).run();
      return;
    }
    // douyinApi/direct：变体直链优先走 Rust Worker（断点续传 / journal 恢复 / FFmpeg 后处理）；不可用时回退 Node DirectRunner
    const proxy = proxyFor(platform).clientProxy;
    if (workerManager.isAvailable()) {
      runner = new WorkerRunner(
        row,
        variant ?? { quality: row.variantQuality, url: row.variantUrl, ext: 'mp4', engine: 'direct' },
        onUpdate,
        onDone,
        onError,
        proxy
      );
      this.active.set(row.id, runner);
      void (runner as WorkerRunner).run();
      return;
    }
    const connectionFactory = proxy ? createHttpsProxyConnectionFactory(proxy) : undefined;
    runner = new DirectRunner(
      row,
      variant ?? { quality: row.variantQuality, url: row.variantUrl, ext: 'mp4', engine: 'direct' },
      onUpdate,
      onDone,
      onError,
      connectionFactory
    );
    this.active.set(row.id, runner);
    void (runner as DirectRunner).run();
  }

  private throttledUpdate(id: string, patch: Partial<DownloadTaskRow>): void {
    const now = Date.now();
    const last = this.lastEmitAt.get(id) ?? 0;
    const nowRow = updateDownloadTask(id, patch);
    if (now - last >= PROGRESS_EMIT_INTERVAL) {
      this.lastEmitAt.set(id, now);
      if (nowRow) emitTask(nowRow);
    }
  }

  pause(id: string): void {
    const row = getDownloadTask(id);
    if (!row) return;
    if (row.status === 'pending') {
      this.queue = this.queue.filter((q) => q !== id);
      const updated = updateDownloadTask(id, { status: 'paused' });
      if (updated) emitTask(updated);
      return;
    }
    if (row.status === 'downloading') {
      const runner = this.active.get(id);
      if (runner) runner.pause();
      // 释放并发槽位并让排队中的任务继续，否则暂停一个任务后队列会假装“卡住”
      this.active.delete(id);
      const updated = updateDownloadTask(id, { status: 'paused' });
      if (updated) emitTask(updated);
      this.pump();
    }
  }

  resume(id: string): void {
    const row = getDownloadTask(id);
    if (!row) return;
    if (row.status === 'pending') {
      // 等待中的任务可能因异常中断掉出内存队列，补回队列并继续调度
      if (!this.active.has(id) && !this.queue.includes(id)) {
        this.queue.push(id);
        this.pump();
      }
      return;
    }
    if (row.status === 'paused' || row.status === 'failed' || row.status === 'canceled') {
      const updated = updateDownloadTask(id, {
        status: 'pending',
        error: null
      });
      if (updated) emitTask(updated);
      this.queue.push(id);
      this.pump();
    }
  }

  cancel(id: string): void {
    const row = getDownloadTask(id);
    if (!row) return;
    if (row.status === 'pending') {
      this.queue = this.queue.filter((q) => q !== id);
    }
    const runner = this.active.get(id);
    if (runner) {
      runner.cancel();
      this.active.delete(id);
    } else if (row.status === 'paused' && workerManager.isAvailable()) {
      // 暂停中的直链任务已从 active 释放，取消时仍需通知 Rust Worker 结束线程并清理 journal/.part
      workerManager.cancel(id);
    }
    const updated = updateDownloadTask(id, { status: 'canceled' });
    if (updated) emitTask(updated);
    this.pump();
  }

  remove(id: string): void {
    const row = getDownloadTask(id);
    if (!row) return;
    if (row.status === 'downloading') this.cancel(id);
    else if (row.status === 'paused' && workerManager.isAvailable()) workerManager.cancel(id);
    this.queue = this.queue.filter((q) => q !== id);
    deleteDownloadTask(id);
    broadcast(IPC.taskUpdate, { ...row, id, removed: true } as DownloadTaskRow & { removed: boolean });
  }

  clearFinished(): number {
    return clearFinishedTasks();
  }

  /** 应用启动：把上次中断的 downloading 复位为 pending，并把所有 pending 任务重新补回队列（断点续传） */
  recoverOnBoot(): void {
    const rows = listDownloadTasks().sort((a, b) => a.createdAt - b.createdAt);
    for (const row of rows) {
      if (row.status === 'downloading') {
        const updated = updateDownloadTask(row.id, { status: 'pending' });
        if (updated) emitTask(updated);
        if (!this.queue.includes(row.id)) this.queue.push(row.id);
      } else if (row.status === 'pending') {
        if (!this.queue.includes(row.id)) this.queue.push(row.id);
      }
    }
    this.pump();
  }

  /** 退出前停止所有活动任务 */
  shutdown(): void {
    for (const [id, runner] of this.active) {
      runner.pause();
      updateDownloadTask(id, { status: 'paused' });
    }
    this.active.clear();
  }
}

export function newId(): string {
  return crypto.randomUUID();
}

export const taskManager = new TaskManagerImpl();

// 引用避免未使用告警
void buildChildEnv;
void DouyinServiceError;
void bridgeParse;
