/**
 * contextBridge 白名单 API（严禁透传 Node 能力）。
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  AiMediaKind,
  AiMediaTaskRow,
  AppSettings,
  BrowserCapturedItem,
  CreatorTaskRow,
  DiagnosticsReport,
  DownloadTaskRow,
  FlatEntry,
  MediaJobView,
  NamingPreviewVars,
  NetworkTestResult,
  ParseResult,
  ParseTaskRow,
  PromptTemplateRow,
  SubtitleCue,
  SubtitleProjectRow,
  SubtitleStyle,
  SummaryRecordRow,
  TranscribeResult
} from '../shared/types';

export interface VideoBoxApi {
  parse(url: string): Promise<{ task: ParseTaskRow; result?: ParseResult; error?: string }>;
  listExtract(req: {
    input: string;
    mode?: 'playlist' | 'channel' | 'search';
    searchPlatform?: 'youtube' | 'bilibili';
    limit?: number;
  }): Promise<{ title?: string; platform?: string; entries: FlatEntry[]; error?: string }>;
  listDownloads(): Promise<DownloadTaskRow[]>;
  createDownload(args: { parseTaskId: string; variantIndex: number; masterId?: string }): Promise<DownloadTaskRow | { error: string }>;
  createDownloadBatch(args: { parseTaskId: string; variantIndexes: number[]; masterId?: string }): Promise<DownloadTaskRow[] | { error: string }>;
  createDirectDownload(url: string): Promise<DownloadTaskRow | { error: string }>;
  pause(id: string): Promise<boolean>;
  resume(id: string): Promise<boolean>;
  cancel(id: string): Promise<boolean>;
  removeTask(id: string): Promise<boolean>;
  clearFinished(): Promise<number>;
  redo(id: string): Promise<DownloadTaskRow | { error: string }>;
  listParseHistory(): Promise<ParseTaskRow[]>;
  getSettings(): Promise<AppSettings>;
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  chooseDirectory(): Promise<string | null>;
  chooseFiles(req?: { title?: string; extensions?: string[]; multi?: boolean }): Promise<string[]>;
  readTextFile(file: string): Promise<{ content?: string; error?: string }>;
  exportLogs(): Promise<{ ok: boolean; path?: string }>;
  importCookies(): Promise<{ imported: number; cookies?: Record<string, string> }>;
  exportCookies(): Promise<{ ok: boolean; path?: string }>;
  clearCookies(): Promise<{ cookies: Record<string, string> }>;
  testProvider(req: { providerKey: string; baseUrl?: string; apiKey?: string; model?: string }): Promise<{ ok: boolean; latencyMs: number; message: string }>;
  networkTest(): Promise<NetworkTestResult>;
  openPath(p: string): Promise<{ ok: boolean; error?: string }>;
  showInFolder(p: string): Promise<{ ok: boolean; error?: string }>;
  openExternal(url: string): Promise<{ ok: boolean; error?: string }>;
  onTaskUpdate(cb: (row: DownloadTaskRow) => void): () => void;
  onParseUpdate(cb: (row: ParseTaskRow) => void): () => void;
  bridgeInfo(): Promise<{ token: string; port: number; url: string }>;
  sniffedList(): Promise<Array<{ url: string; contentType?: string; contentLength?: number; host: string; ts: number }>>;
  onSniffedUpdate(cb: (list: Array<{ url: string; contentType?: string; host: string; ts: number }>) => void): () => void;
  openCaptureBrowser(url?: string): Promise<{ ok: boolean; error?: string }>;
  captureBrowserLinks(): Promise<{ items: BrowserCapturedItem[]; pageUrl?: string; error?: string }>;
  syncBrowserCookies(): Promise<{ syncedDomains: number; cookies: Record<string, string> }>;
  onBrowserCaptured(cb: (items: BrowserCapturedItem[]) => void): () => void;
  mediaRun(req: {
    op: string;
    input: string;
    audio2?: string;
    watermarkPath?: string;
    subtitlePath?: string;
    params?: Record<string, unknown>;
  }): Promise<MediaJobView | { error: string }>;
  mediaRunPipeline(req: {
    input: string;
    steps: Array<{ op: string; params?: Record<string, unknown> }>;
  }): Promise<{ ok: boolean; outputs: string[]; finalOutput?: string; error?: string }>;
  mediaList(): Promise<MediaJobView[]>;
  mediaCancel(id: string): Promise<boolean>;
  mediaChooseInput(): Promise<string[]>;
  mediaProbe(file: string): Promise<{ durationSec: number; width: number; height: number; hasVideo: boolean; hasAudio: boolean }>;
  mediaWaveform(file: string, bars?: number): Promise<{ peaks: number[]; durationSec: number }>;
  mediaExtractFrame(file: string, atSec?: number): Promise<{ ok: boolean; path?: string; error?: string }>;
  onMediaUpdate(cb: (job: MediaJobView) => void): () => void;
  danmaku(url: string): Promise<{ srtPath?: string; count?: number; error?: string }>;
  extractOfficialSubtitles(req: { url: string; langs?: string; includeAuto?: boolean; allowDanmakuFallback?: boolean }): Promise<{
    ok: boolean;
    provider: string;
    files: string[];
    cues: SubtitleCue[];
    text: string;
    availableLangs: string[];
    error?: string;
  }>;
  smartExtractSubtitles(req: {
    url: string;
    mode?: 'smart' | 'official' | 'asr';
    asrProvider?: 'local' | 'cloud' | 'auto';
    language?: string;
    langs?: string;
  }): Promise<{
    provider: 'official' | 'local' | 'cloud';
    text: string;
    segments: Array<{ start: number; end: number; text: string; speaker?: string }>;
    audioPath?: string;
    error?: string;
  }>;
  listSubtitleProjects(): Promise<SubtitleProjectRow[]>;
  saveSubtitleProject(proj: SubtitleProjectRow): Promise<SubtitleProjectRow>;
  deleteSubtitleProject(id: string): Promise<boolean>;
  exportSubtitleFile(req: { title: string; format: 'srt' | 'vtt' | 'ass' | 'txt' | 'md' | 'json'; cues: SubtitleCue[]; style?: Partial<SubtitleStyle> }): Promise<{ ok: boolean; path?: string }>;
  parseSubtitleFile(file: string): Promise<{ cues: SubtitleCue[]; error?: string }>;
  transcribe(req: { file: string; provider?: 'local' | 'cloud' | 'auto'; language?: string }): Promise<(TranscribeResult & { error?: never }) | { error: string }>;
  transcribeUrl(req: { url: string; provider?: 'local' | 'cloud' | 'auto'; language?: string }): Promise<{
    provider: string;
    text: string;
    segments: Array<{ start: number; end: number; text: string }>;
    audioPath?: string;
    error?: string;
  }>;
  aiChat(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    translateCues?: { cues: SubtitleCue[]; targetLang?: string }
  ): Promise<{ text?: string; cues?: SubtitleCue[]; error?: string }>;
  listPrompts(): Promise<PromptTemplateRow[]>;
  savePrompt(req: { id?: string; name: string; description?: string; content: string; isSystem?: boolean; isDefault?: boolean }): Promise<PromptTemplateRow>;
  deletePrompt(id: string): Promise<boolean>;
  listSummaries(): Promise<SummaryRecordRow[]>;
  getSummary(id: string): Promise<SummaryRecordRow | null>;
  createSummary(req: {
    sourceType: 'url' | 'file' | 'text';
    sourceRef: string;
    title?: string;
    promptId?: string | null;
    onlySubtitle?: boolean;
    asrProvider?: 'local' | 'cloud' | 'auto';
    language?: string;
    downloadVideo?: boolean;
    downloadQuality?: 'lowest' | 'medium' | 'best';
  }): Promise<SummaryRecordRow>;
  regenerateSummary(id: string, promptId?: string | null): Promise<SummaryRecordRow | { error: string }>;
  askSummary(id: string, question: string): Promise<SummaryRecordRow | { error: string }>;
  deleteSummary(id: string): Promise<boolean>;
  exportSummaryMd(id: string): Promise<{ ok: boolean; path?: string; error?: string }>;
  listCreatorTasks(): Promise<CreatorTaskRow[]>;
  createCreatorTask(req: {
    platform?: string;
    creatorUrl: string;
    creatorName?: string;
    items: Array<{ url: string; title: string; durationSec?: number; coverUrl?: string }>;
  }): Promise<CreatorTaskRow>;
  runCreatorTask(req: { id: string; asrProvider?: 'local' | 'cloud' | 'auto'; language?: string }): Promise<CreatorTaskRow>;
  deleteCreatorTask(id: string): Promise<boolean>;
  listAiMediaTasks(kind?: AiMediaKind): Promise<AiMediaTaskRow[]>;
  runAiMediaTask(req: { kind: AiMediaKind; sourcePath: string; params?: Record<string, unknown> }): Promise<AiMediaTaskRow>;
  deleteAiMediaTask(id: string): Promise<boolean>;
  saveCoverAsset(parseTaskId: string): Promise<DownloadTaskRow | { error: string }>;
  saveTextAsset(req: { title: string; content: string }): Promise<{ ok: boolean; path?: string }>;
  namingPreview(template: string, vars: NamingPreviewVars): Promise<{ path: string }>;
  diagnostics(): Promise<DiagnosticsReport>;
}

const api: VideoBoxApi = {
  parse: (url) => ipcRenderer.invoke('parser:parse', { url }),
  listExtract: (req) => ipcRenderer.invoke('parser:listExtract', req),
  listDownloads: () => ipcRenderer.invoke('download:list'),
  createDownload: (args) => ipcRenderer.invoke('download:create', args),
  createDownloadBatch: (args) => ipcRenderer.invoke('download:createBatch', args),
  createDirectDownload: (url) => ipcRenderer.invoke('download:createDirect', { url }),
  pause: (id) => ipcRenderer.invoke('download:pause', { id }),
  resume: (id) => ipcRenderer.invoke('download:resume', { id }),
  cancel: (id) => ipcRenderer.invoke('download:cancel', { id }),
  removeTask: (id) => ipcRenderer.invoke('download:remove', { id }),
  clearFinished: () => ipcRenderer.invoke('download:clearFinished'),
  redo: (id) => ipcRenderer.invoke('download:redo', { id }),
  listParseHistory: () => ipcRenderer.invoke('parser:history'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  chooseDirectory: () => ipcRenderer.invoke('settings:chooseDirectory'),
  chooseFiles: (req) => ipcRenderer.invoke('app:chooseFiles', req ?? {}),
  readTextFile: (file) => ipcRenderer.invoke('app:readTextFile', { file }),
  exportLogs: () => ipcRenderer.invoke('app:exportLogs'),
  importCookies: () => ipcRenderer.invoke('settings:importCookies'),
  exportCookies: () => ipcRenderer.invoke('settings:exportCookies'),
  clearCookies: () => ipcRenderer.invoke('settings:clearCookies'),
  testProvider: (req) => ipcRenderer.invoke('settings:testProvider', req),
  networkTest: () => ipcRenderer.invoke('network:test'),
  openPath: (p) => ipcRenderer.invoke('app:openPath', { p }),
  showInFolder: (p) => ipcRenderer.invoke('app:showInFolder', { p }),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', { url }),
  onTaskUpdate: (cb) => {
    const handler = (_e: IpcRendererEvent, row: DownloadTaskRow) => cb(row);
    ipcRenderer.on('task:update', handler);
    return () => ipcRenderer.removeListener('task:update', handler);
  },
  onParseUpdate: (cb) => {
    const handler = (_e: IpcRendererEvent, row: ParseTaskRow) => cb(row);
    ipcRenderer.on('parse:update', handler);
    return () => ipcRenderer.removeListener('parse:update', handler);
  },
  bridgeInfo: () => ipcRenderer.invoke('bridge:info'),
  sniffedList: () => ipcRenderer.invoke('bridge:sniffedList'),
  onSniffedUpdate: (cb) => {
    const handler = (_e: IpcRendererEvent, list: Array<{ url: string; contentType?: string; host: string; ts: number }>) => cb(list);
    ipcRenderer.on('sniffed:update', handler);
    return () => ipcRenderer.removeListener('sniffed:update', handler);
  },
  openCaptureBrowser: (url) => ipcRenderer.invoke('browser:open', { url }),
  captureBrowserLinks: () => ipcRenderer.invoke('browser:captureLinks'),
  syncBrowserCookies: () => ipcRenderer.invoke('browser:syncCookies'),
  onBrowserCaptured: (cb) => {
    const handler = (_e: IpcRendererEvent, items: BrowserCapturedItem[]) => cb(items);
    ipcRenderer.on('browser:captured', handler);
    return () => ipcRenderer.removeListener('browser:captured', handler);
  },
  mediaRun: (req) => ipcRenderer.invoke('media:run', req),
  mediaRunPipeline: (req) => ipcRenderer.invoke('media:runPipeline', req),
  mediaList: () => ipcRenderer.invoke('media:list'),
  mediaCancel: (id) => ipcRenderer.invoke('media:cancel', { id }),
  mediaChooseInput: () => ipcRenderer.invoke('media:chooseInput'),
  mediaProbe: (file) => ipcRenderer.invoke('media:probe', { file }),
  mediaWaveform: (file, bars) => ipcRenderer.invoke('media:waveform', { file, bars }),
  mediaExtractFrame: (file, atSec) => ipcRenderer.invoke('media:extractFrame', { file, atSec }),
  onMediaUpdate: (cb) => {
    const handler = (_e: IpcRendererEvent, job: MediaJobView) => cb(job);
    ipcRenderer.on('media:update', handler);
    return () => ipcRenderer.removeListener('media:update', handler);
  },
  danmaku: (url) => ipcRenderer.invoke('subtitle:danmaku', { url }),
  extractOfficialSubtitles: (req) => ipcRenderer.invoke('subtitle:official', req),
  smartExtractSubtitles: (req) => ipcRenderer.invoke('subtitle:smartExtract', req),
  listSubtitleProjects: () => ipcRenderer.invoke('subtitle:projectList'),
  saveSubtitleProject: (proj) => ipcRenderer.invoke('subtitle:projectSave', proj),
  deleteSubtitleProject: (id) => ipcRenderer.invoke('subtitle:projectDelete', { id }),
  exportSubtitleFile: (req) => ipcRenderer.invoke('subtitle:exportFile', req),
  parseSubtitleFile: (file) => ipcRenderer.invoke('subtitle:parseFile', { file }),
  transcribe: (req) => ipcRenderer.invoke('transcribe:run', req),
  transcribeUrl: (req) => ipcRenderer.invoke('transcribe:url', req),
  aiChat: (messages, translateCues) => ipcRenderer.invoke('ai:chat', { messages, translateCues }),
  listPrompts: () => ipcRenderer.invoke('prompts:list'),
  savePrompt: (req) => ipcRenderer.invoke('prompts:save', req),
  deletePrompt: (id) => ipcRenderer.invoke('prompts:delete', { id }),
  listSummaries: () => ipcRenderer.invoke('summary:list'),
  getSummary: (id) => ipcRenderer.invoke('summary:get', { id }),
  createSummary: (req) => ipcRenderer.invoke('summary:create', req),
  regenerateSummary: (id, promptId) => ipcRenderer.invoke('summary:regenerate', { id, promptId }),
  askSummary: (id, question) => ipcRenderer.invoke('summary:ask', { id, question }),
  deleteSummary: (id) => ipcRenderer.invoke('summary:delete', { id }),
  exportSummaryMd: (id) => ipcRenderer.invoke('summary:exportMd', { id }),
  listCreatorTasks: () => ipcRenderer.invoke('creator:list'),
  createCreatorTask: (req) => ipcRenderer.invoke('creator:create', req),
  runCreatorTask: (req) => ipcRenderer.invoke('creator:run', req),
  deleteCreatorTask: (id) => ipcRenderer.invoke('creator:delete', { id }),
  listAiMediaTasks: (kind) => ipcRenderer.invoke('aiMedia:list', { kind }),
  runAiMediaTask: (req) => ipcRenderer.invoke('aiMedia:run', req),
  deleteAiMediaTask: (id) => ipcRenderer.invoke('aiMedia:delete', { id }),
  saveCoverAsset: (parseTaskId) => ipcRenderer.invoke('asset:cover', { parseTaskId }),
  saveTextAsset: (req) => ipcRenderer.invoke('asset:saveText', req),
  namingPreview: (template, vars) => ipcRenderer.invoke('naming:preview', { template, vars }),
  diagnostics: () => ipcRenderer.invoke('sys:diagnostics')
};

contextBridge.exposeInMainWorld('videobox', api);
