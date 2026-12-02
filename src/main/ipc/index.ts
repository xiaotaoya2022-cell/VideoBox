/**
 * IPC 控制层：parser / download / settings（payload 一律 zod 校验）。
 */
import { dialog, ipcMain, shell } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import * as net from 'net';
import { z } from 'zod';
import { taskManager } from '../services/taskQueue';
import { getSettings, updateSettings } from '../services/settings';
import { listParseTasks } from '../services/db';
import { parseNetscape, aggregateByDomain, renderNetscape } from '../services/cookies';
import { bridgeToken, recentSniffed } from '../services/bridge';
import { submitMediaJob, listMediaJobs, cancelMediaJob, type MediaParams } from '../services/media';
import { renderRelativePath, sanitizeSegment } from '../services/naming';
import { validatePublicHttpUrl } from '../net/ssrf';
import { VENV_SCRIPTS_DIR } from '../engines/ytdlp/bridge';
import { aria2ToolDir, ffmpegToolDir } from '../util/proc';
import type { TranscribeResult } from '../services/transcribe';
import type { ChatMessage } from '../services/llm';
import { IPC } from '../../shared/types';
import type { DiagnosticsReport } from '../../shared/types';

function registerParserIpc(): void {
  const parseSchema = z.object({ url: z.string().min(4).max(4096) });
  ipcMain.handle(IPC.parserParse, async (_e, payload: unknown) => {
    const { url } = parseSchema.parse(payload);
    return taskManager.parse(url);
  });
  ipcMain.handle(IPC.parserHistory, () => listParseTasks(100));
}

function registerDownloadIpc(): void {
  const createSchema = z.object({
    parseTaskId: z.string().min(1),
    variantIndex: z.number().int().min(0),
    masterId: z.string().min(1).optional()
  });
  ipcMain.handle(IPC.downloadCreate, (_e, payload: unknown) => {
    const { parseTaskId, variantIndex, masterId } = createSchema.parse(payload);
    return taskManager.enqueueDownload(parseTaskId, variantIndex);
  });
  const createBatchSchema = z.object({
    parseTaskId: z.string().min(1),
    variantIndexes: z.array(z.number().int().min(0)).min(1).max(50),
    masterId: z.string().min(1).optional()
  });
  ipcMain.handle(IPC.downloadCreateBatch, (_e, payload: unknown) => {
    const { parseTaskId, variantIndexes, masterId } = createBatchSchema.parse(payload);
    return taskManager.enqueueDownloadBatch(parseTaskId, variantIndexes, masterId);
  });
  const idSchema = z.object({ id: z.string().min(1) });
  ipcMain.handle(IPC.downloadPause, (_e, payload: unknown) => {
    const { id } = idSchema.parse(payload);
    taskManager.pause(id);
    return true;
  });
  ipcMain.handle(IPC.downloadResume, (_e, payload: unknown) => {
    const { id } = idSchema.parse(payload);
    taskManager.resume(id);
    return true;
  });
  ipcMain.handle(IPC.downloadCancel, (_e, payload: unknown) => {
    const { id } = idSchema.parse(payload);
    taskManager.cancel(id);
    return true;
  });
  ipcMain.handle(IPC.downloadRemove, (_e, payload: unknown) => {
    const { id } = idSchema.parse(payload);
    taskManager.remove(id);
    return true;
  });
  ipcMain.handle(IPC.downloadClearFinished, () => taskManager.clearFinished());
  ipcMain.handle(IPC.downloadList, () => {
    // 从主进程服务层拿列表（避免渲染层直接依赖 db 模块）
    const { listDownloadTasks } = require('../services/db') as typeof import('../services/db');
    return listDownloadTasks();
  });
}

