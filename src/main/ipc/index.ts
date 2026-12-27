/**
 * IPC 控制层：全模块受控桥接（payload 一律 zod 校验）。
 */
import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as net from 'net';
import * as os from 'os';
import { z } from 'zod';
import { taskManager } from '../services/taskQueue';
import { getSettings, updateSettings } from '../services/settings';
import {
  deleteAiMediaTask,
  deleteCreatorTask,
  deletePromptTemplate,
  deleteSubtitleProject,
  deleteSummaryRecord,
  getSummaryRecord,
  listAiMediaTasks,
  listCreatorTasks,
  listDownloadTasks,
  listParseTasks,
  listPromptTemplates,
  listSubtitleProjects,
  listSummaryRecords,
  upsertCreatorTask,
  upsertPromptTemplate,
  upsertSubtitleProject
} from '../services/db';
import { parseNetscape, aggregateByDomain, renderNetscape, pickCookiesForHost, writeTempCookieFile } from '../services/cookies';
import { bridgeToken, recentSniffed } from '../services/bridge';
import {
  submitMediaJob,
  listMediaJobs,
  cancelMediaJob,
  extractWaveformPeaks,
  extractVideoFrame,
  runMediaPipeline,
  probeMedia,
  type MediaParams,
  type MediaOp
} from '../services/media';
import { renderRelativePath, sanitizeSegment } from '../services/naming';
import { validatePublicHttpUrl } from '../net/ssrf';
import { applyConfigBackup, readConfigBackupFile, writeConfigBackupFile } from '../services/configBackup';
import { bridgeListExtract, probeYtdlpEnv } from '../engines/ytdlp/bridge';
import { detectPlatform } from '../engines/registry';
import { resolveProxyForPlatform } from '../services/proxy';
import { runNetworkTest } from '../services/network';
import { captureCurrentPageLinks, openCaptureBrowser, syncBrowserCookies } from '../services/browserWindow';
import {
  extractOfficialSubtitles,
  parseSubtitleText,
  serializeSubtitles,
  smartExtractUrl
} from '../services/subtitles';
import {
  askAboutSummary,
  createAndRunSummary,
  exportSummaryMarkdown,
  regenerateSummary,
  runCreatorBatchTask
} from '../services/aiWorkflow';
import { runAiMediaTask } from '../services/cloudTools';
import { listAssets, updateAsset, deleteAsset, exportAssets, ensureAssetThumbnail } from '../services/assets';
import { getPrivacyReport, clearPrivacyTarget } from '../services/privacy';
import {
  createDiagnosticBundle,
  buildIssueTemplate,
  getChangelog,
  getGithubAuthStatus,
  openExternalSafe,
  openIssuePageOnGithub,
  submitIssueToGithub
} from '../services/diagnostics';
import { repairEnvironment } from '../services/envRepair';
import { workerManager } from '../services/worker';
import { aria2ToolDir, ffmpegToolDir } from '../util/proc';
import { IPC, type DiagnosticsReport } from '../../shared/types';
import { normalizeCoverUrl } from '../../shared/mediaUrl';

/** 递归把持久化解析快照中的封面地址升级为 https（CSP 仅允许 https 图片） */
function normalizeCoverFieldsDeep(node: unknown): unknown {
  if (Array.isArray(node)) return node.map((x) => normalizeCoverFieldsDeep(x));
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if ((k === 'coverUrl' || k === 'cover' || k === 'poster' || k === 'thumbnail') && typeof v === 'string') {
        out[k] = normalizeCoverUrl(v) ?? v;
      } else {
        out[k] = normalizeCoverFieldsDeep(v);
      }
    }
    return out;
  }
  return node;
}

const MEDIA_OPS = [
  'convert',
  'compress',
  'reencode',
  'separateAv',
  'audioImageMux',
  'delogo',
  'hardSub',
  'softSub',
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
] as const;

function registerParserIpc(): void {
  const parseSchema = z.object({ url: z.string().min(4).max(4096) });
  ipcMain.handle(IPC.parserParse, async (_e, payload: unknown) => {
    const { url } = parseSchema.parse(payload);
    return taskManager.parse(url);
  });
  ipcMain.handle(IPC.parserHistory, () => listParseTasks(100));

  // 平铺列表解析（用户主页 / 播放列表 / 关键词搜索）
  const listSchema = z.object({
    input: z.string().min(1).max(2048),
    mode: z.enum(['playlist', 'channel', 'search']).default('playlist'),
    searchPlatform: z.enum(['youtube', 'bilibili']).default('youtube'),
    limit: z.number().int().min(1).max(60).default(25)
  });
  ipcMain.handle(IPC.parserListExtract, async (_e, payload: unknown) => {
    const req = listSchema.parse(payload);
    const s = getSettings();
    let target = req.input.trim();
    if (req.mode === 'search' && !/^https?:\/\//i.test(target)) {
      const prefix = req.searchPlatform === 'bilibili' ? `bilisearch${req.limit}:` : `ytsearch${req.limit}:`;
      target = `${prefix}${target}`;
    } else {
      const check = await validatePublicHttpUrl(target);
      if (!check.ok) return { error: `URL 校验未通过(${check.reason})`, entries: [] };
    }
    const platform = req.mode === 'search' ? req.searchPlatform : detectPlatform(target);
    const proxy = resolveProxyForPlatform(s, platform).ytdlpProxy;
    let cookiesFile: string | undefined;
    try {
      if (/^https?:\/\//i.test(target)) {
        const host = new URL(target).hostname;
        const ck = pickCookiesForHost(s.cookies, host);
        cookiesFile = writeTempCookieFile(ck);
      }
    } catch {
      // ignore
    }
    try {
      const res = await bridgeListExtract(target, { limit: req.limit, proxy, cookiesFile });
      return { title: res.title, platform: res.platform, entries: res.entries };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e), entries: [] };
    }
  });
}

