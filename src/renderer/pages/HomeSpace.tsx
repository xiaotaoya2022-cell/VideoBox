/**
 * 首页指挥台（Porcelain Daylight Bento）：
 * 万能输入主卡 + 运行概览 KPI 卡 + 6 个创作空间工具卡 + 最近资产流转区
 */
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { App as AntApp, Input } from 'antd';
import {
  CompassOutlined,
  DownloadOutlined,
  FileImageOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  LinkOutlined,
  PictureOutlined,
  RobotOutlined,
  ScissorOutlined,
  SubnodeOutlined
} from '@ant-design/icons';
import { useAppStore } from '../theme';
import { extractUrls, firstUrl } from '../utils/extract';
import { fmtBytes } from '../components/format';
import { PLATFORM_LOGOS, type PlatformLogoKey } from '../components/platformLogos';
import { prewarmParseShockwave, triggerParseShockwave } from '../utils/parseShockwave';

const QUICK_SITES: Array<{ name: string; url: string; key: PlatformLogoKey }> = [
  { name: '抖音', url: 'https://www.douyin.com/', key: 'douyin' },
  { name: 'Bilibili', url: 'https://www.bilibili.com/', key: 'bilibili' },
  { name: 'YouTube', url: 'https://www.youtube.com/', key: 'youtube' },
  { name: '小红书', url: 'https://www.xiaohongshu.com/', key: 'xiaohongshu' },
  { name: 'TikTok', url: 'https://www.tiktok.com/', key: 'tiktok' },
  { name: 'X', url: 'https://x.com/', key: 'x' },
  { name: 'Instagram', url: 'https://www.instagram.com/', key: 'instagram' }
];

interface ToolCard {
  key: string;
  span: string;
  tone: string;
  icon: ReactNode;
  title: string;
  desc: string;
  meta: string;
  tags?: string[];
  onClick: () => void;
}

const HOME_INPUT_KEY = 'videobox.home.input.v1';

interface HomeInputSnapshot {
  text: string;
  savedAt: number;
}

function normalizeHomeInputSnapshot(raw: unknown): HomeInputSnapshot | null {
  if (typeof raw === 'string') return { text: raw, savedAt: 0 };
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.text !== 'string') return null;
  return {
    text: rec.text,
    savedAt: typeof rec.savedAt === 'number' && Number.isFinite(rec.savedAt) ? rec.savedAt : 0
  };
}

