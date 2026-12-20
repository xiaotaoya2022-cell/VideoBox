// 前后端共享类型（IPC 与任务模型）。保持纯净：不得 import electron/node 专有模块。

export type EngineId = 'ytdlp' | 'douyinApi' | 'direct' | 'm3u8' | 'aria2';

export interface Variant {
  /** hd | sd | audio | cover | p1080 ... 按画质降序 */
  quality: string;
  /** 已过 SSRF 校验的公网直链（解析时校验） */
  url: string;
  ext: string;
  sizeBytes?: number;
  /** Referer/UA 等防盗链头 */
  headers?: Record<string, string>;
  engine: EngineId;
  /** 音视频分轨需 ffmpeg 合并（下载时由 yt-dlp/ffmpeg 自动处理） */
  needMerge?: boolean;
  /** 该画质对应的格式选择器（ytdlp 引擎专用） */
  formatSelector?: string;
}

export interface ParseResult {
  platform: string; // douyin|bilibili|xhs|youtube|...
  canonicalUrl: string;
  title: string;
  coverUrl?: string;
  durationSec?: number;
  uploader?: string;
  videoId?: string;
  /** 发布日期 YYYY-MM-DD */
  uploadDate?: string;
  /** 内容简介/文案（yt-dlp meta 透传，保存文案 TXT 用） */
  description?: string;
  variants: Variant[];
}

export interface FlatEntry {
  url: string;
  title: string;
  durationSec?: number;
  uploader?: string;
  coverUrl?: string;
  platform?: string;
  videoId?: string;
}

export type ParseTaskStatus = 'pending' | 'parsing' | 'done' | 'failed';
export type DownloadTaskStatus =
  | 'pending'
  | 'downloading'
  | 'paused'
  | 'done'
  | 'failed'
  | 'canceled';

