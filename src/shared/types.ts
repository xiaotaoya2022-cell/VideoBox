// 前后端共享类型（IPC 与任务模型）。保持纯净：不得 import electron/node 专有模块。

export type EngineId = 'ytdlp' | 'douyinApi' | 'direct' | 'm3u8' | 'aria2';
export type EditCommand = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll';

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
  /** 自带正文的文本类变体（抖音长文章 Markdown / TXT），下载时直接写入文件 */
  textContent?: string;
  /** 图片原始宽高（用于图集菜单展示尺寸） */
  width?: number;
  height?: number;
  /** 同作品多资产归档子文件夹名（如抖音图文：按作品名在平台目录下建文件夹，全部图片/原声放入其中） */
  subfolder?: string;
}

/** 内容形态：视频 | 图文（多图笔记）| 长文章 */
export type MediaKind = 'video' | 'images' | 'article';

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
  /** 内容形态（抖音：视频 / 图文 / 长文章）；缺省时由前端按 variants 推断 */
  mediaKind?: MediaKind;
  /** 长文章正文（Markdown 原文），供“复制全文 / 保存文章”使用 */
  articleMarkdown?: string;
  /** 长文章字数（约） */
  articleWords?: number;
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

export type DefaultQualityPreference = 'best' | '4k' | '2k' | '1080p' | '720p' | '540p' | 'audio';

export const QUALITY_PREF_OPTIONS: Array<{ value: DefaultQualityPreference; label: string; desc: string }> = [
  { value: 'best', label: '最高画质（平台首选）', desc: '优先选择解析结果中的最高清晰度' },
  { value: '4k', label: '4K / 2160p', desc: '优先 4K 档位，不存在则回退最高画质' },
  { value: '2k', label: '2K / 1440p', desc: '优先 2K 档位，不存在则回退最高画质' },
  { value: '1080p', label: '1080p', desc: '优先 1080p 档位，不存在则回退最高画质' },
  { value: '720p', label: '720p', desc: '优先 720p 档位，不存在则回退最高画质' },
  { value: '540p', label: '540p', desc: '优先 540p 档位，不存在则回退最高画质' },
  { value: 'audio', label: '仅音频（MP3 / 原声）', desc: '优先选择音频轨，没有音频轨时走视频转 MP3' }
];

/** 根据用户默认清晰度偏好，在解析结果中挑选最合适的档位索引；找不到精确档位时回退到第 0 档 */
export function pickPreferredVariantIndex(variants: Variant[], pref?: DefaultQualityPreference): number {
  if (!variants || variants.length === 0) return 0;
  if (!pref || pref === 'best') return 0;
  const audioExt = ['mp3', 'm4a', 'wav', 'flac', 'aac'];
  if (pref === 'audio') {
    const idx = variants.findIndex(
      (v) => v.quality.toLowerCase().includes('audio') || audioExt.includes(v.ext.toLowerCase())
    );
    return idx >= 0 ? idx : 0;
  }
  const tokens: Record<Exclude<DefaultQualityPreference, 'best' | 'audio'>, string[]> = {
    '4k': ['4k', '2160'],
    '2k': ['2k', '1440'],
    '1080p': ['1080'],
    '720p': ['720'],
    '540p': ['540', '576']
  };
  const wanted = tokens[pref];
  const idx = variants.findIndex((v) => {
    const q = v.quality.toLowerCase();
    return wanted.some((t) => q.includes(t));
  });
  return idx >= 0 ? idx : 0;
}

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

export type ShortcutActionId =
  | 'commandPalette'
  | 'focusParse'
  | 'openDownloads'
  | 'openBrowser'
  | 'toggleTheme'
  | 'openSettings';

export interface ShortcutDef {
  id: ShortcutActionId;
  label: string;
  description: string;
  defaultCombo: string;
}

export const SHORTCUT_DEFS: ShortcutDef[] = [
  { id: 'commandPalette', label: '打开 / 关闭命令面板', description: '呼出全局命令与快捷空间搜索', defaultCombo: 'Ctrl+K' },
  { id: 'focusParse', label: '聚焦链接解析输入框', description: '直达社媒下载器并聚焦解析输入框', defaultCombo: 'Ctrl+L' },
  { id: 'openDownloads', label: '打开下载管理', description: '直达下载资产列表与预览', defaultCombo: 'Ctrl+J' },
  { id: 'openBrowser', label: '打开内置嗅探浏览器', description: '打开持久化嗅探浏览器窗口', defaultCombo: 'Ctrl+B' },
  { id: 'toggleTheme', label: '切换浅色 / 深色主题', description: '在 Porcelain 浅色与 Graphite 深色之间切换', defaultCombo: 'Ctrl+Shift+D' },
  { id: 'openSettings', label: '打开设置中心', description: '跳转到设置中心', defaultCombo: 'Ctrl+,' }
];

export type ShortcutConfig = Record<ShortcutActionId, string>;