function readLocalHomeInput(): HomeInputSnapshot | null {
  try {
    const raw = localStorage.getItem(HOME_INPUT_KEY);
    if (!raw) return null;
    return normalizeHomeInputSnapshot(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export default function HomeSpace() {
  const { message } = AntApp.useApp();
  const { t, navigate, dispatchHandoff, downloads, mediaJobs, settings } = useAppStore();
  const [bootHomeInput] = useState(() => readLocalHomeInput());
  const [text, setText] = useState(bootHomeInput?.text ?? '');
  const inputTouchedRef = useRef(false);
  const [dragging, setDragging] = useState(false);

  // 首页万能输入框：粘贴/输入内容即时双写 localStorage 与 userData 文件，重启后原样恢复；
  // 只有用户点击输入框的 ×（或手动删空）才会把持久化内容清空。
  const updateText = (next: string): void => {
    inputTouchedRef.current = true;
    setText(next);
    const snapshot: HomeInputSnapshot = { text: next, savedAt: Date.now() };
    try {
      localStorage.setItem(HOME_INPUT_KEY, JSON.stringify(snapshot));
    } catch {
      // localStorage 不可用时仍写入 userData 文件
    }
    void window.videobox.saveHomeInput(snapshot).catch(() => undefined);
  };

  useEffect(() => {
    let cancelled = false;
    void window.videobox
      .loadHomeInput()
      .then((remoteRaw) => {
        if (cancelled || inputTouchedRef.current) return;
        const remote = normalizeHomeInputSnapshot(remoteRaw);
        if (!remote) return;
        const localTs = bootHomeInput?.savedAt ?? 0;
        const preferRemote = remote.savedAt > localTs || (!bootHomeInput && remote.text.length > 0);
        if (preferRemote) {
          setText(remote.text);
          try {
            localStorage.setItem(HOME_INPUT_KEY, JSON.stringify(remote));
          } catch {
            // ignore
          }
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bootHomeInput]);

  const activeDownloads = downloads.filter((d) => d.status === 'downloading' || d.status === 'pending').length;
  const doneDownloads = downloads.filter((d) => d.status === 'done');
  const recentAssets = downloads.slice(0, 6);

  const handleSmartSubmit = () => {
    const urls = extractUrls(text);
    if (urls.length > 1) {
      dispatchHandoff({ target: 'downloader', subTab: 'batch', url: urls.join('\n') });
      return;
    }
    const u = firstUrl(text) || text.trim();
    if (!u) {
      message.warning(t('请粘贴链接，或直接拖入本地视频/音频/图片文件', 'Paste URL(s) or drop a local media file'));
      return;
    }
    if (/^(https?:|magnet:)/i.test(u)) {
      dispatchHandoff({ target: 'downloader', subTab: 'parse', url: u });
      return;
    }
    if (/^[a-zA-Z]:[\\/]/.test(u) || u.startsWith('/')) {
      const lower = u.toLowerCase();
      if (/\.(png|jpg|jpeg|webp|bmp|gif)$/.test(lower)) {
        dispatchHandoff({ target: 'imagetools', subTab: 'local', filePath: u });
      } else {
        dispatchHandoff({ target: 'avtools', subTab: 'workbench', filePath: u });
      }
      return;
    }
    dispatchHandoff({ target: 'summary', subTab: 'create', url: u });
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    const f = files[0] as File & { path?: string };
    const fp = f.path || '';
    if (!fp) {
      message.info(t('请通过文件选择按钮导入本地路径', 'Please pick local files via file dialog'));
      return;
    }
    const lower = fp.toLowerCase();
    if (/\.(png|jpg|jpeg|webp|bmp|gif)$/.test(lower)) {
      dispatchHandoff({ target: 'imagetools', subTab: 'local', filePath: fp, title: f.name });
      message.success(t(`已送入图片工具：${f.name}`, `Sent to Image Tools: ${f.name}`));
    } else if (/\.(srt|vtt|ass)$/.test(lower)) {
      dispatchHandoff({ target: 'subtitle', filePath: fp, title: f.name });
    } else {
      dispatchHandoff({ target: 'avtools', subTab: 'workbench', filePath: fp, title: f.name });
      message.success(t(`已载入音视频批处理工作台：${f.name}`, `Loaded into AV Workbench: ${f.name}`));
    }
  };

  const pickLocalAndRoute = async (target: 'avtools' | 'imagetools') => {
    const exts =
      target === 'imagetools'
        ? ['png', 'jpg', 'jpeg', 'webp', 'bmp']
        : ['mp4', 'mkv', 'mov', 'webm', 'mp3', 'm4a', 'wav'];
    const files = await window.videobox.chooseFiles({ title: '选择本地素材', extensions: exts, multi: false });
    if (files[0]) {
      dispatchHandoff({
        target,
        subTab: target === 'imagetools' ? 'local' : 'workbench',
        filePath: files[0],
        title: files[0].split(/[\\/]/).pop()
      });
    }
  };

  const openBrowserAt = async (url: string) => {
    const res = await window.videobox.openCaptureBrowser(url);
    if (!res.ok) message.error(res.error || '打开失败');
  };

  const runJobCount = mediaJobs.length;

  const tools: ToolCard[] = [
    {
      key: 'downloader',
      span: 'sg-span-6',
      tone: '',
      icon: <DownloadOutlined />,
      title: t('社媒下载器', 'Social Downloader'),
      desc: t(
        '单视频、批量、主页、列表与内置嗅探浏览器，抖音支持免 Cookie 无水印直解。',
        'Single, batch, channel, playlist & built-in browser with zero-cookie Douyin.'
      ),
      meta: t(`${activeDownloads} 进行 · ${doneDownloads.length} 完成`, `${activeDownloads} active · ${doneDownloads.length} done`),
      tags: [t('单视频', 'Single'), t('批量', 'Batch'), t('主页', 'Channel'), t('列表', 'Playlist'), t('嗅探浏览器', 'Browser')],
      onClick: () => navigate('downloader', 'parse')
    },
    {
      key: 'copywriting',
      span: 'sg-span-3',
      tone: 'tone-violet',
      icon: <FileTextOutlined />,
      title: t('视频提取文案', 'Copywriting & ASR'),
      desc: t(
        '优先提取官方字幕，无字幕自动回退本地 Whisper 或云端 ASR，支持博主批量提取。',
        'Official subtitles first, auto-fallback to Whisper or cloud ASR.'
      ),
      meta: `Whisper ${settings?.whisperModel || 'base'}`,
      onClick: () => navigate('copywriting', 'asr')
    },
    {
      key: 'summary',
      span: 'sg-span-3',
      tone: 'tone-green',
      icon: <RobotOutlined />,
      title: t('AI 总结问答', 'AI Summary & Q&A'),
      desc: t(
        '视频播放器与时间戳逐字稿联动，支持一键截帧插入笔记与多轮溯源对话。',
        'Synced video reader with clickable timestamps, frames & multi-turn Q&A.'
      ),
      meta: t('7 套模板', '7 templates'),
      onClick: () => navigate('summary', 'create')
    },
    {
      key: 'subtitle',
      span: 'sg-span-3',
      tone: 'tone-amber',
      icon: <SubnodeOutlined />,
      title: t('字幕编辑器', 'Subtitle Editor'),
      desc: t(
        '音频波形打轴、双语实时样式预览、AI 批量翻译与 FFmpeg 硬/软字幕压制。',
        'Waveform timeline, bilingual styling, AI translation & burn-in export.'
      ),
      meta: 'SRT / ASS',
      onClick: () => navigate('subtitle')
    },
    {
      key: 'avtools',
      span: 'sg-span-6',
      tone: 'tone-slate',
      icon: <ScissorOutlined />,
      title: t('音视频工具箱', 'AV Workbench'),
      desc: t(
        '三栏批处理、多步 Pipeline 串联、音视频/图音合并及双引擎去文字擦除。',
        '3-column batch IDE, pipelines, muxers & dual-engine watermark removal.'
      ),
      meta: t(`${runJobCount} 项作业`, `${runJobCount} jobs`),
      tags: [t('三栏批处理', 'Batch IDE'), t('多步 Pipeline', 'Pipelines'), t('合并封装', 'Muxers'), t('去文字擦除', 'Text erase')],
      onClick: () => navigate('avtools', 'workbench')
    },
    {
      key: 'imagetools',
      span: 'sg-span-3',
      tone: '',
      icon: <FileImageOutlined />,
      title: t('图片工具', 'Image Studio'),
      desc: t(
        '图片翻译、画笔涂抹擦除、超清修复、转动漫及离线高速批量压图转换。',
        'Translate, brush erase, upscale, anime stylize & offline batch processing.'
      ),
      meta: t('5 项工具', '5 tools'),
      onClick: () => navigate('imagetools', 'translate')
    }
  ];

  const onCardKeyDown = (e: KeyboardEvent<HTMLDivElement>, action: () => void) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      action();
    }
  };

  return (
    <div className="sg-container" style={{ maxWidth: 'clamp(1160px, 86vw, 1800px)', paddingTop: 20 }}>
      {/* Page intro */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 16
        }}
      >
        <div>
          <h1
            style={{
              margin: 0,
              fontSize: 26,
              fontWeight: 750,
              letterSpacing: '-0.03em',
              color: 'var(--sg-text)',
              lineHeight: 1.2
            }}
          >
            {t('把链接交给 VideoBox，剩下的交给它', 'Drop a link. VideoBox does the rest.')}
          </h1>
          <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--sg-text-2)', lineHeight: 1.55 }}>
            {t(
              '支持抖音免 Cookie 无水印直解、B站、YouTube、小红书等平台及本地文件处理',
              'Zero-cookie Douyin parsing, Bilibili, YouTube, Xiaohongshu & local studio tools'
            )}
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <span className="sg-tag">
            <span className="sg-dot ok" style={{ width: 6, height: 6, marginRight: 5 }} />
            {t('本地优先 · 无账户', 'Local-first · No account')}
          </span>
          <span className="sg-tag vb-num">Whisper {settings?.whisperModel || 'base'}</span>
        </div>
      </div>

      {/* Bento primary row: universal input + runtime overview */}
      <div className="sg-home-scroll" style={{ paddingBottom: 104 }}>
      <div className="sg-bento" style={{ marginBottom: 14 }}>
        <div className="sg-glass sg-span-8" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <span className="sg-icon-box">
                <LinkOutlined />
              </span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 15, letterSpacing: '-0.01em', color: 'var(--sg-text)' }}>
                  {t('万能输入台', 'Universal Input')}
                </div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-3)', marginTop: 2 }}>
                  {t('粘贴链接或分享文案，也可以直接拖入本地文件', 'Paste a link or share text, or drop a local file here')}
                </div>
              </div>
            </div>
            <span className="sg-badge-accent" style={{ flex: 'none' }}>
              {t('抖音免 Cookie 直解', 'Zero-cookie Douyin')}
            </span>
          </div>

          <div
            className="sg-beam-wrap sg-hero-input"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            style={{
              outline: dragging ? '2px dashed var(--sg-accent)' : 'none',
              outlineOffset: 4,
              boxShadow: dragging ? '0 0 0 4px var(--sg-accent-soft)' : undefined
            }}
          >
            <div className="sg-beam-inner" style={{ padding: 9 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <Input
                  allowClear
                  size="large"
                  data-testid="home-universal-input"
                  prefix={<LinkOutlined style={{ color: 'var(--sg-text-3)', fontSize: 15 }} />}
                  placeholder={t(
                    '粘贴分享文案、视频链接、磁力链接，或拖入本地音视频/图片…',
                    'Paste share text, video URLs, magnet links, or drop local files...'
                  )}
                  value={text}
                  onChange={(e) => updateText(e.target.value)}
                  onClear={() => updateText('')}
                  onPressEnter={handleSmartSubmit}
                  style={{ flex: 1, height: 44, minWidth: 0 }}
                />
                <button
                  className="sg-primary-btn vb-edge-flow"
                  data-testid="home-parse-btn"
                  onPointerDown={() => prewarmParseShockwave()}
                  onClick={(e) => {
                    const hasInput = text.trim().length > 0;
                    handleSmartSubmit();
                    if (hasInput) triggerParseShockwave(e.currentTarget);
                  }}
                  style={{ height: 44, padding: '0 22px', whiteSpace: 'nowrap', borderRadius: 11, fontSize: 14 }}
                >
                  {t('解析', 'Parse')}
                </button>
              </div>
            </div>
          </div>

          <div
            className="sg-well"
            style={{
              padding: '10px 12px',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              borderRadius: 12
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <span style={{ fontSize: 11.5, color: 'var(--sg-text-3)', marginRight: 2 }}>
                {t('平台', 'Platforms')}
              </span>
              {QUICK_SITES.map((s) => (
                <span
                  key={s.name}
                  className="sg-chip"
                  onClick={() => void openBrowserAt(s.url)}
                  title={t('在内置嗅探浏览器中打开', 'Open in built-in capture browser')}
                >
                  <img src={PLATFORM_LOGOS[s.key]} alt="" className="sg-platform-icon sg-chip-logo" loading="lazy" />
                  {s.name}
                </span>
              ))}
              <span
                className="sg-chip"
                style={{ color: 'var(--sg-accent)', borderColor: 'var(--sg-accent-border)' }}
                onClick={() => navigate('downloader', 'browser')}
              >
                <CompassOutlined />
                <span>{t('嗅探浏览器', 'Browser')}</span>
              </span>
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
              <span className="sg-chip" onClick={() => void pickLocalAndRoute('avtools')}>
                <FolderOpenOutlined />
                {t('导入音视频', 'Import AV')}
              </span>
              <span className="sg-chip" onClick={() => void pickLocalAndRoute('imagetools')}>
                <PictureOutlined />
                {t('导入图片', 'Import Image')}
              </span>
            </div>
          </div>
        </div>

        <div
          className="sg-glass sg-span-4"
          style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14, justifyContent: 'space-between' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span style={{ fontWeight: 700, fontSize: 14.5, letterSpacing: '-0.01em', color: 'var(--sg-text)' }}>
              {t('运行概览', 'Runtime Overview')}
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--sg-text-3)' }}>
              <span className="sg-dot live" />
              {t('实时', 'Live')}
            </span>
          </div>

          <div className="sg-kpi-grid">
            <div className="sg-kpi">
              <div className="sg-kpi-value">
                {activeDownloads}
                <span className="sg-kpi-unit">{t('个', '')}</span>
              </div>
              <div className="sg-kpi-label">{t('进行中下载', 'Active downloads')}</div>
            </div>
            <div className="sg-kpi">
              <div className="sg-kpi-value">
                {doneDownloads.length}
                <span className="sg-kpi-unit">{t('个', '')}</span>
              </div>
              <div className="sg-kpi-label">{t('已完成下载', 'Completed')}</div>
            </div>
            <div className="sg-kpi">
              <div className="sg-kpi-value">
                {runJobCount}
                <span className="sg-kpi-unit">{t('项', '')}</span>
              </div>
              <div className="sg-kpi-label">{t('批处理作业', 'AV batch jobs')}</div>
            </div>
            <div className="sg-kpi">
              <div className="sg-kpi-value">
                {downloads.length}
                <span className="sg-kpi-unit">{t('项', '')}</span>
              </div>
              <div className="sg-kpi-label">{t('资产总量', 'Total assets')}</div>
            </div>
          </div>

          <div
            className="sg-well"
            style={{
              padding: '9px 11px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              fontSize: 12
            }}
          >
            <span style={{ color: 'var(--sg-text-2)', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {t('转写模型', 'ASR model')}{' '}
              <b className="vb-num" style={{ color: 'var(--sg-text)', fontWeight: 600 }}>
                {settings?.whisperModel || 'base'}
              </b>
            </span>
            <span
              style={{ color: 'var(--sg-accent)', fontWeight: 600, cursor: 'pointer', flex: 'none' }}
              onClick={() => navigate('downloader', 'list')}
            >
              {t('任务记录', 'Task history')}
            </span>
          </div>
        </div>
      </div>

      {/* Bento tool grid: 6 + 3 + 3 / 3 + 6 + 3 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          margin: '4px 2px 10px'
        }}
      >
        <span style={{ fontWeight: 700, fontSize: 14, letterSpacing: '-0.01em', color: 'var(--sg-text)' }}>
          {t('创作工具箱', 'Studio Toolbox')}
        </span>
        <span style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>
          {t('6 个空间 · 全部本地运行', '6 workspaces · all local')}
        </span>
      </div>

      <div className="sg-bento" style={{ marginBottom: 14 }}>
        {tools.map((tool) => (
          <div
            key={tool.key}
            role="button"
            tabIndex={0}
            className={`sg-glass sg-card-hover ${tool.span}`}
            onClick={tool.onClick}
            onKeyDown={(e) => onCardKeyDown(e, tool.onClick)}
            style={{
              padding: 18,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
              minHeight: tool.tags ? 172 : 148,
              outlineOffset: 2
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
              <span className={`sg-icon-box ${tool.tone}`}>{tool.icon}</span>
              <span
                className="vb-num"
                style={{
                  fontSize: 11.5,
                  color: 'var(--sg-text-3)',
                  paddingTop: 4,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: '62%'
                }}
              >
                {tool.meta}
              </span>
            </div>
            <div style={{ flex: 1 }}>
              <div className="sg-tool-title">{tool.title}</div>
              <div className="sg-tool-desc">{tool.desc}</div>
            </div>
            {tool.tags && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {tool.tags.map((tag) => (
                  <span key={tag} className="sg-tag">
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Recent assets */}
      <div className="sg-glass sg-span-12" style={{ padding: 18 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            marginBottom: 12
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ fontWeight: 700, fontSize: 14.5, letterSpacing: '-0.01em', color: 'var(--sg-text)' }}>
              {t('最近资产', 'Recent Assets')}
            </span>
            <span className="vb-num" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
              {recentAssets.length} / {downloads.length}
            </span>
          </div>
          <span
            style={{ fontSize: 12, fontWeight: 600, color: 'var(--sg-accent)', cursor: 'pointer' }}
            onClick={() => navigate('downloader', 'list')}
          >
            {t(`查看全部 (${downloads.length})`, `View all (${downloads.length})`)}
          </span>
        </div>

        {recentAssets.length === 0 ? (
          <div
            className="sg-well"
            style={{
              padding: '26px 16px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 8,
              textAlign: 'center'
            }}
          >
            <span className="sg-icon-box tone-slate">
              <DownloadOutlined />
            </span>
            <div style={{ fontSize: 13, color: 'var(--sg-text-2)' }}>
              {t('暂无下载记录，粘贴链接开始第一个任务。', 'No downloaded assets yet. Paste a link to start.')}
            </div>
            <span className="sg-chip" style={{ marginTop: 2 }} onClick={() => navigate('downloader', 'parse')}>
              {t('去社媒下载器', 'Open Social Downloader')}
            </span>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {recentAssets.map((item) => (
              <div
                key={item.id}
                className="sg-well"
                data-vb-list-row="true"
                style={{
                  padding: '9px 12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      width: 54,
                      height: 34,
                      borderRadius: 7,
                      overflow: 'hidden',
                      flex: 'none',
                      background: 'var(--sg-surface)',
                      border: '1px solid var(--sg-border-soft)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: 10.5,
                      color: 'var(--sg-text-3)'
                    }}
                  >
                    {item.coverUrl ? (
                      <img
                        src={item.coverUrl}
                        alt=""
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                    ) : (
                      <span className="vb-mono">{item.fileType.toUpperCase()}</span>
                    )}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 550,
                        color: 'var(--sg-text)',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {item.title}
                    </div>
                    <div className="vb-num" style={{ fontSize: 11, color: 'var(--sg-text-3)', marginTop: 2 }}>
                      {item.variantQuality} · {fmtBytes(item.totalBytes || item.downloadedBytes)} · {item.status}
                    </div>
                  </div>
                </div>

                {item.status === 'done' && (
                  <div style={{ display: 'flex', gap: 6, flex: 'none' }}>
                    <span
                      className="sg-chip"
                      onClick={() =>
                        dispatchHandoff({
                          target: 'summary',
                          subTab: 'create',
                          filePath: item.savePath,
                          title: item.title
                        })
                      }
                    >
                      {t('AI 总结', 'Summarize')}
                    </span>
                    <span
                      className="sg-chip"
                      onClick={() =>
                        dispatchHandoff({
                          target: 'subtitle',
                          filePath: item.savePath,
                          title: item.title
                        })
                      }
                    >
                      {t('字幕', 'Subtitles')}
                    </span>
                    <span
                      className="sg-chip"
                      onClick={() =>
                        dispatchHandoff({
                          target: 'avtools',
                          subTab: 'workbench',
                          filePath: item.savePath,
                          title: item.title
                        })
                      }
                    >
                      {t('处理', 'Process')}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}