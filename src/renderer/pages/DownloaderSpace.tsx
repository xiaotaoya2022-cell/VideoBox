/**
 * 社媒下载器完全体（Spatial Glass）：
 * 1. 视频解析：5 模式（单视频 / 用户主页 / 关键词搜索 / 播放列表 / 资源嗅探）+ 出口 IP + 13 站快捷导航 + 产物矩阵（复制直链/封面/文案/弹幕SRT）
 * 2. 批量下载：多行链接粘贴（自动消化分享文本）+ 折叠下载选项 + 解析态/下载态双层筛选 + 勾选批量操作
 * 3. 下载列表：下载中/已下载切换 + 全部/视频/音频/图片/文本 5 分面 + 缩略图封面 + 弹窗快速预览播放 + 跨模块一键流转
 * 4. 内置浏览器：打开独立持久化嗅探窗 + 一键同步 Cookie + 一键采集当前页作品 + 嗅探流管理
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  App as AntApp,
  Button,
  Checkbox,
  Dropdown,
  Empty,
  Input,
  Modal,
  Pagination,
  Progress,
  Select,
  Space,
  Spin,
  Tag,
  Tooltip
} from 'antd';
import {
  CloudDownloadOutlined,
  CompassOutlined,
  CopyOutlined,
  CustomerServiceOutlined,
  DeleteOutlined,
  DownOutlined,
  DownloadOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  LinkOutlined,
  PauseCircleOutlined,
  PictureOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  RobotOutlined,
  ScissorOutlined,
  SearchOutlined,
  SoundOutlined,
  SubnodeOutlined,
  SyncOutlined,
  UserOutlined
} from '@ant-design/icons';
import { prewarmParseShockwave, triggerParseShockwave } from '../utils/parseShockwave';
import type {
  BrowserCapturedItem,
  DefaultQualityPreference,
  DownloadTaskRow,
  FlatEntry,
  ParseResult,
  ParseTaskRow
} from '../../shared/types';
import { pickPreferredVariantIndex, QUALITY_PREF_OPTIONS } from '../../shared/types';
import { useAppStore, vbMediaUrl } from '../theme';
import { fmtBytes, fmtDuration, fmtSpeed, isTaskError } from '../components/format';
import { copyText } from '../utils/clipboard';
import { extractUrls, firstUrl, platformFromUrl } from '../utils/extract';
import StatusTag from '../components/StatusTag';
import { PLATFORM_LOGOS, type PlatformLogoKey } from '../components/platformLogos';

// ---------------------------------------------------------------------------
// 媒体类型判定：以磁盘文件的真实扩展名为准。
// 历史记录里的 fileType 可能仍是旧逻辑写入的 'video'，不能拿它决定「用什么方式预览 / 归到哪个分类」，
// 否则图文（webp/jpg）、音频（m4a/mp3）、长文章（md）都会被错误地按视频弹窗打开而无法预览。
// ---------------------------------------------------------------------------
const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'];
const VIDEO_EXTS = ['mp4', 'mkv', 'mov', 'webm', 'avi', 'flv', 'm4v', 'ts'];
const AUDIO_EXTS = ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'];
const SUBTITLE_EXTS = ['srt', 'vtt', 'ass', 'ssa'];
const TEXT_EXTS = ['md', 'markdown', 'txt', 'json'];

function fileExtOf(p: string): string {
  const noQuery = (p || '').split(/[?#]/)[0];
  return (noQuery.match(/\.([A-Za-z0-9]{1,8})$/)?.[1] || '').toLowerCase();
}

type PreviewKind = 'video' | 'audio' | 'image' | 'text' | 'subtitle';

function previewKindOf(row: Pick<DownloadTaskRow, 'savePath' | 'fileType'>): PreviewKind {
  const ext = fileExtOf(row.savePath);
  if (IMAGE_EXTS.includes(ext)) return 'image';
  if (AUDIO_EXTS.includes(ext)) return 'audio';
  if (SUBTITLE_EXTS.includes(ext)) return 'subtitle';
  if (TEXT_EXTS.includes(ext)) return 'text';
  if (VIDEO_EXTS.includes(ext)) return 'video';
  // 扩展名缺失 / 未知时再回退到记录里的 fileType
  const ft = String(row.fileType || '').toLowerCase();
  if (ft === 'cover' || ft === 'image') return 'image';
  if (ft === 'audio') return 'audio';
  if (ft === 'subtitle') return 'subtitle';
  if (ft === 'text') return 'text';
  return 'video';
}

/** 列表分面 / 计数使用的归类（同样以真实扩展名为准，修正旧记录被归到「视频」的问题） */
function effectiveFileType(row: Pick<DownloadTaskRow, 'savePath' | 'fileType'>): 'video' | 'audio' | 'image' | 'text' {
  const k = previewKindOf(row);
  return k === 'subtitle' ? 'text' : k;
}

const SITE_GRID: Array<{ key: PlatformLogoKey; label: string; url: string }> = [
  { key: 'tiktok', label: 'TikTok / 抖外', url: 'https://www.tiktok.com/' },
  { key: 'instagram', label: 'Instagram', url: 'https://www.instagram.com/' },
  { key: 'x', label: 'X / Twitter', url: 'https://x.com/' },
  { key: 'douyin', label: '抖音', url: 'https://www.douyin.com/' },
  { key: 'xiaohongshu', label: '小红书', url: 'https://www.xiaohongshu.com/' },
  { key: 'bilibili', label: 'Bilibili / B站', url: 'https://www.bilibili.com/' },
  { key: 'youtube', label: 'YouTube / 油管', url: 'https://www.youtube.com/' },
  { key: 'facebook', label: 'Facebook / 脸书', url: 'https://www.facebook.com/' },
  { key: 'kwai', label: 'Kwai / 快海外', url: 'https://www.kwai.com/' },
  { key: 'kuaishou', label: '快手', url: 'https://www.kuaishou.com/' },
  { key: 'vimeo', label: 'Vimeo / V站', url: 'https://vimeo.com/' },
  { key: 'xinpianchang', label: '新片场', url: 'https://www.xinpianchang.com/' }
];

function formatExitIp(info: {
  ip: string;
  country: string;
  city: string;
  region: string;
  asn: string;
}): string {
  const loc: string[] = [];
  for (const part of [info.city, info.region, info.country]) {
    const p = (part || '').trim();
    if (!p) continue;
    if (loc.some((x) => x.toLowerCase() === p.toLowerCase())) continue;
    loc.push(p);
  }
  const asnNum = (info.asn || '').replace(/^AS/i, '');
  const parts = [info.ip];
  if (loc.length > 0) parts.push(loc.join(', '));
  if (asnNum) parts.push(asnNum);
  return parts.filter(Boolean).join(' · ');
}

type DlSubTab = 'parse' | 'batch' | 'list' | 'browser';
type ParseMode = 'single' | 'channel' | 'search' | 'playlist' | 'sniff';

interface ParsedEntry {
  task: ParseTaskRow;
  result: ParseResult;
  elapsedSec: number;
}

const PARSE_SNAPSHOT_KEY = 'videobox.downloader.parse.v1';
const PARSE_MODES: ParseMode[] = ['single', 'channel', 'search', 'playlist', 'sniff'];

interface ParseSnapshot {
  input: string;
  entries: ParsedEntry[];
  parseMode: ParseMode;
  searchSite: 'youtube' | 'bilibili';
  savedAt: number;
}

function normalizeParseSnapshot(raw: unknown): ParseSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawEntries = Array.isArray(obj.entries) ? obj.entries : [];
  const entries = rawEntries.filter((e): e is ParsedEntry => {
    if (!e || typeof e !== 'object') return false;
    const item = e as Partial<ParsedEntry>;
    return Boolean(item.task?.id && item.result?.title && Array.isArray(item.result?.variants));
  });
  return {
    input: typeof obj.input === 'string' ? obj.input : '',
    // 仅保留最新一条解析结果，避免旧记录与新记录堆叠
    entries: entries.slice(0, 1),
    parseMode: PARSE_MODES.includes(obj.parseMode as ParseMode) ? (obj.parseMode as ParseMode) : 'single',
    searchSite: obj.searchSite === 'bilibili' ? 'bilibili' : 'youtube',
    savedAt: typeof obj.savedAt === 'number' && Number.isFinite(obj.savedAt) ? obj.savedAt : 0
  };
}