export const DEFAULT_SHORTCUTS: ShortcutConfig = Object.fromEntries(
  SHORTCUT_DEFS.map((d) => [d.id, d.defaultCombo])
) as ShortcutConfig;

export interface AppSettings {
  downloadDir: string;
  tempDir: string;
  maxDownloadQueue: number;
  chunkConcurrency: number;
  /** 默认下载清晰度偏好：单条解析与批量下载共用 */
  defaultQuality?: DefaultQualityPreference;
  namingTemplate: string;
  proxyMode: ProxyMode;
  proxyUrl: string;
  /** 分流开关：关闭某分组的手动代理（默认开） */
  proxyDomestic: boolean;
  proxyInternational: boolean;
  parseServiceUrl: string;
  parseServiceToken: string;
  uiLang: 'zh-CN' | 'en-US' | string;
  /** 界面主题：默认 Porcelain Daylight 浅色，可选 Studio Graphite 深色 */
  uiTheme: 'dark' | 'light';
  /** 关闭主窗口时最小化到系统托盘（默认开启） */
  closeToTray?: boolean;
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
  /** 全局快捷键配置（值为规范组合键，如 Ctrl+K；空字符串表示未绑定） */
  shortcuts?: Partial<ShortcutConfig>;
  /** 减弱动态效果：system 跟随系统 / on 始终开启 / off 始终关闭 */
  reduceMotion?: 'system' | 'on' | 'off';
  /** 更新通道：stable 稳定版 / beta 抢先体验版（预发布） */
  updateChannel?: 'stable' | 'beta';
  /** 启动时自动检查更新（静默，不打断使用） */
  autoCheckUpdates?: boolean;
  /** 可选：GitHub 反馈 Token（仅用于在应用内直接提交 Issue；本机 safeStorage 加密保存） */
  githubFeedbackToken?: string;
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

/** 网络测试的逐项进度事件：出口 IP 或单个站点一有结果就推送，让看板实时显示探测过程 */
export type NetworkProbeProgress =
  | {
      kind: 'ip';
      ipInfo: NonNullable<NetworkTestResult['ipInfo']>;
      aria2Proxy?: string;
    }
  | {
      kind: 'site';
      site: NetworkTestResult['sites'][number];
    }
  | {
      kind: 'done';
      result: NetworkTestResult;
    };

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
  networkProbeProgress: 'network:probe-progress',
  appOpenPath: 'app:openPath',
  appShowInFolder: 'app:showInFolder',
  appChooseFiles: 'app:chooseFiles',
  appReadTextFile: 'app:readTextFile',
  appEditCommand: 'app:editCommand',
  appExportLogs: 'app:exportLogs',
  appCheckUpdate: 'app:checkUpdate',
  windowMinimize: 'window:minimize',
  windowToggleMaximize: 'window:toggleMaximize',
  windowClose: 'window:close',
  appLiteMode: 'app:liteMode',
  windowIsMaximized: 'window:isMaximized',
  windowStateEvent: 'app:windowState',
  downloaderLoadParseState: 'downloader:loadParseState',
  downloaderSaveParseState: 'downloader:saveParseState',
  homeLoadInput: 'home:loadInput',
  homeSaveInput: 'home:saveInput',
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
  aiStreamAbort: 'ai:streamAbort',
  aiStreamEvent: 'ai:streamEvent',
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
  appCreateDiagnosticBundle: 'app:createDiagnosticBundle',
  appIssueTemplate: 'app:issueTemplate',
  appOpenIssuePage: 'app:openIssuePage',
  appGithubAuthStatus: 'app:githubAuthStatus',
  appSubmitIssue: 'app:submitIssue',
  appChangelog: 'app:changelog',
  appOpenReleaseAsset: 'app:openReleaseAsset',
  sysRepairEnvironment: 'sys:repairEnvironment',
  downloadRedo: 'download:redo',
  assetList: 'asset:list',
  assetUpdate: 'asset:update',
  assetDelete: 'asset:delete',
  assetExport: 'asset:export',
  assetEnsureThumb: 'asset:ensureThumb',
  assetTags: 'asset:tags',
  privacyReport: 'privacy:report',
  privacyClear: 'privacy:clear',
  workerStatus: 'worker:status',
  workerJournal: 'worker:journal',
  adblockGetState: 'adblock:getState',
  adblockSetEnabled: 'adblock:setEnabled',
  adblockSetList: 'adblock:setList',
  adblockAddRule: 'adblock:addRule',
  adblockRemoveRule: 'adblock:removeRule',
  adblockToggleRule: 'adblock:toggleRule',
  adblockUpdateLists: 'adblock:updateLists',
  adblockSetSiteWhitelist: 'adblock:setSiteWhitelist',
  captureAdblockState: 'capture:adblockState',
  captureReload: 'capture:reload'
} as const;

export interface AdblockListState {
  id: string;
  name: string;
  desc: string;
  group: 'core' | 'privacy' | 'china' | 'annoyance';
  enabled: boolean;
  ruleCount: number;
}

