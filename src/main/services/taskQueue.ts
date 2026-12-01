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
import { dedupePath, renderRelativePath } from './naming';
import { parseWithFallback } from '../engines/registry';
import { douyinParse, DouyinServiceError } from '../engines/douyinApi/client';
import { bridgeParse, BridgeDownload, BridgeError, buildChildEnv } from '../engines/ytdlp/bridge';
import { requestValidated, httpErrCode, httpErrMsg, HttpRequestError } from '../net/http';
import { validatePublicHttpUrl } from '../net/ssrf';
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
  return 'video';
}

function settingsSnapshot() {
  const s = getSettings();
  return {
    downloadDir: s.downloadDir,
    maxDownloadQueue: s.maxDownloadQueue,
    namingTemplate: s.namingTemplate,
    proxy: s.proxyMode === 'manual' && s.proxyUrl ? s.proxyUrl : undefined,
    parseServiceUrl: s.parseServiceUrl,
    parseServiceToken: s.parseServiceToken
  };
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

function computeSavePath(result: ParseResult, variant: Variant): string {
  const s = settingsSnapshot();
  const vars = {
    platform: result.platform,
    user_name: result.uploader ?? 'unknown',
    content: result.title,
    aweme_id: result.videoId ?? '',
    quality: variant.quality,
    extension: variant.ext
  };
  const rel = renderRelativePath(s.namingTemplate, vars);
  const abs = path.join(s.downloadDir, rel);
  ensureDir(path.dirname(abs));
  return dedupePath(abs);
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
    private readonly variant: Variant,
    private readonly onUpdate: (patch: Partial<DownloadTaskRow>) => void,
    private readonly onDone: (finalPath: string) => void,
    private readonly onError: (code: string, message: string) => void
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
      ...(this.variant.headers ?? {})
    };
    if (start > 0) headers.Range = `bytes=${start}-`;
    const res = await requestValidated(this.task.variantUrl, { headers, timeoutMs: 30000 });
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
// TaskManager
// ---------------------------------------------------------------------------

type Runner = DirectRunner | YtdlpRunner;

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
    // 输入 URL 校验（SSRF）
    const check = await validatePublicHttpUrl(rawUrl);
    if (!check.ok) {
      const err = `URL 校验未通过(${check.reason})`;
      updateParseTask(task.id, { status: 'failed', error: err });
      emitParse(getParseTask(task.id)!);
      return { task, error: err };
    }
    try {
      const outcome = await parseWithFallback(
        rawUrl,
        {},
        { proxy: s.proxy },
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
    if (variant.engine === 'm3u8') return { error: 'm3u8 引擎将在后续版本提供' };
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
      error: null
    });
    emitTask(row);
    this.queue.push(row.id);
    this.pump();
    return row;
  }

  /** 任意直链：探测 → 建解析任务 → 入队下载（direct 引擎，Range 断点续传） */
  async enqueueDirectDownload(rawUrl: string): Promise<DownloadTaskRow | { error: string }> {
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
    const s = settingsSnapshot();
    const bridgeOpts = { proxy: s.proxy };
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
    if (row.engine === 'ytdlp') {
      runner = new YtdlpRunner(row, variant, bridgeOpts, onUpdate, onDone, onError);
      this.active.set(row.id, runner);
      (runner as YtdlpRunner).run();
    } else {
      // douyinApi/direct：变体直链走 DirectRunner
      runner = new DirectRunner(row, variant ?? { quality: row.variantQuality, url: row.variantUrl, ext: 'mp4', engine: 'direct' }, onUpdate, onDone, onError);
      this.active.set(row.id, runner);
      void (runner as DirectRunner).run();
    }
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
      const updated = updateDownloadTask(id, { status: 'paused' });
      if (updated) emitTask(updated);
    }
  }

  resume(id: string): void {
    const row = getDownloadTask(id);
    if (!row) return;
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
    }
    const updated = updateDownloadTask(id, { status: 'canceled' });
    if (updated) emitTask(updated);
    this.pump();
  }

  remove(id: string): void {
    const row = getDownloadTask(id);
    if (!row) return;
    if (row.status === 'downloading') this.cancel(id);
    this.queue = this.queue.filter((q) => q !== id);
    deleteDownloadTask(id);
    broadcast(IPC.taskUpdate, { ...row, id, removed: true } as DownloadTaskRow & { removed: boolean });
  }

  clearFinished(): number {
    return clearFinishedTasks();
  }

  /** 应用启动：把上次中断的 downloading 任务复位为 pending 重新入队（断点续传） */
  recoverOnBoot(): void {
    for (const row of listDownloadTasks()) {
      if (row.status === 'downloading') {
        const updated = updateDownloadTask(row.id, { status: 'pending' });
        if (updated) {
          this.queue.push(row.id);
        }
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