function registerSettingsIpc(): void {
  const settingsSchema = z.object({
    downloadDir: z.string().min(1).optional(),
    tempDir: z.string().min(1).optional(),
    maxDownloadQueue: z.number().int().min(1).max(10).optional(),
    chunkConcurrency: z.number().int().min(1).max(16).optional(),
    namingTemplate: z.string().min(1).max(500).optional(),
    proxyMode: z.enum(['system', 'manual']).optional(),
    proxyUrl: z.string().max(500).optional(),
    parseServiceUrl: z.string().max(500).optional(),
    parseServiceToken: z.string().max(500).optional(),
    uiLang: z.string().max(10).optional(),
    uiTheme: z.enum(['dark', 'light']).optional(),
    cookies: z.record(z.string(), z.string()).optional(),
    whisperModel: z.string().max(100).optional(),
    asrCloudBaseUrl: z.string().max(500).optional(),
    asrCloudApiKey: z.string().max(500).optional(),
    asrCloudModel: z.string().max(200).optional(),
    llmBaseUrl: z.string().max(500).optional(),
    llmApiKey: z.string().max(500).optional(),
    llmModel: z.string().max(200).optional()
  });
  ipcMain.handle(IPC.settingsGet, () => getSettings());
  ipcMain.handle(IPC.settingsSet, (_e, payload: unknown) => {
    const patch = settingsSchema.parse(payload);
    return updateSettings(patch);
  });
  ipcMain.handle(IPC.settingsChooseDir, async () => {
    const res = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });
  // Cookie 管理（M2-4）：Netscape 文件导入/导出
  ipcMain.handle(IPC.settingsImportCookies, async () => {
    const res = await dialog.showOpenDialog({
      title: '导入 Netscape cookies.txt',
      filters: [{ name: 'Cookies', extensions: ['txt'] }],
      properties: ['openFile']
    });
    if (res.canceled || res.filePaths.length === 0) return { imported: 0 };
    const text = fs.readFileSync(res.filePaths[0], 'utf-8');
    const lines = parseNetscape(text);
    const aggregated = aggregateByDomain(lines);
    const cur = getSettings();
    const merged = { ...cur.cookies, ...aggregated };
    const next = updateSettings({ cookies: merged });
    return { imported: Object.keys(aggregated).length, cookies: next.cookies };
  });
  ipcMain.handle(IPC.settingsExportCookies, async () => {
    const res = await dialog.showSaveDialog({
      title: '导出 Netscape cookies.txt',
      defaultPath: 'cookies.txt',
      filters: [{ name: 'Cookies', extensions: ['txt'] }]
    });
    if (res.canceled || !res.filePath) return { ok: false };
    const cur = getSettings();
    fs.writeFileSync(res.filePath, renderNetscape(cur.cookies), 'utf-8');
    return { ok: true, path: res.filePath };
  });
  ipcMain.handle(IPC.settingsClearCookies, () => {
    const next = updateSettings({ cookies: {} });
    return { cookies: next.cookies };
  });
}

function registerBridgeIpc(): void {
  ipcMain.handle(IPC.bridgeInfo, () => ({
    token: bridgeToken(),
    port: 8722,
    url: 'http://127.0.0.1:8722'
  }));
  ipcMain.handle(IPC.bridgeSniffedList, () => recentSniffed());
}

function registerMediaIpc(): void {
  const runSchema = z.object({
    op: z.enum([
      'convert',
      'trim',
      'concat',
      'crop',
      'watermark',
      'speed',
      'toGif',
      'flip',
      'mux',
      'extractAudio',
      'audioMix',
      'audioPitch',
      'audioEqualizer',
      'audioReverse',
      'denoise',
      'vocalRemoval',
      'addSubtitle',
      'image'
    ]),
    input: z.string().min(1),
    audio2: z.string().optional(),
    watermarkPath: z.string().optional(),
    subtitlePath: z.string().optional(),
    params: z.record(z.string(), z.unknown()).optional()
  });
  ipcMain.handle(IPC.mediaRun, (_e, payload: unknown) => {
    const req = runSchema.parse(payload);
    const p: MediaParams = {
      ...(req.params ?? {}),
      audio2: req.audio2,
      watermarkPath: req.watermarkPath,
      subtitlePath: req.subtitlePath
    };
    if (req.op === 'concat') {
      // 多路合并：input 为逗号分隔的视频清单 → 写 concat 清单文件
      const list = req.input.split('|').map((s) => s.trim()).filter(Boolean);
      if (list.length < 2) return { error: '合并至少需要 2 个输入' };
      const dir = path.join(getSettings().tempDir, 'concat');
      fs.mkdirSync(dir, { recursive: true });
      const listFile = path.join(dir, `concat-${Date.now()}.txt`);
      const body = list
        .map((f) => 'file ' + JSON.stringify(f.replace(/\\/g, '/')))
        .join('\n');
      fs.writeFileSync(listFile, body, 'utf-8');
      const r = submitMediaJob('concat', listFile, p);
      if ('error' in r) return r;
      return { ...r, inputs: list };
    }
    return submitMediaJob(req.op, req.input, p);
  });
  ipcMain.handle(IPC.mediaList, () => listMediaJobs());
  const idOnly = z.object({ id: z.string().min(1) });
  ipcMain.handle(IPC.mediaCancel, (_e, payload: unknown) => {
    const { id } = idOnly.parse(payload);
    return cancelMediaJob(id);
  });
  ipcMain.handle(IPC.mediaChooseInput, async () => {
    const res = await dialog.showOpenDialog({
      title: '选择媒体文件',
      filters: [
        { name: '媒体文件', extensions: ['mp4', 'mkv', 'webm', 'mov', 'avi', 'flv', 'ts', 'm4a', 'mp3', 'aac', 'wav', 'gif'] }
      ],
      properties: ['openFile', 'multiSelections']
    });
    if (res.canceled) return [];
    return res.filePaths;
  });
  ipcMain.handle(IPC.mediaProbe, async (_e, payload: unknown) => {
    const { file } = z.object({ file: z.string().min(1) }).parse(payload);
    const { probeMedia } = await import('../services/media');
    return probeMedia(file);
  });
}