export interface AdblockRuleState {
  id: string;
  rule: string;
  enabled: boolean;
  source: 'manual' | 'picked';
  domain?: string;
  selector?: string;
  createdAt: number;
}

export interface AdblockUiState {
  enabled: boolean;
  lists: AdblockListState[];
  customRules: AdblockRuleState[];
  counts: { manual: number; picked: number; total: number };
  /** 站点白名单：这些域名下不启用广告拦截 */
  whitelist: string[];
  /** 最近一次在线更新过滤列表的时间戳（毫秒） */
  listsUpdatedAt?: number;
  engineReady: boolean;
}

export interface AdblockUpdateResult {
  ok: boolean;
  updatedFiles: number;
  failedFiles: string[];
  message: string;
  updatedAt?: number;
}

export interface AdblockUpdateResponse {
  state: AdblockUiState;
  result: AdblockUpdateResult;
}

/** 素材资产：由下载完成的产物统一沉淀，关联来源元数据、标签与下游字幕/总结 */
export interface AssetRow {
  id: string;
  downloadTaskId: string | null;
  title: string;
  platform: string | null;
  uploader: string | null;
  sourceUrl: string | null;
  coverUrl: string | null;
  mediaKind: 'video' | 'audio' | 'image' | 'text' | 'subtitle' | 'other';
  fileType: string;
  localPath: string;
  ext: string | null;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  quality: string | null;
  tags: string[];
  note: string;
  createdAt: number;
  updatedAt: number;
  /** 文件是否仍存在于磁盘（读取时实时探测） */
  exists?: boolean;
}

export interface AssetListResult {
  items: AssetRow[];
  stats: {
    total: number;
    video: number;
    audio: number;
    image: number;
    text: number;
    other: number;
    totalBytes: number;
    platforms: Array<{ platform: string; count: number }>;
    tags: Array<{ tag: string; count: number }>;
  };
}

export interface PrivacyDataEntry {
  key: string;
  label: string;
  path: string;
  exists: boolean;
  sizeBytes: number;
  files: number;
  clearable: boolean;
  note: string;
}

export interface PrivacyExternalEndpoint {
  host: string;
  purpose: string;
  dataSent: string;
  category: 'ai' | 'parse' | 'update' | 'adblock' | 'other';
  enabled: boolean;
}

export interface PrivacyReport {
  generatedAt: number;
  appVersion: string;
  dataEntries: PrivacyDataEntry[];
  endpoints: PrivacyExternalEndpoint[];
  secrets: {
    safeStorageAvailable: boolean;
    encryptedStored: boolean;
    plaintextLegacyCount: number;
    configuredProviders: Array<{ key: string; label: string; hasKey: boolean; model: string; enabled: boolean }>;
    cookiesStored: number;
    parseServiceTokenStored: boolean;
  };
  browser: {
    contextIsolation: boolean;
    nodeIntegration: boolean;
    sandbox: boolean;
    webSecurity: boolean;
    adblockEnabled: boolean;
    adblockCustomRules: number;
    adblockWhitelist: number;
    sessionPartition: string;
  };
  worker: {
    available: boolean;
    running: boolean;
    journalPath: string;
    pendingJobs: number;
  };
}

export type PrivacyClearTarget = 'temp' | 'logs' | 'diagnostics' | 'browser' | 'finishedDownloads';

export interface PrivacyClearResult {
  ok: boolean;
  freedBytes: number;
  message: string;
}

export interface DiagnosticBundleResult {
  ok: boolean;
  path?: string;
  folder?: string;
  files?: string[];
  error?: string;
}

export interface IssueTemplateResult {
  ok: boolean;
  url?: string;
  title?: string;
  body?: string;
  error?: string;
}

export interface GithubAuthStatus {
  authenticated: boolean;
  source: 'settings' | 'gh-cli' | 'env' | 'none';
  login?: string;
  detail?: string;
  error?: string;
}

export interface IssueSubmitResult {
  ok: boolean;
  url?: string;
  number?: number;
  error?: string;
}

export interface EnvRepairResult {
  ok: boolean;
  message?: string;
  error?: string;
  log?: string;
}

export interface ChangelogEntry {
  version: string;
  date: string;
  title: string;
  items: string[];
}

export interface WorkerStatus {
  available: boolean;
  running: boolean;
  pid?: number;
  journalPath: string;
  pendingJobs: number;
  version?: string;
}

export interface UpdateCheckResult {
  ok: boolean;
  currentVersion: string;
  latestVersion?: string;
  hasUpdate?: boolean;
  releaseUrl?: string;
  publishedAt?: string;
  notes?: string;
  channel?: 'stable' | 'beta';
  prerelease?: boolean;
  assets?: Array<{ name: string; url: string; size: number; kind: string }>;
  error?: string;
}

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
    /** 可选组件：未就绪不影响核心功能，不应显示为“环境有问题” */
    optional?: boolean;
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
