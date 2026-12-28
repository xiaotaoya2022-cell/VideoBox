/**
 * 设置中心（Spatial Glass · 7 分域全量对标与超越）：
 * 1. 下载与命名：下载目录、并发数、8 变量彩色命名模板与实时彩色路径预览、恢复默认
 * 2. 网络与测速：4 种代理类型卡片 + 分流开关 + 出口 IP 详情（脱敏切换）+ 6 站点延迟测速仪 + Aria2 实际代理
 * 3. 服务商配置：云服务（阿里云/火山引擎）+ AI 服务（OpenAI/Gemini/DeepSeek/Claude/Ollama）+ 转录服务 + 本地加密存储 + 一键测试
 * 4. 总结提示词：7 套系统预设 + 自定义提示词增删改与默认设置
 * 5. Cookie 与扩展：内置浏览器同步、Netscape 导入导出清空、8722 本地桥配对信息
 * 6. 菜单与外观：自定义底部悬浮 Dock 显隐与排序（持久化 SQLite）+ 暗/亮主题 + 中/英语言
 * 7. 关于与诊断：版本信息 + 依赖全检 + 一键导出本地脱敏诊断日志
 */
import { useEffect, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Empty,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Tag
} from 'antd';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  FolderOpenOutlined,
  GlobalOutlined,
  ImportOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
  SyncOutlined,
  ThunderboltOutlined,
  BugOutlined,
  FileTextOutlined,
  ClearOutlined,
  CloudDownloadOutlined,
  CopyOutlined,
  DownOutlined,
  GithubOutlined,
  InfoCircleOutlined,
  ToolOutlined
} from '@ant-design/icons';
import {
  DEFAULT_NAMING_TEMPLATE,
  DEFAULT_SHORTCUTS,
  QUALITY_PREF_OPTIONS,
  SHORTCUT_DEFS,
  type AppSettings,
  type DockNavItemConfig,
  type NetworkTestResult,
  type PromptTemplateRow,
  type ProviderCredential,
  type ProvidersConfig,
  type ProxyMode,
  type ShortcutConfig,
  type ChangelogEntry,
  type GithubAuthStatus,
  type PrivacyReport
} from '../../shared/types';
import { DEFAULT_DOCK_CONFIG, useAppStore } from '../theme';
import { SPACE_META } from '../components/SpatialChrome';
import ShortcutRecorder from '../components/ShortcutRecorder';
import logoUrl from '../assets/logo.png';
import { copyText } from '../utils/clipboard';
import { VbIcon } from '../components/VbIcons';

type SetTab = 'download' | 'network' | 'providers' | 'prompts' | 'cookies' | 'shortcuts' | 'menu' | 'privacy' | 'about';

const NAMING_CHIPS: Array<{ token: string; label: string }> = [
  { token: '{platform}', label: '平台' },
  { token: '{user_name}', label: '作者昵称' },
  { token: '{link_id}', label: '视频 ID' },
  { token: '{date_published}', label: '发布日期' },
  { token: '{content}', label: '视频描述' },
  { token: '{current_time}', label: '当前时间' },
  { token: '{index}', label: '批量序号' },
  { token: '{quality}', label: '清晰度' }
];