function readLocalParseSnapshot(): ParseSnapshot | null {
  try {
    const raw = localStorage.getItem(PARSE_SNAPSHOT_KEY);
    if (!raw) return null;
    return normalizeParseSnapshot(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

interface BatchItem {
  id: string;
  url: string;
  parseStatus: 'pending' | 'parsing' | 'done' | 'failed';
  downloadStatus: 'idle' | 'downloading' | 'done' | 'failed' | 'canceled';
  parseTaskId?: string;
  downloadTaskId?: string;
  title?: string;
  error?: string;
  createdAt: number;
}

interface BatchVariantOption {
  origIdx: number;
  quality: string;
  ext: string;
  sizeBytes?: number;
  label: string;
}

/** 批量下载设置弹窗中的单条配置：与单次解析共用「主产物 + 附加产物」模型 */
interface BatchDialogItem {
  id: string;
  parseTaskId: string;
  title: string;
  platform: string;
  coverUrl?: string;
  result: ParseResult;
  mediaKind: 'video' | 'audio' | 'images' | 'article' | 'other';
  videoVariants: BatchVariantOption[];
  audioVariants: BatchVariantOption[];
  imageIndexes: number[];
  imageCount: number;
}

export default function DownloaderSpace() {
  const { message } = AntApp.useApp();
  const { t, subTab, navigate, handoff, clearHandoff, downloads, refreshDownloads, dispatchHandoff, settings } =
    useAppStore();

  const bootSnap = useMemo(() => readLocalParseSnapshot(), []);
  const [tab, setTab] = useState<DlSubTab>((subTab as DlSubTab) || 'parse');
  const [parseMode, setParseMode] = useState<ParseMode>(bootSnap?.parseMode || 'single');
  const [input, setInput] = useState(bootSnap?.input || '');
  const [searchSite, setSearchSite] = useState<'youtube' | 'bilibili'>(bootSnap?.searchSite || 'youtube');
  const [parsing, setParsing] = useState(false);
  const [parseSeconds, setParseSeconds] = useState(0);
  const [entries, setEntries] = useState<ParsedEntry[]>(bootSnap?.entries || []);
  const [selectedVideoIdx, setSelectedVideoIdx] = useState<Record<string, number>>({});
  const [flatEntries, setFlatEntries] = useState<FlatEntry[]>([]);
  const [selectedFlatUrls, setSelectedFlatUrls] = useState<string[]>([]);
  const [lastError, setLastError] = useState<{ url: string; message: string } | null>(null);
  const [exitIpText, setExitIpText] = useState<string>('');
  const [exitIpTitle, setExitIpTitle] = useState<string>('');
  const [ipLoading, setIpLoading] = useState(false);
  const ipProbedRef = useRef(false);

  // Batch tab state
  const [batchText, setBatchText] = useState('');
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [batchSelectedIds, setBatchSelectedIds] = useState<string[]>([]);
  const [batchParseFilter, setBatchParseFilter] = useState<string>('all');
  const [batchDlFilter, setBatchDlFilter] = useState<string>('all');
  const [batchQualityPref, setBatchQualityPref] = useState<DefaultQualityPreference>(
    () => settings?.defaultQuality ?? 'best'
  );
  useEffect(() => {
    if (settings?.defaultQuality) setBatchQualityPref(settings.defaultQuality);
  }, [settings?.defaultQuality]);
  const [batchSaveCover, setBatchSaveCover] = useState(false);
  const [batchSaveText, setBatchSaveText] = useState(false);
  const [batchSaveMp3, setBatchSaveMp3] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  // 批量下载设置弹窗（点击「下载 (N)」先弹出：全局画质策略 + 逐条微调 + 附加产物）
  const [batchDialogOpen, setBatchDialogOpen] = useState(false);
  const [batchDialogLoading, setBatchDialogLoading] = useState(false);
  const [batchDialogBusy, setBatchDialogBusy] = useState(false);
  const [batchDialogItems, setBatchDialogItems] = useState<BatchDialogItem[]>([]);
  const [batchDialogError, setBatchDialogError] = useState('');
  const [batchItemVariant, setBatchItemVariant] = useState<Record<string, number>>({});

  // List tab state
  const [listScope, setListScope] = useState<'active' | 'done'>('done');
  const [listFacet, setListFacet] = useState<'all' | 'video' | 'audio' | 'image' | 'text'>('all');
  const [listPage, setListPage] = useState(1);
  const [previewTask, setPreviewTask] = useState<DownloadTaskRow | null>(null);
  const [previewText, setPreviewText] = useState('');
  const [previewError, setPreviewError] = useState('');
  // 图集缩略图菜单：同一时间只展开一张解析结果卡的菜单
  const [imageMenuOpenId, setImageMenuOpenId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setPreviewText('');
    setPreviewError('');
    if (previewTask) {
      const k = previewKindOf(previewTask);
      if (k === 'text' || k === 'subtitle') {
        void window.videobox.readTextFile(previewTask.savePath).then((r) => {
          if (alive) setPreviewText(r.content ?? r.error ?? '');
        });
      }
    }
    return () => {
      alive = false;
    };
  }, [previewTask]);

  // Browser & Sniff tab state
  const [browserUrl, setBrowserUrl] = useState('https://www.douyin.com/');
  const [sniffed, setSniffed] = useState<
    Array<{ url: string; contentType?: string; contentLength?: number; host: string; ts: number }>
  >([]);
  const [capturedItems, setCapturedItems] = useState<BrowserCapturedItem[]>([]);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pendingMp3ExtractRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (subTab && ['parse', 'batch', 'list', 'browser'].includes(subTab)) {
      setTab(subTab as DlSubTab);
    }
  }, [subTab]);

  useEffect(() => {
    void window.videobox.sniffedList().then(setSniffed).catch(() => undefined);
    const offSniff = window.videobox.onSniffedUpdate((list) => setSniffed(list));
    const offCap = window.videobox.onBrowserCaptured((items) => setCapturedItems(items));
    return () => {
      offSniff();
      offCap();
    };
  }, []);

  // 上次解析结果与输入框链接持久化：
  // 1) localStorage 同步恢复（零闪烁）；2) userData 落盘文件兜底（隐藏到托盘/强制结束也不丢）；
  // 3) 数据库解析历史作为最后兜底。
  useEffect(() => {
    let cancelled = false;
    const fallbackFromHistory = (): void => {
      if (handoff && handoff.target === 'downloader' && handoff.url) return;
      void window.videobox
        .listParseHistory()
        .then((rows) => {
          if (cancelled) return;
          const lastDone = rows.find((r) => r.status === 'done' && r.resultJson);
          if (!lastDone?.resultJson) return;
          try {
            const result = JSON.parse(lastDone.resultJson) as ParseResult;
            if (!result || !result.title) return;
            setEntries((prev) =>
              prev.length > 0
                ? prev
                : [
                    {
                      task: lastDone,
                      result,
                      elapsedSec: Math.max(0.1, (lastDone.updatedAt - lastDone.createdAt) / 1000)
                    }
                  ]
            );
            setInput((prev) => prev || lastDone.sourceUrl);
          } catch {
            // 历史结果损坏时忽略
          }
        })
        .catch(() => undefined);
    };

    void window.videobox
      .loadParseState()
      .then((remoteRaw) => {
        if (cancelled) return;
        const remote = normalizeParseSnapshot(remoteRaw);
        const local = bootSnap;
        const useRemote = Boolean(
          remote &&
            (!local ||
              remote.savedAt >= local.savedAt ||
              (remote.entries.length > 0 && local.entries.length === 0))
        );
        const chosen = useRemote ? remote : local;
        if (useRemote && remote) {
          setInput(remote.input);
          setEntries(remote.entries);
          setParseMode(remote.parseMode);
          setSearchSite(remote.searchSite);
        }
        if (!chosen || chosen.entries.length === 0) fallbackFromHistory();
      })
      .catch(() => {
        if (!cancelled && (!bootSnap || bootSnap.entries.length === 0)) fallbackFromHistory();
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const snapshot: ParseSnapshot = {
      input,
      entries: entries.slice(0, 1),
      parseMode,
      searchSite,
      savedAt: Date.now()
    };
    try {
      localStorage.setItem(PARSE_SNAPSHOT_KEY, JSON.stringify(snapshot));
    } catch {
      // 存储空间不足时忽略
    }
    const timer = setTimeout(() => {
      void window.videobox
        .saveParseState(snapshot as unknown as Record<string, unknown>)
        .catch(() => undefined);
    }, 80);
    return () => clearTimeout(timer);
  }, [input, entries, parseMode, searchSite]);

  // Receive cross-module handoff from Home or Command Palette
  useEffect(() => {
    if (!handoff || handoff.target !== 'downloader') return;
    if (handoff.subTab && ['parse', 'batch', 'list', 'browser'].includes(handoff.subTab)) {
      setTab(handoff.subTab as DlSubTab);
    }
    if (handoff.url) {
      if (handoff.subTab === 'batch') {
        setBatchText(handoff.url);
      } else {
        setInput(handoff.url);
        void doParse(handoff.url);
      }
    }
    clearHandoff();
  }, [handoff]);

  // Sync batch items & pending MP3 extraction tasks with live downloads
  useEffect(() => {
    if (pendingMp3ExtractRef.current.size > 0) {
      for (const dlId of Array.from(pendingMp3ExtractRef.current)) {
        const hit = downloads.find((d) => d.id === dlId);
        if (!hit) continue;
        if (hit.status === 'done' && hit.savePath) {
          pendingMp3ExtractRef.current.delete(dlId);
          void window.videobox
            .mediaRun({
              op: 'extractAudio',
              input: hit.savePath,
              params: { audioFormat: 'mp3', audioBitrate: '192k' }
            })
            .then((res) => {
              if (isTaskError(res)) message.error(`MP3 提取失败：${res.error}`);
              else message.success('MP3 音频提取任务已提交（输出至 downloads/media）');
            })
            .catch((e) => message.error(`MP3 提取失败：${e instanceof Error ? e.message : String(e)}`));
        } else if (hit.status === 'failed' || hit.status === 'canceled') {
          pendingMp3ExtractRef.current.delete(dlId);
          message.error('前置视频下载失败，已取消 MP3 提取');
        }
      }
    }
    if (batchItems.length === 0) return;
    setBatchItems((prev) =>
      prev.map((it) => {
        if (!it.downloadTaskId) return it;
        const hit = downloads.find((d) => d.id === it.downloadTaskId);
        if (!hit) return it;
        const st: BatchItem['downloadStatus'] =
          hit.status === 'done'
            ? 'done'
            : hit.status === 'failed'
              ? 'failed'
              : hit.status === 'canceled'
                ? 'canceled'
                : 'downloading';
        return st === it.downloadStatus ? it : { ...it, downloadStatus: st };
      })
    );
  }, [downloads]);

  const startTimer = () => {
    setParseSeconds(0);
    if (timerRef.current) clearInterval(timerRef.current);
    const startedAt = performance.now();
    // 0.1 秒精度：每 100ms 刷新一次当前解析耗时
    timerRef.current = setInterval(() => {
      setParseSeconds(Math.max(0.1, (performance.now() - startedAt) / 1000));
    }, 100);
  };
  const stopTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const refreshExitIp = async () => {
    setIpLoading(true);
    try {
      const res = await window.videobox.networkTest();
      if (res.ipInfo && res.ipInfo.ip) {
        setExitIpText(formatExitIp(res.ipInfo));
        setExitIpTitle(
          [res.ipInfo.isp, res.ipInfo.org, res.ipInfo.asn].filter((x, i, arr) => x && arr.indexOf(x) === i).join(' · ')
        );
      } else {
        setExitIpText(t('暂未获取到外网出口 IP', 'Exit IP unavailable'));
        setExitIpTitle('');
      }
    } catch {
      setExitIpText(t('网络检测失败', 'Probe failed'));
      setExitIpTitle('');
    } finally {
      setIpLoading(false);
    }
  };

  // 首次进入解析页时自动探测并显示当前出口 IP
  useEffect(() => {
    if (tab !== 'parse' || ipProbedRef.current) return;
    ipProbedRef.current = true;
    void refreshExitIp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  async function doParse(urlOverride?: string) {
    const raw = (urlOverride ?? input).trim();
    if (!raw) {
      message.warning(t('请输入视频链接、主页链接或搜索关键词', 'Enter URL or search query'));
      return;
    }

    if (parseMode === 'sniff') {
      const target = firstUrl(raw) || raw;
      const res = await window.videobox.openCaptureBrowser(target);
      if (!res.ok) message.error(res.error || '打开嗅探浏览器失败');
      else {
        setTab('browser');
        message.success('已在内置浏览器打开，正在实时嗅探流媒体');
      }
      return;
    }

    if (parseMode === 'channel' || parseMode === 'playlist' || parseMode === 'search') {
      setParsing(true);
      setLastError(null);
      startTimer();
      try {
        const res = await window.videobox.listExtract({
          input: parseMode === 'search' ? raw : firstUrl(raw) || raw,
          mode: parseMode,
          searchPlatform: searchSite,
          limit: 25
        });
        if (res.error) {
          setLastError({ url: raw, message: res.error });
          message.error('列表提取失败：' + res.error);
        } else {
          setFlatEntries(res.entries);
          setSelectedFlatUrls(res.entries.map((e) => e.url));
          message.success(`共提取 ${res.entries.length} 条视频`);
        }
      } finally {
        stopTimer();
        setParsing(false);
      }
      return;
    }

    const url = firstUrl(raw) || raw;
    setParsing(true);
    setLastError(null);
    startTimer();
    const t0 = performance.now();
    try {
      const { task, result, error } = await window.videobox.parse(url);
      const elapsedSec = Math.max(0.1, (performance.now() - t0) / 1000);
      if (error || !result) {
        setLastError({ url, message: error ?? '解析失败' });
        message.error('解析失败：' + (error ?? '未知错误'));
      } else {
        // 新解析成功即替换旧结果，始终仅展示最新一条解析记录
        setEntries([{ task, result, elapsedSec }]);
        message.success(`解析成功：${result.title.slice(0, 32)}`);
      }
    } catch (e) {
      setLastError({ url, message: e instanceof Error ? e.message : String(e) });
    } finally {
      stopTimer();
      setParsing(false);
    }
  }

  const enqueueVariant = async (parseTaskId: string, variantIndex: number, title: string) => {
    const res = await window.videobox.createDownload({ parseTaskId, variantIndex });
    if (isTaskError(res)) message.error(res.error);
    else message.success(`已加入下载队列：${title.slice(0, 28)}`);
  };

  const extractMp3FromVideo = async (
    parseTaskId: string,
    videoVariants: Array<{ v: ParseResult['variants'][number]; origIdx: number }>
  ) => {
    if (videoVariants.length === 0) return;
    // Prefer 540p or smallest known size for fast local FFmpeg MP3 extraction
    const preferred =
      videoVariants.find((x) => x.v.quality.toLowerCase().includes('540')) ||
      [...videoVariants].sort((a, b) => (a.v.sizeBytes || Number.MAX_SAFE_INTEGER) - (b.v.sizeBytes || Number.MAX_SAFE_INTEGER))[0] ||
      videoVariants[0];
    const res = await window.videobox.createDownload({ parseTaskId, variantIndex: preferred.origIdx });
    if (isTaskError(res)) {
      message.error(res.error);
      return;
    }
    pendingMp3ExtractRef.current.add(res.id);
    message.success('正在下载视频并在完成后自动提取 MP3（FFmpeg）');
  };

  const enqueueCover = async (parseTaskId: string) => {
    const res = await window.videobox.saveCoverAsset(parseTaskId);
    if (isTaskError(res)) message.error(res.error);
    else message.success('封面已加入下载队列');
  };

  const saveCopywriting = async (r: ParseResult) => {
    const content = [
      `标题：${r.title}`,
      r.uploader ? `作者：${r.uploader}` : '',
      `平台：${r.platform}`,
      `链接：${r.canonicalUrl}`,
      '',
      r.articleMarkdown || r.description || '（无正文简介）'
    ]
      .filter(Boolean)
      .join('\n');
    const res = await window.videobox.saveTextAsset({ title: r.title, content });
    if (res.ok) message.success(`文案已保存至 ${res.path}`);
  };

  const fetchDanmaku = async (url: string) => {
    const res = await window.videobox.danmaku(url);
    if (res.error) message.error(res.error);
    else message.success(`弹幕已导出（${res.count} 条）：${res.srtPath}`);
  };

  // ---------- Batch Download ----------
  const runBatchParse = async () => {
    const urls = extractUrls(batchText);
    if (urls.length === 0) {
      message.warning('请在输入框中粘贴至少一条有效链接（支持分享文案直接粘贴，每行一条）');
      return;
    }
    const created: BatchItem[] = urls.map((url, idx) => ({
      id: `${Date.now()}-${idx}`,
      url,
      parseStatus: 'pending',
      downloadStatus: 'idle',
      createdAt: Date.now()
    }));
    setBatchItems((prev) => [...created, ...prev]);
    setBatchRunning(true);
    for (const item of created) {
      setBatchItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, parseStatus: 'parsing' } : x)));
      const res = await window.videobox.parse(item.url);
      if (res.result) {
        setBatchItems((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? { ...x, parseStatus: 'done', parseTaskId: res.task.id, title: res.result!.title }
              : x
          )
        );
      } else {
        setBatchItems((prev) =>
          prev.map((x) =>
            x.id === item.id ? { ...x, parseStatus: 'failed', error: res.error || '解析失败' } : x
          )
        );
      }
    }
    setBatchRunning(false);
    message.success(`批量解析完成（共 ${created.length} 条）`);
  };

  /** 点击「下载 (N)」：先读取所选项的解析结果，弹出统一的批量下载设置面板 */
  const openBatchDialog = async () => {
    const targets = batchItems.filter(
      (it) =>
        it.parseStatus === 'done' &&
        it.parseTaskId &&
        (batchSelectedIds.length === 0 || batchSelectedIds.includes(it.id))
    );
    if (targets.length === 0) {
      message.warning('没有可下载的已解析条目，请先完成解析或勾选已解析条目');
      return;
    }
    setBatchDialogOpen(true);
    setBatchDialogLoading(true);
    setBatchDialogError('');
    setBatchDialogItems([]);
    setBatchItemVariant({});
    try {
      const ptList = await window.videobox.listParseHistory();
      const byId = new Map(ptList.map((p) => [p.id, p]));
      const options: BatchDialogItem[] = [];
      for (const it of targets) {
        const pt = byId.get(it.parseTaskId!);
        if (!pt?.resultJson) continue;
        let pr: ParseResult;
        try {
          pr = JSON.parse(pt.resultJson) as ParseResult;
        } catch {
          continue;
        }
        const indexed = pr.variants.map((v, origIdx) => ({ v, origIdx }));
        const isImageVar = (x: { v: ParseResult['variants'][number] }) => x.v.quality.toLowerCase().startsWith('image');
        const isAudioVar = (x: { v: ParseResult['variants'][number] }) =>
          x.v.quality.toLowerCase() === 'audio' || ['mp3', 'm4a', 'wav', 'flac', 'aac', 'ogg', 'opus'].includes(x.v.ext.toLowerCase());
        const isArticleVar = (x: { v: ParseResult['variants'][number] }) =>
          ['md', 'markdown', 'txt'].includes(x.v.ext.toLowerCase()) || x.v.quality.toLowerCase().startsWith('article');
        const imageVars = indexed.filter((x) => isImageVar(x));
        const articleVars = indexed.filter((x) => isArticleVar(x));
        const audioVars = indexed.filter((x) => isAudioVar(x));
        const videoVars = indexed.filter((x) => !isImageVar(x) && !isArticleVar(x) && !isAudioVar(x));
        const toOpt = (x: { v: ParseResult['variants'][number]; origIdx: number }): BatchVariantOption => ({
          origIdx: x.origIdx,
          quality: x.v.quality,
          ext: x.v.ext,
          sizeBytes: x.v.sizeBytes,
          label: `${x.v.quality} · ${x.v.ext.toUpperCase()}${x.v.sizeBytes ? ` · ${fmtBytes(x.v.sizeBytes)}` : ''}`
        });
        const isImages = pr.mediaKind === 'images' || (imageVars.length > 0 && videoVars.length === 0);
        const isArticle = pr.mediaKind === 'article' || articleVars.length > 0;
        const mediaKind: BatchDialogItem['mediaKind'] = isImages
          ? 'images'
          : isArticle
            ? 'article'
            : videoVars.length > 0
              ? 'video'
              : audioVars.length > 0
                ? 'audio'
                : 'other';
        options.push({
          id: it.id,
          parseTaskId: it.parseTaskId!,
          title: pr.title || it.title || it.url,
          platform: pr.platform || platformFromUrl(it.url)?.label || '通用',
          coverUrl: pr.coverUrl || undefined,
          result: pr,
          mediaKind,
          videoVariants: videoVars.map(toOpt),
          audioVariants: audioVars.map(toOpt),
          imageIndexes: imageVars.map((x) => x.origIdx),
          imageCount: imageVars.length
        });
      }
      setBatchDialogItems(options);
      if (options.length === 0) setBatchDialogError('所选条目缺少解析结果，请重新解析后再试');
    } catch (e) {
      setBatchDialogError(`读取下载选项失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBatchDialogLoading(false);
    }
  };

  /** 在弹窗中确认后提交：逐条主产物（画质/全部图片/文章）+ 全局附加产物（封面/TXT/MP3） */
  const confirmBatchDownloads = async () => {
    const targets = batchDialogItems;
    if (targets.length === 0 || batchDialogBusy) return;
    setBatchDialogBusy(true);
    let ok = 0;
    let mp3Count = 0;
    try {
      for (const item of targets) {
        if (batchSaveCover && item.coverUrl) void window.videobox.saveCoverAsset(item.parseTaskId);
        if (batchSaveText) void saveCopywriting(item.result);

        if (item.mediaKind === 'images' && item.imageIndexes.length > 0) {
          const rs = await window.videobox.createDownloadBatch({
            parseTaskId: item.parseTaskId,
            variantIndexes: item.imageIndexes
          });
          if (Array.isArray(rs) && rs.length > 0) {
            ok += 1;
            setBatchItems((prev) =>
              prev.map((x) => (x.id === item.id ? { ...x, downloadTaskId: rs[0].id, downloadStatus: 'downloading' } : x))
            );
          }
          continue;
        }

        const chosenIdx =
          item.mediaKind === 'video' || item.mediaKind === 'audio'
            ? (batchItemVariant[item.id] ?? pickPreferredVariantIndex(item.result.variants, batchQualityPref))
            : pickPreferredVariantIndex(item.result.variants, batchQualityPref);
        const r = await window.videobox.createDownload({ parseTaskId: item.parseTaskId, variantIndex: chosenIdx });
        if (!isTaskError(r)) {
          ok += 1;
          setBatchItems((prev) =>
            prev.map((x) => (x.id === item.id ? { ...x, downloadTaskId: r.id, downloadStatus: 'downloading' } : x))
          );
          if (item.mediaKind === 'video' && batchSaveMp3) {
            mp3Count += 1;
            if (item.audioVariants.length > 0) {
              const ar = await window.videobox.createDownload({
                parseTaskId: item.parseTaskId,
                variantIndex: item.audioVariants[0].origIdx
              });
              if (isTaskError(ar)) message.warning(`「${item.title.slice(0, 18)}」附带音频入队失败：${ar.error}`);
            } else {
              // 视频下载完成后由 FFmpeg 提取 192k MP3（复用现有 pending 队列）
              pendingMp3ExtractRef.current.add(r.id);
            }
          }
        } else {
          message.warning(`「${item.title.slice(0, 18)}」入队失败：${r.error}`);
        }
      }
      setBatchDialogBusy(false);
      setBatchDialogOpen(false);
      if (ok > 0) {
        message.success(
          `已提交 ${ok} 个批量下载任务${mp3Count > 0 ? `，其中 ${mp3Count} 个将在视频完成后自动提取 MP3` : ''}`
        );
      } else {
        message.warning('没有成功提交任何下载任务');
      }
    } catch (e) {
      setBatchDialogBusy(false);
      message.error(`批量下载提交失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const filteredBatch = useMemo(() => {
    return batchItems.filter((it) => {
      if (batchParseFilter !== 'all' && it.parseStatus !== batchParseFilter) return false;
      if (batchDlFilter !== 'all' && it.downloadStatus !== batchDlFilter) return false;
      return true;
    });
  }, [batchItems, batchParseFilter, batchDlFilter]);

  // ---------- Download Library ----------
  const activeRows = useMemo(
    () => downloads.filter((d) => d.status === 'pending' || d.status === 'downloading' || d.status === 'paused'),
    [downloads]
  );
  const finishedRows = useMemo(
    () => downloads.filter((d) => d.status === 'done' || d.status === 'failed' || d.status === 'canceled'),
    [downloads]
  );

  const scopedRows = listScope === 'active' ? activeRows : finishedRows;
  const facetCounts = useMemo(() => {
    const c = { all: scopedRows.length, video: 0, audio: 0, image: 0, text: 0 };
    for (const r of scopedRows) {
      c[effectiveFileType(r)] += 1;
    }
    return c;
  }, [scopedRows]);

  const filteredListRows = useMemo(() => {
    return scopedRows.filter((r) => {
      if (listFacet === 'all') return true;
      return effectiveFileType(r) === listFacet;
    });
  }, [scopedRows, listFacet]);

  const pageSize = 10;
  const pagedRows = filteredListRows.slice((listPage - 1) * pageSize, listPage * pageSize);

  const fmtTs = (ms?: number | null) => {
    if (!ms) return '-';
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };

  return (
    <div className="sg-container">
      {/* Space Header + Sub-tabs */}
      <div className="sg-space-head">
        <div>
          <h1 className="sg-title">{t('社媒下载器', 'Social Media Downloader')}</h1>
          <p className="sg-subtitle">
            {t('多平台解析、批量下载、资产库管理与内置嗅探浏览器集成', 'Multi-platform parser, batch downloader, asset library & capture browser')}
          </p>
        </div>

        <div className="sg-subtabs">
          <button className={`sg-subtab ${tab === 'parse' ? 'active' : ''}`} onClick={() => setTab('parse')}>
            {t('视频解析', 'Video Parser')}
          </button>
          <button className={`sg-subtab ${tab === 'batch' ? 'active' : ''}`} onClick={() => setTab('batch')}>
            {t('批量下载', 'Batch')}
          </button>
          <button
            className={`sg-subtab ${tab === 'list' ? 'active' : ''}`}
            data-testid="dl-subtab-list"
            onClick={() => {
              setTab('list');
              void refreshDownloads();
            }}
          >
            {t('下载列表', 'Downloads')}
            <span className="vb-mono" style={{ opacity: 0.7 }}>
              ({downloads.length})
            </span>
          </button>
          <button className={`sg-subtab ${tab === 'browser' ? 'active' : ''}`} onClick={() => setTab('browser')}>
            <CompassOutlined />
            {t('内置浏览器 & 嗅探', 'Browser & Sniff')}
          </button>
        </div>
      </div>

      {/* ================= TAB 1: 视频解析 ================= */}
      {tab === 'parse' && (
        <div className="sg-panel">
          {/* 5 Parse Modes + Exit IP */}
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div className="sg-subtabs">
              {(
                [
                  ['single', t('单视频下载', 'Single Video')],
                  ['channel', t('用户主页下载', 'Channel / User')],
                  ['search', t('搜索下载', 'Search')],
                  ['playlist', t('播放列表下载', 'Playlist')],
                  ['sniff', t('资源嗅探', 'Sniff Stream')]
                ] as Array<[ParseMode, string]>
              ).map(([m, label]) => (
                <button
                  key={m}
                  className={`sg-subtab ${parseMode === m ? 'active' : ''}`}
                  onClick={() => setParseMode(m)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <span
                className="sg-tag vb-num"
                title={exitIpTitle || undefined}
                style={{
                  height: 28,
                  padding: '0 10px',
                  borderRadius: 8,
                  fontSize: 11.5,
                  maxWidth: 460,
                  display: 'inline-block',
                  lineHeight: '26px',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
              >
                {ipLoading && !exitIpText
                  ? t('正在检测出口 IP…', 'Probing exit IP...')
                  : exitIpText || t('当前出口 IP：点击检测', 'Exit IP: click probe')}
              </span>
              <Button size="small" type="text" loading={ipLoading} onClick={() => void refreshExitIp()} style={{ color: 'var(--sg-accent)', fontWeight: 600 }}>
                {t('刷新 IP', 'Refresh IP')}
              </Button>
            </div>
          </div>

          {/* Sculptural Parse Capsule */}
          <div className={`sg-beam-wrap sg-hero-input ${parsing ? 'active' : ''}`}>
            <div className="sg-beam-inner" style={{ padding: 11 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                {parseMode === 'search' && (
                  <Select
                    value={searchSite}
                    onChange={setSearchSite}
                    style={{ width: 132 }}
                    size="large"
                    options={[
                      { value: 'youtube', label: 'YouTube' },
                      { value: 'bilibili', label: 'Bilibili' }
                    ]}
                  />
                )}
                <Input
                  allowClear
                  size="large"
                  data-testid="parse-url-input"
                  prefix={parseMode === 'search' ? <SearchOutlined /> : <LinkOutlined style={{ color: 'var(--sg-accent)' }} />}
                  placeholder={
                    parseMode === 'search'
                      ? t('输入搜索关键词（如：AI 科普动画教程）', 'Enter search keyword...')
                      : parseMode === 'channel'
                        ? t('粘贴博主主页链接（YouTube / B站频道，抖音/小红书推荐用内置浏览器）', 'Paste creator channel URL...')
                        : parseMode === 'playlist'
                          ? t('粘贴播放列表 / 合集链接', 'Paste playlist URL...')
                          : parseMode === 'sniff'
                            ? t('输入任意网页地址，在内置浏览器中打开并实时嗅探视频流', 'Open URL in built-in sniffer browser...')
                            : t('粘贴视频详情页链接或整段分享文案（支持 1000+ 平台）', 'Paste video URL or share text...')
                  }
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onPressEnter={() => void doParse()}
                  style={{ flex: 1, minWidth: 260, height: 44 }}
                />
                <button
                  className="sg-primary-btn vb-edge-flow"
                  data-testid="parse-submit-btn"
                  disabled={parsing}
                  onPointerDown={() => {
                    if (!parsing) prewarmParseShockwave();
                  }}
                  onClick={(e) => {
                    if (parsing) return;
                    if (input.trim() && parseMode !== 'sniff') triggerParseShockwave(e.currentTarget);
                    void doParse();
                  }}
                  style={{ height: 44, padding: '0 22px', whiteSpace: 'nowrap', borderRadius: 11, fontSize: 14 }}
                >
                  {parsing ? `${t('解析中', 'Parsing')} ${parseSeconds.toFixed(1)}s` : parseMode === 'sniff' ? t('打开嗅探', 'Sniff') : t('开始解析', 'Parse')}
                </button>
              </div>
              {input && parseMode === 'single' && firstUrl(input) && (
                <div style={{ marginTop: 9, paddingLeft: 3, fontSize: 12, color: 'var(--sg-text-2)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  {t('识别平台：', 'Platform: ')}
                  <span className="sg-badge-accent">{platformFromUrl(firstUrl(input)!)?.label || '通用/直链'}</span>
                </div>
              )}
            </div>
          </div>

          {/* 解析结果区：仅此区域滚动，上方模式切换与输入胶囊固定 */}
          <div className="sg-results-scroll">
          {/* Error Banner */}
          {lastError && (
            <div
              className="sg-glass"
              style={{
                padding: '12px 16px',
                borderColor: 'rgba(239, 68, 68, 0.38)',
                background: 'var(--sg-err-soft)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12
              }}
            >
              <div style={{ fontSize: 13 }}>
                <strong style={{ color: 'var(--sg-err)' }}>{t('解析失败：', 'Parse Failed: ')}</strong>
                <span>{lastError.message}</span>
              </div>
              <Space>
                <Button size="small" onClick={() => void doParse(lastError.url)}>
                  {t('重试', 'Retry')}
                </Button>
                <Button
                  size="small"
                  onClick={() => {
                    setBrowserUrl(lastError.url);
                    setTab('browser');
                    void window.videobox.openCaptureBrowser(lastError.url);
                  }}
                >
                  {t('用内置浏览器打开', 'Open in Browser')}
                </Button>
              </Space>
            </div>
          )}

          {/* Flat Playlist / Search / Channel Results */}
          {flatEntries.length > 0 && (
            <div className="sg-glass" style={{ padding: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <span style={{ fontWeight: 650 }}>
                  {t(`列表提取结果（已选 ${selectedFlatUrls.length} / ${flatEntries.length}）`, `Extracted ${selectedFlatUrls.length} / ${flatEntries.length}`)}
                </span>
                <Space>
                  <Button
                    size="small"
                    onClick={() =>
                      setSelectedFlatUrls(selectedFlatUrls.length === flatEntries.length ? [] : flatEntries.map((e) => e.url))
                    }
                  >
                    {selectedFlatUrls.length === flatEntries.length ? '取消全选' : '全选'}
                  </Button>
                  <Button
                    size="small"
                    type="primary"
                    disabled={selectedFlatUrls.length === 0}
                    onClick={() => {
                      setBatchText(selectedFlatUrls.join('\n'));
                      setTab('batch');
                      message.success(`已送入批量下载队列（${selectedFlatUrls.length} 条）`);
                    }}
                  >
                    送入批量下载
                  </Button>
                  <Button
                    size="small"
                    disabled={selectedFlatUrls.length === 0}
                    onClick={async () => {
                      const picked = flatEntries.filter((e) => selectedFlatUrls.includes(e.url));
                      await window.videobox.createCreatorTask({
                        platform: picked[0]?.platform || 'generic',
                        creatorUrl: input,
                        creatorName: picked[0]?.uploader || input.slice(0, 40),
                        items: picked.map((p) => ({
                          url: p.url,
                          title: p.title,
                          durationSec: p.durationSec,
                          coverUrl: p.coverUrl
                        }))
                      });
                      navigate('copywriting', 'creator');
                      message.success('已创建博主批量转文字任务');
                    }}
                  >
                    批量提取文案
                  </Button>
                </Space>
              </div>
              <div style={{ maxHeight: 340, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {flatEntries.map((item) => {
                  const checked = selectedFlatUrls.includes(item.url);
                  return (
                    <div
                      key={item.url}
                      className="sg-well"
                      data-vb-list-row="true"
                      style={{ padding: '8px 12px', display: 'flex', alignItems: 'center', gap: 10 }}
                    >
                      <Checkbox
                        checked={checked}
                        onChange={(e) =>
                          setSelectedFlatUrls((prev) =>
                            e.target.checked ? [...prev, item.url] : prev.filter((u) => u !== item.url)
                          )
                        }
                      />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.title}
                        </div>
                        <div className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
                          {item.uploader || item.platform} · {item.durationSec ? fmtDuration(item.durationSec) : '--'}
                        </div>
                      </div>
                      <Button size="small" onClick={() => void doParse(item.url)}>
                        单条解析
                      </Button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Parsed Single Video Cards (Compact DataTool-parity with Quality Dropdown) */}
          {entries.map(({ task, result, elapsedSec }) => {
            const indexed = result.variants.map((v, origIdx) => ({ v, origIdx }));
            const isImageVar = (x: { v: ParseResult['variants'][number] }) => x.v.quality.toLowerCase().startsWith('image');
            const isAudioVar = (x: { v: ParseResult['variants'][number] }) =>
              x.v.quality.toLowerCase() === 'audio' || ['mp3', 'm4a', 'wav', 'flac', 'aac'].includes(x.v.ext.toLowerCase());
            const isArticleVar = (x: { v: ParseResult['variants'][number] }) =>
              ['md', 'markdown', 'txt'].includes(x.v.ext.toLowerCase()) || x.v.quality.toLowerCase().startsWith('article');
            const imageVariants = indexed.filter((x) => isImageVar(x));
            const articleVariants = indexed.filter((x) => isArticleVar(x));
            const audioVariants = indexed.filter((x) => isAudioVar(x));
            const videoVariants = indexed.filter((x) => !isImageVar(x) && !isArticleVar(x) && !isAudioVar(x));
            const isArticle = result.mediaKind === 'article' || articleVariants.length > 0;
            const isImageNote = result.mediaKind === 'images' || (imageVariants.length > 0 && videoVariants.length === 0);
            const preferredOrigIdx = pickPreferredVariantIndex(result.variants, settings?.defaultQuality);
            const preferredLocalIdx = Math.max(
              0,
              videoVariants.findIndex((x) => x.origIdx === preferredOrigIdx)
            );
            const activeLocalIdx = Math.min(
              selectedVideoIdx[task.id] ?? preferredLocalIdx,
              Math.max(0, videoVariants.length - 1)
            );
            const activeVideo = videoVariants[activeLocalIdx];

            const videoMenuItems = videoVariants.map((item, localIdx) => {
              const isOrig = item.v.quality.toLowerCase() === 'original';
              return {
                key: `v-${item.origIdx}`,
                label: (
                  <div className="sg-quality-menu-item">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: localIdx === activeLocalIdx ? 600 : 450 }}>
                      <span>{item.v.quality}</span>
                      <SoundOutlined style={{ fontSize: 11, opacity: 0.7 }} />
                      {isOrig && <span className="sg-orig-badge">原画</span>}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <span className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
                        {item.v.sizeBytes ? fmtBytes(item.v.sizeBytes) : item.v.ext.toUpperCase()}
                      </span>
                      <Tooltip title="复制直链">
                        <button
                          type="button"
                          className="sg-quality-copy-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            void copyText(item.v.url);
                            message.success(`已复制 ${item.v.quality} 直链`);
                          }}
                        >
                          <CopyOutlined style={{ fontSize: 12 }} />
                        </button>
                      </Tooltip>
                    </span>
                  </div>
                ),
                onClick: () => {
                  setSelectedVideoIdx((prev) => ({ ...prev, [task.id]: localIdx }));
                  void enqueueVariant(task.id, item.origIdx, result.title);
                }
              };
            });

            const mp3MenuItems =
              audioVariants.length > 0
                ? audioVariants.map((item, idx) => ({
                    key: `a-${item.origIdx}`,
                    label: (
                      <div className="sg-quality-menu-item">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <CustomerServiceOutlined style={{ fontSize: 12 }} />
                          <span>{item.v.quality === 'audio' ? `原声 ${item.v.ext.toUpperCase()}` : item.v.quality}</span>
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <span className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
                            {item.v.sizeBytes ? fmtBytes(item.v.sizeBytes) : item.v.ext.toUpperCase()}
                          </span>
                          <button
                            type="button"
                            className="sg-quality-copy-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              void copyText(item.v.url);
                              message.success('已复制音频直链');
                            }}
                          >
                            <CopyOutlined style={{ fontSize: 12 }} />
                          </button>
                        </span>
                      </div>
                    ),
                    onClick: () => void enqueueVariant(task.id, item.origIdx, `${result.title}-${idx + 1}`)
                  }))
                : [
                    {
                      key: 'mp3-ffmpeg',
                      label: '下载并转 MP3（FFmpeg 提取 192k）',
                      onClick: () => void extractMp3FromVideo(task.id, videoVariants)
                    },
                    {
                      key: 'mp3-avtools',
                      label: '前往音视频工具箱',
                      onClick: () => navigate('avtools')
                    }
                  ];

            const coverMenuItems = [
              {
                key: 'cover-dl',
                label: '下载封面图',
                onClick: () => void enqueueCover(task.id)
              },
              {
                key: 'cover-copy',
                label: '复制封面直链',
                onClick: () => {
                  if (result.coverUrl) {
                    void copyText(result.coverUrl);
                    message.success('已复制封面直链');
                  }
                }
              }
            ];

            // 图集：主按钮一次下载全部图片（走批量接口，共用同一 master 分组）
            const enqueueAllImages = async () => {
              if (imageVariants.length === 0) return;
              const indexes = imageVariants.map((x) => x.origIdx);
              const res = await window.videobox.createDownloadBatch({ parseTaskId: task.id, variantIndexes: indexes });
              if (Array.isArray(res)) {
                message.success(`已加入下载队列：全部 ${res.length} 张图片`);
              } else {
                message.error(res?.error || '加入下载队列失败');
              }
            };

            // 长文章：Markdown / 纯文本 / 复制全文
            const articleMenuItems = [
              ...articleVariants.map((item) => ({
                key: `art-${item.origIdx}`,
                label: (
                  <div className="sg-quality-menu-item">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <FileTextOutlined style={{ fontSize: 12 }} />
                      <span>{item.v.ext.toLowerCase() === 'md' ? '保存为 Markdown（.md）' : '保存为纯文本（.txt）'}</span>
                    </span>
                  </div>
                ),
                onClick: () => void enqueueVariant(task.id, item.origIdx, result.title)
              })),
              {
                key: 'art-copy',
                label: '复制文章全文',
                onClick: () => {
                  void copyText(result.articleMarkdown || result.description || result.title);
                  message.success('已复制文章全文');
                }
              }
            ];

            return (
              <div key={task.id} className="sg-glass" style={{ padding: 18 }} data-testid="parse-result-card">
                <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
                  <div
                    className="sg-parse-cover"
                    style={{
                      width: 152,
                      height: 92,
                      borderRadius: 10,
                      overflow: 'hidden',
                      background: 'var(--sg-well)',
                      flex: 'none',
                      border: '1px solid var(--sg-border-soft)'
                    }}
                  >
                    {result.coverUrl ? (
                      <img src={result.coverUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--sg-text-3)', fontSize: 12 }}>
                        {result.platform.toUpperCase()}
                      </div>
                    )}
                  </div>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                      <div className="sg-parse-title">{result.title}</div>
                      <span className="sg-elapsed-pill vb-mono" data-testid="parse-elapsed">
                        解析耗时 {elapsedSec.toFixed(1)} 秒
                      </span>
                    </div>

                    <div
                      className="vb-mono"
                      style={{ fontSize: 12, color: 'var(--sg-text-3)', marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 10 }}
                    >
                      {result.uploader && <span>{result.uploader}</span>}
                      <span>{result.platform}</span>
                      {isImageNote && imageVariants.length > 0 && <span>图文 · {imageVariants.length} 张</span>}
                      {isArticle && <span>长文章{result.articleWords ? ` · 约 ${result.articleWords} 字` : ''}</span>}
                      {result.durationSec ? <span>{fmtDuration(result.durationSec)}</span> : null}
                      {result.uploadDate && <span>{result.uploadDate}</span>}
                    </div>

                    {/* Compact Action Pills Bar */}
                    <div style={{ marginTop: 11, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                      {activeVideo && (
                        <div className="sg-split-group sg-split-mp4">
                          <Tooltip title={activeVideo.v.sizeBytes ? `点击下载 ${activeVideo.v.quality} · ${fmtBytes(activeVideo.v.sizeBytes)}` : `点击下载 ${activeVideo.v.quality}`}>
                            <button
                              type="button"
                              className="sg-split-main"
                              data-testid="variant-dl-0"
                              onClick={() => void enqueueVariant(task.id, activeVideo.origIdx, result.title)}
                            >
                              <DownloadOutlined />
                              <span>
                                {activeVideo.v.ext.toUpperCase()}({activeVideo.v.quality})
                              </span>
                              <SoundOutlined style={{ fontSize: 11 }} />
                            </button>
                          </Tooltip>
                          <Dropdown trigger={['click']} menu={{ items: videoMenuItems }} placement="bottomLeft">
                            <button
                              type="button"
                              className="sg-split-arrow"
                              data-testid="mp4-quality-dropdown"
                              aria-label="选择视频清晰度"
                            >
                              <DownOutlined />
                            </button>
                          </Dropdown>
                        </div>
                      )}

                      {(audioVariants.length > 0 || videoVariants.length > 0) && (
                        <div className="sg-split-group sg-split-mp3">
                          <button
                            type="button"
                            className="sg-split-main"
                            data-testid="mp3-dl-btn"
                            onClick={() => {
                              if (audioVariants.length > 0) {
                                void enqueueVariant(task.id, audioVariants[0].origIdx, result.title);
                              } else {
                                void extractMp3FromVideo(task.id, videoVariants);
                              }
                            }}
                          >
                            <DownloadOutlined />
                            <span>MP3</span>
                          </button>
                          <Dropdown trigger={['click']} menu={{ items: mp3MenuItems }} placement="bottomLeft">
                            <button type="button" className="sg-split-arrow" aria-label="音频选项">
                              <DownOutlined />
                            </button>
                          </Dropdown>
                        </div>
                      )}

                      {/* 图文笔记的封面就是图片 1，不再重复展示「封面图」 */}
                      {result.coverUrl && !isImageNote && (
                        <div className="sg-split-group sg-split-cover">
                          <button
                            type="button"
                            className="sg-split-main"
                            data-testid="cover-dl-btn"
                            onClick={() => void enqueueCover(task.id)}
                          >
                            <DownloadOutlined />
                            <span>封面图</span>
                          </button>
                          <Dropdown trigger={['click']} menu={{ items: coverMenuItems }} placement="bottomLeft">
                            <button type="button" className="sg-split-arrow" aria-label="封面选项">
                              <DownOutlined />
                            </button>
                          </Dropdown>
                        </div>
                      )}

                      {imageVariants.length > 0 && (
                        <div className="sg-split-group sg-split-cover">
                          <Tooltip title={`点击一次下载全部 ${imageVariants.length} 张图片；展开可预览并单独下载`}>
                            <button
                              type="button"
                              className="sg-split-main"
                              data-testid="image-dl-all-btn"
                              onClick={() => void enqueueAllImages()}
                            >
                              <PictureOutlined />
                              <span>图片({imageVariants.length})</span>
                            </button>
                          </Tooltip>
                          <Dropdown
                            trigger={['click']}
                            placement="bottomLeft"
                            open={imageMenuOpenId === task.id}
                            onOpenChange={(open) => setImageMenuOpenId(open ? task.id : null)}
                            dropdownRender={() => (
                              <div className="sg-img-menu" data-testid="image-menu-panel">
                                <div className="sg-img-menu-head">
                                  <span>共 {imageVariants.length} 张 · 点击缩略图单独下载</span>
                                </div>
                                <div className="sg-img-menu-list">
                                  {imageVariants.map((item, idx) => (
                                    <div
                                      key={`img-${item.origIdx}`}
                                      role="button"
                                      tabIndex={0}
                                      className="sg-img-menu-item"
                                      data-testid={`image-menu-item-${idx + 1}`}
                                      onClick={() => {
                                        setImageMenuOpenId(null);
                                        void enqueueVariant(task.id, item.origIdx, `${result.title}-图${idx + 1}`);
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                          e.preventDefault();
                                          setImageMenuOpenId(null);
                                          void enqueueVariant(task.id, item.origIdx, `${result.title}-图${idx + 1}`);
                                        }
                                      }}
                                    >
                                      <span className="sg-img-menu-thumb">
                                        <img
                                          src={item.v.url}
                                          alt={`图片 ${idx + 1}`}
                                          loading="lazy"
                                          referrerPolicy="no-referrer"
                                          draggable={false}
                                        />
                                      </span>
                                      <span className="sg-img-menu-meta">
                                        <span className="sg-img-menu-name">图片 {idx + 1}</span>
                                        <span className="sg-img-menu-sub">
                                          {item.v.width && item.v.height ? `${item.v.width}×${item.v.height} · ` : ''}
                                          {item.v.ext.toUpperCase()}
                                        </span>
                                      </span>
                                      <Tooltip title="复制直链">
                                        <button
                                          type="button"
                                          className="sg-quality-copy-btn"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            void copyText(item.v.url);
                                            message.success(`已复制图片 ${idx + 1} 直链`);
                                          }}
                                        >
                                          <CopyOutlined style={{ fontSize: 12 }} />
                                        </button>
                                      </Tooltip>
                                      <DownloadOutlined className="sg-img-menu-dl" />
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          >
                            <button
                              type="button"
                              className="sg-split-arrow"
                              data-testid="image-dl-menu-btn"
                              aria-label="展开图片列表"
                            >
                              <DownOutlined />
                            </button>
                          </Dropdown>
                        </div>
                      )}

                      {articleVariants.length > 0 && (
                        <div className="sg-split-group sg-split-article">
                          <button
                            type="button"
                            className="sg-split-main"
                            data-testid="article-save-btn"
                            onClick={() => {
                              const mdVariant =
                                articleVariants.find((x) => x.v.ext.toLowerCase() === 'md') || articleVariants[0];
                              void enqueueVariant(task.id, mdVariant.origIdx, result.title);
                            }}
                          >
                            <FileTextOutlined />
                            <span>保存文章</span>
                          </button>
                          <Dropdown trigger={['click']} menu={{ items: articleMenuItems }} placement="bottomLeft">
                            <button type="button" className="sg-split-arrow" aria-label="文章保存选项">
                              <DownOutlined />
                            </button>
                          </Dropdown>
                        </div>
                      )}

                      <Button
                        size="small"
                        icon={<RobotOutlined />}
                        style={{ height: 32 }}
                        onClick={() =>
                          dispatchHandoff({
                            target: 'summary',
                            subTab: 'create',
                            url: result.canonicalUrl,
                            title: result.title
                          })
                        }
                      >
                        AI 总结
                      </Button>

                      {result.platform.includes('bilibili') && (
                        <Button
                          size="small"
                          icon={<SubnodeOutlined />}
                          style={{ height: 32 }}
                          onClick={() => void fetchDanmaku(result.canonicalUrl)}
                        >
                          弹幕 SRT
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Inline Copywriting / TXT Row */}
                <div
                  style={{
                    marginTop: 14,
                    paddingTop: 12,
                    borderTop: '1px solid var(--sg-border-soft)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10
                  }}
                >
                  <button
                    type="button"
                    className="sg-txt-btn"
                    data-testid="txt-save-btn"
                    onClick={() => void saveCopywriting(result)}
                  >
                    <DownloadOutlined />
                    <span>TXT</span>
                  </button>
                  <div
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: 12.5,
                      color: 'var(--sg-text-2)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                    title={result.description || result.title}
                  >
                    {result.description || result.title}
                  </div>
                  <Tooltip title="复制完整文案">
                    <button
                      type="button"
                      className="sg-quality-copy-btn"
                      onClick={() => {
                        void copyText(result.description || result.title);
                        message.success('已复制完整文案');
                      }}
                    >
                      <CopyOutlined style={{ fontSize: 13 }} />
                    </button>
                  </Tooltip>
                </div>
              </div>
            );
          })}

          {/* 12+ Popular Site Quick Navigation */}
          <div className="sg-glass" style={{ padding: 18 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span className="sg-icon-box tone-slate">
                  <CompassOutlined />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="sg-tool-title">{t('热门网站快捷导航', 'Popular Sites Launchpad')}</div>
                  <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginTop: 2 }}>
                    {t('内置浏览器深度集成：点击站点直接打开，支持登录态同步、流媒体嗅探与主页批量采集', 'Opens in built-in sniffing browser for cookie sync & creator capture')}
                  </div>
                </div>
              </div>
              <Button size="small" icon={<CompassOutlined />} onClick={() => setTab('browser')}>
                {t('进入采集面板', 'Capture Panel')}
              </Button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(188px, 1fr))', gap: 8 }}>
              {SITE_GRID.map((site) => (
                <div
                  key={site.label}
                  className="sg-well sg-card-hover sg-site-card"
                  onClick={() => {
                    setBrowserUrl(site.url);
                    void window.videobox.openCaptureBrowser(site.url);
                    message.success(`已在内置浏览器打开 ${site.label}`);
                  }}
                >
                  <span className="sg-site-card-main">
                    <img src={PLATFORM_LOGOS[site.key]} alt="" className="sg-platform-icon" loading="lazy" />
                    <span className="sg-site-card-label">{site.label}</span>
                  </span>
                  <span className="sg-site-arrow" aria-hidden="true">↗</span>
                </div>
              ))}
            </div>
          </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: 批量下载 ================= */}
      {tab === 'batch' && (
        <div className="sg-panel">
          <div className="sg-glass" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span className="sg-icon-box">
                  <CloudDownloadOutlined />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="sg-tool-title">{t('批量链接池', 'Batch Link Pool')}</div>
                  <div style={{ fontSize: 12, color: 'var(--sg-text-3)', marginTop: 2 }}>
                    {t('一行一条链接，或直接粘贴整段分享文案自动提取', 'One URL per line, or paste raw share text to auto-extract')}
                  </div>
                </div>
              </div>
              <span className="sg-badge-accent vb-num">
                {extractUrls(batchText).length} {t('条有效链接', 'URLs')}
              </span>
            </div>
            <Input.TextArea
              allowClear
              rows={4}
              className="sg-well-input"
              placeholder={t(
                '请输入链接，按回车换行输入下一个链接，支持分享文案直接粘贴（自动提取全部 http/https 链接）',
                'Paste multiple URLs (one per line or raw share text)...'
              )}
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
              style={{ background: 'var(--sg-well)', borderRadius: 12, padding: '10px 12px', fontSize: 13.5, lineHeight: 1.6 }}
            />
            <div className="sg-well" style={{ padding: '9px 12px', borderRadius: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: 'var(--sg-text-2)', lineHeight: 1.55 }}>
                {t(
                  '解析完成后点击「下载 (N)」：统一选择画质、MP3、封面图与文案 TXT，并可逐条覆盖画质。',
                  'Click Download (N) after parsing to choose quality, MP3, cover & TXT, with per-item overrides.'
                )}
              </span>
              <span className="sg-chip" style={{ flex: 'none' }}>
                {t('默认画质：', 'Default quality: ')}
                {QUALITY_PREF_OPTIONS.find((o) => o.value === batchQualityPref)?.label || '智能优先'}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <span style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>
                {t(`已检测到 ${extractUrls(batchText).length} 条有效链接`, `${extractUrls(batchText).length} URLs detected`)}
              </span>
              <Space>
                <Button onClick={() => setBatchText('')}>{t('清空输入', 'Clear')}</Button>
                <button className="sg-primary-btn" style={{ height: 34, borderRadius: 10 }} disabled={batchRunning} onClick={() => void runBatchParse()}>
                  {batchRunning ? t('批量解析中…', 'Parsing...') : t('开始解析', 'Start Parse')}
                </button>
              </Space>
            </div>
          </div>

          {/* Dual-State Filter Bar */}
          <div className="sg-glass sg-list-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10 }}>
              <Space wrap>
                {[
                  ['all', '全部'],
                  ['pending', '等待中'],
                  ['parsing', '处理中'],
                  ['done', '解析完成'],
                  ['failed', '解析失败']
                ].map(([k, l]) => (
                  <span
                    key={k}
                    className={batchParseFilter === k ? 'sg-badge-accent' : 'sg-chip'}
                    onClick={() => setBatchParseFilter(k)}
                  >
                    {l}
                  </span>
                ))}
              </Space>
              <Space wrap>
                <span style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>下载筛选：</span>
                {[
                  ['all', '全部'],
                  ['downloading', '下载中'],
                  ['done', '下载成功'],
                  ['failed', '下载失败'],
                  ['canceled', '取消下载']
                ].map(([k, l]) => (
                  <span
                    key={k}
                    className={batchDlFilter === k ? 'sg-badge-ai' : 'sg-chip'}
                    onClick={() => setBatchDlFilter(k)}
                  >
                    {l}
                  </span>
                ))}
              </Space>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Checkbox
                checked={filteredBatch.length > 0 && batchSelectedIds.length === filteredBatch.length}
                onChange={(e) => setBatchSelectedIds(e.target.checked ? filteredBatch.map((x) => x.id) : [])}
              >
                全选（{batchSelectedIds.length}/{filteredBatch.length}）
              </Checkbox>
              <Space>
                <Button
                  size="small"
                  onClick={() => {
                    const urls = filteredBatch
                      .filter((x) => batchSelectedIds.length === 0 || batchSelectedIds.includes(x.id))
                      .map((x) => x.url)
                      .join('\n');
                    void copyText(urls);
                    message.success('已复制 URL 链接');
                  }}
                >
                  复制 URL 链接
                </Button>
                <Button size="small" type="primary" data-testid="batch-download-open" onClick={() => void openBatchDialog()}>
                  下载 ({batchSelectedIds.length || filteredBatch.filter((x) => x.parseStatus === 'done').length})
                </Button>
                <Button
                  size="small"
                  danger
                  onClick={() => {
                    setBatchItems((prev) => prev.filter((x) => !batchSelectedIds.includes(x.id)));
                    setBatchSelectedIds([]);
                  }}
                >
                  删除
                </Button>
                <Button
                  size="small"
                  onClick={() => {
                    setBatchItems([]);
                    setBatchSelectedIds([]);
                  }}
                >
                  清空
                </Button>
              </Space>
            </div>

            <div className="sg-list-scroll">
            {filteredBatch.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无批量解析记录" />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {filteredBatch.map((it, idx) => (
                  <div
                    key={it.id}
                    className="sg-well"
                    data-vb-list-row="true"
                    style={{ padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10 }}
                  >
                    <Checkbox
                      checked={batchSelectedIds.includes(it.id)}
                      onChange={(e) =>
                        setBatchSelectedIds((prev) =>
                          e.target.checked ? [...prev, it.id] : prev.filter((id) => id !== it.id)
                        )
                      }
                    />
                    <span className="vb-mono" style={{ width: 24, color: 'var(--sg-text-3)', fontSize: 12 }}>
                      {idx + 1}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {it.title || it.url}
                      </div>
                      <div className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
                        {it.url.slice(0, 72)}
                        {it.error ? ` · ${it.error}` : ''}
                      </div>
                    </div>
                    <StatusTag status={it.parseStatus} />
                    {it.downloadStatus !== 'idle' && <StatusTag status={it.downloadStatus} />}
                  </div>
                ))}
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 3: 下载列表（资产库） ================= */}
      {tab === 'list' && (
        <div className="sg-panel">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div className="sg-subtabs">
              <button className={`sg-subtab ${listScope === 'active' ? 'active' : ''}`} onClick={() => { setListScope('active'); setListPage(1); }}>
                {t(`下载中 (${activeRows.length})`, `Active (${activeRows.length})`)}
              </button>
              <button className={`sg-subtab ${listScope === 'done' ? 'active' : ''}`} onClick={() => { setListScope('done'); setListPage(1); }}>
                {t(`已下载 (${finishedRows.length})`, `Completed (${finishedRows.length})`)}
              </button>
            </div>

            <Space wrap>
              {(
                [
                  ['all', `全部 (${facetCounts.all})`],
                  ['video', `视频 (${facetCounts.video})`],
                  ['audio', `音频 (${facetCounts.audio})`],
                  ['image', `图片 (${facetCounts.image})`],
                  ['text', `文本 (${facetCounts.text})`]
                ] as const
              ).map(([k, l]) => (
                <span
                  key={k}
                  className={listFacet === k ? 'sg-badge-accent' : 'sg-chip'}
                  onClick={() => {
                    setListFacet(k);
                    setListPage(1);
                  }}
                >
                  {l}
                </span>
              ))}
              <Tooltip title="清空已完成记录">
                <Button
                  size="small"
                  icon={<DeleteOutlined />}
                  onClick={async () => {
                    const n = await window.videobox.clearFinished();
                    await refreshDownloads();
                    message.success(`已清空 ${n} 条记录`);
                  }}
                />
              </Tooltip>
            </Space>
          </div>

          <div className="sg-glass sg-list-card" style={{ padding: 14 }}>
            <div className="sg-list-scroll">
            {pagedRows.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('当前分类暂无下载记录', 'No items in this view')} />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {pagedRows.map((row, idx) => (
                  <div
                    key={row.id}
                    className="sg-well"
                    data-vb-list-row="true"
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 14,
                      flexWrap: 'wrap'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 280 }}>
                      <span className="vb-mono" style={{ width: 22, color: 'var(--sg-text-3)', fontSize: 12 }}>
                        {(listPage - 1) * pageSize + idx + 1}
                      </span>
                      <div
                        onClick={() => row.status === 'done' && setPreviewTask(row)}
                        title={row.status === 'done' ? '点击预览' : undefined}
                        style={{
                          width: 96,
                          height: 56,
                          borderRadius: 10,
                          overflow: 'hidden',
                          background: 'var(--sg-well)',
                          border: '1px solid var(--sg-border-soft)',
                          flex: 'none',
                          cursor: row.status === 'done' ? 'pointer' : 'default',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          position: 'relative'
                        }}
                      >
                        {previewKindOf(row) === 'image' && row.status === 'done' ? (
                          <img src={vbMediaUrl(row.savePath)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : row.coverUrl ? (
                          <img src={row.coverUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          <span className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-accent)' }}>
                            {row.variantQuality}
                          </span>
                        )}
                        {row.status === 'done' &&
                          (previewKindOf(row) === 'image' ? (
                            <PictureOutlined
                              style={{
                                position: 'absolute',
                                fontSize: 16,
                                color: '#fff',
                                padding: 4,
                                borderRadius: 8,
                                background: 'rgba(15, 23, 42, 0.45)',
                                textShadow: '0 1px 4px rgba(0,0,0,0.6)'
                              }}
                            />
                          ) : (
                            <PlayCircleOutlined
                              style={{
                                position: 'absolute',
                                fontSize: 20,
                                color: '#fff',
                                textShadow: '0 2px 8px rgba(0,0,0,0.8)'
                              }}
                            />
                          ))}
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          onClick={() => row.status === 'done' && setPreviewTask(row)}
                          style={{
                            fontSize: 13.5,
                            fontWeight: 600,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            cursor: row.status === 'done' ? 'pointer' : 'default'
                          }}
                        >
                          {row.title}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                          <Tag style={{ margin: 0 }}>{(fileExtOf(row.savePath) || row.fileType || 'file').toUpperCase()}</Tag>
                          <span className="vb-mono" style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>
                            {fmtBytes(row.totalBytes || row.downloadedBytes)}
                          </span>
                          <StatusTag status={row.status} />
                          {row.status === 'downloading' && (
                            <span className="vb-mono" style={{ fontSize: 12, color: 'var(--sg-accent)' }}>
                              {fmtSpeed(row.speed)} · {row.progress.toFixed(1)}%
                            </span>
                          )}
                        </div>
                        {row.status === 'downloading' && (
                          <Progress
                            percent={Math.round(row.progress)}
                            showInfo={false}
                            size="small"
                            strokeColor="var(--sg-accent)"
                            style={{ maxWidth: 360, margin: '4px 0 0' }}
                          />
                        )}
                        <div className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)', marginTop: 4 }}>
                          添加：{fmtTs(row.createdAt)} · 开始：{fmtTs(row.startedAt)} · 结束：{fmtTs(row.finishedAt)}
                        </div>
                        {row.error && (
                          <div style={{ fontSize: 11.5, color: 'var(--sg-err)', marginTop: 3 }}>{row.error}</div>
                        )}
                      </div>
                    </div>

                    {/* Right Actions + Cross-Module Handoff */}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                      {(row.status === 'downloading' || row.status === 'pending') && (
                        <Button
                          size="small"
                          icon={<PauseCircleOutlined />}
                          onClick={() => void window.videobox.pause(row.id).then(() => refreshDownloads())}
                        >
                          {t('暂停', 'Pause')}
                        </Button>
                      )}
                      {row.status === 'paused' && (
                        <Button size="small" icon={<PlayCircleOutlined />} onClick={() => void window.videobox.resume(row.id)}>
                          {t('继续', 'Resume')}
                        </Button>
                      )}
                      {row.status === 'done' && (
                        <>
                          {previewKindOf(row) !== 'image' && (
                            <Tooltip title="一键 AI 总结">
                              <Button
                                size="small"
                                icon={<RobotOutlined />}
                                onClick={() =>
                                  dispatchHandoff({ target: 'summary', subTab: 'create', filePath: row.savePath, title: row.title })
                                }
                              >
                                AI总结
                              </Button>
                            </Tooltip>
                          )}
                          {(previewKindOf(row) === 'video' || previewKindOf(row) === 'audio') && (
                            <>
                              <Tooltip title="打开字幕编辑器">
                                <Button
                                  size="small"
                                  icon={<SubnodeOutlined />}
                                  onClick={() =>
                                    dispatchHandoff({ target: 'subtitle', filePath: row.savePath, title: row.title })
                                  }
                                />
                              </Tooltip>
                              <Tooltip title="送入批处理工作台">
                                <Button
                                  size="small"
                                  icon={<ScissorOutlined />}
                                  onClick={() =>
                                    dispatchHandoff({ target: 'avtools', subTab: 'workbench', filePath: row.savePath, title: row.title })
                                  }
                                />
                              </Tooltip>
                            </>
                          )}
                          <Tooltip title="所在目录">
                            <Button size="small" icon={<FolderOpenOutlined />} onClick={() => void window.videobox.showInFolder(row.savePath)} />
                          </Tooltip>
                        </>
                      )}
                      <Tooltip title="复制源链接">
                        <Button
                          size="small"
                          icon={<CopyOutlined />}
                          onClick={() => {
                            void copyText(row.sourceUrl || row.variantUrl);
                            message.success('已复制链接');
                          }}
                        />
                      </Tooltip>
                      <Tooltip title="重新下载">
                        <Button
                          size="small"
                          icon={<ReloadOutlined />}
                          onClick={async () => {
                            const r = await window.videobox.redo(row.id);
                            if (isTaskError(r)) message.error(r.error);
                            else message.success('已重新入队下载');
                          }}
                        />
                      </Tooltip>
                      <Tooltip title="删除记录">
                        <Button
                          size="small"
                          danger
                          icon={<DeleteOutlined />}
                          onClick={async () => {
                            await window.videobox.removeTask(row.id);
                            await refreshDownloads();
                          }}
                        />
                      </Tooltip>
                    </div>
                  </div>
                ))}
              </div>
            )}
            </div>

            {filteredListRows.length > pageSize && (
              <div className="sg-list-foot">
                <Pagination
                  current={listPage}
                  pageSize={pageSize}
                  total={filteredListRows.length}
                  onChange={setListPage}
                  showSizeChanger={false}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 4: 内置嗅探浏览器与流管理 ================= */}
      {tab === 'browser' && (
        <div className="sg-panel">
          <div className="sg-glass" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span className="sg-icon-box">
                <CompassOutlined />
              </span>
              <div>
                <div className="sg-tool-title">
                  {t('内置独立抓取浏览器', 'Built-in Capture & Sniffing Browser')}
                </div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-3)', marginTop: 2 }}>
                  {t('合法合规解决登录态、M3U8/MP4 嗅探与博主主页采集', 'Cookie sync, M3U8/MP4 stream sniffing & creator page capture')}
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Input
                allowClear
                size="large"
                value={browserUrl}
                onChange={(e) => setBrowserUrl(e.target.value)}
                placeholder="https://www.douyin.com/ 或任意目标站点"
                onPressEnter={() => void window.videobox.openCaptureBrowser(browserUrl)}
                style={{ flex: 1, minWidth: 260, height: 44 }}
              />
              <button
                className="sg-primary-btn"
                style={{ height: 44, padding: '0 20px', borderRadius: 11 }}
                onClick={async () => {
                  const res = await window.videobox.openCaptureBrowser(browserUrl);
                  if (!res.ok) message.error(res.error || '打开失败');
                  else message.success('已打开内置浏览器');
                }}
              >
                <CompassOutlined /> {t('打开 / 跳转', 'Open')}
              </button>
            </div>
            <Space wrap>
              <Button
                icon={<SyncOutlined />}
                onClick={async () => {
                  const r = await window.videobox.syncBrowserCookies();
                  message.success(`已同步 ${r.syncedDomains} 个域名的登录态 Cookie 到 VideoBox`);
                }}
              >
                {t('一键同步当前浏览器 Cookie', 'Sync browser cookies')}
              </Button>
              <Button
                type="primary"
                icon={<UserOutlined />}
                onClick={async () => {
                  const r = await window.videobox.captureBrowserLinks();
                  if (r.error) message.warning(r.error);
                  else {
                    setCapturedItems(r.items);
                    message.success(`已采集当前页 ${r.items.length} 条作品链接`);
                  }
                }}
              >
                {t('采集当前页全部作品链接（博主主页/搜索页）', 'Capture all creator links on page')}
              </Button>
            </Space>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 12, flex: '1 1 0', minHeight: 0 }}>
            {/* Captured Creator Links */}
            <div className="sg-glass sg-list-card" style={{ padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <span style={{ fontWeight: 650, fontSize: 13.5 }}>
                  {t('页面采集到的作品', 'Captured Works')} <span className="vb-num" style={{ color: 'var(--sg-text-3)' }}>({capturedItems.length})</span>
                </span>
                {capturedItems.length > 0 && (
                  <Space>
                    <Button
                      size="small"
                      onClick={() => {
                        setBatchText(capturedItems.map((i) => i.url).join('\n'));
                        setTab('batch');
                      }}
                    >
                      送入批量下载
                    </Button>
                    <Button
                      size="small"
                      type="primary"
                      onClick={async () => {
                        await window.videobox.createCreatorTask({
                          platform: capturedItems[0]?.platform || 'douyin',
                          creatorUrl: browserUrl,
                          creatorName: browserUrl.slice(0, 48),
                          items: capturedItems.map((i) => ({ url: i.url, title: i.title, coverUrl: i.coverUrl }))
                        });
                        navigate('copywriting', 'creator');
                        message.success('已送入博主批量转文字');
                      }}
                    >
                      批量转文字
                    </Button>
                  </Space>
                )}
              </div>
              {capturedItems.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="打开抖音/小红书/B站主页后点击上方「采集当前页」" />
              ) : (
                <div className="sg-list-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {capturedItems.map((it) => (
                    <div key={it.url} className="sg-well" data-vb-list-row="true" style={{ padding: '8px 10px', borderRadius: 9, fontSize: 12.5 }}>
                      <div style={{ fontWeight: 550, color: 'var(--sg-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.title}</div>
                      <div className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)', marginTop: 2 }}>{it.url}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Sniffed Streams */}
            <div className="sg-glass sg-list-card" style={{ padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontWeight: 650, fontSize: 13.5 }}>
                  {t('实时嗅探流媒体', 'Sniffed Streams')} <span className="vb-num" style={{ color: 'var(--sg-text-3)' }}>({sniffed.length})</span>
                </span>
                <Button size="small" onClick={() => void window.videobox.sniffedList().then(setSniffed)}>
                  刷新
                </Button>
              </div>
              {sniffed.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="播放内置浏览器或 Chrome 扩展中的视频后，M3U8/MP4 媒体流会自动出现在这里" />
              ) : (
                <div className="sg-list-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {[...sniffed].reverse().map((s, i) => (
                    <div
                      key={`${s.url}-${i}`}
                      className="sg-well"
                      data-vb-list-row="true"
                      style={{ padding: '8px 10px', borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="vb-mono" style={{ fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {s.url}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--sg-text-3)' }}>
                          {s.host} · {s.contentType || 'stream'}
                        </div>
                      </div>
                      <Button
                        size="small"
                        type="primary"
                        onClick={async () => {
                          const r = await window.videobox.createDirectDownload(s.url);
                          if (isTaskError(r)) message.error(r.error);
                          else message.success('嗅探流已加入下载队列');
                        }}
                      >
                        下载
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Batch Download Options Modal：点击「下载 (N)」先确认画质与附加产物，再入队 */}
      <Modal
        open={batchDialogOpen}
        onCancel={() => {
          if (!batchDialogBusy) setBatchDialogOpen(false);
        }}
        title={
          <div>
            <div style={{ fontSize: 15, fontWeight: 650 }}>批量下载设置</div>
            <div style={{ fontSize: 12, color: 'var(--sg-text-3)', fontWeight: 400, marginTop: 2 }}>
              已选 {batchDialogItems.length} 项 · 统一画质策略，可逐条覆盖；附加产物统一勾选
            </div>
          </div>
        }
        footer={null}
        width={780}
        centered
        maskClosable={!batchDialogBusy}
        closable={!batchDialogBusy}
        className="vb-batch-modal"
        data-testid="batch-download-modal"
      >
        {batchDialogLoading ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '28px 4px', fontSize: 13, color: 'var(--sg-text-2)' }}>
            <Spin size="small" /> 正在读取各条目的可用画质与产物类型…
          </div>
        ) : batchDialogError ? (
          <div className="vb-batch-policy" style={{ borderColor: 'var(--sg-err-soft)', background: 'var(--sg-err-soft)', color: 'var(--sg-err)', fontSize: 12.5 }}>
            {batchDialogError}
          </div>
        ) : (
          <div className="vb-feedback-form">
            <div className="vb-batch-policy">
              <div>
                <div style={{ fontWeight: 650, fontSize: 13 }}>统一画质策略</div>
                <div style={{ fontSize: 11.5, color: 'var(--sg-text-3)', marginTop: 2 }}>
                  未单独指定的条目按此策略自动匹配；可在下方逐条覆盖清晰度
                </div>
              </div>
              <Select
                value={batchQualityPref}
                onChange={setBatchQualityPref}
                style={{ width: 220 }}
                options={QUALITY_PREF_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                data-testid="batch-quality-select"
              />
            </div>

            <div className="vb-batch-extras">
              <Checkbox checked={batchSaveCover} onChange={(e) => setBatchSaveCover(e.target.checked)}>
                同步下载封面图
              </Checkbox>
              <Checkbox checked={batchSaveText} onChange={(e) => setBatchSaveText(e.target.checked)}>
                同步保存文案 TXT
              </Checkbox>
              <Checkbox checked={batchSaveMp3} onChange={(e) => setBatchSaveMp3(e.target.checked)}>
                同步提取 MP3（192k · 视频完成后 FFmpeg 转码）
              </Checkbox>
            </div>

            <div className="vb-batch-list">
              {batchDialogItems.map((item) => {
                const autoIdx = pickPreferredVariantIndex(item.result.variants, batchQualityPref);
                const autoVideo =
                  item.videoVariants.find((v) => v.origIdx === autoIdx) || item.videoVariants[0];
                const autoAudio =
                  item.audioVariants.find((v) => v.origIdx === autoIdx) || item.audioVariants[0];
                return (
                  <div key={item.id} className="vb-batch-row" data-testid={`batch-row-${item.id}`}>
                    <span className="vb-batch-thumb">
                      {item.coverUrl ? <img src={item.coverUrl} alt="" referrerPolicy="no-referrer" /> : item.platform.slice(0, 2).toUpperCase()}
                    </span>
                    <div className="vb-batch-meta">
                      <span className="vb-batch-title" title={item.title}>{item.title}</span>
                      <span className="vb-batch-sub">
                        <span className="sg-chip" style={{ padding: '1px 6px', fontSize: 10.5 }}>{item.platform}</span>
                        {item.mediaKind === 'images' && <span>图文 · {item.imageCount} 张（一次全部下载）</span>}
                        {item.mediaKind === 'article' && <span>长文章 · 保存为文字文件</span>}
                        {item.mediaKind === 'video' && <span>视频 · {item.videoVariants.length} 个清晰度可选</span>}
                        {item.mediaKind === 'audio' && <span>音频 · {item.audioVariants.length} 个版本</span>}
                        {item.mediaKind === 'other' && <span>按解析结果下载</span>}
                      </span>
                    </div>
                    <div className="vb-batch-control">
                      {item.mediaKind === 'video' && item.videoVariants.length > 0 && (
                        <Select
                          size="small"
                          style={{ width: 240 }}
                          value={batchItemVariant[item.id] ?? 'auto'}
                          onChange={(v: number | string) =>
                            setBatchItemVariant((prev) => {
                              const next = { ...prev };
                              if (String(v) === 'auto') delete next[item.id];
                              else next[item.id] = Number(v);
                              return next;
                            })
                          }
                          options={[
                            {
                              value: 'auto',
                              label: `跟随策略 · ${autoVideo ? autoVideo.quality : '自动'}`
                            },
                            ...item.videoVariants.map((v) => ({ value: v.origIdx, label: v.label }))
                          ]}
                        />
                      )}
                      {item.mediaKind === 'audio' && item.audioVariants.length > 0 && (
                        <Select
                          size="small"
                          style={{ width: 220 }}
                          value={batchItemVariant[item.id] ?? 'auto'}
                          onChange={(v: number | string) =>
                            setBatchItemVariant((prev) => {
                              const next = { ...prev };
                              if (String(v) === 'auto') delete next[item.id];
                              else next[item.id] = Number(v);
                              return next;
                            })
                          }
                          options={[
                            { value: 'auto', label: `跟随策略 · ${autoAudio ? autoAudio.quality : '自动'}` },
                            ...item.audioVariants.map((v) => ({ value: v.origIdx, label: v.label }))
                          ]}
                        />
                      )}
                      {item.mediaKind === 'images' && <span className="vb-batch-hint">全部 {item.imageCount} 张</span>}
                      {item.mediaKind === 'article' && <span className="vb-batch-hint">TXT / Markdown</span>}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="vb-batch-foot">
              <span style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>
                {batchSaveMp3
                  ? 'MP3：若解析结果自带音频轨直接下载，否则在视频完成后自动 FFmpeg 提取 192k'
                  : '视频按所选清晰度下载；图文一次下载全部图片；长文章保存为文字文件'}
              </span>
              <Space>
                <Button disabled={batchDialogBusy} onClick={() => setBatchDialogOpen(false)}>
                  取消
                </Button>
                <Button
                  type="primary"
                  loading={batchDialogBusy}
                  data-testid="batch-download-confirm"
                  onClick={() => void confirmBatchDownloads()}
                >
                  开始下载 {batchDialogItems.length} 项
                </Button>
              </Space>
            </div>
          </div>
        )}
      </Modal>

      {/* Quick In-App Media Preview Modal */}
      <Modal
        open={!!previewTask}
        onCancel={() => setPreviewTask(null)}
        title={previewTask?.title}
        footer={null}
        width={760}
        centered
      >
        {previewTask && (() => {
          const kind = previewKindOf(previewTask);
          return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {previewError ? (
              <div className="sg-well" style={{ padding: 24, textAlign: 'center', fontSize: 12.5, color: 'var(--sg-text-2)' }}>
                {previewError}
              </div>
            ) : kind === 'image' ? (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'center',
                  background: 'var(--sg-well)',
                  borderRadius: 12,
                  padding: 8,
                  border: '1px solid var(--sg-border-soft)'
                }}
              >
                <img
                  src={vbMediaUrl(previewTask.savePath)}
                  alt={previewTask.title}
                  data-testid="preview-image"
                  onError={() => setPreviewError('图片加载失败：文件可能已被移动或删除')}
                  style={{ maxHeight: 460, maxWidth: '100%', objectFit: 'contain', borderRadius: 10, display: 'block' }}
                />
              </div>
            ) : kind === 'audio' ? (
              <audio
                controls
                autoPlay
                data-testid="preview-audio"
                src={vbMediaUrl(previewTask.savePath)}
                onError={() => setPreviewError('音频播放失败：文件可能已被移动或删除')}
                style={{ width: '100%' }}
              />
            ) : kind === 'text' || kind === 'subtitle' ? (
              <pre className="sg-text-preview" data-testid="text-preview">
                {previewText || '正在读取…'}
              </pre>
            ) : (
              <video
                controls
                autoPlay
                data-testid="preview-video"
                src={vbMediaUrl(previewTask.savePath)}
                onError={() => setPreviewError('视频播放失败：文件可能已被移动或删除')}
                style={{ width: '100%', maxHeight: 440, borderRadius: 12, background: '#000' }}
              />
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
                {previewTask.savePath}
              </span>
              <Space>
                <Button size="small" onClick={() => void window.videobox.showInFolder(previewTask.savePath)}>
                  打开目录
                </Button>
                {kind !== 'image' && (
                <Button
                  size="small"
                  type="primary"
                  onClick={() => {
                    const p = previewTask;
                    setPreviewTask(null);
                    dispatchHandoff({ target: 'summary', subTab: 'create', filePath: p.savePath, title: p.title });
                  }}
                >
                  送入 AI 总结
                </Button>
                )}
              </Space>
            </div>
          </div>
          );
        })()}
      </Modal>
    </div>
  );
}
