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
  Collapse,
  Dropdown,
  Empty,
  Input,
  Modal,
  Pagination,
  Progress,
  Select,
  Space,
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
import type { BrowserCapturedItem, DownloadTaskRow, FlatEntry, ParseResult, ParseTaskRow } from '../../shared/types';
import { useAppStore, vbMediaUrl } from '../theme';
import { fmtBytes, fmtDuration, fmtSpeed, isTaskError } from '../components/format';
import { copyText } from '../utils/clipboard';
import { extractUrls, firstUrl, platformFromUrl } from '../utils/extract';
import StatusTag from '../components/StatusTag';

const SITE_GRID = [
  { label: 'TikTok / 抖外', url: 'https://www.tiktok.com/' },
  { label: 'Instagram', url: 'https://www.instagram.com/' },
  { label: 'X / Twitter', url: 'https://x.com/' },
  { label: '抖音', url: 'https://www.douyin.com/' },
  { label: '小红书', url: 'https://www.xiaohongshu.com/' },
  { label: 'Bilibili / B站', url: 'https://www.bilibili.com/' },
  { label: 'YouTube / 油管', url: 'https://www.youtube.com/' },
  { label: 'Facebook / 脸书', url: 'https://www.facebook.com/' },
  { label: 'Kwai / 快海外', url: 'https://www.kwai.com/' },
  { label: '快手', url: 'https://www.kuaishou.com/' },
  { label: 'Vimeo / V站', url: 'https://vimeo.com/' },
  { label: '新片场', url: 'https://www.xinpianchang.com/' }
];

type DlSubTab = 'parse' | 'batch' | 'list' | 'browser';
type ParseMode = 'single' | 'channel' | 'search' | 'playlist' | 'sniff';

interface ParsedEntry {
  task: ParseTaskRow;
  result: ParseResult;
  elapsedSec: number;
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

export default function DownloaderSpace() {
  const { message } = AntApp.useApp();
  const { t, subTab, navigate, handoff, clearHandoff, downloads, refreshDownloads, dispatchHandoff } =
    useAppStore();

  const [tab, setTab] = useState<DlSubTab>((subTab as DlSubTab) || 'parse');
  const [parseMode, setParseMode] = useState<ParseMode>('single');
  const [input, setInput] = useState('');
  const [searchSite, setSearchSite] = useState<'youtube' | 'bilibili'>('youtube');
  const [parsing, setParsing] = useState(false);
  const [parseSeconds, setParseSeconds] = useState(0);
  const [entries, setEntries] = useState<ParsedEntry[]>([]);
  const [selectedVideoIdx, setSelectedVideoIdx] = useState<Record<string, number>>({});
  const [flatEntries, setFlatEntries] = useState<FlatEntry[]>([]);
  const [selectedFlatUrls, setSelectedFlatUrls] = useState<string[]>([]);
  const [lastError, setLastError] = useState<{ url: string; message: string } | null>(null);
  const [exitIpText, setExitIpText] = useState<string>('');
  const [ipLoading, setIpLoading] = useState(false);

  // Batch tab state
  const [batchText, setBatchText] = useState('');
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [batchSelectedIds, setBatchSelectedIds] = useState<string[]>([]);
  const [batchParseFilter, setBatchParseFilter] = useState<string>('all');
  const [batchDlFilter, setBatchDlFilter] = useState<string>('all');
  const [batchQualityPref, setBatchQualityPref] = useState<'best' | '1080p' | 'audio'>('best');
  const [batchSaveCover, setBatchSaveCover] = useState(false);
  const [batchSaveText, setBatchSaveText] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);

