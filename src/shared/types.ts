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
  /** 内容简介/文案（yt-dlp meta 透传，保存文案 TXT 用） */
  description?: string;
  variants: Variant[];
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
  fileType: string; // video|audio|image|cover|subtitle
  status: DownloadTaskStatus;
  progress: number; // 0-100
  downloadedBytes: number;
  totalBytes: number;
  speed: number; // bytes/s
  eta: number; // seconds
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface AppSettings {
  downloadDir: string;
  tempDir: string;
  maxDownloadQueue: number;
  chunkConcurrency: number;
  namingTemplate: string;
  proxyMode: 'system' | 'manual';
  proxyUrl: string;
  /** M2-5 分流开关：关闭某分组的 manual 代理（默认开） */
  proxyDomestic: boolean;
  proxyInternational: boolean;
  parseServiceUrl: string;
  parseServiceToken: string;
  uiLang: string;
  /** 界面主题：dark 默认（见 DECISIONS#18） */
  uiTheme: 'dark' | 'light';
  cookies: Record<string, string>; // domain -> cookie string（M2 起 UI 可编辑）
  // M6：AI/转写（全部用户自配 Key，费用用户承担）
  whisperModel: string; // base|small|medium
  asrCloudBaseUrl: string;
  asrCloudApiKey: string;
  asrCloudModel: string;
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
}

export const DEFAULT_NAMING_TEMPLATE = '{platform}/{user_name}-{content}.{ext}';

export const IPC = {
  parserParse: 'parser:parse',
  parserHistory: 'parser:history',
  downloadCreate: 'download:create',
  downloadCreateBatch: 'download:createBatch',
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
  appOpenPath: 'app:openPath',
  appShowInFolder: 'app:showInFolder',
  taskUpdate: 'task:update',
  parseUpdate: 'parse:update',
  sniffedUpdate: 'sniffed:update',
  bridgeInfo: 'bridge:info',
  bridgeSniffedList: 'bridge:sniffedList',
  mediaRun: 'media:run',
  mediaList: 'media:list',
  mediaCancel: 'media:cancel',
  mediaChooseInput: 'media:chooseInput',
  mediaProbe: 'media:probe',
  mediaUpdate: 'media:update',
  subtitleDanmaku: 'subtitle:danmaku',
  transcribeRun: 'transcribe:run',
  aiChat: 'ai:chat',
  // 第二轮：资产/诊断/命名预览/外链/重下
  assetCover: 'asset:cover',
  assetSaveText: 'asset:saveText',
  namingPreview: 'naming:preview',
  sysDiagnostics: 'sys:diagnostics',
  appOpenExternal: 'app:openExternal',
  downloadRedo: 'download:redo'
} as const;

export type MediaOpName =
  | 'convert'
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
  segments: Array<{ start: number; end: number; text: string }>;
  provider: 'local' | 'cloud';
  language?: string;
}

/** sys:diagnostics 自检结果（设置页诊断域） */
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
  quality?: string;
  extension: string;
}
