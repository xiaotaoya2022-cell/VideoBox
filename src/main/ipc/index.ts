/**
 * IPC 控制层：全模块受控桥接（payload 一律 zod 校验）。
 */
import { dialog, ipcMain, shell } from 'electron';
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
import { bridgeListExtract, VENV_SCRIPTS_DIR } from '../engines/ytdlp/bridge';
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
import { aria2ToolDir, ffmpegToolDir } from '../util/proc';
import { IPC, type DiagnosticsReport } from '../../shared/types';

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
    namingTemplate: z.string().min(1).max(500).optional(),
    proxyMode: z.enum(['none', 'system', 'http', 'socks5', 'manual']).optional(),
    proxyUrl: z.string().max(500).optional(),
    proxyDomestic: z.boolean().optional(),
    proxyInternational: z.boolean().optional(),
    parseServiceUrl: z.string().max(500).optional(),
    parseServiceToken: z.string().max(500).optional(),
    uiLang: z.string().max(16).optional(),
    uiTheme: z.enum(['dark', 'light']).optional(),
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
  ipcMain.handle(IPC.networkTest, () => runNetworkTest());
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
  ipcMain.handle(IPC.summaryCreate, async (_e, payload: unknown) => {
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
        downloadQuality: z.enum(['lowest', 'medium', 'best']).optional()
      })
      .parse(payload);
    return createAndRunSummary(req);
  });
  ipcMain.handle(IPC.summaryRegenerate, async (_e, payload: unknown) => {
    const { id, promptId } = z.object({ id: z.string().min(1), promptId: z.string().nullable().optional() }).parse(payload);
    try {
      return await regenerateSummary(id, promptId);
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipcMain.handle(IPC.summaryAsk, async (_e, payload: unknown) => {
    const { id, question } = z.object({ id: z.string().min(1), question: z.string().min(1).max(4000) }).parse(payload);
    try {
      return await askAboutSummary(id, question);
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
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
    const venvPython = path.join(VENV_SCRIPTS_DIR, 'python.exe');
    items.push({
      key: 'venv',
      label: 'yt-dlp 解析内核',
      ok: fs.existsSync(venvPython),
      detail: fs.existsSync(venvPython) ? venvPython : '未找到 .venv-ytdlp',
      hint: fs.existsSync(venvPython) ? undefined : '运行 scripts/setup-ytdlp.sh 安装'
    });
    const ffDir = ffmpegToolDir();
    items.push({
      key: 'ffmpeg',
      label: 'FFmpeg 媒体引擎',
      ok: !!ffDir,
      detail: ffDir ?? 'vendor/ffmpeg 未就位',
      hint: ffDir ? undefined : '运行 scripts/setup-external-tools.sh 补齐'
    });
    const ariaDir = aria2ToolDir();
    items.push({
      key: 'aria2',
      label: 'Aria2 高速/磁力引擎',
      ok: !!ariaDir,
      detail: ariaDir ?? 'vendor/aria2 未就位',
      hint: ariaDir ? undefined : '仅影响磁力与 Aria2 引擎'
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
        ok: res.ok,
        detail: `HTTP ${res.status}`,
        hint: res.ok ? undefined : '未启动时将自动走内置浏览器 Cookie + yt-dlp'
      });
    } catch (e) {
      items.push({
        key: 'parseService',
        label: '本地抖音解析服务',
        ok: false,
        detail: e instanceof Error ? e.message : String(e),
        hint: '不影响 B站 / YouTube / 直链 / 内置浏览器采集'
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

  ipcMain.handle(IPC.appOpenExternal, async (_e, payload: unknown) => {
    const { url } = z.object({ url: z.string().min(8).max(2048) }).parse(payload);
    const check = await validatePublicHttpUrl(url);
    if (!check.ok) return { ok: false, error: `URL 校验未通过：${check.reason ?? 'unknown'}` };
    await shell.openExternal(url);
    return { ok: true };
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
}