function registerSubtitleIpc(): void {
  ipcMain.handle(IPC.subtitleDanmaku, async (_e, payload: unknown) => {
    const { url } = z.object({ url: z.string().min(8) }).parse(payload);
    const { bvidFromUrl, downloadDanmaku } = await import('../services/danmaku');
    const bvid = bvidFromUrl(url);
    if (!bvid) return { error: 'URL 中未找到 BV 号' };
    const s = getSettings();
    const outDir = path.join(s.downloadDir, 'subtitles');
    const result = await downloadDanmaku(bvid, path.join(outDir, bvid));
    return result;
  });
}

function registerAiIpc(): void {
  const transcribeSchema = z.object({
    file: z.string().min(1),
    provider: z.enum(['local', 'cloud', 'auto']).default('auto'),
    language: z.string().max(10).optional()
  });
  ipcMain.handle(IPC.transcribeRun, async (_e, payload: unknown) => {
    const req = transcribeSchema.parse(payload);
    const s = getSettings();
    const cloudReady = !!s.asrCloudBaseUrl && !!s.asrCloudApiKey && !!s.asrCloudModel;
    try {
      if (req.provider === 'cloud') {
        if (!cloudReady) return { error: '云转写未配置（设置页填接口地址/Key/模型）' };
        const { transcribeCloud } = await import('../services/transcribe');
        return await transcribeCloud(req.file, {
          baseUrl: s.asrCloudBaseUrl,
          apiKey: s.asrCloudApiKey,
          model: s.asrCloudModel,
          language: req.language
        });
      }
      const { transcribeLocal } = await import('../services/transcribe');
      return await transcribeLocal(req.file, { language: req.language });
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  });
  const chatSchema = z.object({
    messages: z
      .array(
        z.object({
          role: z.enum(['system', 'user', 'assistant']),
          content: z.string().min(1).max(32000)
        })
      )
      .min(1)
      .max(24)
  });
  ipcMain.handle(IPC.aiChat, async (_e, payload: unknown) => {
    const { messages } = chatSchema.parse(payload);
    try {
      const llm = await import('../services/llm');
      const text =
        messages.length === 2 && messages[0].role === 'system'
          ? await llm.summarizeTranscript(messages[1].content)
          : await llm.chatAbout(messages);
      return { text };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  });
}

function registerAppIpc(): void {
  ipcMain.handle(IPC.appOpenPath, (_e, payload: unknown) => {
    const { p } = z.object({ p: z.string().min(1) }).parse(payload);
    // 路径安全：仅允许打开应用下载目录树内的文件/目录
    const downloadDir = path.resolve(getSettings().downloadDir);
    const abs = path.resolve(p);
    if (!abs.startsWith(downloadDir)) return { ok: false, error: '路径越界' };
    if (!fs.existsSync(abs)) return { ok: false, error: '路径不存在' };
    if (fs.statSync(abs).isDirectory()) void shell.openPath(abs);
    else void shell.openPath(abs);
    return { ok: true };
  });
  ipcMain.handle(IPC.appShowInFolder, (_e, payload: unknown) => {
    const { p } = z.object({ p: z.string().min(1) }).parse(payload);
    const downloadDir = path.resolve(getSettings().downloadDir);
    const abs = path.resolve(p);
    if (!abs.startsWith(downloadDir)) return { ok: false, error: '路径越界' };
    if (fs.existsSync(abs)) shell.showItemInFolder(abs);
    return { ok: true };
  });
}

/** 第二轮新增：资产（封面/文案 TXT）、命名预览、诊断、外链、重下（DECISIONS D25/D28/D31/D35） */
function registerRound2Ipc(): void {
  // 保存封面为独立资产：走下载队列（direct 引擎 + 逐跳 SSRF 校验）
  ipcMain.handle(IPC.assetCover, (_e, payload: unknown) => {
    const { parseTaskId } = z.object({ parseTaskId: z.string().min(1) }).parse(payload);
    return taskManager.enqueueCoverAsset(parseTaskId);
  });

  // 保存文案为 TXT：内容由渲染层组装，主进程负责落盘（downloadDir/texts/）
  ipcMain.handle(IPC.assetSaveText, (_e, payload: unknown) => {
    const { title, content } = z
      .object({ title: z.string().min(1).max(300), content: z.string().max(200000) })
      .parse(payload);
    const dir = path.join(path.resolve(getSettings().downloadDir), 'texts');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\..+$/, '')
      .replace('T', '-');
    const file = path.join(dir, `${sanitizeSegment(title, 80)}-${stamp}.txt`);
    fs.writeFileSync(file, content, 'utf-8');
    return { ok: true, path: file };
  });

  // 命名模板实时预览（主进程为唯一实现，与落盘同名规则）
  ipcMain.handle(IPC.namingPreview, (_e, payload: unknown) => {
    const { template, vars } = z
      .object({
        template: z.string().min(1).max(500),
        vars: z.object({
          platform: z.string().max(60),
          user_name: z.string().max(120),
          content: z.string().max(200),
          aweme_id: z.string().max(60).optional(),
          quality: z.string().max(20).optional(),
          extension: z.string().max(10)
        })
      })
      .parse(payload);
    return { path: renderRelativePath(template, vars) };
  });

  // 诊断自检：venv / ffmpeg / aria2 / 解析服务 / 嗅探桥 / 代理模式
  ipcMain.handle(IPC.sysDiagnostics, async (): Promise<DiagnosticsReport> => {
    const s = getSettings();
    const items: DiagnosticsReport['items'] = [];
    const venvPython = path.join(VENV_SCRIPTS_DIR, 'python.exe');
    items.push({
      key: 'venv',
      label: 'yt-dlp 运行环境',
      ok: fs.existsSync(venvPython),
      detail: fs.existsSync(venvPython) ? venvPython : '未找到 venv 解释器',
      hint: fs.existsSync(venvPython) ? undefined : '运行 scripts/setup-ytdlp.sh 安装'
    });
    const ffDir = ffmpegToolDir();
    items.push({
      key: 'ffmpeg',
      label: 'FFmpeg（媒体处理）',
      ok: !!ffDir,
      detail: ffDir ?? 'vendor/ffmpeg 未就位',
      hint: ffDir ? undefined : '媒体处理将不可用，其余功能不受影响'
    });
    const ariaDir = aria2ToolDir();
    items.push({
      key: 'aria2',
      label: 'Aria2（可选引擎）',
      ok: !!ariaDir,
      detail: ariaDir ?? 'vendor/aria2 未就位',
      hint: ariaDir ? undefined : '仅影响 aria2 引擎，其他引擎正常'
    });
    // 受信本地解析服务健康检查（固定配置 + token，不走通用校验器——《实施规范》§6）
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 1500);
      const base = s.parseServiceUrl.replace(/\/+$/, '');
      const res = await fetch(`${base}/health`, {
        headers: { Authorization: `Bearer ${s.parseServiceToken}` },
        signal: ctrl.signal
      });
      clearTimeout(t);
      items.push({
        key: 'parseService',
        label: '本地解析服务',
        ok: res.ok,
        detail: `HTTP ${res.status}`,
        hint: res.ok ? undefined : '抖音短链解析将走 yt-dlp 降级链'
      });
    } catch (e) {
      items.push({
        key: 'parseService',
        label: '本地解析服务',
        ok: false,
        detail: e instanceof Error ? e.message : String(e),
        hint: '服务未启动时不影响其他平台解析'
      });
    }
    // 嗅探桥端口探测（本机环回，属受信通道）
    items.push({
      key: 'bridge',
      label: '嗅探桥端口',
      ok: await tcpProbe('127.0.0.1', 8722, 800),
      detail: '127.0.0.1:8722',
      hint: '未监听时浏览器嗅探功能不可用'
    });
    items.push({
      key: 'proxy',
      label: '代理模式',
      ok: true,
      detail:
        s.proxyMode === 'manual' && s.proxyUrl
          ? `手动：${s.proxyUrl.replace(/\/\/.*@/, '//***@')}`
          : '跟随系统'
    });
    return { items, checkedAt: Date.now() };
  });

  // 打开外部站点（默认浏览器）：仅 http/https 且通过公网校验
  ipcMain.handle(IPC.appOpenExternal, async (_e, payload: unknown) => {
    const { url } = z.object({ url: z.string().min(8).max(2048) }).parse(payload);
    const check = await validatePublicHttpUrl(url);
    if (!check.ok) return { ok: false, error: `URL 校验未通过：${check.reason ?? 'unknown'}` };
    await shell.openExternal(url);
    return { ok: true };
  });

  // 失败任务重下：同参数重新入队
  ipcMain.handle(IPC.downloadRedo, (_e, payload: unknown) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(payload);
    return taskManager.redo(id);
  });
}

/** 环回 TCP 探测（嗅探桥端口） */
function tcpProbe(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
    sock.connect(port, host);
  });
}

export function registerIpc(): void {
  registerParserIpc();
  registerDownloadIpc();
  registerSettingsIpc();
  registerBridgeIpc();
  registerMediaIpc();
  registerSubtitleIpc();
  registerAiIpc();
  registerAppIpc();
  registerRound2Ipc();
}