const PROVIDER_LIST: Array<{
  key: keyof ProvidersConfig;
  group: 'cloud' | 'ai';
  name: string;
  desc: string;
  defaultBase: string;
  defaultModel: string;
}> = [
  { key: 'aliyun', group: 'cloud', name: '阿里云（百炼 / 图片翻译 / 万相）', desc: '千问大模型 + 图片翻译 / 擦除 / 超清 / 转动漫', defaultBase: 'https://dashscope.aliyuncs.com/compatible-mode/v1', defaultModel: 'qwen-plus' },
  { key: 'volcengine', group: 'cloud', name: '火山引擎', desc: 'AI 视频去文字 / 视频擦除 / 图像超清 / 豆包方舟', defaultBase: 'https://ark.cn-beijing.volces.com/api/v3', defaultModel: '' },
  { key: 'openai', group: 'ai', name: 'OpenAI (ChatGPT)', desc: 'GPT-4o / GPT-4o-mini / Whisper API', defaultBase: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini' },
  { key: 'gemini', group: 'ai', name: 'Google Gemini', desc: 'Gemini 2.5 Flash / Pro（OpenAI 兼容端点）', defaultBase: 'https://generativelanguage.googleapis.com/v1beta/openai', defaultModel: 'gemini-2.5-flash' },
  { key: 'deepseek', group: 'ai', name: 'DeepSeek', desc: 'DeepSeek-V3 / Reasoner 高性价比总结问答', defaultBase: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-chat' },
  { key: 'claude', group: 'ai', name: 'Anthropic Claude', desc: 'Claude 3.5 / 3.7 Sonnet 长文深度分析', defaultBase: 'https://api.anthropic.com/v1', defaultModel: 'claude-3-5-sonnet-latest' },
  { key: 'ollama', group: 'ai', name: '本地 Ollama', desc: '100% 离线本地大模型（无需 API Key）', defaultBase: 'http://127.0.0.1:11434/v1', defaultModel: 'qwen2.5:7b' }
];

// 网络测试看板的 6 个探测站点（与主进程 TEST_SITES 对应，测试进行中用于展示逐项探测态）
const NET_PROBE_SITES: Array<{ key: string; name: string; group: 'international' | 'domestic' }> = [
  { key: 'youtube', name: 'YouTube', group: 'international' },
  { key: 'twitter', name: 'X / Twitter', group: 'international' },
  { key: 'instagram', name: 'Instagram', group: 'international' },
  { key: 'douyin', name: '抖音', group: 'domestic' },
  { key: 'xhs', name: '小红书', group: 'domestic' },
  { key: 'bilibili', name: '哔哩哔哩', group: 'domestic' }
];

type NetIpInfo = NonNullable<NetworkTestResult['ipInfo']>;
type NetSiteResult = NetworkTestResult['sites'][number];

interface NetProbePhase {
  startedAt: number;
  elapsedMs: number;
  ipInfo: NetIpInfo | null;
  sites: Record<string, NetSiteResult>;
}

export default function SettingsSpace() {
  const { message, modal } = AntApp.useApp();
  const { t, subTab, mode, setMode, lang, setLang, settings, refreshSettings, diag, refreshDiag } = useAppStore();

  const [tab, setTab] = useState<SetTab>((subTab as SetTab) || 'download');
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState(false);

  // Naming preview
  const [namingPreview, setNamingPreview] = useState('');

  // Network test
  const [netResult, setNetResult] = useState<NetworkTestResult | null>(null);
  const [netTesting, setNetTesting] = useState(false);
  const [netPhase, setNetPhase] = useState<NetProbePhase | null>(null);
  const [maskIp, setMaskIp] = useState(true);

  // Provider selection
  const [selProv, setSelProv] = useState<keyof ProvidersConfig | 'asr'>('aliyun');
  const [aliyunSub, setAliyunSub] = useState<'llm' | 'img'>('llm');
  const [testingProv, setTestingProv] = useState(false);

  // Prompts
  const [prompts, setPrompts] = useState<PromptTemplateRow[]>([]);
  const [promptScope, setPromptScope] = useState<'system' | 'custom'>('system');
  const [promptModal, setPromptModal] = useState<Partial<PromptTemplateRow> | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateResult, setUpdateResult] = useState<{
    latestVersion?: string;
    hasUpdate?: boolean;
    prerelease?: boolean;
    releaseUrl?: string;
    publishedAt?: string;
    notes?: string;
    channel?: 'stable' | 'beta';
    assets?: Array<{ name: string; url: string; size: number; kind: string }>;
  } | null>(null);
  const [privacy, setPrivacy] = useState<PrivacyReport | null>(null);
  const [privacyBusy, setPrivacyBusy] = useState('');
  const [changelog, setChangelog] = useState<ChangelogEntry[]>([]);
  const [bundleBusy, setBundleBusy] = useState(false);
  // 诊断扫描过渡 & 一键修复
  const [diagBusy, setDiagBusy] = useState(false);
  const [diagPhase, setDiagPhase] = useState('');
  const [diagRevealKey, setDiagRevealKey] = useState(0);
  const [repairingKey, setRepairingKey] = useState('');
  const [repairDetail, setRepairDetail] = useState('');
  // 反馈弹窗（预填 / GitHub Token 直接提交）
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [feedbackTitle, setFeedbackTitle] = useState('');
  const [feedbackDesc, setFeedbackDesc] = useState('');
  const [feedbackBody, setFeedbackBody] = useState('');
  const [feedbackBodyTouched, setFeedbackBodyTouched] = useState(false);
  const [feedbackOpenUrl, setFeedbackOpenUrl] = useState('');
  const [feedbackResult, setFeedbackResult] = useState<{ url?: string; number?: number; attachmentName?: string; attachmentPath?: string } | null>(null);
  const [feedbackAttachment, setFeedbackAttachment] = useState<{ name: string; size: number; path: string } | null>(null);
  const [feedbackAttachmentError, setFeedbackAttachmentError] = useState('');
  const [feedbackDropActive, setFeedbackDropActive] = useState(false);
  const feedbackFileInputRef = useRef<HTMLInputElement>(null);
  const [feedbackTokenInput, setFeedbackTokenInput] = useState('');
  const [feedbackTokenSaving, setFeedbackTokenSaving] = useState(false);
  const [githubAuth, setGithubAuth] = useState<GithubAuthStatus | null>(null);
  const [githubAuthChecking, setGithubAuthChecking] = useState(false);
  const [showTokenSetup, setShowTokenSetup] = useState(false);
  // 更新日志折叠
  const [changelogOpen, setChangelogOpen] = useState<Record<string, boolean>>({});
  const [changelogMoreItems, setChangelogMoreItems] = useState<Record<string, boolean>>({});
  const [changelogShowAll, setChangelogShowAll] = useState(false);

  // Bridge info
  const [bridgeInfo, setBridgeInfo] = useState<{ token: string; port: number; url: string } | null>(null);

  useEffect(() => {
    if (subTab && ['download', 'network', 'providers', 'prompts', 'cookies', 'shortcuts', 'menu', 'privacy', 'about'].includes(subTab)) {
      setTab(subTab as SetTab);
    }
  }, [subTab]);

  useEffect(() => {
    if (tab !== 'privacy') return;
    void window.videobox.privacyReport().then(setPrivacy).catch(() => undefined);
  }, [tab]);

  // 切换设置分页时把内容滚动区复位到顶部（各分页共用同一个滚动容器）
  useEffect(() => {
    const panel = document.querySelector<HTMLElement>('.sg-panel--scroll');
    if (panel) panel.scrollTop = 0;
  }, [tab]);

  useEffect(() => {
    if (tab !== 'about') return;
    void window.videobox.appChangelog().then(setChangelog).catch(() => undefined);
  }, [tab]);

  // 更新日志默认只展开最新一版，其余折叠
  useEffect(() => {
    if (changelog.length === 0) return;
    setChangelogOpen((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      return { [changelog[0].version]: true };
    });
  }, [changelog]);

  // 反馈弹窗：标题/描述变化时自动刷新后台生成的正文预览（用户手动改过正文后不再覆盖）
  useEffect(() => {
    if (!feedbackOpen || feedbackBodyTouched) return;
    let alive = true;
    const timer = setTimeout(() => {
      void window.videobox
        .issueTemplate({
          title: feedbackTitle.trim() || undefined,
          description: feedbackDesc.trim() || undefined,
          page: 'settings-about'
        })
        .then((r) => {
          if (!alive || !r.ok) return;
          if (r.body !== undefined) setFeedbackBody(r.body);
          if (r.url) setFeedbackOpenUrl(r.url);
        })
        .catch(() => undefined);
    }, 260);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [feedbackOpen, feedbackTitle, feedbackDesc, feedbackBodyTouched]);

  // 反馈弹窗打开时拦截全局拖放：避免把 .zip 拖到弹窗外被 Chromium 当成导航打开，同时给松手落点做兜底
  useEffect(() => {
    if (!feedbackOpen) return;
    const prevent = (e: DragEvent): void => {
      e.preventDefault();
    };
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
      setFeedbackDropActive(false);
    };
  }, [feedbackOpen]);

  useEffect(() => {
    if (settings) setDraft(structuredClone(settings));
  }, [settings]);

  useEffect(() => {
    void window.videobox.listPrompts().then(setPrompts).catch(() => undefined);
    void window.videobox.bridgeInfo().then(setBridgeInfo).catch(() => undefined);
  }, []);

  useEffect(() => {
    const tpl = draft?.namingTemplate;
    if (!tpl) return;
    void window.videobox
      .namingPreview(tpl, {
        platform: 'youtube',
        user_name: 'creator',
        content: 'sample-video',
        link_id: 'aqzKEbpKQ',
        aweme_id: 'aqzKEbpKQ',
        date_published: '2026-12-20',
        current_time: '2026-12-20_14-30-00',
        index: '01',
        quality: '1080p',
        extension: 'mp4'
      })
      .then((r) => setNamingPreview(r.path))
      .catch(() => setNamingPreview(''));
  }, [draft?.namingTemplate]);

  const saveDraft = async (override?: Partial<AppSettings>) => {
    if (!draft) return;
    setSaving(true);
    try {
      const next = { ...draft, ...override };
      await window.videobox.setSettings(next);
      await refreshSettings();
      message.success(t('设置已保存', 'Settings saved'));
    } catch (e) {
      message.error(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const runNetProbe = async () => {
    if (netTesting) return;
    setNetTesting(true);
    const startedAt = Date.now();
    setNetPhase({ startedAt, elapsedMs: 0, ipInfo: null, sites: {} });
    // 订阅主进程逐项进度：出口 IP / 每个站点一有结果就实时填充，而不是空等后一次性弹出
    const off = window.videobox.onNetworkProbeProgress?.((p) => {
      setNetPhase((prev) => {
        const base = prev ?? { startedAt, elapsedMs: 0, ipInfo: null, sites: {} };
        if (p.kind === 'ip') return { ...base, ipInfo: p.ipInfo };
        if (p.kind === 'site') {
          return { ...base, sites: { ...base.sites, [p.site.key]: p.site } };
        }
        return base;
      });
    });
    const timer = setInterval(() => {
      setNetPhase((prev) => (prev ? { ...prev, elapsedMs: Date.now() - startedAt } : prev));
    }, 100);
    try {
      const r = await window.videobox.networkTest();
      setNetResult(r);
    } catch (e) {
      message.error(e instanceof Error ? e.message : '测速失败');
    } finally {
      clearInterval(timer);
      off?.();
      setNetTesting(false);
      // 结果面板接管展示，稍作停留让最后一格的填充动画收尾
      window.setTimeout(() => setNetPhase(null), 260);
    }
  };

  const updateProviderField = (key: keyof ProvidersConfig, patch: Partial<ProviderCredential>) => {
    if (!draft?.providers) return;
    setDraft({
      ...draft,
      providers: {
        ...draft.providers,
        [key]: { ...draft.providers[key], ...patch }
      }
    });
  };

  const formatMaskedIp = (ip: string) => {
    if (!maskIp || !ip) return ip || '-';
    const parts = ip.split('.');
    if (parts.length === 4) return `${parts[0]}.****.${parts[3]}`;
    return ip.slice(0, 6) + '****';
  };

  const moveDockItem = (idx: number, dir: -1 | 1) => {
    if (!draft) return;
    const list = [...(draft.dockConfig ?? DEFAULT_DOCK_CONFIG)].sort((a, b) => a.order - b.order);
    const target = idx + dir;
    if (target < 0 || target >= list.length) return;
    const tmp = list[idx];
    list[idx] = list[target];
    list[target] = tmp;
    const reordered: DockNavItemConfig[] = list.map((item, i) => ({ ...item, order: i }));
    setDraft({ ...draft, dockConfig: reordered });
  };

  if (!draft) return null;

  const previewSegments = namingPreview.split(/[\\/]/);
  const previewDir = previewSegments.length > 1 ? previewSegments.slice(0, -1).join('/') : '';
  const previewFile = previewSegments[previewSegments.length - 1] || '';
  const previewDot = previewFile.lastIndexOf('.');
  const previewStem = previewDot > 0 ? previewFile.slice(0, previewDot) : previewFile;
  const previewExt = previewDot > 0 ? previewFile.slice(previewDot) : '';

  // 快捷键草稿：缺省值回退默认配置，清空值为 ''（未绑定）
  const effShortcuts: ShortcutConfig = { ...DEFAULT_SHORTCUTS };
  if (draft?.shortcuts) {
    for (const def of SHORTCUT_DEFS) {
      const v = draft.shortcuts[def.id];
      if (typeof v === 'string') effShortcuts[def.id] = v;
    }
  }

  // ---------- 诊断扫描：至少展示 760ms 的过程动效，避免点一下瞬间出结果显得卡顿 ----------
  const runDiag = async (): Promise<void> => {
    if (diagBusy) return;
    setDiagBusy(true);
    setRepairDetail('');
    const phases = ['检测 yt-dlp 解析内核…', '检测 FFmpeg / Aria2 媒体引擎…', '探测本地抖音解析服务…', '检查扩展桥与网络代理…'];
    let idx = 0;
    setDiagPhase(phases[0]);
    const timer = setInterval(() => {
      idx = (idx + 1) % phases.length;
      setDiagPhase(phases[idx]);
    }, 340);
    try {
      await Promise.all([refreshDiag(), new Promise((resolve) => setTimeout(resolve, 760))]);
    } finally {
      clearInterval(timer);
      setDiagBusy(false);
      setDiagPhase('');
      setDiagRevealKey((k) => k + 1);
    }
  };

  // ---------- 一键修复环境（yt-dlp 安装到 userData/runtime/ytdlp-env，即时生效） ----------
  const repairEnv = async (key: string): Promise<void> => {
    if (repairingKey) return;
    setRepairingKey(key);
    setRepairDetail(key === 'venv' ? '正在准备安装 yt-dlp…' : '正在重新检测…');
    const off = window.videobox.onEnvRepairProgress((p) => {
      if (p.key === key && p.detail) setRepairDetail(p.detail);
    });
    try {
      const r = await window.videobox.repairEnvironment({ key });
      if (r.ok) {
        message.success(r.message || '环境修复完成', 4);
        await refreshDiag();
        setDiagRevealKey((k) => k + 1);
      } else {
        message.error(r.error || '修复失败', 6);
        setRepairDetail(r.error || '修复失败');
        if (r.log) console.warn('[envRepair]', r.log);
      }
    } catch (e) {
      message.error(`修复失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      off();
      setRepairingKey('');
      setRepairDetail('');
    }
  };

  // ---------- GitHub Issue 反馈弹窗 ----------
  const refreshGithubAuth = async (force = false): Promise<GithubAuthStatus | null> => {
    setGithubAuthChecking(true);
    try {
      const s = await window.videobox.githubAuthStatus(force);
      setGithubAuth(s);
      return s;
    } catch (e) {
      const failed: GithubAuthStatus = {
        authenticated: false,
        source: 'none',
        error: e instanceof Error ? e.message : String(e)
      };
      setGithubAuth(failed);
      return failed;
    } finally {
      setGithubAuthChecking(false);
    }
  };

  const openFeedbackModal = async (): Promise<void> => {
    setFeedbackOpen(true);
    setFeedbackResult(null);
    setFeedbackTitle('');
    setFeedbackDesc('');
    setFeedbackBody('');
    setFeedbackOpenUrl('');
    setFeedbackBodyTouched(false);
    setFeedbackAttachment(null);
    setFeedbackAttachmentError('');
    setFeedbackDropActive(false);
    setShowTokenSetup(false);
    setGithubAuth(null);
    void refreshGithubAuth(true);
    try {
      const r = await window.videobox.issueTemplate({ page: 'settings-about' });
      if (r.ok) {
        setFeedbackTitle(r.title || '');
        setFeedbackBody(r.body || '');
        setFeedbackOpenUrl(r.url || '');
      }
    } catch {
      // 用户仍可手写标题与正文
    }
  };

  const fmtFeedbackFileSize = (n: number): string =>
    n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

  // 接收拖入 / 选择的诊断包：校验 + 明确的内联与 Toast 视觉反馈
  const acceptFeedbackFile = (file: File | null): void => {
    setFeedbackDropActive(false);
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (ext !== 'zip') {
      setFeedbackAttachment(null);
      const reason = `仅支持脱敏诊断包 .zip（收到的是 ${ext ? `.${ext}` : '未知类型'}：${file.name}）`;
      setFeedbackAttachmentError(reason);
      message.error(reason, 3);
      return;
    }
    if (file.size > 150 * 1024 * 1024) {
      setFeedbackAttachment(null);
      const reason = `文件过大（${fmtFeedbackFileSize(file.size)}），诊断包上限 150 MB`;
      setFeedbackAttachmentError(reason);
      message.error(reason, 3);
      return;
    }
    let absPath = '';
    try {
      absPath =
        window.videobox.getPathForFile?.(file) ||
        (file as File & { path?: string }).path ||
        '';
    } catch {
      absPath = '';
    }
    setFeedbackAttachmentError('');
    setFeedbackAttachment({ name: file.name, size: file.size, path: absPath });
    message.success({ content: `已附加诊断包：${file.name}（${fmtFeedbackFileSize(file.size)}）`, duration: 2.4 });
  };

  const onFeedbackDrop = (e: ReactDragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.stopPropagation();
    setFeedbackDropActive(false);
    const file = e.dataTransfer?.files?.[0] ?? null;
    if (file) acceptFeedbackFile(file);
  };

  const saveFeedbackToken = async (clear = false): Promise<void> => {
    const val = clear ? '' : feedbackTokenInput.trim();
    if (!clear && !val) {
      message.warning('请先粘贴 GitHub Token');
      return;
    }
    setFeedbackTokenSaving(true);
    try {
      await window.videobox.setSettings({ githubFeedbackToken: val });
      await refreshSettings();
      if (draft) setDraft({ ...draft, githubFeedbackToken: val });
      setFeedbackTokenInput('');
      message.success(clear ? '已清除 GitHub Feedback Token' : 'GitHub Token 已加密保存（仅本机可用）');
      void refreshGithubAuth(true);
    } catch (e) {
      message.error(`保存 Token 失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setFeedbackTokenSaving(false);
    }
  };

  const openGithubPrefill = async (): Promise<void> => {
    const r = await window.videobox.openIssuePage({ title: feedbackTitle, body: feedbackBody });
    if (!r.ok) {
      void copyText(feedbackBody);
      message.warning(`系统浏览器打开失败（${r.error || '未知原因'}），已复制正文，可手动前往 GitHub 新建 Issue 粘贴`);
    } else if (feedbackAttachment) {
      message.success(
        `已打开 GitHub 新建页：请把诊断包「${feedbackAttachment.name}」拖入 Issue 正文框${
          feedbackAttachment.path ? '（可点附件区「定位文件」打开所在文件夹）' : ''
        }`,
        5
      );
    } else {
      message.success('已在浏览器打开 GitHub 新建 Issue 页面');
    }
  };

  const submitFeedbackDirect = async (): Promise<void> => {
    if (!feedbackTitle.trim()) {
      message.warning('请填写问题标题');
      return;
    }
    let auth = githubAuth;
    if (!auth?.authenticated) {
      auth = await refreshGithubAuth(true);
    }
    if (!auth?.authenticated) {
      setShowTokenSetup(true);
      message.warning(
        auth?.error
          ? `无法直接提交：${auth.error}。请检查本机 GitHub CLI 登录，或展开手动 Token 设置，也可使用「打开 GitHub 预填页」。`
          : '未检测到可用的 GitHub 身份：请展开手动 Token 设置，或使用「打开 GitHub 预填页」。',
        5
      );
      return;
    }
    setFeedbackBusy(true);
    try {
      const attached = feedbackAttachment;
      const bodyForSubmit = attached
        ? `${feedbackBody}\n\n### 诊断包附件\n> 已在本机附加：\`${attached.name}\`（${fmtFeedbackFileSize(attached.size)}）。GitHub REST API 不支持上传二进制附件，由提交者在 Issue 创建后手动拖入评论区。`
        : feedbackBody;
      const r = await window.videobox.submitIssue({ title: feedbackTitle, body: bodyForSubmit });
      if (r.ok) {
        setFeedbackResult({
          url: r.url,
          number: r.number,
          attachmentName: attached?.name,
          attachmentPath: attached?.path
        });
        message.success(`已直接提交到 GitHub${r.number ? ` #${r.number}` : ''}`, 4);
      } else {
        message.error(r.error || '提交失败', 6);
      }
    } catch (e) {
      message.error(`提交失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setFeedbackBusy(false);
    }
  };

  return (
    <div className="sg-container">
      <div className="sg-space-head">
        <div>
          <h1 className="sg-title">{t('设置中心', 'Settings')}</h1>
          <p className="sg-subtitle">
            {t('下载命名、网络代理测速、多服务商加密配置、提示词模板、Cookie、系统托盘与 Dock 定制', 'Download, proxy speed test, encrypted BYOK providers, prompts, tray & Dock customization')}
          </p>
        </div>

        <div className="sg-subtabs">
          {(
            [
              ['download', '下载设置'],
              ['network', '网络设置'],
              ['providers', '服务商配置'],
              ['prompts', '总结提示词'],
              ['cookies', 'Cookie / 扩展'],
              ['shortcuts', '快捷键'],
              ['menu', '菜单与外观'],
              ['privacy', '隐私与安全'],
              ['about', '关于与诊断']
            ] as Array<[SetTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              data-testid={`settings-tab-${id}`}
              className={`sg-subtab ${tab === id ? 'active' : ''}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="sg-panel sg-panel--scroll sg-settings-scroll">
      {/* ================= TAB 1: 下载与命名 ================= */}
      {tab === 'download' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>下载位置</div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>选择文件下载后的默认存储根目录</div>
              </div>
              <Space>
                <Button
                  onClick={async () => {
                    const dir = await window.videobox.chooseDirectory();
                    if (dir) setDraft({ ...draft, downloadDir: dir });
                  }}
                >
                  选择目录
                </Button>
                <Button icon={<FolderOpenOutlined />} onClick={() => void window.videobox.openPath(draft.downloadDir)}>
                  打开文件夹
                </Button>
              </Space>
            </div>
            <Input allowClear value={draft.downloadDir} onChange={(e) => setDraft({ ...draft, downloadDir: e.target.value })} />
            <Space wrap size={24} style={{ marginTop: 4 }}>
              <span style={{ fontSize: 13 }}>
                最大同时下载数：<InputNumber min={1} max={10} value={draft.maxDownloadQueue} onChange={(v) => setDraft({ ...draft, maxDownloadQueue: v ?? 3 })} style={{ width: 70 }} />
              </span>
              <span style={{ fontSize: 13 }}>
                分片并发数：<InputNumber min={1} max={16} value={draft.chunkConcurrency} onChange={(v) => setDraft({ ...draft, chunkConcurrency: v ?? 4 })} style={{ width: 70 }} />
              </span>
              <span style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                默认下载清晰度：
                <Select
                  size="small"
                  data-testid="default-quality-select"
                  value={draft.defaultQuality ?? 'best'}
                  onChange={(v) => setDraft({ ...draft, defaultQuality: v })}
                  style={{ width: 210 }}
                  options={QUALITY_PREF_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                />
              </span>
            </Space>
            <div style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>
              单条解析会按此偏好预选对应清晰度档位（找不到该档位时回退最高画质）；批量下载默认沿用此偏好，也可在批量页面临时切换。
            </div>
          </div>

          <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>文件命名规则</div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>通过 8 个变量组合自定义下载文件的目录结构与文件名（「/」为文件夹分隔符）</div>
              </div>
              <Button onClick={() => setDraft({ ...draft, namingTemplate: DEFAULT_NAMING_TEMPLATE })}>恢复默认</Button>
            </div>

            <Input
              allowClear
              data-testid="naming-template-input"
              value={draft.namingTemplate}
              onChange={(e) => setDraft({ ...draft, namingTemplate: e.target.value })}
            />

            <div>
              <div style={{ fontSize: 12, color: 'var(--sg-text-3)', marginBottom: 8 }}>快捷插入变量（点击追加）</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
                {NAMING_CHIPS.map((c) => (
                  <div
                    key={c.token}
                    className="sg-well"
                    onClick={() => setDraft({ ...draft, namingTemplate: `${draft.namingTemplate}${c.token}` })}
                    style={{ padding: '6px 11px', cursor: 'pointer', textAlign: 'center' }}
                  >
                    <div className="vb-mono" style={{ fontSize: 12, color: 'var(--sg-accent)', fontWeight: 600 }}>{c.token}</div>
                    <div style={{ fontSize: 11, color: 'var(--sg-text-3)' }}>{c.label}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Colored Segmented Real-time Path Preview */}
            <div className="sg-well" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>实时预览</div>
              <div className="vb-mono" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, fontSize: 13 }}>
                {previewDir && (
                  <>
                    <span style={{ padding: '2px 8px', borderRadius: 6, background: 'rgba(52,211,153,0.16)', color: 'var(--sg-ok)' }}>
                      {previewDir}
                    </span>
                    <span style={{ color: 'var(--sg-text-3)' }}>/</span>
                  </>
                )}
                <span style={{ padding: '2px 8px', borderRadius: 6, background: 'rgba(251,191,36,0.16)', color: 'var(--sg-warn)' }}>
                  {previewStem}
                </span>
                <span style={{ color: 'var(--sg-accent)', fontWeight: 700 }}>{previewExt}</span>
              </div>
              <div className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
                下载位置/{namingPreview.replace(/\\/g, '/')}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button className="sg-primary-btn" disabled={saving} onClick={() => void saveDraft()}>
                <SaveOutlined /> 保存设置
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: 网络设置与实时测速仪 ================= */}
      {tab === 'network' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gap: 16 }}>
          {/* Left: 4 Proxy Mode Cards */}
          <div className="sg-glass" style={{ gridColumn: 'span 6', padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>代理类型</div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>选择客户端解析与下载时的网络访问方式</div>
              </div>
              <button className="sg-primary-btn" disabled={saving} onClick={() => void saveDraft()}>
                保存
              </button>
            </div>

            <Alert
              type="info"
              showIcon
              message="国内外网络分流：解析国内平台（B站、抖音等）时建议保持代理工具为规则/PAC 模式，或直接关闭下方「国内平台走手动代理」开关。"
            />

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {(
                [
                  ['none', '不使用代理', '所有请求直接访问网络'],
                  ['system', '跟随系统设置', '沿用当前操作系统代理'],
                  ['http', 'HTTP / HTTPS 代理', '手动指定 HTTP(S) 代理地址'],
                  ['socks5', 'SOCKS5 代理', '手动指定 SOCKS5 代理地址']
                ] as Array<[ProxyMode, string, string]>
              ).map(([m, title, desc]) => {
                const active = draft.proxyMode === m || (m === 'http' && draft.proxyMode === 'manual');
                return (
                  <div
                    key={m}
                    onClick={() => setDraft({ ...draft, proxyMode: m })}
                    className="sg-well"
                    style={{
                      padding: 14,
                      cursor: 'pointer',
                      borderColor: active ? 'var(--sg-accent)' : undefined,
                      background: active ? 'var(--sg-accent-soft)' : undefined
                    }}
                  >
                    <div style={{ fontWeight: 650, fontSize: 13.5 }}>{title}</div>
                    <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginTop: 4 }}>{desc}</div>
                  </div>
                );
              })}
            </div>

            {(draft.proxyMode === 'http' || draft.proxyMode === 'socks5' || draft.proxyMode === 'manual') && (
              <div className="sg-well" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>
                    代理地址（如 {draft.proxyMode === 'socks5' ? 'socks5://127.0.0.1:7890' : 'http://127.0.0.1:7890'}）
                  </div>
                  <Input
                    allowClear
                    value={draft.proxyUrl}
                    onChange={(e) => setDraft({ ...draft, proxyUrl: e.target.value })}
                    placeholder="http://127.0.0.1:7890"
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span>海外站点走代理（YouTube / X / TikTok）</span>
                  <Switch checked={draft.proxyInternational} onChange={(v) => setDraft({ ...draft, proxyInternational: v })} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span>国内站点走代理（抖音 / B站 / 小红书）</span>
                  <Switch checked={draft.proxyDomestic} onChange={(v) => setDraft({ ...draft, proxyDomestic: v })} />
                </div>
              </div>
            )}
          </div>

          {/* Right: Live Exit IP + 6-Site Latency Benchmark */}
          <div className="sg-glass" style={{ gridColumn: 'span 6', padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>网络测试看板</div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>实时检测出口 IP 与海外/国内 6 大站点延迟</div>
              </div>
              <button
                className={`sg-primary-btn sg-netprobe-btn ${netTesting ? 'is-probing' : ''}`}
                data-testid="net-probe-btn"
                disabled={netTesting}
                onClick={() => void runNetProbe()}
              >
                {netTesting ? (
                  <>
                    <span className="sg-probe-spinner" aria-hidden="true" />
                    <span>
                      测速中 <span className="vb-num">{((netPhase?.elapsedMs ?? 0) / 1000).toFixed(1)}s</span>
                    </span>
                  </>
                ) : (
                  <>
                    <ThunderboltOutlined /> 开始 / 重新测试
                  </>
                )}
              </button>
            </div>

            {netTesting && netPhase ? (
              <div className="sg-netprobe-live" data-testid="net-probe-live">
                {/* 探测中的动态示意：雷达点 + 扫描进度条 + 实时计数与计时 */}
                <div className="sg-netprobe-status">
                  <span className="sg-probe-radar" aria-hidden="true" />
                  <span className="sg-netprobe-label">正在探测出口 IP 与 6 个站点…</span>
                  <span className="vb-mono sg-netprobe-count">
                    {Object.keys(netPhase.sites).length}/6 站点 · {(netPhase.elapsedMs / 1000).toFixed(1)}s
                  </span>
                </div>
                <div className="sg-probe-bar" aria-hidden="true">
                  <i />
                </div>

                {netPhase.ipInfo ? (
                  <div className="sg-well sg-probe-pop" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Space>
                        <Tag color="cyan" className="vb-mono">{netPhase.ipInfo.country || '--'}</Tag>
                        <span style={{ fontWeight: 650 }}>
                          {netPhase.ipInfo.city} {netPhase.ipInfo.region}
                        </span>
                      </Space>
                      <span className="sg-badge-accent">出口 IP 已解析</span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <div>
                        <span style={{ color: 'var(--sg-text-3)' }}>IP：</span>
                        <span className="vb-mono">
                          {maskIp ? netPhase.ipInfo.ip.split('.').map((p, i) => (i === 1 || i === 2 ? '****' : p)).join('.') : netPhase.ipInfo.ip}
                        </span>
                      </div>
                      <div><span style={{ color: 'var(--sg-text-3)' }}>服务商：</span><span>{netPhase.ipInfo.isp || '-'}</span></div>
                      <div><span style={{ color: 'var(--sg-text-3)' }}>自治域：</span><span className="vb-mono">{netPhase.ipInfo.asn || '-'}</span></div>
                      <div><span style={{ color: 'var(--sg-text-3)' }}>时区：</span><span className="vb-mono">{netPhase.ipInfo.timezone || '-'}</span></div>
                    </div>
                  </div>
                ) : (
                  <div className="sg-well sg-probe-skeleton" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: 'var(--sg-text-2)' }}>
                      <span className="sg-probe-dots" aria-hidden="true"><i /><i /><i /></span>
                      正在解析出口 IP（正在通过当前代理线路查询）…
                    </div>
                    <div className="sg-sk-line" style={{ width: '46%' }} />
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <div className="sg-sk-line" /><div className="sg-sk-line" /><div className="sg-sk-line" /><div className="sg-sk-line" />
                    </div>
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  {NET_PROBE_SITES.map((site) => {
                    const r = netPhase.sites[site.key];
                    if (!r) {
                      return (
                        <div key={site.key} className="sg-well sg-probe-tile is-pending">
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontWeight: 600, fontSize: 13 }}>{site.name}</span>
                            <span className="sg-probe-dots" aria-hidden="true"><i /><i /><i /></span>
                          </div>
                          <div className="sg-sk-line" style={{ marginTop: 9, width: '58%' }} />
                        </div>
                      );
                    }
                    return (
                      <div
                        key={site.key}
                        className="sg-well sg-probe-pop sg-probe-tile"
                        style={{ borderColor: r.ok ? 'rgba(52,211,153,0.35)' : 'rgba(251,113,133,0.38)' }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontWeight: 600, fontSize: 13 }}>{r.name}</span>
                          <span style={{ fontSize: 11.5, color: r.ok ? 'var(--sg-ok)' : 'var(--sg-err)', fontWeight: 600 }}>
                            {r.ok ? '可连接' : '不可达'}
                          </span>
                        </div>
                        <div className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)', marginTop: 4 }}>
                          HTTP {r.status || '-'} · 延迟 {r.latencyMs}ms
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <>
            {netResult?.ipInfo ? (
              <div className="sg-well" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12.5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Space>
                    <Tag color="cyan" className="vb-mono">{netResult.ipInfo.country || '--'}</Tag>
                    <span style={{ fontWeight: 650 }}>
                      {netResult.ipInfo.city} {netResult.ipInfo.region}
                    </span>
                  </Space>
                  <Button
                    size="small"
                    type="text"
                    icon={maskIp ? <EyeOutlined /> : <EyeInvisibleOutlined />}
                    onClick={() => setMaskIp((m) => !m)}
                  >
                    {maskIp ? '显示完整 IP' : '隐藏 IP'}
                  </Button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div><span style={{ color: 'var(--sg-text-3)' }}>IP：</span><span className="vb-mono">{formatMaskedIp(netResult.ipInfo.ip)}</span></div>
                  <div><span style={{ color: 'var(--sg-text-3)' }}>自治域：</span><span className="vb-mono">{netResult.ipInfo.asn || '-'}</span></div>
                  <div><span style={{ color: 'var(--sg-text-3)' }}>服务商：</span><span>{netResult.ipInfo.isp || '-'}</span></div>
                  <div><span style={{ color: 'var(--sg-text-3)' }}>时区：</span><span className="vb-mono">{netResult.ipInfo.timezone || '-'}</span></div>
                  <div><span style={{ color: 'var(--sg-text-3)' }}>经纬度：</span><span className="vb-mono">{netResult.ipInfo.loc || '-'}</span></div>
                </div>
              </div>
            ) : (
              <div className="sg-well" style={{ padding: 18, textAlign: 'center', fontSize: 12.5, color: 'var(--sg-text-3)' }}>
                点击右上角「开始测试」获取当前出口 IP、地理位置与 6 大平台连通状态
              </div>
            )}

            {netResult && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  {netResult.sites.map((site) => (
                    <div
                      key={site.key}
                      className="sg-well"
                      style={{
                        padding: '10px 12px',
                        borderColor: site.ok ? 'rgba(52,211,153,0.35)' : 'rgba(251,113,133,0.38)'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{site.name}</span>
                        <span style={{ fontSize: 11.5, color: site.ok ? 'var(--sg-ok)' : 'var(--sg-err)', fontWeight: 600 }}>
                          {site.ok ? '可连接' : '不可达'}
                        </span>
                      </div>
                      <div className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)', marginTop: 4 }}>
                        HTTP {site.status || '-'} · 延迟 {site.latencyMs}ms
                      </div>
                    </div>
                  ))}
                </div>
                <div className="sg-well vb-mono" style={{ padding: '8px 12px', fontSize: 12, color: 'var(--sg-text-2)' }}>
                  Aria2 实际生效代理：{netResult.aria2Proxy}
                </div>
              </>
            )}
              </>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 3: 服务商配置（BYOK 本地加密） ================= */}
      {tab === 'providers' && (
        <div className="sg-glass" style={{ padding: 20, display: 'grid', gridTemplateColumns: '240px 1fr', gap: 20 }}>
          {/* Left Provider Rail */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, borderRight: '1px solid var(--sg-border-soft)', paddingRight: 14 }}>
            <div style={{ fontSize: 11.5, color: 'var(--sg-text-3)', padding: '4px 8px' }}>云服务</div>
            {PROVIDER_LIST.filter((p) => p.group === 'cloud').map((p) => (
              <div
                key={p.key}
                onClick={() => setSelProv(p.key)}
                className="sg-well"
                data-vb-list-row="true"
                style={{
                  padding: '9px 12px',
                  cursor: 'pointer',
                  fontSize: 13,
                  borderColor: selProv === p.key ? 'var(--sg-accent)' : undefined,
                  background: selProv === p.key ? 'var(--sg-accent-soft)' : undefined,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <span>{p.name.split('（')[0]}</span>
                {draft.providers?.[p.key]?.enabled && <span className="sg-dot ok" />}
              </div>
            ))}
            <div style={{ fontSize: 11.5, color: 'var(--sg-text-3)', padding: '10px 8px 4px' }}>AI 大模型服务</div>
            {PROVIDER_LIST.filter((p) => p.group === 'ai').map((p) => (
              <div
                key={p.key}
                onClick={() => setSelProv(p.key)}
                className="sg-well"
                data-vb-list-row="true"
                style={{
                  padding: '9px 12px',
                  cursor: 'pointer',
                  fontSize: 13,
                  borderColor: selProv === p.key ? 'var(--sg-accent)' : undefined,
                  background: selProv === p.key ? 'var(--sg-accent-soft)' : undefined,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <span>{p.name}</span>
                {draft.providers?.[p.key]?.enabled && <span className="sg-dot ok" />}
              </div>
            ))}
            <div style={{ fontSize: 11.5, color: 'var(--sg-text-3)', padding: '10px 8px 4px' }}>语音转录引擎</div>
            <div
              onClick={() => setSelProv('asr')}
              className="sg-well"
              data-vb-list-row="true"
              style={{
                padding: '9px 12px',
                cursor: 'pointer',
                fontSize: 13,
                borderColor: selProv === 'asr' ? 'var(--sg-accent)' : undefined,
                background: selProv === 'asr' ? 'var(--sg-accent-soft)' : undefined
              }}
            >
              本地 Whisper & 云端 ASR
            </div>
          </div>

          {/* Right Provider Form */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Alert
              type="info"
              icon={<SafetyCertificateOutlined />}
              showIcon
              message="安全承诺：所有 API Key 与云凭证均通过操作系统级加密（Electron safeStorage）存储在您的本机 SQLite 中，绝不收集或上传至任何第三方服务器。"
            />

            {selProv === 'asr' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ fontWeight: 650, fontSize: 15 }}>语音转录服务（本地免费 + 云端兼容）</div>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>本地 faster-whisper 模型规模</div>
                  <Select
                    style={{ width: 260 }}
                    value={draft.whisperModel}
                    onChange={(v) => setDraft({ ...draft, whisperModel: v })}
                    options={[
                      { value: 'tiny', label: 'tiny（极速轻量）' },
                      { value: 'base', label: 'base（推荐均衡）' },
                      { value: 'small', label: 'small（中文精度高）' },
                      { value: 'medium', label: 'medium（专业级，建议 GPU）' },
                      { value: 'large-v3', label: 'large-v3（旗舰精度）' }
                    ]}
                  />
                </div>
                <div style={{ fontWeight: 600, fontSize: 13.5, marginTop: 6 }}>云端 OpenAI 兼容转写 API（可选）</div>
                <Input
                  allowClear
                  placeholder="接口地址，如 https://api.openai.com/v1"
                  value={draft.asrCloudBaseUrl}
                  onChange={(e) => setDraft({ ...draft, asrCloudBaseUrl: e.target.value })}
                />
                <Input.Password
                  placeholder="API Key"
                  value={draft.asrCloudApiKey}
                  onChange={(e) => setDraft({ ...draft, asrCloudApiKey: e.target.value })}
                />
                <Input
                  allowClear
                  placeholder="模型名，如 whisper-1 / whisper-large-v3"
                  value={draft.asrCloudModel}
                  onChange={(e) => setDraft({ ...draft, asrCloudModel: e.target.value })}
                />
                <div style={{ fontWeight: 600, fontSize: 13.5, marginTop: 6 }}>自定义 OpenAI 兼容 LLM（全局回退 / 自定义中转）</div>
                <Input
                  allowClear
                  data-testid="custom-llm-baseurl"
                  placeholder="Base URL（如 https://api.deepseek.com/v1）"
                  value={draft.llmBaseUrl}
                  onChange={(e) => setDraft({ ...draft, llmBaseUrl: e.target.value })}
                />
                <Input.Password
                  data-testid="custom-llm-apikey"
                  placeholder="API Key"
                  value={draft.llmApiKey}
                  onChange={(e) => setDraft({ ...draft, llmApiKey: e.target.value })}
                />
                <Input
                  allowClear
                  data-testid="custom-llm-model"
                  placeholder="Model（如 deepseek-chat / gpt-4o-mini）"
                  value={draft.llmModel}
                  onChange={(e) => setDraft({ ...draft, llmModel: e.target.value })}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button className="sg-primary-btn" disabled={saving} onClick={() => void saveDraft()}>
                    <SaveOutlined /> 保存转录与模型配置
                  </button>
                </div>
              </div>
            ) : (
              (() => {
                const meta = PROVIDER_LIST.find((p) => p.key === selProv)!;
                const cred = draft.providers?.[selProv] ?? { enabled: false, baseUrl: meta.defaultBase, model: meta.defaultModel };
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ fontWeight: 650, fontSize: 15 }}>{meta.name}</div>
                        <div style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>{meta.desc}</div>
                      </div>
                      <Space>
                        <span style={{ fontSize: 12.5 }}>{cred.enabled ? '已启用' : '已关闭'}</span>
                        <Switch checked={cred.enabled} onChange={(v) => updateProviderField(selProv, { enabled: v })} />
                      </Space>
                    </div>

                    {selProv === 'aliyun' && (
                      <div className="sg-subtabs" style={{ alignSelf: 'flex-start' }}>
                        <button className={`sg-subtab ${aliyunSub === 'llm' ? 'active' : ''}`} onClick={() => setAliyunSub('llm')}>
                          大模型（千问）
                        </button>
                        <button className={`sg-subtab ${aliyunSub === 'img' ? 'active' : ''}`} onClick={() => setAliyunSub('img')}>
                          图片翻译 / 万相凭证
                        </button>
                      </div>
                    )}

                    {selProv === 'aliyun' && aliyunSub === 'img' ? (
                      <>
                        <Input
                          allowClear
                          placeholder="阿里云 AccessKey ID"
                          value={cred.accessKeyId ?? ''}
                          onChange={(e) => updateProviderField('aliyun', { accessKeyId: e.target.value })}
                        />
                        <Input.Password
                          placeholder="阿里云 AccessKey Secret"
                          value={cred.accessKeySecret ?? ''}
                          onChange={(e) => updateProviderField('aliyun', { accessKeySecret: e.target.value })}
                        />
                        <Input
                          allowClear
                          placeholder="Region（默认 cn-beijing）"
                          value={cred.region ?? 'cn-beijing'}
                          onChange={(e) => updateProviderField('aliyun', { region: e.target.value })}
                        />
                      </>
                    ) : (
                      <>
                        <div>
                          <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>API Base URL</div>
                          <Input
                            allowClear
                            value={cred.baseUrl ?? meta.defaultBase}
                            onChange={(e) => updateProviderField(selProv, { baseUrl: e.target.value })}
                          />
                        </div>
                        {selProv !== 'ollama' && (
                          <div>
                            <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>API Key</div>
                            <Input.Password
                              value={cred.apiKey ?? ''}
                              placeholder="sk-..."
                              onChange={(e) => updateProviderField(selProv, { apiKey: e.target.value })}
                            />
                          </div>
                        )}
                        <div>
                          <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>默认模型名</div>
                          <Input
                            allowClear
                            value={cred.model ?? meta.defaultModel}
                            onChange={(e) => updateProviderField(selProv, { model: e.target.value })}
                          />
                        </div>
                      </>
                    )}

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                      <Space>
                        <Button
                          loading={testingProv}
                          onClick={async () => {
                            setTestingProv(true);
                            try {
                              const r = await window.videobox.testProvider({
                                providerKey: selProv,
                                baseUrl: cred.baseUrl || meta.defaultBase,
                                apiKey: cred.apiKey,
                                model: cred.model || meta.defaultModel
                              });
                              if (r.ok) message.success(`${r.message}（${r.latencyMs}ms）`);
                              else message.error(r.message);
                            } finally {
                              setTestingProv(false);
                            }
                          }}
                        >
                          测试连通性
                        </Button>
                        {selProv !== 'volcengine' && (
                          <Button
                            type={draft.activeLlmProvider === selProv ? 'primary' : 'default'}
                            onClick={() => void saveDraft({ activeLlmProvider: selProv })}
                          >
                            {draft.activeLlmProvider === selProv ? '✓ 当前默认总结模型' : '设为默认总结模型'}
                          </Button>
                        )}
                      </Space>
                      <button className="sg-primary-btn" disabled={saving} onClick={() => void saveDraft()}>
                        <SaveOutlined /> 保存配置
                      </button>
                    </div>
                  </div>
                );
              })()
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 4: 总结提示词 ================= */}
      {tab === 'prompts' && (
        <div className="sg-glass" style={{ width: '100%', padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div className="sg-subtabs">
              <button className={`sg-subtab ${promptScope === 'system' ? 'active' : ''}`} onClick={() => setPromptScope('system')}>
                系统提示词 ({prompts.filter((p) => p.isSystem).length})
              </button>
              <button className={`sg-subtab ${promptScope === 'custom' ? 'active' : ''}`} onClick={() => setPromptScope('custom')}>
                自定义提示词 ({prompts.filter((p) => !p.isSystem).length})
              </button>
            </div>
            <button
              className="sg-primary-btn"
              onClick={() => setPromptModal({ name: '', description: '', content: '', isDefault: false })}
            >
              <PlusOutlined /> 新建自定义提示词
            </button>
          </div>

          <div className="vb-prompt-list">
            {prompts.filter((p) => (promptScope === 'system' ? p.isSystem : !p.isSystem)).length === 0 ? (
              <div className="vb-empty-panel">
                <FileTextOutlined style={{ fontSize: 22, opacity: 0.55 }} />
                <span>还没有自定义提示词</span>
                <span style={{ fontSize: 11.5 }}>点击右上角「新建自定义提示词」，保存后可在 AI 总结中选择使用</span>
              </div>
            ) : (
              prompts
                .filter((p) => (promptScope === 'system' ? p.isSystem : !p.isSystem))
                .map((p) => (
                  <div key={p.id} className="vb-prompt-row" data-vb-list-row="true">
                    <div className="vb-prompt-main">
                      <div className="vb-prompt-head">
                        <FileTextOutlined style={{ fontSize: 13, color: 'var(--sg-accent)' }} />
                        <span className="vb-prompt-name">{p.name}</span>
                        {p.isDefault && <Tag color="cyan" style={{ margin: 0 }}>默认</Tag>}
                      </div>
                      {p.description && <div className="vb-prompt-desc">{p.description}</div>}
                      <div className="vb-prompt-preview">{p.content}</div>
                    </div>
                    <div className="vb-prompt-actions">
                      <Button size="small" onClick={() => setPromptModal(p)}>
                        {p.isSystem ? '查看 / 复制' : '编辑'}
                      </Button>
                      {!p.isSystem && (
                        <Button
                          size="small"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={async () => {
                            await window.videobox.deletePrompt(p.id);
                            setPrompts(await window.videobox.listPrompts());
                          }}
                        />
                      )}
                    </div>
                  </div>
                ))
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 5: Cookie 与浏览器扩展 ================= */}
      {tab === 'cookies' && (
        <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div style={{ fontWeight: 650, fontSize: 15 }}>站点 Cookie 与浏览器嗅探桥</div>
              <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)' }}>用于解锁 B站 4K / 抖音主页 / 小红书登录态解析</div>
            </div>
            <Space wrap>
              <Button
                type="primary"
                icon={<SyncOutlined />}
                onClick={async () => {
                  const r = await window.videobox.syncBrowserCookies();
                  await refreshSettings();
                  message.success(`已从内置浏览器同步 ${r.syncedDomains} 个域名 Cookie`);
                }}
              >
                从内置浏览器同步
              </Button>
              <Button
                onClick={async () => {
                  const r = await window.videobox.importCookies();
                  await refreshSettings();
                  if (r.imported > 0) message.success(`已导入 ${r.imported} 个域名 Cookie`);
                }}
              >
                导入 cookies.txt
              </Button>
              <Button onClick={() => void window.videobox.exportCookies()}>导出</Button>
              <Button
                danger
                onClick={async () => {
                  await window.videobox.clearCookies();
                  await refreshSettings();
                  message.success('已清空全部 Cookie');
                }}
              >
                清空
              </Button>
            </Space>
          </div>

          <div className="sg-well" style={{ padding: 14, fontSize: 12.5 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Chrome MV3 扩展本地桥接（127.0.0.1:8722）</div>
            <div className="vb-mono" style={{ color: 'var(--sg-text-2)' }}>
              地址：{bridgeInfo?.url ?? 'http://127.0.0.1:8722'} · 配对 Token：{bridgeInfo?.token ?? '启动中'}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600 }}>已存储域名 ({Object.keys(draft.cookies || {}).length})</div>
            {Object.keys(draft.cookies || {}).length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无 Cookie，点击上方「从内置浏览器同步」或导入 Netscape cookies.txt" />
            ) : (
              Object.entries(draft.cookies).map(([dom, val]) => (
                <div key={dom} className="sg-well" data-vb-list-row="true" style={{ padding: '8px 12px', display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                  <span className="vb-mono" style={{ color: 'var(--sg-accent)' }}>{dom}</span>
                  <span className="vb-mono" style={{ color: 'var(--sg-text-3)' }}>{val.length} 字符</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 6: 菜单与外观设置 ================= */}
      {tab === 'menu' && (
        <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div style={{ fontWeight: 650, fontSize: 15 }}>底部悬浮 Dock 菜单自定义</div>
              <div style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>自定义底部悬浮 Dock 中显示的空间与顺序，持久化至本地 SQLite</div>
            </div>
            <Space>
              <Button
                onClick={() =>
                  setDraft({
                    ...draft,
                    dockConfig: (draft.dockConfig ?? DEFAULT_DOCK_CONFIG).map((x) => ({ ...x, visible: true }))
                  })
                }
              >
                全部显示
              </Button>
              <Button onClick={() => setDraft({ ...draft, dockConfig: DEFAULT_DOCK_CONFIG })}>恢复默认</Button>
            </Space>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {[...(draft.dockConfig ?? DEFAULT_DOCK_CONFIG)]
              .sort((a, b) => a.order - b.order)
              .map((item, idx, arr) => {
                const meta = SPACE_META[item.id as keyof typeof SPACE_META];
                if (!meta) return null;
                const locked = item.id === 'settings';
                return (
                  <div
                    key={item.id}
                    className="sg-well"
                    data-vb-list-row="true"
                    style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                  >
                    <Space>
                      <Button size="small" type="text" disabled={idx === 0} icon={<ArrowUpOutlined />} onClick={() => moveDockItem(idx, -1)} />
                      <Button size="small" type="text" disabled={idx === arr.length - 1} icon={<ArrowDownOutlined />} onClick={() => moveDockItem(idx, 1)} />
                      <span className="sg-dock-dot" style={{ background: meta.dot }} />
                      <span style={{ fontWeight: 600 }}>{meta.zh}</span>
                      {locked && <span style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>始终显示</span>}
                    </Space>
                    <Switch
                      disabled={locked}
                      checked={locked ? true : item.visible}
                      onChange={(v) =>
                        setDraft({
                          ...draft,
                          dockConfig: arr.map((x) => (x.id === item.id ? { ...x, visible: v } : x))
                        })
                      }
                    />
                  </div>
                );
              })}
          </div>

          <div className="sg-well" style={{ padding: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>{t('系统托盘', 'System Tray')}</div>
              <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginTop: 2 }}>
                {t('关闭主窗口时最小化到系统托盘，下载与转写任务继续在后台运行', 'Minimize to the system tray on close; downloads keep running in the background')}
              </div>
            </div>
            <Switch
              data-testid="close-to-tray-switch"
              checked={draft.closeToTray !== false}
              onChange={(v) => setDraft({ ...draft, closeToTray: v })}
            />
          </div>

          <div className="sg-well" style={{ padding: 14, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14 }}>
            <Space>
              <span>视觉主题：</span>
              <div className="sg-subtabs">
                <button className={`sg-subtab ${mode === 'dark' ? 'active' : ''}`} onClick={() => setMode('dark')}>
                  Studio Graphite 深色
                </button>
                <button className={`sg-subtab ${mode === 'light' ? 'active' : ''}`} onClick={() => setMode('light')}>
                  Porcelain Daylight 浅色
                </button>
              </div>
            </Space>
            <Space>
              <GlobalOutlined />
              <span>界面语言：</span>
              <Select
                size="small"
                value={lang}
                onChange={setLang}
                style={{ width: 120 }}
                options={[
                  { value: 'zh-CN', label: '简体中文' },
                  { value: 'en-US', label: 'English' }
                ]}
              />
            </Space>
          </div>

          <div className="sg-well" style={{ padding: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
            <div style={{ maxWidth: 620 }}>
              <div style={{ fontWeight: 600, fontSize: 13 }}>减弱动态效果 · Reduced Motion</div>
              <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginTop: 2 }}>
                关闭界面过渡、弹性回弹、列表高亮滑动、解析冲击波与加载扫光，仅保留即时状态变化。选择「始终开启」会覆盖系统设置并强制生效。
              </div>
            </div>
            <div className="sg-subtabs" role="radiogroup" aria-label="减弱动态效果">
              {(
                [
                  ['system', '跟随系统'],
                  ['on', '始终开启'],
                  ['off', '始终关闭']
                ] as Array<[NonNullable<AppSettings['reduceMotion']>, string]>
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  role="radio"
                  aria-checked={(draft.reduceMotion ?? 'system') === val}
                  className={`sg-subtab ${(draft.reduceMotion ?? 'system') === val ? 'active' : ''}`}
                  data-testid={`reduce-motion-${val}`}
                  onClick={() => {
                    setDraft({ ...draft, reduceMotion: val });
                    void saveDraft({ reduceMotion: val });
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button className="sg-primary-btn" disabled={saving} onClick={() => void saveDraft()}>
              <SaveOutlined /> 保存菜单与外观
            </button>
          </div>
        </div>
      )}

      {/* ================= TAB: 快捷键 ================= */}
      {tab === 'shortcuts' && draft && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>全局快捷键</div>
                <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)', marginTop: 4, lineHeight: 1.6 }}>
                  点击右侧组合键后直接按下新快捷键即可录入；需包含 Ctrl / Alt / Win 修饰键（F1–F12 可单独使用）。录入时按 Esc 取消，保存后立即生效。
                </div>
              </div>
              <Button
                icon={<ReloadOutlined />}
                onClick={() => {
                  setDraft({ ...draft, shortcuts: { ...DEFAULT_SHORTCUTS } });
                  message.success('已恢复默认快捷键，点击保存后生效');
                }}
              >
                恢复默认
              </Button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {SHORTCUT_DEFS.map((def) => {
                const current = effShortcuts[def.id] || '';
                return (
                  <div
                    key={def.id}
                    className="sg-well"
                    data-vb-list-row="true"
                    data-testid={`shortcut-row-${def.id}`}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 12,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 14
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>{def.label}</div>
                      <div style={{ fontSize: 12, color: 'var(--sg-text-3)', marginTop: 2 }}>{def.description}</div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, flex: 'none' }}>
                      <ShortcutRecorder
                        actionId={def.id}
                        value={current}
                        checkConflict={(combo) => {
                          const hit = SHORTCUT_DEFS.find((d) => d.id !== def.id && effShortcuts[d.id] === combo);
                          return hit ? hit.label : null;
                        }}
                        onCommit={(combo) => {
                          setDraft({ ...draft, shortcuts: { ...effShortcuts, [def.id]: combo } });
                        }}
                      />
                      <button
                        type="button"
                        className="sg-shortcut-clear"
                        data-testid={`shortcut-clear-${def.id}`}
                        title="清除快捷键"
                        aria-label={`清除 ${def.label} 快捷键`}
                        disabled={!current}
                        onClick={() => setDraft({ ...draft, shortcuts: { ...effShortcuts, [def.id]: '' } })}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>
                快捷键配置会随「配置备份」一起导出与恢复。
              </span>
              <button
                className="sg-primary-btn"
                data-testid="shortcuts-save-btn"
                disabled={saving}
                onClick={() => void saveDraft({ shortcuts: effShortcuts })}
              >
                <SaveOutlined /> 保存快捷键
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 7: 关于与系统诊断 ================= */}
      {/* ================= TAB: 隐私与安全透明中心 ================= */}
      {tab === 'privacy' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="sg-glass" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <div style={{ fontWeight: 650, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
                <SafetyCertificateOutlined style={{ color: 'var(--sg-ok)' }} /> 隐私与安全透明中心
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)', marginTop: 4, maxWidth: 720 }}>
                本地优先：所有数据都在这台电脑上。这里列出应用保存的本地数据、会连接的外部域名、密钥的加密状态与内置浏览器隔离配置。
              </div>
            </div>
            <Button icon={<ReloadOutlined />} onClick={() => void window.videobox.privacyReport().then(setPrivacy).catch(() => undefined)}>
              刷新数据清单
            </Button>
          </div>

          {!privacy ? (
            <div className="sg-glass" style={{ padding: 20, fontSize: 13, color: 'var(--sg-text-3)' }}>正在读取隐私与安全状态…</div>
          ) : (
            <>
              <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontWeight: 650, fontSize: 15 }}>本地数据清单</div>
                {privacy.dataEntries.map((entry) => {
                  const target =
                    entry.key === 'temp' || entry.key === 'logs' || entry.key === 'diagnostics' || entry.key === 'browser'
                      ? (entry.key as 'temp' | 'logs' | 'diagnostics' | 'browser')
                      : null;
                  return (
                    <div key={entry.key} className="sg-well" data-vb-list-row="true" style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 600, fontSize: 13.5 }}>{entry.label}</div>
                        <div className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)', marginTop: 2, wordBreak: 'break-all' }}>{entry.path}</div>
                        <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginTop: 3 }}>
                          {entry.exists ? `${entry.files} 个文件 · ${(entry.sizeBytes / 1024 / 1024).toFixed(1)} MB` : '当前不存在'} · {entry.note}
                        </div>
                      </div>
                      <Space>
                        {entry.key === 'userData' && (
                          <Button size="small" icon={<FolderOpenOutlined />} onClick={() => void window.videobox.openDataDir()}>打开</Button>
                        )}
                        {entry.key === 'downloads' && (
                          <Button size="small" icon={<FolderOpenOutlined />} onClick={() => void window.videobox.openPath(entry.path)}>打开</Button>
                        )}
                        {target && (
                          <Button
                            size="small"
                            danger
                            icon={<ClearOutlined />}
                            loading={privacyBusy === target}
                            onClick={async () => {
                              setPrivacyBusy(target);
                              try {
                                const r = await window.videobox.privacyClear(target);
                                if (r.ok) message.success(r.message || '已清理');
                                else message.error(r.message || '清理失败');
                                setPrivacy(await window.videobox.privacyReport());
                              } catch (e) {
                                message.error(e instanceof Error ? e.message : String(e));
                              } finally {
                                setPrivacyBusy('');
                              }
                            }}
                          >
                            {target === 'browser' ? '清除缓存与登录态' : '清理'}
                          </Button>
                        )}
                      </Space>
                    </div>
                  );
                })}
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button
                    size="small"
                    loading={privacyBusy === 'finishedDownloads'}
                    onClick={async () => {
                      setPrivacyBusy('finishedDownloads');
                      try {
                        const r = await window.videobox.privacyClear('finishedDownloads');
                        if (r.ok) message.success(r.message || '已清理');
                        else message.error(r.message || '清理失败');
                        setPrivacy(await window.videobox.privacyReport());
                      } finally {
                        setPrivacyBusy('');
                      }
                    }}
                  >
                    清理已结束的下载记录（不删除磁盘文件）
                  </Button>
                </div>
              </div>

              <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontWeight: 650, fontSize: 15 }}>外部连接清单（共 {privacy.endpoints.length} 个端点）</div>
                {privacy.endpoints.map((ep, i) => (
                  <div key={i} className="sg-well" data-vb-list-row="true" style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <GlobalOutlined />
                        <span className="vb-mono">{ep.host}</span>
                        <Tag bordered={false} color={ep.enabled ? 'success' : 'default'}>{ep.enabled ? '已启用' : '未启用'}</Tag>
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)', marginTop: 3 }}>{ep.purpose}</div>
                      <div style={{ fontSize: 12, color: 'var(--sg-text-3)', marginTop: 2 }}>发送内容：{ep.dataSent}</div>
                    </div>
                    <Tag bordered={false}>{ep.category}</Tag>
                  </div>
                ))}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
                <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ fontWeight: 650, fontSize: 15 }}>密钥与凭证存储</div>
                  <div className="sg-well" style={{ padding: '10px 12px', fontSize: 12.5 }}>
                    系统安全存储（safeStorage）：<Tag color={privacy.secrets.safeStorageAvailable ? 'success' : 'warning'} bordered={false}>{privacy.secrets.safeStorageAvailable ? '可用' : '不可用'}</Tag>
                    {privacy.secrets.encryptedStored ? <Tag color="success" bordered={false}>已有密文</Tag> : null}
                    {privacy.secrets.plaintextLegacyCount > 0 ? <Tag color="warning" bordered={false}>遗留明文 {privacy.secrets.plaintextLegacyCount} 项</Tag> : null}
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)' }}>
                    已保存 Cookie 的域名数：{privacy.secrets.cookiesStored} · 解析桥接 Token：{privacy.secrets.parseServiceTokenStored ? '已配置（加密保存）' : '未配置'}
                  </div>
                  {privacy.secrets.configuredProviders.map((p) => (
                    <div key={p.key} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, gap: 8 }}>
                      <span>{p.label} {p.model ? <span style={{ color: 'var(--sg-text-3)' }}>· {p.model}</span> : null}</span>
                      <span style={{ color: 'var(--sg-text-3)' }}>{p.enabled ? (p.hasKey ? '已启用 · 密钥已存' : '已启用 · 无需密钥') : '未启用'}</span>
                    </div>
                  ))}
                </div>

                <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ fontWeight: 650, fontSize: 15 }}>内置浏览器隔离与 Rust Worker</div>
                  <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)', lineHeight: 1.8 }}>
                    上下文隔离（contextIsolation）：<strong>{privacy.browser.contextIsolation ? '开启' : '关闭'}</strong> ·
                    Node 注入（nodeIntegration）：<strong>{privacy.browser.nodeIntegration ? '开启' : '关闭'}</strong> ·
                    Web 安全：<strong>{privacy.browser.webSecurity ? '开启' : '关闭'}</strong>
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)' }}>
                    去广告：{privacy.browser.adblockEnabled ? '已启用' : '已关闭'} · 自定义规则 {privacy.browser.adblockCustomRules} 条 · 白名单 {privacy.browser.adblockWhitelist} 个站点
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)' }}>
                    Rust Worker：{privacy.worker.available ? (privacy.worker.running ? '运行中' : '可用（按需启动）') : '未就位（回退 Node 下载器）'} · 进行中 {privacy.worker.pendingJobs} 个任务
                  </div>
                  <div className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)', wordBreak: 'break-all' }}>Journal：{privacy.worker.journalPath}</div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'about' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="sg-glass" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <img
                src={logoUrl}
                alt="VideoBox"
                style={{ width: 48, height: 48, borderRadius: 12, display: 'block', objectFit: 'contain', flex: 'none', boxShadow: '0 2px 8px rgba(0,0,0,0.18)' }}
              />
              <div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>当前版本</div>
                <div className="vb-mono" style={{ fontSize: 24, fontWeight: 700, marginTop: 2 }}>VideoBox V2.2.6</div>
                <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)', marginTop: 4 }}>
                  开源无广告 · 本地优先 · 桌面多媒体与 AI 创作空间
                </div>
              </div>
            </div>
            <Space>
              <Button
                icon={<SyncOutlined spin={updateChecking} />}
                loading={updateChecking}
                onClick={async () => {
                  setUpdateChecking(true);
                  try {
                    const r = await window.videobox.checkUpdate(draft?.updateChannel ?? settings?.updateChannel ?? 'stable');
                    if (!r.ok) {
                      message.warning(r.error || '检查更新失败');
                    } else if (r.hasUpdate && r.latestVersion) {
                      setUpdateResult(r);
                      modal.confirm({
                        title: `发现新版本 V${r.latestVersion}${r.prerelease ? '（抢先体验）' : ''}`,
                        width: 560,
                        content: (
                          <div style={{ fontSize: 13, lineHeight: 1.6 }}>
                            <div>当前版本：V{r.currentVersion} · 通道：{r.channel === 'beta' ? '抢先体验' : '稳定版'}{r.publishedAt ? ` · 发布时间：${r.publishedAt.slice(0, 10)}` : ''}</div>
                            {r.notes ? <div style={{ marginTop: 8, color: 'var(--sg-text-2)', whiteSpace: 'pre-wrap', maxHeight: 180, overflowY: 'auto' }}>{r.notes}</div> : null}
                            {r.assets && r.assets.length > 0 && (
                              <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                                <div style={{ fontWeight: 600 }}>发布资产（点击下载）</div>
                                {r.assets.map((a) => (
                                  <div key={a.name} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                                    <span className="vb-mono" style={{ fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span>
                                    <Space size={6}>
                                      <Tag bordered={false}>{a.kind}</Tag>
                                      <Button size="small" onClick={() => void window.videobox.openReleaseAsset(a.url)}>下载</Button>
                                    </Space>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ),
                        okText: '打开发布页',
                        cancelText: '关闭',
                        onOk: () => {
                          if (r.releaseUrl) void window.videobox.openExternal(r.releaseUrl);
                        }
                      });
                    } else {
                      setUpdateResult(r);
                      message.success(`当前已是最新版本 V${r.currentVersion}`);
                    }
                  } finally {
                    setUpdateChecking(false);
                  }
                }}
              >
                检查更新
              </Button>
              <Button icon={<ReloadOutlined />} loading={diagBusy} onClick={() => void runDiag()}>
                重新诊断
              </Button>
              <Button
                icon={<DownloadOutlined />}
                onClick={async () => {
                  const r = await window.videobox.exportLogs();
                  if (r.ok) message.success(`脱敏诊断日志已导出：${r.path}`);
                }}
              >
                导出本地诊断日志
              </Button>
              <Button
                type="primary"
                icon={<BugOutlined />}
                loading={bundleBusy}
                onClick={async () => {
                  setBundleBusy(true);
                  try {
                    const r = await window.videobox.createDiagnosticBundle({ page: 'settings-about' });
                    if (r.ok && r.path) {
                      message.success(`脱敏诊断包已生成：${r.path}`, 4);
                      void window.videobox.showInFolder(r.path);
                    } else {
                      message.error(r.error || '生成失败');
                    }
                  } finally {
                    setBundleBusy(false);
                  }
                }}
              >
                生成脱敏诊断包
              </Button>
              <Button icon={<GithubOutlined />} onClick={() => void openFeedbackModal()} data-testid="feedback-open">
                问题反馈 / GitHub Issue
              </Button>
            </Space>
          </div>

          <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontWeight: 650, fontSize: 15 }}>更新通道与自动检查</div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <div style={{ maxWidth: 640, fontSize: 12.5, color: 'var(--sg-text-2)' }}>
                稳定版只获取正式 Release；抢先体验版优先获取 GitHub 上的预发布版本。下方会展示当前通道的最近一次检查结果与可下载资产。
              </div>
              <Space wrap>
                <div className="sg-subtabs">
                  {(['stable', 'beta'] as const).map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      className={`sg-subtab ${(draft?.updateChannel ?? settings?.updateChannel ?? 'stable') === ch ? 'active' : ''}`}
                      data-testid={`update-channel-${ch}`}
                      onClick={() => {
                        if (draft) setDraft({ ...draft, updateChannel: ch });
                        void saveDraft({ updateChannel: ch });
                      }}
                    >
                      {ch === 'stable' ? '稳定版' : '抢先体验'}
                    </button>
                  ))}
                </div>
                <Switch
                  checked={draft?.autoCheckUpdates !== false}
                  onChange={(v) => {
                    if (draft) setDraft({ ...draft, autoCheckUpdates: v });
                    void saveDraft({ autoCheckUpdates: v });
                  }}
                  checkedChildren="自动检查"
                  unCheckedChildren="手动检查"
                />
              </Space>
            </div>
            {updateResult && (
              <div className="sg-well" style={{ padding: 12, fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div>
                  最近检查：最新 <strong>V{updateResult.latestVersion}</strong> · 通道 {updateResult.channel === 'beta' ? '抢先体验' : '稳定版'} ·{' '}
                  {updateResult.hasUpdate ? <Tag color="processing" bordered={false}>有更新</Tag> : <Tag color="success" bordered={false}>已是最新</Tag>}
                </div>
                {(updateResult.assets ?? []).map((a) => (
                  <div key={a.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span className="vb-mono" style={{ fontSize: 11.5 }}>{a.name} <span style={{ color: 'var(--sg-text-3)' }}>· {a.kind} · {(a.size / 1024 / 1024).toFixed(1)} MB</span></span>
                    <Button size="small" icon={<VbIcon name="cloudDownload" size={14} />} onClick={() => void window.videobox.openReleaseAsset(a.url)}>下载资产</Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>更新日志</div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-3)', marginTop: 2 }}>
                  共 {changelog.length} 个版本 · 默认只展开最新版本，历史版本按需展开，不会无限拉长页面
                </div>
              </div>
            </div>
            {changelog.length === 0 ? (
              <div style={{ fontSize: 12.5, color: 'var(--sg-text-3)' }}>暂无更新日志</div>
            ) : (
              <div className="vb-changelog">
                {(changelogShowAll ? changelog : changelog.slice(0, 4)).map((entry, idx) => {
                  const latest = idx === 0;
                  const open = !!changelogOpen[entry.version];
                  const expanded = !!changelogMoreItems[entry.version];
                  const shownItems = expanded ? entry.items : entry.items.slice(0, 3);
                  return (
                    <div key={entry.version} className={`vb-changelog-row ${latest ? 'latest' : ''} ${open ? 'open' : ''}`}>
                      <button
                        type="button"
                        className="vb-changelog-head"
                        aria-expanded={open}
                        data-testid={`changelog-toggle-${entry.version}`}
                        onClick={() =>
                          setChangelogOpen((prev) => ({ ...prev, [entry.version]: !prev[entry.version] }))
                        }
                      >
                        <Tag color={latest ? 'blue' : 'default'} bordered={false} style={{ margin: 0 }}>v{entry.version}</Tag>
                        <span className="vb-changelog-title">{entry.title || '更新说明'}</span>
                        {latest && <span className="sg-badge-accent">当前版本</span>}
                        {entry.date && <span className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)', flex: 'none' }}>{entry.date}</span>}
                        <span className="vb-changelog-chevron"><DownOutlined style={{ fontSize: 11 }} /></span>
                      </button>
                      {open && (
                        <div className="vb-changelog-body">
                          <ul>
                            {shownItems.map((it, i) => <li key={i}>{it}</li>)}
                          </ul>
                          {entry.items.length > 3 && (
                            <button
                              type="button"
                              className="vb-changelog-more"
                              onClick={() =>
                                setChangelogMoreItems((prev) => ({ ...prev, [entry.version]: !prev[entry.version] }))
                              }
                            >
                              {expanded ? '收起' : `展开全部 ${entry.items.length} 条`}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {changelog.length > 4 && (
                  <Button
                    size="small"
                    type="link"
                    className="vb-changelog-all"
                    style={{ paddingInline: 0 }}
                    onClick={() => setChangelogShowAll((v) => !v)}
                  >
                    {changelogShowAll ? '收起历史版本' : `查看全部历史版本（共 ${changelog.length} 个）`}
                  </Button>
                )}
              </div>
            )}
          </div>

          <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
              <div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>运行环境与引擎健康自检</div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-3)', marginTop: 2 }}>
                  启动、修复或重新诊断时会播放扫描过渡；缺失项直接提供修复动作，不再只给一句报错
                </div>
              </div>
              <Button
                size="small"
                icon={<ReloadOutlined />}
                loading={diagBusy}
                onClick={() => void runDiag()}
                data-testid="diag-rerun-inline"
              >
                重新诊断
              </Button>
            </div>

            {diagBusy && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }} data-testid="diag-scanning">
                <div className="vb-diag-progress" />
                <div className="vb-diag-phase">
                  <SyncOutlined spin style={{ color: 'var(--sg-accent)' }} />
                  <span>{diagPhase || '正在检测运行环境…'}</span>
                </div>
              </div>
            )}

            {!diag && !diagBusy ? (
              <div className="vb-empty-panel" style={{ minHeight: 140 }}>
                点击「重新诊断」检查解析内核、媒体引擎与本地桥
              </div>
            ) : (
              <div className="vb-diag-reveal" key={diagRevealKey} data-testid="diag-list">
                {(diag?.items ?? []).map((it) => {
                  const isBusyRow = diagBusy || repairingKey === it.key;
                  const optionalMissing = Boolean(it.optional) && !it.ok;
                  const repairingThis = repairingKey === it.key;
                  return (
                    <div key={it.key} className={`vb-diag-row ${isBusyRow ? 'is-busy' : ''}`} data-vb-list-row="true">
                      <div className="vb-diag-main">
                        <div className="vb-diag-title">
                          {it.ok ? (
                            <VbIcon name="check" size={16} style={{ color: 'var(--sg-ok)' }} />
                          ) : optionalMissing ? (
                            <VbIcon name="info" size={16} style={{ color: 'var(--sg-text-3)' }} />
                          ) : (
                            <VbIcon name="close" size={15} style={{ color: 'var(--sg-warn)' }} />
                          )}
                          <span>{it.label}</span>
                          {optionalMissing && <span className="sg-chip" style={{ padding: '1px 7px', fontSize: 10.5 }}>可选</span>}
                        </div>
                        <div className="vb-diag-detail">
                          {repairingThis && repairDetail ? repairDetail : it.detail}
                        </div>
                        {it.hint && (
                          <div className={`vb-diag-hint ${it.ok || optionalMissing ? '' : 'warn'}`}>{it.hint}</div>
                        )}
                      </div>
                      <div className="vb-diag-side">
                        <Tag color={it.ok ? 'success' : optionalMissing ? 'default' : 'warning'} bordered={false}>
                          {it.ok ? '正常' : optionalMissing ? '可选' : '未就位'}
                        </Tag>
                        {!it.ok && it.key === 'venv' && (
                          <Button
                            size="small"
                            type="primary"
                            icon={<VbIcon name="cloudDownload" size={14} />}
                            loading={repairingThis || diagBusy}
                            disabled={!!repairingKey || diagBusy}
                            data-testid="diag-repair-venv"
                            onClick={() => void repairEnv('venv')}
                          >
                            一键安装 yt-dlp
                          </Button>
                        )}
                        {!it.ok && it.key !== 'venv' && (
                          <Button
                            size="small"
                            icon={<ReloadOutlined />}
                            loading={diagBusy}
                            disabled={!!repairingKey || diagBusy}
                            onClick={() => void runDiag()}
                          >
                            重新检测
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <div style={{ fontWeight: 650, fontSize: 15 }}>配置备份与数据目录</div>
              <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)', marginTop: 4 }}>
                导出下载设置、清晰度偏好、外观与 Dock、自定义提示词与去广告规则；不会导出 API Key、AccessKey 与 Cookie 等凭证。恢复时只合并非敏感配置，保留本机已有密钥。
              </div>
            </div>
            <Space wrap>
              <Button
                icon={<DownloadOutlined />}
                onClick={async () => {
                  const r = await window.videobox.exportConfigBackup();
                  if (r.canceled) return;
                  if (r.ok) {
                    message.success(`配置备份已导出：${r.path}（${r.prompts ?? 0} 条自定义提示词，${r.rules ?? 0} 条去广告规则）`);
                  } else {
                    message.error(`导出失败：${r.error || '未知错误'}`);
                  }
                }}
              >
                导出配置备份
              </Button>
              <Button
                icon={<ImportOutlined />}
                onClick={async () => {
                  const r = await window.videobox.importConfigBackup();
                  if (r.canceled) return;
                  if (r.ok) {
                    await refreshSettings();
                    message.success(
                      `已恢复配置：设置${r.settingsApplied ? '已更新' : '无变化'} · ${r.promptsRestored ?? 0} 条提示词${r.adblockApplied ? ' · 去广告规则已合并' : ''}`
                    );
                  } else {
                    message.error(`导入失败：${r.error || '备份文件无效'}`);
                  }
                }}
              >
                导入配置备份
              </Button>
              <Button
                icon={<FolderOpenOutlined />}
                onClick={async () => {
                  const r = await window.videobox.openDataDir();
                  if (!r.ok) message.error(`打开数据目录失败：${r.error || '未知错误'}`);
                }}
              >
                打开数据目录
              </Button>
            </Space>
          </div>
        </div>
      )}
      </div>

      {/* Prompt Edit / Clone Modal */}
      <Modal
        open={!!promptModal}
        onCancel={() => setPromptModal(null)}
        title={promptModal?.isSystem ? '查看系统提示词（保存将另存为自定义模板）' : promptModal?.id ? '编辑自定义提示词' : '新建自定义提示词'}
        onOk={async () => {
          if (!promptModal?.name?.trim() || !promptModal?.content?.trim()) {
            message.warning('请填写模板名称与提示词内容');
            return;
          }
          await window.videobox.savePrompt({
            id: promptModal.isSystem ? undefined : promptModal.id,
            name: promptModal.isSystem ? `${promptModal.name}（副本）` : promptModal.name,
            description: promptModal.description || '',
            content: promptModal.content,
            isSystem: false,
            isDefault: Boolean(promptModal.isDefault)
          });
          setPrompts(await window.videobox.listPrompts());
          setPromptModal(null);
          message.success('提示词模板已保存');
        }}
      >
        {promptModal && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Input
              allowClear
              placeholder="模板名称"
              value={promptModal.name ?? ''}
              onChange={(e) => setPromptModal({ ...promptModal, name: e.target.value })}
            />
            <Input
              allowClear
              placeholder="简短说明（用途）"
              value={promptModal.description ?? ''}
              onChange={(e) => setPromptModal({ ...promptModal, description: e.target.value })}
            />
            <Input.TextArea
              allowClear
              rows={7}
              placeholder="请输入发给大模型的系统提示词（System Prompt）"
              value={promptModal.content ?? ''}
              onChange={(e) => setPromptModal({ ...promptModal, content: e.target.value })}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>设为默认总结提示词</span>
              <Switch
                checked={Boolean(promptModal.isDefault)}
                onChange={(v) => setPromptModal({ ...promptModal, isDefault: v })}
              />
            </div>
          </div>
        )}
      </Modal>

      {/* 问题反馈弹窗：可编辑标题/正文；支持预填 GitHub 页面或在应用内直接通过 GitHub API 提交 */}
      <Modal
        open={feedbackOpen}
        onCancel={() => {
          if (!feedbackBusy) setFeedbackOpen(false);
        }}
        title={
          <div>
            <div style={{ fontSize: 15, fontWeight: 650 }}>问题反馈 / GitHub Issue</div>
            <div style={{ fontSize: 12, color: 'var(--sg-text-3)', fontWeight: 400, marginTop: 2 }}>
              标题与正文可编辑 · 已自动附带版本、系统环境与最近失败样本（敏感信息已脱敏）
            </div>
          </div>
        }
        footer={null}
        width={680}
        centered
        className="vb-feedback-modal"
        data-testid="feedback-modal"
      >
        {feedbackResult?.url ? (
          <div className="vb-feedback-form">
            <div className="sg-well" style={{ padding: 16, display: 'flex', alignItems: 'center', gap: 10 }}>
              <VbIcon name="check" size={20} style={{ color: 'var(--sg-ok)' }} />
              <div>
                <div style={{ fontWeight: 650, fontSize: 13.5 }}>
                  已成功提交到 GitHub{feedbackResult.number ? ` · #${feedbackResult.number}` : ''}
                </div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginTop: 3 }}>
                  {feedbackResult.attachmentName
                    ? 'Issue 已创建；诊断包附件请按下方提示手动拖入评论区。'
                    : '如有脱敏诊断包，可打开 Issue 后将 zip 拖入评论附件。'}
                </div>
              </div>
            </div>
            {feedbackResult.attachmentName && (
              <div className="sg-well" style={{ padding: 13, display: 'flex', flexDirection: 'column', gap: 9 }} data-testid="feedback-attachment-pending">
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                  <VbIcon name="info" size={16} style={{ color: 'var(--sg-accent)', marginTop: 1 }} />
                  <div style={{ fontSize: 12, lineHeight: 1.65, color: 'var(--sg-text-2)' }}>
                    <strong style={{ color: 'var(--sg-text-1)' }}>诊断包「{feedbackResult.attachmentName}」尚未上传：</strong>
                    GitHub REST API 不支持向 Issue 直接附加二进制文件。请点击「查看 Issue」后，把该 zip 拖入评论区；也可以先打开文件所在文件夹再拖出。
                  </div>
                </div>
                {feedbackResult.attachmentPath && (
                  <Space wrap>
                    <Button
                      size="small"
                      icon={<FolderOpenOutlined />}
                      onClick={() => void window.videobox.showInFolder(feedbackResult.attachmentPath!)}
                    >
                      打开所在文件夹
                    </Button>
                    <Button
                      size="small"
                      icon={<CopyOutlined />}
                      onClick={() => {
                        void copyText(feedbackResult.attachmentPath!);
                        message.success('已复制诊断包路径');
                      }}
                    >
                      复制路径
                    </Button>
                  </Space>
                )}
              </div>
            )}
            <div className="vb-feedback-actions">
              <Button onClick={() => setFeedbackOpen(false)}>关闭</Button>
              <Button
                type="primary"
                icon={<GithubOutlined />}
                onClick={() => {
                  if (feedbackResult.url) void window.videobox.openExternal(feedbackResult.url);
                }}
              >
                查看 Issue
              </Button>
            </div>
          </div>
        ) : (
          <div
            className="vb-feedback-form"
            data-testid="feedback-form"
            onDragEnter={(e) => {
              e.preventDefault();
              setFeedbackDropActive(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              setFeedbackDropActive(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFeedbackDropActive(false);
            }}
            onDrop={onFeedbackDrop}
          >
            <div
              className={`vb-github-auth ${githubAuth?.authenticated ? 'is-ok' : githubAuth && !githubAuthChecking ? 'is-warn' : ''}`}
              data-testid="feedback-github-auth"
            >
              <span className="vb-github-auth-ico">
                <VbIcon name={githubAuth?.authenticated ? 'check' : 'info'} size={15} />
              </span>
              <div className="vb-github-auth-main">
                <div className="vb-github-auth-title" data-testid="feedback-github-auth-title">
                  {githubAuthChecking && !githubAuth
                    ? '正在检测本机 GitHub 身份…'
                    : githubAuth?.authenticated
                      ? `已自动连接 GitHub${githubAuth.login ? ` @${githubAuth.login}` : ''}`
                      : '无需配置 Token 也能提交反馈'}
                </div>
                <div className="vb-github-auth-sub" data-testid="feedback-github-auth-sub">
                  {githubAuth?.authenticated
                    ? `${githubAuth.detail || '身份已就绪'} · 点击「直接提交到 GitHub」即创建 Issue`
                    : githubAuth?.error
                      ? `${githubAuth.error} · 可重试、改用预填页，或展开下方手动 Token 设置`
                      : githubAuth?.detail ||
                        '点击「打开 GitHub 预填页」浏览器会自动带上标题与正文；开发者本机登录过 gh CLI 会自动识别，无需填写 Token'}
                </div>
              </div>
              <Button
                size="small"
                type="link"
                loading={githubAuthChecking}
                onClick={() => void refreshGithubAuth(true)}
                data-testid="feedback-github-refresh"
              >
                重新检测
              </Button>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 5 }}>标题</div>
              <Input
                value={feedbackTitle}
                onChange={(e) => setFeedbackTitle(e.target.value)}
                placeholder="例如：[Bug] 视频预览无法拖动进度条"
                maxLength={200}
                data-testid="feedback-title"
              />
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 5 }}>问题描述（会写入正文「问题描述」）</div>
              <Input.TextArea
                rows={2}
                value={feedbackDesc}
                onChange={(e) => setFeedbackDesc(e.target.value)}
                placeholder="描述期望结果与实际结果、复现步骤；正文如下方预览，可继续手动编辑。"
                data-testid="feedback-desc"
              />
            </div>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>Issue 正文（可编辑）</span>
                <Button
                  size="small"
                  type="text"
                  icon={<CopyOutlined />}
                  onClick={() => {
                    void copyText(feedbackBody);
                    message.success('已复制 Issue 正文');
                  }}
                >
                  复制正文
                </Button>
              </div>
              <Input.TextArea
                className="vb-feedback-preview"
                rows={5}
                value={feedbackBody}
                onChange={(e) => {
                  setFeedbackBodyTouched(true);
                  setFeedbackBody(e.target.value);
                }}
                data-testid="feedback-body"
              />
            </div>

            {/* 诊断包拖放 / 选择附件：拖入实时高亮，松手后给出成功或错误回执 */}
            <div
              role="button"
              tabIndex={0}
              aria-label="拖入或选择脱敏诊断包 zip"
              className={`vb-feedback-drop ${feedbackDropActive ? 'is-dragover' : ''} ${
                feedbackAttachment ? 'is-attached' : ''
              } ${feedbackAttachmentError ? 'is-error' : ''}`}
              data-testid="feedback-dropzone"
              onClick={() => feedbackFileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  feedbackFileInputRef.current?.click();
                }
              }}
              onDragEnter={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setFeedbackDropActive(true);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'copy';
                setFeedbackDropActive(true);
              }}
              onDragLeave={(e) => {
                e.stopPropagation();
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFeedbackDropActive(false);
              }}
              onDrop={onFeedbackDrop}
            >
              <input
                ref={feedbackFileInputRef}
                type="file"
                accept=".zip,application/zip"
                style={{ display: 'none' }}
                data-testid="feedback-file-input"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  acceptFeedbackFile(f);
                  e.target.value = '';
                }}
              />
              <span className="vb-feedback-drop-icon">
                <VbIcon
                  name={feedbackAttachment ? 'check' : feedbackAttachmentError ? 'close' : 'upload'}
                  size={feedbackAttachment ? 18 : 17}
                />
              </span>
              <div className="vb-feedback-drop-main">
                <div className="vb-feedback-drop-title" data-testid="feedback-drop-title">
                  {feedbackAttachment
                    ? feedbackAttachment.name
                    : feedbackAttachmentError
                      ? '附件未添加'
                      : feedbackDropActive
                        ? '松开鼠标即可附加诊断包'
                        : '拖入脱敏诊断包 .zip，或点击选择文件'}
                </div>
                <div className="vb-feedback-drop-sub" data-testid="feedback-drop-sub">
                  {feedbackAttachment
                    ? `${fmtFeedbackFileSize(feedbackAttachment.size)} · 已附加并校验通过；用「打开 GitHub 预填页」后把该文件拖入 Issue 正文框`
                    : feedbackAttachmentError
                      ? `${feedbackAttachmentError} · 点击重新选择 .zip`
                      : feedbackDropActive
                        ? '松手后立即校验格式并显示「已附加」回执'
                        : '支持从资源管理器直接拖入；拖入高亮、成功绿色回执、格式错误红色提示'}
                </div>
              </div>
              {feedbackAttachment?.path && (
                <Button
                  size="small"
                  type="link"
                  data-testid="feedback-attachment-reveal"
                  onClick={(e) => {
                    e.stopPropagation();
                    void window.videobox.showInFolder(feedbackAttachment.path);
                  }}
                >
                  定位文件
                </Button>
              )}
              <span className="vb-feedback-drop-state" data-testid="feedback-drop-state">
                {feedbackAttachment ? (
                  <>
                    <VbIcon name="check" size={12} /> 已附加
                  </>
                ) : feedbackAttachmentError ? (
                  '需 .zip'
                ) : feedbackDropActive ? (
                  '松开附加'
                ) : (
                  '.zip'
                )}
              </span>
              {feedbackAttachment && (
                <button
                  type="button"
                  className="vb-feedback-drop-remove"
                  aria-label="移除附件"
                  data-testid="feedback-attachment-remove"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFeedbackAttachment(null);
                    setFeedbackAttachmentError('');
                    message.info('已移除诊断包附件');
                  }}
                >
                  <VbIcon name="close" size={12} />
                </button>
              )}
            </div>

            <div className="vb-feedback-token-toggle">
              <Button
                type="text"
                size="small"
                onClick={() => setShowTokenSetup((v) => !v)}
                data-testid="feedback-token-toggle"
              >
                <VbIcon name="wrench" size={13} />{' '}
                {showTokenSetup
                  ? '收起手动 Token 设置'
                  : githubAuth?.authenticated && githubAuth.source !== 'settings'
                    ? '手动指定 GitHub Token（当前无需，已自动识别）'
                    : '手动指定 GitHub Token（通常不需要）'}
              </Button>
              {githubAuth?.source === 'settings' && (
                <span className="vb-feedback-token-saved">
                  已保存手动 Token · 点击可更换或清除
                </span>
              )}
            </div>
            {showTokenSetup && (
              <div className="vb-feedback-token-row" data-testid="feedback-token-row">
                <span style={{ fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <VbIcon name="wrench" size={14} /> GitHub Token
                  <span style={{ fontWeight: 400, color: settings?.githubFeedbackToken ? 'var(--sg-ok)' : 'var(--sg-text-3)' }}>
                    {settings?.githubFeedbackToken ? '已保存' : '未配置（可选）'}
                  </span>
                </span>
                <Input.Password
                  style={{ flex: 1, minWidth: 210 }}
                  value={feedbackTokenInput}
                  onChange={(e) => setFeedbackTokenInput(e.target.value)}
                  placeholder={
                    settings?.githubFeedbackToken
                      ? '已加密保存；粘贴新 Token 可覆盖'
                      : 'ghp_... 或 github_pat_...（public_repo / Issues: Read and write）'
                  }
                  autoComplete="off"
                  data-testid="feedback-token"
                />
                <Button size="small" loading={feedbackTokenSaving} onClick={() => void saveFeedbackToken(false)}>
                  保存 Token
                </Button>
                {settings?.githubFeedbackToken && (
                  <Button size="small" loading={feedbackTokenSaving} onClick={() => void saveFeedbackToken(true)}>
                    清除
                  </Button>
                )}
                <Button
                  size="small"
                  type="link"
                  onClick={() =>
                    void window.videobox.openExternal(
                      'https://github.com/settings/tokens/new?scopes=public_repo&description=VideoBox%20Feedback'
                    )
                  }
                >
                  创建 Token
                </Button>
                <div style={{ width: '100%', fontSize: 11.5, color: 'var(--sg-text-3)', lineHeight: 1.6 }}>
                  这是可选的高级配置：普通用户无需手动创建 Token。已登录 GitHub CLI 的开发者会自动复用其登录态；正式发行版推荐由项目维护者部署反馈代理后直接提交。Token
                  仅用作 GitHub API 身份凭证，本机 safeStorage 加密保存，不会写入配置备份与诊断包。
                </div>
              </div>
            )}
            <div className="vb-feedback-actions">
              <Button onClick={() => setFeedbackOpen(false)}>取消</Button>
              <Button icon={<GithubOutlined />} onClick={() => void openGithubPrefill()} data-testid="feedback-open-web">
                打开 GitHub 预填页
              </Button>
              <Button
                type="primary"
                icon={<GithubOutlined />}
                loading={feedbackBusy}
                onClick={() => void submitFeedbackDirect()}
                data-testid="feedback-submit-direct"
              >
                直接提交到 GitHub
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