function registerDownloadIpc(): void {
  const createSchema = z.object({
    parseTaskId: z.string().min(1),
    variantIndex: z.number().int().min(0),
    masterId: z.string().min(1).optional()
  });
  ipcMain.handle(IPC.downloadCreate, (_e, payload: unknown) => {
    const { parseTaskId, variantIndex } = createSchema.parse(payload);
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
  ipcMain.handle(IPC.downloadCreateDirect, async (_e, payload: unknown) => {
    const { url } = z.object({ url: z.string().min(4).max(4096) }).parse(payload);
    return taskManager.enqueueDirectDownload(url);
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
  ipcMain.handle(IPC.downloadList, () => listDownloadTasks());
  ipcMain.handle(IPC.downloadRedo, (_e, payload: unknown) => {
    const { id } = idSchema.parse(payload);
    return taskManager.redo(id);
  });
}

function registerSettingsIpc(): void {
  const providerCredSchema = z.object({
    enabled: z.boolean(),
    baseUrl: z.string().max(500).optional(),
    apiKey: z.string().max(500).optional(),
    accessKeyId: z.string().max(500).optional(),
    accessKeySecret: z.string().max(500).optional(),
    region: z.string().max(100).optional(),
    model: z.string().max(200).optional(),
    extra: z.record(z.string(), z.string()).optional()
  });

  const settingsSchema = z.object({
    downloadDir: z.string().min(1).optional(),
    tempDir: z.string().min(1).optional(),
    maxDownloadQueue: z.number().int().min(1).max(10).optional(),
    chunkConcurrency: z.number().int().min(1).max(16).optional(),
    defaultQuality: z.enum(['best', '4k', '2k', '1080p', '720p', '540p', 'audio']).optional(),
    namingTemplate: z.string().min(1).max(500).optional(),
    proxyMode: z.enum(['none', 'system', 'http', 'socks5', 'manual']).optional(),
    proxyUrl: z.string().max(500).optional(),
    proxyDomestic: z.boolean().optional(),
    proxyInternational: z.boolean().optional(),
    parseServiceUrl: z.string().max(500).optional(),
    parseServiceToken: z.string().max(500).optional(),
    uiLang: z.string().max(16).optional(),
    uiTheme: z.enum(['dark', 'light']).optional(),
    closeToTray: z.boolean().optional(),
    reduceMotion: z.enum(['system', 'on', 'off']).optional(),
    updateChannel: z.enum(['stable', 'beta']).optional(),
    autoCheckUpdates: z.boolean().optional(),
    githubFeedbackToken: z.string().max(500).optional(),
    cookies: z.record(z.string(), z.string()).optional(),
    whisperModel: z.string().max(100).optional(),
    asrCloudBaseUrl: z.string().max(500).optional(),
    asrCloudApiKey: z.string().max(500).optional(),
    asrCloudModel: z.string().max(200).optional(),
    llmBaseUrl: z.string().max(500).optional(),
    llmApiKey: z.string().max(500).optional(),
    llmModel: z.string().max(200).optional(),
    activeLlmProvider: z.string().max(50).optional(),
    providers: z
      .object({
        aliyun: providerCredSchema.optional(),
        volcengine: providerCredSchema.optional(),
        openai: providerCredSchema.optional(),
        gemini: providerCredSchema.optional(),
        deepseek: providerCredSchema.optional(),
        claude: providerCredSchema.optional(),
        ollama: providerCredSchema.optional()
      })
      .optional(),
    dockConfig: z
      .array(
        z.object({
          id: z.string().min(1),
          visible: z.boolean(),
          order: z.number().int(),
          subItems: z.record(z.string(), z.boolean()).optional()
        })
      )
      .optional(),
    shortcuts: z
      .object({
        commandPalette: z.string().max(64).optional(),
        focusParse: z.string().max(64).optional(),
        openDownloads: z.string().max(64).optional(),
        openBrowser: z.string().max(64).optional(),
        toggleTheme: z.string().max(64).optional(),
        openSettings: z.string().max(64).optional()
      })
      .optional()
  });

  ipcMain.handle(IPC.settingsGet, () => getSettings());
  ipcMain.handle(IPC.settingsSet, (_e, payload: unknown) => {
    const patch = settingsSchema.parse(payload);
    return updateSettings(patch as Parameters<typeof updateSettings>[0]);
  });
  ipcMain.handle(IPC.settingsChooseDir, async () => {
    const res = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });
  ipcMain.handle(IPC.settingsImportCookies, async () => {
    const res = await dialog.showOpenDialog({
      title: '导入 Netscape cookies.txt',
      filters: [{ name: 'Cookies', extensions: ['txt'] }],
      properties: ['openFile']
    });
    if (res.canceled || res.filePaths.length === 0) return { imported: 0 };
    const text = fs.readFileSync(res.filePaths[0], 'utf-8');
    const aggregated = aggregateByDomain(parseNetscape(text));
    const cur = getSettings();
    const next = updateSettings({ cookies: { ...cur.cookies, ...aggregated } });
    return { imported: Object.keys(aggregated).length, cookies: next.cookies };
  });
  ipcMain.handle(IPC.settingsExportCookies, async () => {
    const res = await dialog.showSaveDialog({
      title: '导出 Netscape cookies.txt',
      defaultPath: 'cookies.txt',
      filters: [{ name: 'Cookies', extensions: ['txt'] }]
    });
    if (res.canceled || !res.filePath) return { ok: false };
    fs.writeFileSync(res.filePath, renderNetscape(getSettings().cookies), 'utf-8');
    return { ok: true, path: res.filePath };
  });
  ipcMain.handle(IPC.settingsClearCookies, () => {
    const next = updateSettings({ cookies: {} });
    return { cookies: next.cookies };
  });
  ipcMain.handle('settings:exportBackup', async (_e, payload?: unknown) => {
    const overridePath =
      process.env.VIDEOBOX_E2E_BACKUP === '1' && payload && typeof (payload as { filePath?: unknown }).filePath === 'string'
        ? String((payload as { filePath: string }).filePath)
        : '';
    let targetPath = overridePath;
    if (!targetPath) {
      const stamp = new Date()
        .toISOString()
        .replace(/[-:T]/g, '')
        .slice(0, 12);
      const res = await dialog.showSaveDialog({
        title: '导出 VideoBox 配置备份',
        defaultPath: path.join(app.getPath('documents'), `VideoBox-配置备份-${stamp}.json`),
        filters: [{ name: 'VideoBox 配置备份', extensions: ['json'] }]
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      targetPath = res.filePath;
    }
    try {
      const backup = writeConfigBackupFile(targetPath);
      return {
        ok: true,
        path: targetPath,
        prompts: backup.prompts.length,
        rules: (backup.adblock?.customRules || []).length,
        whitelist: (backup.adblock?.whitelist || []).length
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle('settings:importBackup', async (_e, payload?: unknown) => {
    const overridePath =
      process.env.VIDEOBOX_E2E_BACKUP === '1' && payload && typeof (payload as { filePath?: unknown }).filePath === 'string'
        ? String((payload as { filePath: string }).filePath)
        : '';
    let sourcePath = overridePath;
    if (!sourcePath) {
      const res = await dialog.showOpenDialog({
        title: '选择 VideoBox 配置备份文件',
        filters: [{ name: 'VideoBox 配置备份', extensions: ['json'] }],
        properties: ['openFile']
      });
      if (res.canceled || res.filePaths.length === 0) return { ok: false, canceled: true };
      sourcePath = res.filePaths[0];
    }
    try {
      const raw = readConfigBackupFile(sourcePath);
      const applied = await applyConfigBackup(raw);
      return { ok: true, ...applied };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle('app:openDataDir', async () => {
    try {
      const dir = app.getPath('userData');
      fs.mkdirSync(dir, { recursive: true });
      const error = await shell.openPath(dir);
      return { ok: !error, error: error || undefined };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(IPC.appCheckUpdate, async (_e, payload: unknown) => {
    const currentVersion = app.getVersion();
    const repo = 'xiaotaoya2022-cell/VideoBox';
    const channel: 'stable' | 'beta' = z
      .object({ channel: z.enum(['stable', 'beta']).optional() })
      .optional()
      .parse(payload ?? {})?.channel ?? (getSettings().updateChannel === 'beta' ? 'beta' : 'stable');
    const base = { ok: false, currentVersion, channel };
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      let res: Response;
      try {
        const endpoint =
          channel === 'beta'
            ? `https://api.github.com/repos/${repo}/releases?per_page=10`
            : `https://api.github.com/repos/${repo}/releases/latest`;
        res = await fetch(endpoint, {
          signal: ctrl.signal,
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `VideoBox/${currentVersion}`
          }
        });
      } finally {
        clearTimeout(timer);
      }
      if (res.status === 404) {
        return { ...base, error: 'GitHub 仓库尚未发布 Release，或仓库当前未公开' };
      }
      if (!res.ok) return { ...base, error: `GitHub HTTP ${res.status}` };
      const json = (await res.json()) as unknown;
      type GhRelease = {
        tag_name?: string;
        name?: string;
        html_url?: string;
        published_at?: string;
        body?: string;
        prerelease?: boolean;
        draft?: boolean;
        assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>;
      };
      let data: GhRelease;
      if (Array.isArray(json)) {
        const list = (json as GhRelease[]).filter((r) => !r.draft && r.tag_name);
        // 抢先体验通道：优先预发布，否则退回最新正式版
        const pick = list.find((r) => r.prerelease) ?? list[0];
        if (!pick) return { ...base, error: '尚未发布可用版本' };
        data = pick;
      } else {
        data = json as GhRelease;
      }
      const latestVersion = String(data.tag_name || data.name || '').replace(/^v/i, '').trim();
      if (!latestVersion) return { ...base, error: '未找到有效的版本标签' };
      const parseVer = (v: string): number[] =>
        v
          .replace(/^v/i, '')
          .split(/[.-]/)
          .map((n) => parseInt(n, 10) || 0);
      const cur = parseVer(currentVersion);
      const lat = parseVer(latestVersion);
      let hasUpdate = false;
      for (let i = 0; i < Math.max(cur.length, lat.length); i += 1) {
        const a = cur[i] ?? 0;
        const b = lat[i] ?? 0;
        if (b > a) {
          hasUpdate = true;
          break;
        }
        if (b < a) break;
      }
      const kindOf = (name: string): string => {
        const n = name.toLowerCase();
        if (n.includes('online')) return '在线安装器';
        if (n.includes('offline')) return '离线完整包';
        if (n.includes('core')) return '核心安装器';
        if (n.includes('sha256')) return '校验文件';
        return '其他资产';
      };
      const assets = (data.assets || [])
        .filter((a) => a.name && a.browser_download_url)
        .map((a) => ({
          name: a.name as string,
          url: a.browser_download_url as string,
          size: Number(a.size || 0),
          kind: kindOf(a.name as string)
        }));
      return {
        ok: true,
        currentVersion,
        channel,
        latestVersion,
        hasUpdate,
        prerelease: Boolean(data.prerelease),
        releaseUrl: data.html_url || `https://github.com/${repo}/releases/latest`,
        publishedAt: data.published_at,
        notes: typeof data.body === 'string' ? data.body.slice(0, 1800) : '',
        assets
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ...base, error: `检查更新失败：${msg}` };
    }
  });
  ipcMain.handle(IPC.settingsTestProvider, async (_e, payload: unknown) => {
    const req = z
      .object({
        providerKey: z.string().min(1),
        baseUrl: z.string().optional(),
        apiKey: z.string().optional(),
        model: z.string().optional()
      })
      .parse(payload);
    const { testProviderConfig } = await import('../services/llm');
    return testProviderConfig(req.providerKey, req);
  });
  ipcMain.handle(IPC.networkTest, (ev) =>
    runNetworkTest((progress) => {
      try {
        if (!ev.sender.isDestroyed()) ev.sender.send(IPC.networkProbeProgress, progress);
      } catch {
        /* 窗口已销毁时忽略进度推送 */
      }
    })
  );
}

function registerBridgeAndBrowserIpc(): void {
  ipcMain.handle(IPC.bridgeInfo, () => ({
    token: bridgeToken(),
    port: 8722,
    url: 'http://127.0.0.1:8722'
  }));
  ipcMain.handle(IPC.bridgeSniffedList, () => recentSniffed());
  ipcMain.handle(IPC.browserOpen, async (_e, payload: unknown) => {
    const { url } = z.object({ url: z.string().max(2048).default('https://www.bilibili.com/') }).parse(payload ?? {});
    return openCaptureBrowser(url);
  });
  ipcMain.handle(IPC.browserCaptureLinks, () => captureCurrentPageLinks());
  ipcMain.handle(IPC.browserSyncCookies, () => syncBrowserCookies());
}

function registerMediaIpc(): void {
  const runSchema = z.object({
    op: z.enum(MEDIA_OPS),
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
      const list = req.input.split('|').map((s) => s.trim()).filter(Boolean);
      if (list.length < 2) return { error: '合并至少需要 2 个输入' };
      const dir = path.join(getSettings().tempDir, 'concat');
      fs.mkdirSync(dir, { recursive: true });
      const listFile = path.join(dir, `concat-${Date.now()}.txt`);
      const body = list.map((f) => 'file ' + JSON.stringify(f.replace(/\\/g, '/'))).join('\n');
      fs.writeFileSync(listFile, body, 'utf-8');
      const r = submitMediaJob('concat', listFile, p);
      if ('error' in r) return r;
      return { ...r, inputs: list };
    }
    return submitMediaJob(req.op, req.input, p);
  });

  ipcMain.handle(IPC.mediaRunPipeline, async (_e, payload: unknown) => {
    const req = z
      .object({
        input: z.string().min(1),
        steps: z
          .array(
            z.object({
              op: z.enum(MEDIA_OPS),
              params: z.record(z.string(), z.unknown()).optional()
            })
          )
          .min(1)
          .max(8)
      })
      .parse(payload);
    return runMediaPipeline(
      req.input,
      req.steps.map((st) => ({ op: st.op as MediaOp, params: st.params as MediaParams | undefined }))
    );
  });

  ipcMain.handle(IPC.mediaList, () => listMediaJobs());
  ipcMain.handle(IPC.mediaCancel, (_e, payload: unknown) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(payload);
    return cancelMediaJob(id);
  });
  ipcMain.handle(IPC.mediaChooseInput, async () => {
    const res = await dialog.showOpenDialog({
      title: '选择媒体文件',
      filters: [
        {
          name: '媒体与图片',
          extensions: ['mp4', 'mkv', 'webm', 'mov', 'avi', 'flv', 'ts', 'm4a', 'mp3', 'aac', 'wav', 'flac', 'gif', 'png', 'jpg', 'jpeg', 'webp', 'bmp']
        }
      ],
      properties: ['openFile', 'multiSelections']
    });
    return res.canceled ? [] : res.filePaths;
  });
  ipcMain.handle(IPC.mediaProbe, async (_e, payload: unknown) => {
    const { file } = z.object({ file: z.string().min(1) }).parse(payload);
    return probeMedia(file);
  });
  ipcMain.handle(IPC.mediaWaveform, async (_e, payload: unknown) => {
    const { file, bars } = z.object({ file: z.string().min(1), bars: z.number().int().optional() }).parse(payload);
    return extractWaveformPeaks(file, bars ?? 220);
  });
  ipcMain.handle(IPC.mediaExtractFrame, async (_e, payload: unknown) => {
    const { file, atSec } = z.object({ file: z.string().min(1), atSec: z.number().min(0).default(1) }).parse(payload);
    return extractVideoFrame(file, atSec);
  });
}

function registerSubtitleIpc(): void {
  ipcMain.handle(IPC.subtitleDanmaku, async (_e, payload: unknown) => {
    const { url } = z.object({ url: z.string().min(8) }).parse(payload);
    const { bvidFromUrl, downloadDanmaku } = await import('../services/danmaku');
    const bvid = bvidFromUrl(url);
    if (!bvid) return { error: 'URL 中未找到 BV 号' };
    const outDir = path.join(getSettings().downloadDir, 'subtitles');
    return downloadDanmaku(bvid, path.join(outDir, bvid));
  });

  ipcMain.handle(IPC.subtitleOfficial, async (_e, payload: unknown) => {
    const req = z
      .object({
        url: z.string().min(8),
        langs: z.string().optional(),
        includeAuto: z.boolean().optional(),
        allowDanmakuFallback: z.boolean().optional()
      })
      .parse(payload);
    return extractOfficialSubtitles(req.url, req);
  });

  ipcMain.handle(IPC.subtitleSmartExtract, async (_e, payload: unknown) => {
    const req = z
      .object({
        url: z.string().min(8),
        mode: z.enum(['smart', 'official', 'asr']).default('smart'),
        asrProvider: z.enum(['local', 'cloud', 'auto']).default('auto'),
        language: z.string().optional(),
        langs: z.string().optional()
      })
      .parse(payload);
    return smartExtractUrl(req.url, req);
  });

  ipcMain.handle(IPC.subtitleProjectList, () => listSubtitleProjects());
  ipcMain.handle(IPC.subtitleProjectSave, (_e, payload: unknown) => {
    const proj = z
      .object({
        id: z.string().min(1),
        title: z.string().min(1).max(300),
        mediaPath: z.string(),
        durationSec: z.number().min(0),
        cues: z.array(
          z.object({
            id: z.string(),
            start: z.number(),
            end: z.number(),
            text: z.string(),
            translation: z.string().optional()
          })
        ),
        style: z.object({
          fontSize: z.number(),
          primaryColor: z.string(),
          translationColor: z.string(),
          outlineWidth: z.number(),
          marginBottom: z.number(),
          bilingual: z.boolean()
        }),
        createdAt: z.number().optional(),
        updatedAt: z.number().optional()
      })
      .parse(payload);
    return upsertSubtitleProject({
      ...proj,
      createdAt: proj.createdAt ?? Date.now(),
      updatedAt: Date.now()
    });
  });
  ipcMain.handle(IPC.subtitleProjectDelete, (_e, payload: unknown) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(payload);
    deleteSubtitleProject(id);
    return true;
  });

  ipcMain.handle(IPC.subtitleExportFile, (_e, payload: unknown) => {
    const req = z
      .object({
        title: z.string().min(1),
        format: z.enum(['srt', 'vtt', 'ass', 'txt', 'md', 'json']),
        cues: z.array(
          z.object({
            id: z.string(),
            start: z.number(),
            end: z.number(),
            text: z.string(),
            translation: z.string().optional()
          })
        ),
        style: z
          .object({
            fontSize: z.number().optional(),
            primaryColor: z.string().optional(),
            translationColor: z.string().optional(),
            outlineWidth: z.number().optional(),
            marginBottom: z.number().optional(),
            bilingual: z.boolean().optional()
          })
          .optional()
      })
      .parse(payload);
    const dir = path.join(getSettings().downloadDir, 'subtitles');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${sanitizeSegment(req.title, 80)}-${Date.now()}.${req.format}`);
    const body = serializeSubtitles(req.cues, req.format, req.style);
    fs.writeFileSync(file, body, 'utf-8');
    return { ok: true, path: file };
  });

  ipcMain.handle(IPC.subtitleParseFile, (_e, payload: unknown) => {
    const { file } = z.object({ file: z.string().min(1) }).parse(payload);
    if (!fs.existsSync(file)) return { error: '字幕文件不存在', cues: [] };
    const text = fs.readFileSync(file, 'utf-8');
    return { cues: parseSubtitleText(text) };
  });
}

function registerAiAndWorkflowIpc(): void {
  const activeStreams = new Map<string, AbortController>();

  const openStream = (sender: Electron.WebContents, streamId?: string) => {
    if (!streamId) {
      return {
        signal: undefined as AbortSignal | undefined,
        aborted: () => false,
        emit: (_payload: Record<string, unknown>) => undefined,
        finish: () => undefined
      };
    }
    const ctrl = new AbortController();
    activeStreams.set(streamId, ctrl);
    const emit = (payload: Record<string, unknown>): void => {
      try {
        if (!sender.isDestroyed()) sender.send(IPC.aiStreamEvent, { streamId, ...payload });
      } catch {
        // ignore
      }
    };
    const onDestroyed = (): void => {
      try {
        ctrl.abort();
      } catch {
        // ignore
      }
      activeStreams.delete(streamId);
    };
    sender.once('destroyed', onDestroyed);
    return {
      signal: ctrl.signal,
      aborted: () => ctrl.signal.aborted,
      emit,
      finish: () => {
        activeStreams.delete(streamId);
        try {
          sender.removeListener('destroyed', onDestroyed);
        } catch {
          // ignore
        }
      }
    };
  };

  ipcMain.on(IPC.aiStreamAbort, (_e, payload: unknown) => {
    const streamId = String((payload as { streamId?: unknown })?.streamId ?? '');
    if (!streamId) return;
    const ctrl = activeStreams.get(streamId);
    if (ctrl) {
      try {
        ctrl.abort();
      } catch {
        // ignore
      }
    }
  });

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
        if (!cloudReady) return { error: '云转写未配置（请在设置 → 服务商配置填写接口地址/Key/模型）' };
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

  ipcMain.handle(IPC.transcribeUrl, async (_e, payload: unknown) => {
    const req = z
      .object({
        url: z.string().min(8),
        provider: z.enum(['local', 'cloud', 'auto']).default('auto'),
        language: z.string().optional()
      })
      .parse(payload);
    return smartExtractUrl(req.url, { mode: 'asr', asrProvider: req.provider, language: req.language });
  });

  ipcMain.handle(IPC.aiChat, async (_e, payload: unknown) => {
    const req = z
      .object({
        messages: z
          .array(
            z.object({
              role: z.enum(['system', 'user', 'assistant']),
              content: z.string().min(1).max(32000)
            })
          )
          .min(1)
          .max(24),
        translateCues: z
          .object({
            cues: z.array(
              z.object({
                id: z.string(),
                start: z.number(),
                end: z.number(),
                text: z.string(),
                translation: z.string().optional()
              })
            ),
            targetLang: z.string().default('简体中文')
          })
          .optional()
      })
      .parse(payload);
    try {
      const llm = await import('../services/llm');
      if (req.translateCues) {
        const cues = await llm.translateSubtitleCues(req.translateCues.cues, req.translateCues.targetLang);
        return { cues };
      }
      const text =
        req.messages.length === 2 && req.messages[0].role === 'system'
          ? await llm.summarizeTranscript(req.messages[1].content, req.messages[0].content)
          : await llm.chatAbout(req.messages);
      return { text };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  });

  // 提示词模板 CRUD
  ipcMain.handle(IPC.promptsList, () => listPromptTemplates());
  ipcMain.handle(IPC.promptsSave, (_e, payload: unknown) => {
    const req = z
      .object({
        id: z.string().optional(),
        name: z.string().min(1).max(120),
        description: z.string().max(400).default(''),
        content: z.string().min(1).max(16000),
        isSystem: z.boolean().default(false),
        isDefault: z.boolean().default(false)
      })
      .parse(payload);
    return upsertPromptTemplate({
      id: req.id || `custom-${crypto.randomUUID().slice(0, 8)}`,
      name: req.name,
      description: req.description,
      content: req.content,
      isSystem: req.isSystem,
      isDefault: req.isDefault
    });
  });
  ipcMain.handle(IPC.promptsDelete, (_e, payload: unknown) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(payload);
    return deletePromptTemplate(id);
  });

  // 视频总结问答历史与流程
  ipcMain.handle(IPC.summaryList, () => listSummaryRecords());
  ipcMain.handle(IPC.summaryGet, (_e, payload: unknown) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(payload);
    return getSummaryRecord(id) ?? null;
  });
  ipcMain.handle(IPC.summaryCreate, async (e, payload: unknown) => {
    const req = z
      .object({
        sourceType: z.enum(['url', 'file', 'text']),
        sourceRef: z.string().min(1).max(200000),
        title: z.string().max(300).optional(),
        promptId: z.string().nullable().optional(),
        onlySubtitle: z.boolean().optional(),
        asrProvider: z.enum(['local', 'cloud', 'auto']).optional(),
        language: z.string().optional(),
        downloadVideo: z.boolean().optional(),
        downloadQuality: z.enum(['lowest', 'medium', 'best']).optional(),
        streamId: z.string().min(1).max(64).optional()
      })
      .parse(payload);
    const stream = openStream(e.sender, req.streamId);
    if (req.streamId) stream.emit({ type: 'start' });
    try {
      const { streamId: _streamId, ...input } = req;
      const rec = await createAndRunSummary(input, {
        signal: stream.signal,
        onDelta: req.streamId ? (d) => stream.emit({ type: 'delta', text: d }) : undefined
      });
      if (req.streamId) {
        if (rec.status === 'failed') stream.emit({ type: 'error', error: rec.error || '总结失败' });
        else stream.emit({ type: stream.aborted() ? 'aborted' : 'done' });
      }
      return rec;
    } finally {
      stream.finish();
    }
  });
  ipcMain.handle(IPC.summaryRegenerate, async (e, payload: unknown) => {
    const { id, promptId, streamId } = z
      .object({
        id: z.string().min(1),
        promptId: z.string().nullable().optional(),
        streamId: z.string().min(1).max(64).optional()
      })
      .parse(payload);
    const stream = openStream(e.sender, streamId);
    if (streamId) stream.emit({ type: 'start' });
    try {
      const rec = await regenerateSummary(id, promptId, {
        signal: stream.signal,
        onDelta: streamId ? (d) => stream.emit({ type: 'delta', text: d }) : undefined
      });
      if (streamId) stream.emit({ type: stream.aborted() ? 'aborted' : 'done' });
      return rec;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (streamId) stream.emit({ type: stream.aborted() ? 'aborted' : 'error', error: msg });
      return { error: msg };
    } finally {
      stream.finish();
    }
  });
  ipcMain.handle(IPC.summaryAsk, async (e, payload: unknown) => {
    const { id, question, streamId } = z
      .object({
        id: z.string().min(1),
        question: z.string().min(1).max(4000),
        streamId: z.string().min(1).max(64).optional()
      })
      .parse(payload);
    const stream = openStream(e.sender, streamId);
    if (streamId) stream.emit({ type: 'start' });
    try {
      const rec = await askAboutSummary(id, question, {
        signal: stream.signal,
        onDelta: streamId ? (d) => stream.emit({ type: 'delta', text: d }) : undefined
      });
      if (streamId) stream.emit({ type: stream.aborted() ? 'aborted' : 'done' });
      return rec;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (streamId) stream.emit({ type: stream.aborted() ? 'aborted' : 'error', error: msg });
      return { error: msg };
    } finally {
      stream.finish();
    }
  });
  ipcMain.handle(IPC.summaryDelete, (_e, payload: unknown) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(payload);
    deleteSummaryRecord(id);
    return true;
  });
  ipcMain.handle(IPC.summaryExportMd, (_e, payload: unknown) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(payload);
    return exportSummaryMarkdown(id);
  });

  // 博主批量转文字
  ipcMain.handle(IPC.creatorTaskList, () => listCreatorTasks());
  ipcMain.handle(IPC.creatorTaskCreate, (_e, payload: unknown) => {
    const req = z
      .object({
        platform: z.string().default('douyin'),
        creatorUrl: z.string().min(4),
        creatorName: z.string().default(''),
        items: z.array(
          z.object({
            url: z.string().min(4),
            title: z.string(),
            durationSec: z.number().optional(),
            coverUrl: z.string().optional()
          })
        )
      })
      .parse(payload);
    return upsertCreatorTask({
      id: crypto.randomUUID(),
      platform: req.platform,
      creatorUrl: req.creatorUrl,
      creatorName: req.creatorName || req.creatorUrl.slice(0, 60),
      items: req.items.map((it) => ({ ...it, status: 'idle' })),
      status: 'pending',
      createdAt: Date.now(),
      updatedAt: Date.now()
    });
  });
  ipcMain.handle(IPC.creatorTaskRun, async (_e, payload: unknown) => {
    const req = z
      .object({
        id: z.string().min(1),
        asrProvider: z.enum(['local', 'cloud', 'auto']).optional(),
        language: z.string().optional()
      })
      .parse(payload);
    return runCreatorBatchTask(req.id, req);
  });
  ipcMain.handle(IPC.creatorTaskDelete, (_e, payload: unknown) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(payload);
    deleteCreatorTask(id);
    return true;
  });

  // AI 视频擦除/去文字 & AI 图片工具
  ipcMain.handle(IPC.aiMediaList, (_e, payload: unknown) => {
    const kind = typeof (payload as { kind?: unknown })?.kind === 'string' ? (payload as { kind: string }).kind : undefined;
    return listAiMediaTasks(kind);
  });
  ipcMain.handle(IPC.aiMediaRun, async (_e, payload: unknown) => {
    const req = z
      .object({
        kind: z.enum([
          'video_detext',
          'video_erase',
          'image_translate',
          'image_erase',
          'image_upscale',
          'image_anime',
          'image_local'
        ]),
        sourcePath: z.string().min(1),
        params: z.record(z.string(), z.unknown()).optional()
      })
      .parse(payload);
    return runAiMediaTask(req);
  });
  ipcMain.handle(IPC.aiMediaDelete, (_e, payload: unknown) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(payload);
    deleteAiMediaTask(id);
    return true;
  });
}

function registerAppAndDiagnosticsIpc(): void {
  ipcMain.handle(IPC.appOpenPath, (_e, payload: unknown) => {
    const { p } = z.object({ p: z.string().min(1) }).parse(payload);
    const abs = path.resolve(p);
    if (!fs.existsSync(abs)) return { ok: false, error: '路径不存在' };
    void shell.openPath(abs);
    return { ok: true };
  });
  ipcMain.handle(IPC.appShowInFolder, (_e, payload: unknown) => {
    const { p } = z.object({ p: z.string().min(1) }).parse(payload);
    const abs = path.resolve(p);
    if (fs.existsSync(abs)) shell.showItemInFolder(abs);
    return { ok: true };
  });
  ipcMain.handle(IPC.appChooseFiles, async (_e, payload: unknown) => {
    const req = z
      .object({
        title: z.string().optional(),
        extensions: z.array(z.string()).optional(),
        multi: z.boolean().default(true)
      })
      .parse(payload ?? {});
    const res = await dialog.showOpenDialog({
      title: req.title || '选择文件',
      filters: req.extensions?.length ? [{ name: '支持的文件', extensions: req.extensions }] : undefined,
      properties: req.multi ? ['openFile', 'multiSelections'] : ['openFile']
    });
    return res.canceled ? [] : res.filePaths;
  });
  ipcMain.handle(IPC.appReadTextFile, (_e, payload: unknown) => {
    const { file } = z.object({ file: z.string().min(1) }).parse(payload);
    if (!fs.existsSync(file)) return { error: '文件不存在' };
    return { content: fs.readFileSync(file, 'utf-8').slice(0, 500000) };
  });
  ipcMain.handle(IPC.appEditCommand, (e, payload: unknown) => {
    const { command } = z
      .object({ command: z.enum(['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']) })
      .parse(payload);
    const wc = e.sender;
    switch (command) {
      case 'undo':
        wc.undo();
        break;
      case 'redo':
        wc.redo();
        break;
      case 'cut':
        wc.cut();
        break;
      case 'copy':
        wc.copy();
        break;
      case 'paste':
        wc.paste();
        break;
      case 'selectAll':
        wc.selectAll();
        break;
    }
    return true;
  });
  ipcMain.on(IPC.windowMinimize, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win && !win.isDestroyed()) win.minimize();
  });
  ipcMain.handle(IPC.windowToggleMaximize, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed()) return false;
    if (win.isFullScreen()) win.setFullScreen(false);
    else if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  ipcMain.on(IPC.windowClose, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (win && !win.isDestroyed()) win.close();
  });
  ipcMain.handle(IPC.windowIsMaximized, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    return win && !win.isDestroyed() ? win.isMaximized() || win.isFullScreen() : false;
  });
  // 轻量模式（对标 MEMORA）：收起主窗口至系统托盘，并让界面暂停重绘（1fps）释放 GPU/CPU，
  // 下载、转写、字幕压制等后台任务照常进行；再次从托盘恢复显示时自动回到 60fps。
  ipcMain.handle(IPC.appLiteMode, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win.isDestroyed()) return { ok: false };
    try {
      win.webContents.setBackgroundThrottling(true);
      if (typeof win.webContents.setFrameRate === 'function') win.webContents.setFrameRate(1);
    } catch {
      /* 某些环境不支持帧率限制时忽略 */
    }
    const restoreFrameRate = (): void => {
      try {
        if (!win.isDestroyed() && typeof win.webContents.setFrameRate === 'function') win.webContents.setFrameRate(60);
      } catch {
        /* ignore */
      }
    };
    win.once('show', restoreFrameRate);
    win.once('restore', restoreFrameRate);
    win.once('focus', restoreFrameRate);
    try {
      win.hide();
    } catch {
      return { ok: false };
    }
    return { ok: true };
  });
  // 下载器解析页 UI 快照（输入框链接 + 解析结果）：落盘到 userData，完全重启后恢复
  const parseStateFile = (): string => path.join(app.getPath('userData'), 'downloader-parse-state.json');
  ipcMain.handle(IPC.downloaderLoadParseState, () => {
    try {
      const raw = fs.readFileSync(parseStateFile(), 'utf-8');
      const obj = JSON.parse(raw) as unknown;
      return obj && typeof obj === 'object' ? normalizeCoverFieldsDeep(obj) : null;
    } catch {
      return null;
    }
  });
  ipcMain.handle(IPC.downloaderSaveParseState, (_e, payload: unknown) => {
    try {
      if (!payload || typeof payload !== 'object') return false;
      const text = JSON.stringify(payload);
      if (text.length > 3_000_000) return false;
      const file = parseStateFile();
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, text, 'utf-8');
      fs.renameSync(tmp, file);
      return true;
    } catch {
      return false;
    }
  });
  // 首页万能输入框内容：每次输入/粘贴即时落盘，重启恢复；点击 × 清空后落盘为空
  const homeInputFile = (): string => path.join(app.getPath('userData'), 'home-input.json');
  ipcMain.handle(IPC.homeLoadInput, () => {
    try {
      const raw = fs.readFileSync(homeInputFile(), 'utf-8');
      const obj = JSON.parse(raw) as unknown;
      if (typeof obj === 'string') return { text: obj, savedAt: 0 };
      if (obj && typeof obj === 'object') {
        const rec = obj as Record<string, unknown>;
        if (typeof rec.text === 'string') {
          return { text: rec.text, savedAt: typeof rec.savedAt === 'number' ? rec.savedAt : 0 };
        }
      }
      return null;
    } catch {
      return null;
    }
  });
  ipcMain.handle(IPC.homeSaveInput, (_e, payload: unknown) => {
    try {
      let text = '';
      let savedAt = Date.now();
      if (typeof payload === 'string') {
        text = payload;
      } else if (payload && typeof payload === 'object') {
        const rec = payload as Record<string, unknown>;
        if (typeof rec.text === 'string') text = rec.text;
        if (typeof rec.savedAt === 'number' && Number.isFinite(rec.savedAt)) savedAt = rec.savedAt;
      }
      if (text.length > 100_000) text = text.slice(0, 100_000);
      const file = homeInputFile();
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ text, savedAt }), 'utf-8');
      fs.renameSync(tmp, file);
      return true;
    } catch {
      return false;
    }
  });
  ipcMain.handle(IPC.appExportLogs, () => {
    const dir = path.join(getSettings().downloadDir, 'diagnostics');
    fs.mkdirSync(dir, { recursive: true });
    const outFile = path.join(dir, `videobox-diag-${Date.now()}.json`);
    const s = getSettings();
    const safeReport = {
      version: '2.0.0',
      exportedAt: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      proxyMode: s.proxyMode,
      downloadDir: s.downloadDir,
      whisperModel: s.whisperModel,
      bridgeLogExists: fs.existsSync(path.join(os.tmpdir(), 'videobox-bridge.log'))
    };
    fs.writeFileSync(outFile, JSON.stringify(safeReport, null, 2), 'utf-8');
    return { ok: true, path: outFile };
  });

  ipcMain.handle(IPC.assetCover, (_e, payload: unknown) => {
    const { parseTaskId } = z.object({ parseTaskId: z.string().min(1) }).parse(payload);
    return taskManager.enqueueCoverAsset(parseTaskId);
  });

  ipcMain.handle(IPC.assetSaveText, (_e, payload: unknown) => {
    const { title, content } = z
      .object({ title: z.string().min(1).max(300), content: z.string().max(200000) })
      .parse(payload);
    const dir = path.join(path.resolve(getSettings().downloadDir), 'texts');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
    const file = path.join(dir, `${sanitizeSegment(title, 80)}-${stamp}.txt`);
    fs.writeFileSync(file, content, 'utf-8');
    return { ok: true, path: file };
  });

  ipcMain.handle(IPC.namingPreview, (_e, payload: unknown) => {
    const { template, vars } = z
      .object({
        template: z.string().min(1).max(500),
        vars: z.object({
          platform: z.string().max(60),
          user_name: z.string().max(120),
          content: z.string().max(200),
          aweme_id: z.string().max(60).optional(),
          link_id: z.string().max(60).optional(),
          date_published: z.string().max(40).optional(),
          current_time: z.string().max(40).optional(),
          index: z.string().max(20).optional(),
          quality: z.string().max(20).optional(),
          extension: z.string().max(10)
        })
      })
      .parse(payload);
    return { path: renderRelativePath(template, vars) };
  });

  ipcMain.handle(IPC.sysDiagnostics, async (): Promise<DiagnosticsReport> => {
    const s = getSettings();
    const items: DiagnosticsReport['items'] = [];
    const yt = probeYtdlpEnv();
    items.push({
      key: 'venv',
      label: 'yt-dlp 解析内核',
      ok: yt.ok,
      detail: yt.ok ? yt.dir : '未安装 yt-dlp 解析内核（YouTube / B站等站点解析需要）',
      hint: yt.ok ? undefined : '点击右侧「一键安装」自动创建独立运行环境并安装 yt-dlp（需系统已有 Python 3.10+，约 15–30 秒）'
    });
    const ffDir = ffmpegToolDir();
    items.push({
      key: 'ffmpeg',
      label: 'FFmpeg 媒体引擎',
      ok: !!ffDir,
      detail: ffDir ?? 'vendor/ffmpeg 未就位',
      hint: ffDir ? undefined : '内置媒体引擎未就位：请使用完整离线安装包重新安装，或点击「重新检测」'
    });
    const ariaDir = aria2ToolDir();
    items.push({
      key: 'aria2',
      label: 'Aria2 高速/磁力引擎',
      ok: !!ariaDir,
      detail: ariaDir ?? 'vendor/aria2 未就位',
      hint: ariaDir ? undefined : '内置下载引擎未就位：仅影响磁力与 Aria2 引擎，可用离线完整版补齐'
    });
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
        label: '本地抖音解析服务',
        optional: true,
        ok: res.ok,
        detail: `HTTP ${res.status}`,
        hint: res.ok ? undefined : '可选加速服务：未启动不影响内置解析；B站 / YouTube / 直链 / 内置浏览器采集照常可用'
      });
    } catch (e) {
      items.push({
        key: 'parseService',
        label: '本地抖音解析服务',
        optional: true,
        ok: false,
        detail: e instanceof Error ? e.message : String(e),
        hint: '可选加速服务：未启动不影响内置解析；B站 / YouTube / 直链 / 内置浏览器采集照常可用'
      });
    }
    items.push({
      key: 'bridge',
      label: '扩展与嗅探本地桥',
      ok: await tcpProbe('127.0.0.1', 8722, 800),
      detail: '127.0.0.1:8722'
    });
    items.push({
      key: 'proxy',
      label: '当前网络代理',
      ok: true,
      detail:
        s.proxyMode === 'none'
          ? '直连（不使用代理）'
          : s.proxyMode === 'system'
            ? '跟随系统代理'
            : `${s.proxyMode.toUpperCase()}：${(s.proxyUrl || '未填').replace(/\/\/.*@/, '//***@')}`
    });
    return { items, checkedAt: Date.now() };
  });

  ipcMain.handle(IPC.sysRepairEnvironment, async (e, payload: unknown) => {
    const { key } = z.object({ key: z.enum(['venv', 'ffmpeg', 'aria2', 'parseService']) }).parse(payload);
    return repairEnvironment(key, (p) => {
      try {
        if (!e.sender.isDestroyed()) e.sender.send('env:repairProgress', p);
      } catch {
        // ignore
      }
    });
  });

  ipcMain.handle(IPC.appOpenExternal, async (_e, payload: unknown) => {
    const { url } = z.object({ url: z.string().min(8).max(2048) }).parse(payload);
    const check = await validatePublicHttpUrl(url);
    if (!check.ok) return { ok: false, error: `URL 校验未通过：${check.reason ?? 'unknown'}` };
    await shell.openExternal(url);
    return { ok: true };
  });
}

function registerAssetPrivacyIpc(): void {
  ipcMain.handle(IPC.assetList, () => listAssets());
  ipcMain.handle(IPC.assetUpdate, (_e, payload: unknown) => {
    const req = z
      .object({
        id: z.string().min(1),
        title: z.string().max(240).optional(),
        note: z.string().max(2000).optional(),
        tags: z.array(z.string().max(32)).max(24).optional()
      })
      .parse(payload);
    return updateAsset(req.id, { title: req.title, tags: req.tags, note: req.note });
  });
  ipcMain.handle(IPC.assetTags, (_e, payload: unknown) => {
    const req = z
      .object({
        id: z.string().min(1),
        add: z.string().max(32).optional(),
        remove: z.string().max(32).optional()
      })
      .parse(payload);
    const all = listAssets().items;
    const cur = all.find((a) => a.id === req.id);
    if (!cur) return null;
    let tags = [...cur.tags];
    if (req.add) tags.push(req.add);
    if (req.remove) tags = tags.filter((t) => t !== req.remove);
    return updateAsset(req.id, { tags });
  });
  ipcMain.handle(IPC.assetDelete, (_e, payload: unknown) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(payload);
    return { ok: deleteAsset(id) };
  });
  ipcMain.handle(IPC.assetExport, (_e, payload: unknown) => {
    const { ids } = z.object({ ids: z.array(z.string()).optional() }).parse(payload ?? {});
    return exportAssets(ids);
  });
  ipcMain.handle(IPC.assetEnsureThumb, (_e, payload: unknown) => {
    const req = z
      .object({ localPath: z.string().min(1).max(4096), atSec: z.number().nonnegative().max(86400).optional() })
      .parse(payload);
    return ensureAssetThumbnail(req.localPath, req.atSec);
  });
  ipcMain.handle(IPC.privacyReport, () => getPrivacyReport());
  ipcMain.handle(IPC.privacyClear, async (_e, payload: unknown) => {
    const { target } = z
      .object({ target: z.enum(['temp', 'logs', 'diagnostics', 'browser', 'finishedDownloads']) })
      .parse(payload);
    return clearPrivacyTarget(target);
  });
  ipcMain.handle(IPC.workerStatus, () => workerManager.status());
  ipcMain.handle(IPC.workerJournal, () => {
    try {
      const file = workerManager.journalPath;
      if (!fs.existsSync(file)) return { ok: true, journal: { jobs: {} } };
      const text = fs.readFileSync(file, 'utf8');
      return { ok: true, journal: JSON.parse(text) as unknown };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(IPC.appCreateDiagnosticBundle, (_e, payload: unknown) => {
    const extra = z
      .object({ error: z.string().max(4000).optional(), page: z.string().max(200).optional() })
      .optional()
      .parse(payload ?? {});
    return createDiagnosticBundle(extra);
  });
  ipcMain.handle(IPC.appIssueTemplate, (_e, payload: unknown) => {
    const req = z
      .object({
        title: z.string().max(200).optional(),
        description: z.string().max(4000).optional(),
        page: z.string().max(200).optional(),
        error: z.string().max(4000).optional(),
        parseUrl: z.string().max(2048).optional()
      })
      .optional()
      .parse(payload ?? {});
    return buildIssueTemplate(req);
  });
  ipcMain.handle(IPC.appOpenIssuePage, (_e, payload: unknown) => {
    const req = z
      .object({
        title: z.string().max(200).optional(),
        body: z.string().max(60000).optional(),
        description: z.string().max(4000).optional()
      })
      .parse(payload ?? {});
    return openIssuePageOnGithub(req);
  });
  ipcMain.handle(IPC.appSubmitIssue, (_e, payload: unknown) => {
    const req = z
      .object({
        title: z.string().max(200).optional(),
        body: z.string().max(60000).optional(),
        description: z.string().max(4000).optional()
      })
      .parse(payload ?? {});
    return submitIssueToGithub(req);
  });
  ipcMain.handle(IPC.appGithubAuthStatus, (_e, payload: unknown) => {
    const force = Boolean((payload as { force?: boolean } | undefined)?.force);
    return getGithubAuthStatus(force);
  });
  ipcMain.handle(IPC.appChangelog, () => getChangelog());
  ipcMain.handle(IPC.appOpenReleaseAsset, async (_e, payload: unknown) => {
    const { url } = z.object({ url: z.string().url().max(2048) }).parse(payload);
    return openExternalSafe(url);
  });
}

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
  registerBridgeAndBrowserIpc();
  registerMediaIpc();
  registerSubtitleIpc();
  registerAiAndWorkflowIpc();
  registerAppAndDiagnosticsIpc();
  registerAssetPrivacyIpc();
}