export interface ParseTaskRow {
  id: string;
  batchId: string | null;
  sourceUrl: string;
  platform: string | null;
  status: ParseTaskStatus;
  resultJson: string | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface DownloadTaskRow {
  id: string;
  masterId: string | null;
  parseTaskId: string | null;
  engine: string;
  variantQuality: string;
  variantUrl: string;
  title: string;
  savePath: string;
  fileType: string; // video|audio|image|cover|subtitle|text
  status: DownloadTaskStatus;
  progress: number; // 0-100
  downloadedBytes: number;
  totalBytes: number;
  speed: number; // bytes/s
  eta: number; // seconds
  error: string | null;
  coverUrl?: string | null;
  sourceUrl?: string | null;
  startedAt?: number | null;
  finishedAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

export type ProxyMode = 'none' | 'system' | 'http' | 'socks5' | 'manual';

export interface ProviderCredential {
  enabled: boolean;
  baseUrl?: string;
  apiKey?: string;
  accessKeyId?: string;
  accessKeySecret?: string;
  region?: string;
  model?: string;
  extra?: Record<string, string>;
}

export interface ProvidersConfig {
  aliyun: ProviderCredential;
  volcengine: ProviderCredential;
  openai: ProviderCredential;
  gemini: ProviderCredential;
  deepseek: ProviderCredential;
  claude: ProviderCredential;
  ollama: ProviderCredential;
}

export interface DockNavItemConfig {
  id: string;
  visible: boolean;
  order: number;
  subItems?: Record<string, boolean>;
}

export interface AppSettings {
  downloadDir: string;
  tempDir: string;
  maxDownloadQueue: number;
  chunkConcurrency: number;
  namingTemplate: string;
  proxyMode: ProxyMode;
  proxyUrl: string;
  /** 分流开关：关闭某分组的手动代理（默认开） */
  proxyDomestic: boolean;
  proxyInternational: boolean;
  parseServiceUrl: string;
  parseServiceToken: string;
  uiLang: 'zh-CN' | 'en-US' | string;
  /** 界面主题：dark 默认，light 同步精细调校 */
  uiTheme: 'dark' | 'light';
  cookies: Record<string, string>;
  // AI / 转写配置（全部用户自配 Key，本地加密存储）
  whisperModel: string; // tiny|base|small|medium|large-v3
  asrCloudBaseUrl: string;
  asrCloudApiKey: string;
  asrCloudModel: string;
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  activeLlmProvider?: string;
  providers?: ProvidersConfig;
  dockConfig?: DockNavItemConfig[];
}

export const DEFAULT_NAMING_TEMPLATE = '{platform}/{user_name}-{content}.{ext}';

export interface PromptTemplateRow {
  id: string;
  name: string;
  description: string;
  content: string;
  isSystem: boolean;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

export interface SummaryChatItem {
  role: 'user' | 'assistant';
  content: string;
  ts: number;
}

export interface SummaryRecordRow {
  id: string;
  title: string;
  sourceType: 'url' | 'file' | 'text';
  sourceRef: string;
  videoPath: string | null;
  coverUrl: string | null;
  platform: string | null;
  durationSec: number;
  transcript: TranscriptSegment[];
  rawText: string;
  summaryMd: string;
  promptId: string | null;
  chat: SummaryChatItem[];
  status: 'pending' | 'processing' | 'done' | 'failed';
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface SubtitleCue {
  id: string;
  start: number; // seconds
  end: number; // seconds
  text: string;
  translation?: string;
}

export interface SubtitleStyle {
  fontSize: number;
  primaryColor: string;
  translationColor: string;
  outlineWidth: number;
  marginBottom: number;
  bilingual: boolean;
}

export interface SubtitleProjectRow {
  id: string;
  title: string;
  mediaPath: string;
  durationSec: number;
  cues: SubtitleCue[];
  style: SubtitleStyle;
  createdAt: number;
  updatedAt: number;
}

export interface CreatorVideoItem {
  url: string;
  title: string;
  durationSec?: number;
  coverUrl?: string;
  status: 'idle' | 'queued' | 'running' | 'done' | 'failed';
  transcriptText?: string;
  error?: string;
}

export interface CreatorTaskRow {
  id: string;
  platform: string;
  creatorUrl: string;
  creatorName: string;
  items: CreatorVideoItem[];
  status: 'pending' | 'running' | 'done' | 'failed';
  createdAt: number;
  updatedAt: number;
}

export type AiMediaKind =
  | 'video_detext'
  | 'video_erase'
  | 'image_translate'
  | 'image_erase'
  | 'image_upscale'
  | 'image_anime'
  | 'image_local';

export interface AiMediaTaskRow {
  id: string;
  kind: AiMediaKind;
  title: string;
  sourcePath: string;
  outputPath: string | null;
  params: Record<string, unknown>;
  status: 'pending' | 'running' | 'done' | 'failed';
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface NetworkTestResult {
  ipInfo: {
    ip: string;
    country: string;
    city: string;
    region: string;
    asn: string;
    isp: string;
    org: string;
    timezone: string;
    loc: string;
  } | null;
  sites: Array<{
    key: string;
    name: string;
    group: 'international' | 'domestic';
    ok: boolean;
    status: number;
    latencyMs: number;
    error?: string;
  }>;
  aria2Proxy: string;
  checkedAt: number;
}

export interface BrowserCapturedItem {
  url: string;
  title: string;
  coverUrl?: string;
  platform: string;
}

export const IPC = {
  parserParse: 'parser:parse',
  parserHistory: 'parser:history',
  parserListExtract: 'parser:listExtract',
  downloadCreate: 'download:create',
  downloadCreateBatch: 'download:createBatch',
  downloadCreateDirect: 'download:createDirect',
  downloadList: 'download:list',
  downloadPause: 'download:pause',
  downloadResume: 'download:resume',
  downloadCancel: 'download:cancel',
  downloadRemove: 'download:remove',
  downloadClearFinished: 'download:clearFinished',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  settingsChooseDir: 'settings:chooseDirectory',
  settingsImportCookies: 'settings:importCookies',
  settingsExportCookies: 'settings:exportCookies',
  settingsClearCookies: 'settings:clearCookies',
  settingsTestProvider: 'settings:testProvider',
  networkTest: 'network:test',
  appOpenPath: 'app:openPath',
  appShowInFolder: 'app:showInFolder',
  appChooseFiles: 'app:chooseFiles',
  appReadTextFile: 'app:readTextFile',
  appExportLogs: 'app:exportLogs',
  taskUpdate: 'task:update',
  parseUpdate: 'parse:update',
  sniffedUpdate: 'sniffed:update',
  bridgeInfo: 'bridge:info',
  bridgeSniffedList: 'bridge:sniffedList',
  browserOpen: 'browser:open',
  browserCaptureLinks: 'browser:captureLinks',
  browserSyncCookies: 'browser:syncCookies',
  browserCapturedEvent: 'browser:captured',
  mediaRun: 'media:run',
  mediaRunPipeline: 'media:runPipeline',
  mediaList: 'media:list',
  mediaCancel: 'media:cancel',
  mediaChooseInput: 'media:chooseInput',
  mediaProbe: 'media:probe',
  mediaWaveform: 'media:waveform',
  mediaExtractFrame: 'media:extractFrame',
  mediaUpdate: 'media:update',
  subtitleDanmaku: 'subtitle:danmaku',
  subtitleOfficial: 'subtitle:official',
  subtitleSmartExtract: 'subtitle:smartExtract',
  subtitleProjectList: 'subtitle:projectList',
  subtitleProjectSave: 'subtitle:projectSave',
  subtitleProjectDelete: 'subtitle:projectDelete',
  subtitleExportFile: 'subtitle:exportFile',
  subtitleParseFile: 'subtitle:parseFile',
  transcribeRun: 'transcribe:run',
  transcribeUrl: 'transcribe:url',
  aiChat: 'ai:chat',
  promptsList: 'prompts:list',
  promptsSave: 'prompts:save',
  promptsDelete: 'prompts:delete',
  summaryList: 'summary:list',
  summaryGet: 'summary:get',
  summaryCreate: 'summary:create',
  summaryRegenerate: 'summary:regenerate',
  summaryAsk: 'summary:ask',
  summaryDelete: 'summary:delete',
  summaryExportMd: 'summary:exportMd',
  creatorTaskList: 'creator:list',
  creatorTaskCreate: 'creator:create',
  creatorTaskRun: 'creator:run',
  creatorTaskDelete: 'creator:delete',
  aiMediaList: 'aiMedia:list',
  aiMediaRun: 'aiMedia:run',
  aiMediaDelete: 'aiMedia:delete',
  assetCover: 'asset:cover',
  assetSaveText: 'asset:saveText',
  namingPreview: 'naming:preview',
  sysDiagnostics: 'sys:diagnostics',
  appOpenExternal: 'app:openExternal',
  downloadRedo: 'download:redo'
} as const;

export type MediaOpName =
  | 'convert'
  | 'compress'
  | 'reencode'
  | 'separateAv'
  | 'audioImageMux'
  | 'delogo'
  | 'hardSub'
  | 'softSub'
  | 'trim'
  | 'concat'
  | 'crop'
  | 'watermark'
  | 'speed'
  | 'toGif'
  | 'flip'
  | 'mux'
  | 'extractAudio'
  | 'audioMix'
  | 'audioPitch'
  | 'audioEqualizer'
  | 'audioReverse'
  | 'denoise'
  | 'vocalRemoval'
  | 'addSubtitle'
  | 'image';

export interface MediaJobView {
  id: string;
  op: MediaOpName;
  label: string;
  inputs: string[];
  output: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'canceled';
  progress: number;
  error?: string;
  createdAt: number;
}

export interface TranscribeResult {
  text: string;
  segments: Array<{ start: number; end: number; text: string; speaker?: string }>;
  provider: 'local' | 'cloud' | 'official';
  language?: string;
}

/** sys:diagnostics 自检结果 */
export interface DiagnosticsReport {
  items: Array<{
    key: string;
    label: string;
    ok: boolean;
    detail: string;
    hint?: string;
  }>;
  checkedAt: number;
}

/** naming:preview 请求样例变量 */
export interface NamingPreviewVars {
  platform: string;
  user_name: string;
  content: string;
  aweme_id?: string;
  link_id?: string;
  date_published?: string;
  current_time?: string;
  index?: string;
  quality?: string;
  extension: string;
}