  // List tab state
  const [listScope, setListScope] = useState<'active' | 'done'>('done');
  const [listFacet, setListFacet] = useState<'all' | 'video' | 'audio' | 'image' | 'text'>('all');
  const [listPage, setListPage] = useState(1);
  const [previewTask, setPreviewTask] = useState<DownloadTaskRow | null>(null);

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
    timerRef.current = setInterval(() => setParseSeconds((s) => s + 1), 1000);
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
      if (res.ipInfo) {
        setExitIpText(`${res.ipInfo.ip} · ${res.ipInfo.country} ${res.ipInfo.city}`);
      } else {
        setExitIpText(t('暂未获取到外网出口 IP', 'Exit IP unavailable'));
      }
    } catch {
      setExitIpText(t('网络检测失败', 'Probe failed'));
    } finally {
      setIpLoading(false);
    }
  };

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
        setEntries((prev) =>
          [{ task, result, elapsedSec }, ...prev.filter((e) => e.task.id !== task.id)].slice(0, 15)
        );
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
      r.description || '（无正文简介）'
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

  const startBatchDownloads = async () => {
    const targets = batchItems.filter(
      (it) =>
        it.parseStatus === 'done' &&
        it.parseTaskId &&
        (batchSelectedIds.length === 0 || batchSelectedIds.includes(it.id))
    );
    if (targets.length === 0) {
      message.warning('没有可下载的已解析条目');
      return;
    }
    let ok = 0;
    for (const it of targets) {
      const ptList = await window.videobox.listParseHistory();
      const pt = ptList.find((p) => p.id === it.parseTaskId);
      let variantIdx = 0;
      if (pt?.resultJson) {
        try {
          const pr = JSON.parse(pt.resultJson) as ParseResult;
          if (batchQualityPref === 'audio') {
            const idx = pr.variants.findIndex((v) => v.quality.toLowerCase() === 'audio');
            if (idx >= 0) variantIdx = idx;
          } else if (batchQualityPref === '1080p') {
            const idx = pr.variants.findIndex((v) => v.quality.includes('1080'));
            if (idx >= 0) variantIdx = idx;
          }
          if (batchSaveCover && pr.coverUrl) void window.videobox.saveCoverAsset(it.parseTaskId!);
          if (batchSaveText) void saveCopywriting(pr);
        } catch {
          // ignore
        }
      }
      const r = await window.videobox.createDownload({ parseTaskId: it.parseTaskId!, variantIndex: variantIdx });
      if (!isTaskError(r)) {
        ok += 1;
        setBatchItems((prev) =>
          prev.map((x) => (x.id === it.id ? { ...x, downloadTaskId: r.id, downloadStatus: 'downloading' } : x))
        );
      }
    }
    message.success(`已提交 ${ok} 个批量下载任务`);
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
      if (r.fileType === 'audio') c.audio += 1;
      else if (r.fileType === 'image' || r.fileType === 'cover') c.image += 1;
      else if (r.fileType === 'subtitle' || r.fileType === 'text') c.text += 1;
      else c.video += 1;
    }
    return c;
  }, [scopedRows]);

  const filteredListRows = useMemo(() => {
    return scopedRows.filter((r) => {
      if (listFacet === 'all') return true;
      if (listFacet === 'audio') return r.fileType === 'audio';
      if (listFacet === 'image') return r.fileType === 'image' || r.fileType === 'cover';
      if (listFacet === 'text') return r.fileType === 'subtitle' || r.fileType === 'text';
      return r.fileType === 'video';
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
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
                  style={{ fontSize: 12.5, padding: '5px 12px' }}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="vb-mono" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--sg-text-2)' }}>
              <span>{exitIpText || t('当前出口 IP：点击检测', 'Exit IP: click probe')}</span>
              <Button size="small" type="text" loading={ipLoading} onClick={() => void refreshExitIp()} style={{ color: 'var(--sg-accent)' }}>
                {t('刷新 IP', 'Refresh IP')}
              </Button>
            </div>
          </div>

          {/* Border-Beam Parse Capsule */}
          <div className={`sg-beam-wrap ${parsing ? 'active' : ''}`}>
            <div className="sg-beam-inner" style={{ padding: 18 }}>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                {parseMode === 'search' && (
                  <Select
                    value={searchSite}
                    onChange={setSearchSite}
                    style={{ width: 130 }}
                    size="large"
                    options={[
                      { value: 'youtube', label: 'YouTube' },
                      { value: 'bilibili', label: 'Bilibili' }
                    ]}
                  />
                )}
                <Input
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
                />
                <button
                  className="sg-primary-btn"
                  data-testid="parse-submit-btn"
                  disabled={parsing}
                  onClick={() => void doParse()}
                  style={{ height: 42, padding: '0 22px', whiteSpace: 'nowrap' }}
                >
                  {parsing ? `${t('解析中', 'Parsing')} ${parseSeconds}s` : parseMode === 'sniff' ? t('打开嗅探', 'Sniff') : t('开始解析', 'Parse')}
                </button>
              </div>
              {input && parseMode === 'single' && firstUrl(input) && (
                <div style={{ marginTop: 8, fontSize: 12, color: 'var(--sg-text-2)' }}>
                  {t('识别平台：', 'Platform: ')}
                  <span className="sg-badge-accent">{platformFromUrl(firstUrl(input)!)?.label || '通用/直链'}</span>
                </div>
              )}
            </div>
          </div>

          {/* Error Banner */}
          {lastError && (
            <div
              className="sg-glass"
              style={{
                padding: '12px 16px',
                borderColor: 'rgba(251, 113, 133, 0.45)',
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
                      className="sg-glass-subtle"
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
            const imageVariants = indexed.filter((x) => x.v.quality.toLowerCase().startsWith('image'));
            const audioVariants = indexed.filter(
              (x) => x.v.quality.toLowerCase() === 'audio' || ['mp3', 'm4a', 'wav', 'flac', 'aac'].includes(x.v.ext.toLowerCase())
            );
            const videoVariants = indexed.filter(
              (x) => !x.v.quality.toLowerCase().startsWith('image') && x.v.quality.toLowerCase() !== 'audio' && !['mp3', 'm4a', 'wav', 'flac', 'aac'].includes(x.v.ext.toLowerCase())
            );
            const activeLocalIdx = Math.min(selectedVideoIdx[task.id] ?? 0, Math.max(0, videoVariants.length - 1));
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

            const imageMenuItems = imageVariants.map((item, idx) => ({
              key: `img-${item.origIdx}`,
              label: (
                <div className="sg-quality-menu-item">
                  <span>图片 {idx + 1}</span>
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
                </div>
              ),
              onClick: () => void enqueueVariant(task.id, item.origIdx, `${result.title}-img${idx + 1}`)
            }));

            return (
              <div key={task.id} className="sg-glass" style={{ padding: 18 }} data-testid="parse-result-card">
                <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
                  <div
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

                      {result.coverUrl && (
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
                          <button
                            type="button"
                            className="sg-split-main"
                            onClick={() => {
                              imageVariants.forEach((it, idx) => {
                                void enqueueVariant(task.id, it.origIdx, `${result.title}-img${idx + 1}`);
                              });
                            }}
                          >
                            <PictureOutlined />
                            <span>图片({imageVariants.length})</span>
                          </button>
                          <Dropdown trigger={['click']} menu={{ items: imageMenuItems }} placement="bottomLeft">
                            <button type="button" className="sg-split-arrow" aria-label="选择图片">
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div>
                <div style={{ fontWeight: 650, fontSize: 14.5 }}>{t('热门网站快捷导航', 'Popular Sites Launchpad')}</div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginTop: 2 }}>
                  {t('内置浏览器深度集成：点击站点直接打开，支持登录态同步、流媒体嗅探与主页批量采集', 'Opens in built-in sniffing browser for cookie sync & creator capture')}
                </div>
              </div>
              <Button size="small" icon={<CompassOutlined />} onClick={() => setTab('browser')}>
                {t('进入采集面板', 'Capture Panel')}
              </Button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))', gap: 10 }}>
              {SITE_GRID.map((site) => (
                <div
                  key={site.label}
                  className="sg-glass-subtle"
                  onClick={() => {
                    setBrowserUrl(site.url);
                    void window.videobox.openCaptureBrowser(site.url);
                    message.success(`已在内置浏览器打开 ${site.label}`);
                  }}
                  style={{
                    padding: '11px 14px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 13,
                    fontWeight: 500
                  }}
                >
                  <span>{site.label}</span>
                  <span style={{ color: 'var(--sg-text-3)', fontSize: 11 }}>↗</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: 批量下载 ================= */}
      {tab === 'batch' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="sg-glass" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Input.TextArea
              rows={4}
              placeholder={t(
                '请输入链接，按回车换行输入下一个链接，支持分享文案直接粘贴（自动提取全部 http/https 链接）',
                'Paste multiple URLs (one per line or raw share text)...'
              )}
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
            />
            <Collapse
              ghost
              items={[
                {
                  key: 'opts',
                  label: <span style={{ fontSize: 13, fontWeight: 500 }}>{t('下载选项', 'Download Options')}</span>,
                  children: (
                    <Space wrap size={18}>
                      <span>
                        {t('首选画质：', 'Quality: ')}
                        <Select
                          size="small"
                          value={batchQualityPref}
                          onChange={setBatchQualityPref}
                          style={{ width: 140 }}
                          options={[
                            { value: 'best', label: '最高画质' },
                            { value: '1080p', label: '优先 1080P' },
                            { value: 'audio', label: '仅提取音频' }
                          ]}
                        />
                      </span>
                      <Checkbox checked={batchSaveCover} onChange={(e) => setBatchSaveCover(e.target.checked)}>
                        {t('同步下载封面图', 'Save Cover')}
                      </Checkbox>
                      <Checkbox checked={batchSaveText} onChange={(e) => setBatchSaveText(e.target.checked)}>
                        {t('同步保存文案 TXT', 'Save Copywriting')}
                      </Checkbox>
                    </Space>
                  )
                }
              ]}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>
                {t(`已检测到 ${extractUrls(batchText).length} 条有效链接`, `${extractUrls(batchText).length} URLs detected`)}
              </span>
              <Space>
                <Button onClick={() => setBatchText('')}>{t('清空输入', 'Clear')}</Button>
                <button className="sg-primary-btn" disabled={batchRunning} onClick={() => void runBatchParse()}>
                  {batchRunning ? t('批量解析中…', 'Parsing...') : t('开始解析', 'Start Parse')}
                </button>
              </Space>
            </div>
          </div>

          {/* Dual-State Filter Bar */}
          <div className="sg-glass" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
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
                <Button size="small" type="primary" onClick={() => void startBatchDownloads()}>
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

            {filteredBatch.length === 0 ? (
              <Empty description="暂无批量解析记录" />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {filteredBatch.map((it, idx) => (
                  <div
                    key={it.id}
                    className="sg-glass-subtle"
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
      )}

      {/* ================= TAB 3: 下载列表（资产库） ================= */}
      {tab === 'list' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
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

          <div className="sg-glass" style={{ padding: 14 }}>
            {pagedRows.length === 0 ? (
              <Empty description={t('当前分类暂无下载记录', 'No items in this view')} />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {pagedRows.map((row, idx) => (
                  <div
                    key={row.id}
                    className="sg-glass-subtle"
                    style={{
                      padding: 12,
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
                        title={row.status === 'done' ? '点击弹窗预览播放' : undefined}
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
                        {row.coverUrl ? (
                          <img src={row.coverUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          <span className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-accent)' }}>
                            {row.variantQuality}
                          </span>
                        )}
                        {row.status === 'done' && (
                          <PlayCircleOutlined
                            style={{
                              position: 'absolute',
                              fontSize: 20,
                              color: '#fff',
                              textShadow: '0 2px 8px rgba(0,0,0,0.8)'
                            }}
                          />
                        )}
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {row.title}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                          <Tag style={{ margin: 0 }}>{row.savePath.split('.').pop()?.toUpperCase() || 'MP4'}</Tag>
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
                      {row.status === 'downloading' && (
                        <Button size="small" icon={<PauseCircleOutlined />} onClick={() => void window.videobox.pause(row.id)}>
                          暂停
                        </Button>
                      )}
                      {row.status === 'paused' && (
                        <Button size="small" icon={<PlayCircleOutlined />} onClick={() => void window.videobox.resume(row.id)}>
                          继续
                        </Button>
                      )}
                      {row.status === 'done' && (
                        <>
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

            {filteredListRows.length > pageSize && (
              <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end' }}>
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="sg-glass" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontWeight: 650, fontSize: 15 }}>
              {t('内置独立抓取浏览器（合法合规解决登录态、M3U8/MP4 嗅探与博主主页采集）', 'Built-in Capture & Sniffing Browser')}
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <Input
                size="large"
                value={browserUrl}
                onChange={(e) => setBrowserUrl(e.target.value)}
                placeholder="https://www.douyin.com/ 或任意目标站点"
                onPressEnter={() => void window.videobox.openCaptureBrowser(browserUrl)}
              />
              <button
                className="sg-primary-btn"
                onClick={async () => {
                  const res = await window.videobox.openCaptureBrowser(browserUrl);
                  if (!res.ok) message.error(res.error || '打开失败');
                  else message.success('已打开内置浏览器');
                }}
              >
                <CompassOutlined /> 打开/跳转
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
                一键同步当前浏览器 Cookie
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
                采集当前页全部作品链接（博主主页/搜索页）
              </Button>
            </Space>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 14 }}>
            {/* Captured Creator Links */}
            <div className="sg-glass" style={{ padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontWeight: 650 }}>页面采集到的作品 ({capturedItems.length})</span>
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
                <Empty description="打开抖音/小红书/B站主页后点击上方「采集当前页」" />
              ) : (
                <div style={{ maxHeight: 300, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {capturedItems.map((it) => (
                    <div key={it.url} className="sg-glass-subtle" style={{ padding: '8px 10px', fontSize: 12.5 }}>
                      <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.title}</div>
                      <div className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)' }}>{it.url}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Sniffed Streams */}
            <div className="sg-glass" style={{ padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontWeight: 650 }}>实时嗅探流媒体 ({sniffed.length})</span>
                <Button size="small" onClick={() => void window.videobox.sniffedList().then(setSniffed)}>
                  刷新
                </Button>
              </div>
              {sniffed.length === 0 ? (
                <Empty description="播放内置浏览器或 Chrome 扩展中的视频后，M3U8/MP4 媒体流会自动出现在这里" />
              ) : (
                <div style={{ maxHeight: 300, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {[...sniffed].reverse().map((s, i) => (
                    <div
                      key={`${s.url}-${i}`}
                      className="sg-glass-subtle"
                      style={{ padding: '8px 10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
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

      {/* Quick In-App Media Preview Modal */}
      <Modal
        open={!!previewTask}
        onCancel={() => setPreviewTask(null)}
        title={previewTask?.title}
        footer={null}
        width={760}
        centered
      >
        {previewTask && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {previewTask.fileType === 'image' || previewTask.fileType === 'cover' ? (
              <img
                src={vbMediaUrl(previewTask.savePath)}
                alt=""
                style={{ maxHeight: 460, width: '100%', objectFit: 'contain', borderRadius: 12 }}
              />
            ) : previewTask.fileType === 'audio' ? (
              <audio controls src={vbMediaUrl(previewTask.savePath)} style={{ width: '100%' }} />
            ) : (
              <video
                controls
                autoPlay
                src={vbMediaUrl(previewTask.savePath)}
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
              </Space>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
