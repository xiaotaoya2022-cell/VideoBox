/**
 * Native Desktop Studio 全局外壳组件：
 * - 极简顶部栏 + 主题自适应状态胶囊（不再出现白底黑坨）
 * - 底部克制单色悬浮 Dock（图标 + 标签，支持自定义显隐与排序）
 * - 全局 Ctrl+K 命令面板（搜索全模块或直接粘贴链接立刻解析）
 */
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { App as AntApp, Input, Modal, Tooltip, type InputRef } from 'antd';
import {
  BgColorsOutlined,
  CheckCircleOutlined,
  CloseOutlined,
  CompassOutlined,
  DeleteOutlined,
  DownloadOutlined,
  DownOutlined,
  FileImageOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  GlobalOutlined,
  HomeOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  RobotOutlined,
  ScissorOutlined,
  SearchOutlined,
  SettingOutlined,
  SubnodeOutlined,
  ThunderboltOutlined
} from '@ant-design/icons';
import { useAppStore, type SpaceId } from '../theme';
import { phaseOfSpace, WORKFLOW_PHASES } from '../workflow';
import logoUrl from '../assets/logo.png';
import { fmtBytes, fmtSpeed } from './format';
import { firstUrl } from '../utils/extract';

export const SPACE_META: Record<
  SpaceId,
  { zh: string; en: string; dot: string; icon: JSX.Element }
> = {
  home: { zh: '首页', en: 'Home', dot: 'var(--sg-text-3)', icon: <HomeOutlined /> },
  downloader: { zh: '下载', en: 'Downloader', dot: 'var(--sg-text-3)', icon: <DownloadOutlined /> },
  copywriting: { zh: '文案', en: 'Copywriting', dot: 'var(--sg-text-3)', icon: <FileTextOutlined /> },
  summary: { zh: 'AI 总结', en: 'AI Summary', dot: 'var(--sg-text-3)', icon: <RobotOutlined /> },
  subtitle: { zh: '字幕', en: 'Subtitles', dot: 'var(--sg-text-3)', icon: <SubnodeOutlined /> },
  avtools: { zh: '音视频', en: 'AV Tools', dot: 'var(--sg-text-3)', icon: <ScissorOutlined /> },
  imagetools: { zh: '图片', en: 'Images', dot: 'var(--sg-text-3)', icon: <FileImageOutlined /> },
  assets: { zh: '素材', en: 'Assets', dot: 'var(--sg-text-3)', icon: <FolderOpenOutlined /> },
  settings: { zh: '设置', en: 'Settings', dot: 'var(--sg-text-3)', icon: <SettingOutlined /> }
};

export function SpatialTopBar({ onOpenCmd }: { onOpenCmd: () => void }) {
  const { message } = AntApp.useApp();
  const {
    mode,
    setMode,
    lang,
    setLang,
    t,
    navigate,
    downloads,
    mediaJobs,
    settings,
    diag,
    dispatchHandoff,
    refreshDownloads
  } = useAppStore();
  const [expanded, setExpanded] = useState(false);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [winTipMuted, setWinTipMuted] = useState<'min' | 'max' | 'lite' | null>(null);
  const islandRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let off: (() => void) | undefined;
    void window.videobox
      .windowIsMaximized()
      .then((v) => setWindowMaximized(Boolean(v)))
      .catch(() => undefined);
    off = window.videobox.onWindowState((state) => setWindowMaximized(Boolean(state.maximized || state.fullscreen)));
    return () => off?.();
  }, []);

  // 胶囊展开时把全局 Toast 顶到胶囊下方，避免“刚触发下载的提示”与展开面板重叠
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.vbIslandExpanded = expanded ? 'true' : 'false';
    if (!expanded) {
      root.style.setProperty('--vb-message-top', '68px');
      return;
    }
    const update = (): void => {
      const el = islandRef.current?.querySelector<HTMLElement>('.sg-island');
      if (!el) return;
      const bottom = el.getBoundingClientRect().bottom;
      root.style.setProperty('--vb-message-top', `${Math.ceil(bottom + 12)}px`);
    };
    update();
    const island = islandRef.current?.querySelector<HTMLElement>('.sg-island');
    const ro = island ? new ResizeObserver(update) : null;
    if (island && ro) ro.observe(island);
    window.addEventListener('resize', update);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', update);
      root.style.setProperty('--vb-message-top', '68px');
    };
  }, [expanded]);

  // 点击胶囊外任意区域或按 Esc 收起胶囊
  useEffect(() => {
    if (!expanded) return;
    const onPointerDown = (e: PointerEvent) => {
      const root = islandRef.current;
      if (root && e.target instanceof Node && !root.contains(e.target)) {
        setExpanded(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [expanded]);

  const activeDownloads = useMemo(
    () => downloads.filter((d) => d.status === 'downloading' || d.status === 'pending'),
    [downloads]
  );
  const activeMedia = useMemo(
    () => mediaJobs.filter((j) => j.status === 'running' || j.status === 'pending'),
    [mediaJobs]
  );
  const totalSpeed = activeDownloads.reduce((sum, d) => sum + (d.speed || 0), 0);
  const totalActive = activeDownloads.length + activeMedia.length;
  const leadDl = activeDownloads[0];
  const recentDone = useMemo(() => downloads.filter((d) => d.status === 'done').slice(0, 2), [downloads]);

  const ffmpegOk = diag?.items.find((i) => i.key === 'ffmpeg')?.ok;
  // 「就绪」只看核心媒体引擎 FFmpeg；yt-dlp 虚拟环境只影响部分平台，缺失不应把状态点染红
  const engineReady = ffmpegOk !== false;

  const openDir = () => {
    if (settings?.downloadDir) {
      void window.videobox.openPath(settings.downloadDir);
    }
  };

  const launchBrowser = async () => {
    const res = await window.videobox.openCaptureBrowser('https://www.bilibili.com/');
    if (!res.ok) message.error(res.error || '无法打开内置浏览器');
    else message.success(t('已打开内置嗅探与采集浏览器', 'Built-in capture browser opened'));
  };

  return (
    <header className="sg-topbar">
      {/* Clean Minimal Navy Brand */}
      <div className="sg-brand" onClick={() => navigate('home')}>
        <img src={logoUrl} alt="VideoBox" className="sg-brand-logo" />
        <span className="sg-brand-name">VideoBox</span>
        <span className="sg-version-pill vb-num">v2.1.6</span>
        <span className="sg-account-badge">
          <span className="sg-account-dot" />
          {t('本地 · 无账户', 'Local · No account')}
        </span>
      </div>

      {/* 中央活动胶囊（Activity Capsule）：静止时极简低存在感（就绪 → 绿点），有任务时化身进度灯 */}
      <div className={`sg-island-anchor ${expanded ? 'expanded' : ''}`} ref={islandRef}>
        <div
          data-testid="dynamic-island"
          className={`sg-island ${expanded ? 'expanded' : ''} ${totalActive > 0 ? 'is-busy' : ''} ${!totalActive && !engineReady ? 'is-warn' : ''}`}
        >
          <button
            type="button"
            className="sg-island-head"
            data-testid="dynamic-island-toggle"
            aria-expanded={expanded}
            aria-controls="sg-island-panel"
            onClick={() => setExpanded((v) => !v)}
          >
            <span className="sg-island-head-row">
              <span className="sg-island-lead">
                <span className="sg-island-pulse" aria-hidden="true">
                  <span className={`sg-dot ${totalActive > 0 ? 'live' : engineReady ? 'ok' : 'err'}`} />
                </span>
                <span className="sg-island-title" style={{ maxWidth: expanded ? 226 : 150 }}>
                  {expanded
                    ? t('活动中心', 'Activity Center')
                    : leadDl
                      ? leadDl.title
                      : activeMedia.length > 0
                        ? `${activeMedia[0].label} · ${Math.round(activeMedia[0].progress)}%`
                        : engineReady
                          ? t('就绪', 'Ready')
                          : t('引擎未就绪', 'Engine unavailable')}
                </span>
              </span>
              <span className="vb-mono sg-island-meta">
                {expanded ? (
                  totalActive > 0 ? (
                    <span
                      role="button"
                      tabIndex={0}
                      className="sg-island-inline-action"
                      onClick={(e) => {
                        e.stopPropagation();
                        for (const d of activeDownloads) void window.videobox.pause(d.id);
                        void refreshDownloads();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          for (const d of activeDownloads) void window.videobox.pause(d.id);
                          void refreshDownloads();
                        }
                      }}
                    >
                      {t('全部暂停', 'Pause all')}
                    </span>
                  ) : downloads.length > 0 ? (
                    <span className="sg-island-count">
                      {downloads.length} {t('项下载', 'downloads')}
                    </span>
                  ) : null
                ) : totalActive > 0 ? (
                  <span className="sg-island-stat">
                    {totalSpeed > 0 ? fmtSpeed(totalSpeed) : `${totalActive} ${t('进行中', 'active')}`}
                  </span>
                ) : (
                  <span className="sg-island-count">
                    {downloads.length > 0 ? `${downloads.length} ${t('项下载', 'downloads')}` : ''}
                  </span>
                )}
                <span className="sg-island-chevron-wrap" aria-hidden="true">
                  <DownOutlined className={`sg-island-chevron ${expanded ? 'open' : ''}`} />
                </span>
              </span>
            </span>
            {!expanded && totalActive > 0 && (
              <span className="sg-island-progress" aria-hidden="true">
                <i style={{ width: `${Math.max(4, Math.min(100, leadDl ? leadDl.progress : activeMedia[0]?.progress ?? 0))}%` }} />
              </span>
            )}
          </button>

{expanded && (
            <div id="sg-island-panel" className="sg-island-panel">
              <div className="sg-island-body">
                {activeDownloads.length === 0 && activeMedia.length === 0 ? (
                  <div className="sg-island-empty">
                    <span className="sg-island-empty-ico" aria-hidden="true">
                      <CheckCircleOutlined />
                    </span>
                    <div>
                      <div className="sg-island-empty-title">{t('后台很安静', 'All caught up')}</div>
                      <div className="sg-island-empty-sub">{t('当前没有正在下载或处理的任务', 'No downloads or media jobs running')}</div>
                    </div>
                  </div>
                ) : (
                  <>
                    {activeDownloads.slice(0, 4).map((d) => (
                      <div key={d.id} className="sg-island-row" data-vb-list-row="true" data-testid={`island-task-${d.id}`}>
                        <div className="sg-island-row-top">
                          <span className="sg-island-row-title">{d.title}</span>
                          <span className="sg-island-row-pct vb-mono">{d.progress.toFixed(0)}%</span>
                        </div>
                        <div className="sg-island-row-bar">
                          <i style={{ width: `${Math.max(3, Math.min(100, d.progress))}%` }} />
                        </div>
                        <div className="sg-island-row-meta vb-mono">
                          <span>
                            {fmtBytes(d.downloadedBytes)} / {fmtBytes(d.totalBytes)}
                            {d.speed > 0 ? ` · ${fmtSpeed(d.speed)}` : ''}
                          </span>
                          <span className="sg-island-row-actions">
                            <Tooltip title={t('暂停任务', 'Pause task')}>
                              <button
                                type="button"
                                className="sg-task-act"
                                data-testid={`island-pause-${d.id}`}
                                onClick={() => {
                                  void window.videobox.pause(d.id).then(() => refreshDownloads());
                                }}
                              >
                                <PauseCircleOutlined />
                              </button>
                            </Tooltip>
                            <Tooltip title={t('取消并移除任务', 'Cancel & remove')}>
                              <button
                                type="button"
                                className="sg-task-act danger"
                                data-testid={`island-remove-${d.id}`}
                                onClick={() => {
                                  void window.videobox.removeTask(d.id).then(() => refreshDownloads());
                                }}
                              >
                                <CloseOutlined />
                              </button>
                            </Tooltip>
                          </span>
                        </div>
                      </div>
                    ))}
                    {activeDownloads.length > 4 && (
                      <div className="sg-island-more">
                        {t(`另有 ${activeDownloads.length - 4} 个下载任务`, `+${activeDownloads.length - 4} more downloads`)}
                      </div>
                    )}
                    {activeMedia.slice(0, 2).map((m) => (
                      <div key={m.id} className="sg-island-row" data-vb-list-row="true">
                        <div className="sg-island-row-top">
                          <span className="sg-island-row-title">
                            {m.label} · {m.inputs[0]?.split(/[\\/]/).pop()}
                          </span>
                          <span className="sg-island-row-pct vb-mono">{Math.round(m.progress)}%</span>
                        </div>
                        <div className="sg-island-row-bar">
                          <i style={{ width: `${Math.max(3, Math.min(100, m.progress))}%` }} />
                        </div>
                      </div>
                    ))}
                  </>
                )}

                {recentDone.length > 0 && (
                  <div className="sg-island-section">
                    <div className="sg-island-section-label">{t('最近完成', 'Recently finished')}</div>
                    {recentDone.map((d) => (
                      <div key={d.id} className="sg-island-done-row" data-vb-list-row="true">
                        <span className="sg-island-done-dot" aria-hidden="true" />
                        <span className="sg-island-done-title">{d.title}</span>
                        <span className="sg-island-done-acts">
                          <button
                            type="button"
                            className="sg-island-chip"
                            onClick={() => {
                              setExpanded(false);
                              dispatchHandoff({ target: 'summary', subTab: 'create', filePath: d.savePath, title: d.title });
                            }}
                          >
                            {t('AI 总结', 'Summary')}
                          </button>
                          <button
                            type="button"
                            className="sg-island-chip"
                            onClick={() => {
                              setExpanded(false);
                              dispatchHandoff({ target: 'subtitle', filePath: d.savePath, title: d.title });
                            }}
                          >
                            {t('字幕', 'Subtitle')}
                          </button>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="sg-island-footer">
                <button
                  type="button"
                  className="sg-island-link"
                  onClick={() => {
                    setExpanded(false);
                    navigate('downloader', 'list');
                  }}
                >
                  {t('下载资产库', 'Asset Library')} <span aria-hidden="true">→</span>
                </button>
                <button
                  type="button"
                  className="sg-island-link muted"
                  onClick={() => {
                    setExpanded(false);
                    navigate('settings', 'network');
                  }}
                >
                  {t('网络与诊断', 'Network & Diagnostics')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right Utility Controls */}
      <div className="sg-topbar-actions">
        <Tooltip title={t('打开内置嗅探与采集浏览器', 'Built-in Capture Browser')}>
          <button className="sg-pill-btn" onClick={() => void launchBrowser()} data-testid="btn-capture-browser">
            <CompassOutlined />
            <span>{t('浏览器', 'Browser')}</span>
          </button>
        </Tooltip>

        <button className="sg-pill-btn" onClick={onOpenCmd} data-testid="btn-cmd-palette">
          <SearchOutlined />
          <span className="vb-mono">⌘K</span>
        </button>

        <Tooltip title={t('打开输出目录', 'Open Output Folder')}>
          <button className="sg-pill-btn" onClick={openDir} style={{ padding: '5px 9px' }}>
            <FolderOpenOutlined />
          </button>
        </Tooltip>

        <Tooltip title={t('切换语言 (中/EN)', 'Switch Language')}>
          <button
            className="sg-pill-btn vb-mono"
            onClick={() => setLang(lang === 'zh-CN' ? 'en-US' : 'zh-CN')}
            style={{ padding: '5px 9px' }}
          >
            <GlobalOutlined />
            <span>{lang === 'zh-CN' ? '中' : 'EN'}</span>
          </button>
        </Tooltip>

        <Tooltip title={mode === 'dark' ? t('切换浅色', 'Light Mode') : t('切换深色', 'Dark Mode')}>
          <button
            className="sg-pill-btn"
            data-testid="theme-toggle"
            onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')}
            style={{ padding: '5px 9px' }}
          >
            <BgColorsOutlined />
          </button>
        </Tooltip>

        {/* 自绘标题栏窗口控制区（与 MEMORA 同款：三枚等宽瓷感按钮 + 自绘悬停气泡 + 轻量模式） */}
        <div className="sg-window-controls">
          <div
            className={`sg-win-wrap ${winTipMuted === 'min' ? 'tip-muted' : ''}`}
            onPointerLeave={() => setWinTipMuted((cur) => (cur === 'min' ? null : cur))}
          >
            <button
              type="button"
              className="sg-window-btn"
              data-testid="win-minimize"
              aria-label={t('最小化', 'Minimize')}
              onClick={(e) => {
                setWinTipMuted('min');
                e.currentTarget.blur();
                window.videobox.windowMinimize();
              }}
            >
              <svg viewBox="0 0 14 14" aria-hidden="true">
                <line x1="2.8" y1="7" x2="11.2" y2="7" strokeWidth="1.65" />
              </svg>
            </button>
            <div className="sg-win-tip" role="tooltip">
              <div className="sg-win-tip-title">
                <span className="sg-win-tip-dot dot-sky" />
                <span>{t('收起至任务栏', 'Minimize to taskbar')}</span>
              </div>
              <div className="sg-win-tip-sub">
                {t('最小化窗口至任务栏，下载与转写任务继续在后台运行', 'Minimizes the window; background downloads keep running')}
              </div>
            </div>
          </div>

          <div
            className={`sg-win-wrap ${winTipMuted === 'max' ? 'tip-muted' : ''}`}
            onPointerLeave={() => setWinTipMuted((cur) => (cur === 'max' ? null : cur))}
          >
            <button
              type="button"
              className="sg-window-btn"
              data-testid="win-maximize"
              aria-label={windowMaximized ? t('向下还原', 'Restore') : t('最大化', 'Maximize')}
              onClick={(e) => {
                setWinTipMuted('max');
                e.currentTarget.blur();
                void window.videobox.windowToggleMaximize().then((next) => setWindowMaximized(Boolean(next)));
              }}
            >
              {windowMaximized ? (
                <svg viewBox="0 0 14 14" aria-hidden="true">
                  <rect x="4.4" y="1.6" width="8" height="8" rx="1.6" strokeWidth="1.5" />
                  <rect x="1.6" y="4.4" width="8" height="8" rx="1.6" strokeWidth="1.5" fill="var(--sg-topbar-bg)" />
                </svg>
              ) : (
                <svg viewBox="0 0 14 14" aria-hidden="true">
                  <rect x="2.7" y="2.7" width="8.6" height="8.6" rx="1.6" strokeWidth="1.55" />
                </svg>
              )}
            </button>
            <div className="sg-win-tip" role="tooltip">
              <div className="sg-win-tip-title">
                <span className="sg-win-tip-dot dot-indigo" />
                <span>{windowMaximized ? t('还原窗口', 'Restore window') : t('全屏展开视图', 'Expand workspace')}</span>
              </div>
              <div className="sg-win-tip-sub">
                {windowMaximized
                  ? t('还原到之前的窗口尺寸与位置', 'Restore to the previous window size and position')
                  : t('最大化展开工作区，宽屏布局自适应铺满', 'Maximizes the workspace with responsive layout')}
              </div>
            </div>
          </div>

          <div
            className={`sg-win-wrap ${winTipMuted === 'lite' ? 'tip-muted' : ''}`}
            onPointerLeave={() => setWinTipMuted((cur) => (cur === 'lite' ? null : cur))}
          >
            <button
              type="button"
              className="sg-window-btn lite"
              data-testid="win-close"
              aria-label={t('轻量模式', 'Lite mode')}
              onClick={(e) => {
                setWinTipMuted('lite');
                e.currentTarget.blur();
                void window.videobox.enterLiteMode();
              }}
            >
              <svg viewBox="0 0 14 14" aria-hidden="true">
                <path d="M8.8 2.2H4.2a2 2 0 0 0-2 2v5.6a2 2 0 0 0 2 2h4.6" strokeOpacity="0.48" />
                <line x1="11.8" y1="2.2" x2="11.8" y2="11.8" strokeWidth="2.1" />
                <path d="M4.8 7h4.3M7.2 4.9L9.4 7 7.2 9.1" />
              </svg>
            </button>
            <div className="sg-win-tip" role="tooltip">
              <div className="sg-win-tip-title">
                <span className="sg-win-tip-dot" />
                <span>{t('轻量模式', 'Lite mode')}</span>
              </div>
              <div className="sg-win-tip-sub">
                {t('收起主窗至系统托盘，界面暂停重绘释放占用，后台任务照常继续', 'Hides to tray, pauses UI repaint to save resources, keeps background jobs running')}
              </div>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}

export function SpatialDock() {
  const { space, navigate, t, lang, downloads, mediaJobs, dockConfig } = useAppStore();
  const dockRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    thumbLeft: number;
    thumbWidth: number;
    trackMin: number;
    trackMax: number;
    moved: boolean;
    targetId: SpaceId;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const [holding, setHolding] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dragTarget, setDragTarget] = useState<SpaceId | null>(null);

  const activeCount =
    downloads.filter((d) => d.status === 'downloading' || d.status === 'pending').length +
    mediaJobs.filter((j) => j.status === 'running').length;

  const visibleItems = dockConfig.filter((item) => item.id === 'settings' || item.visible);
  const visibleKey = visibleItems.map((i) => i.id).join('|');

  const syncThumb = useCallback(() => {
    if (dragRef.current) return;
    const dock = dockRef.current;
    if (!dock) return;
    const btn = itemRefs.current[space];
    if (!btn) {
      dock.style.setProperty('--dock-thumb-opacity', '0');
      return;
    }
    dock.style.setProperty('--dock-thumb-x', `${btn.offsetLeft}px`);
    dock.style.setProperty('--dock-thumb-y', `${btn.offsetTop}px`);
    dock.style.setProperty('--dock-thumb-w', `${btn.offsetWidth}px`);
    dock.style.setProperty('--dock-thumb-h', `${btn.offsetHeight}px`);
    dock.style.setProperty('--dock-thumb-opacity', '1');
  }, [space]);

  useLayoutEffect(() => {
    syncThumb();
  }, [syncThumb, visibleKey, lang, activeCount]);

  useEffect(() => {
    const onResize = () => syncThumb();
    window.addEventListener('resize', onResize);
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => syncThumb()).catch(() => undefined);
    }
    return () => window.removeEventListener('resize', onResize);
  }, [syncThumb]);

  const visibleButtons = (): HTMLButtonElement[] => {
    const out: HTMLButtonElement[] = [];
    for (const cfg of visibleItems) {
      const btn = itemRefs.current[cfg.id];
      if (btn) out.push(btn);
    }
    return out;
  };

  const contentXFromClient = (clientX: number): number => {
    const dock = dockRef.current;
    if (!dock) return 0;
    return clientX - dock.getBoundingClientRect().left + dock.scrollLeft;
  };

  const applyThumbToItem = (id: SpaceId): void => {
    const dock = dockRef.current;
    const btn = itemRefs.current[id];
    if (!dock || !btn) return;
    dock.style.setProperty('--dock-thumb-x', `${btn.offsetLeft}px`);
    dock.style.setProperty('--dock-thumb-y', `${btn.offsetTop}px`);
    dock.style.setProperty('--dock-thumb-w', `${btn.offsetWidth}px`);
    dock.style.setProperty('--dock-thumb-h', `${btn.offsetHeight}px`);
    dock.style.setProperty('--dock-thumb-opacity', '1');
  };

  const beginDrag = (e: ReactPointerEvent<HTMLButtonElement>, id: SpaceId) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const dock = dockRef.current;
    const pressedBtn = itemRefs.current[id];
    if (!dock || !pressedBtn) return;
    const buttons = visibleButtons();
    if (buttons.length < 2) return;
    const trackMin = Math.min(...buttons.map((b) => b.offsetLeft));
    const trackMax = Math.max(...buttons.map((b) => b.offsetLeft + b.offsetWidth));
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const isActive = id === space;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      thumbLeft: pressedBtn.offsetLeft,
      thumbWidth: pressedBtn.offsetWidth,
      trackMin,
      trackMax,
      moved: false,
      targetId: id
    };
    // 任意项左键按下即进入可拖动保持状态；若按在未选中项上，滑块先滑到该项
    setHolding(true);
    setDragTarget(id);
    document.body.classList.add('sg-dock-holding');
    if (!isActive) {
      applyThumbToItem(id);
    }
  };

  const onDockPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const dock = dockRef.current;
    if (!drag || !dock || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) < 4) return;
    if (!drag.moved) {
      drag.moved = true;
      dock.classList.add('sg-dock-dragging');
      setDragging(true);
      setDragTarget(drag.targetId);
      document.body.classList.add('sg-dock-dragging');
    }

    const contentX = contentXFromClient(e.clientX);
    let nearestId: SpaceId = space;
    let nearestDist = Number.POSITIVE_INFINITY;
    for (const cfg of visibleItems) {
      const btn = itemRefs.current[cfg.id];
      if (!btn) continue;
      const center = btn.offsetLeft + btn.offsetWidth / 2;
      const dist = Math.abs(contentX - center);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestId = cfg.id as SpaceId;
      }
    }
    drag.targetId = nearestId;
    setDragTarget((prev) => (prev === nearestId ? prev : nearestId));

    const targetBtn = itemRefs.current[nearestId];
    if (targetBtn) drag.thumbWidth = targetBtn.offsetWidth;

    const maxLeft = Math.max(drag.trackMin, drag.trackMax - drag.thumbWidth);
    const left = Math.max(drag.trackMin, Math.min(maxLeft, drag.thumbLeft + dx));
    const referenceBtn = itemRefs.current[space] ?? visibleButtons()[0];
    if (referenceBtn) {
      dock.style.setProperty('--dock-thumb-x', `${left}px`);
      dock.style.setProperty('--dock-thumb-y', `${referenceBtn.offsetTop}px`);
      dock.style.setProperty('--dock-thumb-w', `${drag.thumbWidth}px`);
      dock.style.setProperty('--dock-thumb-h', `${referenceBtn.offsetHeight}px`);
      dock.style.setProperty('--dock-thumb-opacity', '1');
    }
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>, canceled = false) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    const dock = dockRef.current;
    dock?.classList.remove('sg-dock-dragging');
    document.body.classList.remove('sg-dock-holding');
    document.body.classList.remove('sg-dock-dragging');
    setHolding(false);
    setDragging(false);
    setDragTarget(null);
    if (!canceled) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 120);
      if (drag.targetId !== space) {
        navigate(drag.targetId);
      } else {
        syncThumb();
      }
    } else {
      syncThumb();
    }
  };

  return (
    <>
      <div className="sg-bottom-fade" />
      <nav className="sg-dock-wrap" aria-label="Primary Workspace Dock">
        <div
          className={`sg-dock ${holding ? 'sg-dock-holding' : ''} ${dragging ? 'sg-dock-dragging' : ''}`}
          ref={dockRef}
          onPointerMove={onDockPointerMove}
          onPointerUp={(e) => finishDrag(e, false)}
          onPointerCancel={(e) => finishDrag(e, true)}
        >
          <span className="sg-dock-thumb" aria-hidden="true" />
          {visibleItems.map((cfg, idx) => {
            const id = cfg.id as SpaceId;
            const meta = SPACE_META[id];
            if (!meta) return null;
            const active = space === id;
            const prevCfg = idx > 0 ? visibleItems[idx - 1] : null;
            const prevPhase = prevCfg ? phaseOfSpace(prevCfg.id as SpaceId) : null;
            const curPhase = phaseOfSpace(id);
            const showPhaseSep = Boolean(prevCfg && curPhase && prevPhase && prevPhase !== curPhase);
            const phase = curPhase ? WORKFLOW_PHASES.find((p) => p.id === curPhase) : null;
            return (
              <Fragment key={id}>
                {showPhaseSep && (
                  <span
                    className="sg-dock-sep"
                    aria-hidden="true"
                    style={{ ['--phase-accent' as string]: phase?.accent ?? 'var(--sg-border)' }}
                  />
                )}
              <button
                ref={(el) => {
                  itemRefs.current[id] = el;
                }}
                data-testid={`dock-${id}`}
                data-phase={curPhase ?? 'system'}
                className={`sg-dock-item ${active ? 'active' : ''} ${dragTarget === id ? 'sg-dock-near' : ''}`}
                aria-current={active ? 'page' : undefined}
                title={
                  (phase ? `${t(phase.zh, phase.en)} · ` : '') +
                  (active
                    ? t('按住左右拖动切换空间', 'Drag left or right to switch workspace')
                    : t('点击或按住拖动切换空间', 'Click or press and drag to switch workspace'))
                }
                onPointerDown={(e) => {
                  beginDrag(e, id);
                }}
                onClick={() => {
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false;
                    return;
                  }
                  navigate(id);
                }}
              >
                <span className="sg-dock-icon">{meta.icon}</span>
                <span>{t(meta.zh, meta.en)}</span>
                {id === 'downloader' && activeCount > 0 && (
                  <span key={activeCount} className="sg-dock-badge vb-num">{activeCount}</span>
                )}
              </button>
              </Fragment>
            );
          })}
        </div>
      </nav>
    </>
  );
}


export function SpatialCommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = AntApp.useApp();
  const { t, navigate, dispatchHandoff, mode, setMode, settings } = useAppStore();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<InputRef>(null);

  const RECENT_KEY = 'vb_cmd_recent_v1';
  const readRecent = (): string[] => {
    try {
      const raw = window.localStorage.getItem(RECENT_KEY);
      const arr = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
    } catch {
      return [];
    }
  };
  const writeRecent = (id: string): void => {
    try {
      const next = [id, ...readRecent().filter((x) => x !== id)].slice(0, 6);
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  interface PaletteCmd {
    id: string;
    group: 'collect' | 'process' | 'produce' | 'settings' | 'action';
    label: string;
    keywords: string;
    space?: SpaceId;
    sub?: string;
    shortcut?: string;
    run?: () => void | Promise<void>;
  }

  const commands = useMemo<PaletteCmd[]>(() => {
    const sc = settings?.shortcuts ?? {};
    const list: PaletteCmd[] = [
      // 采集
      { id: 'home', group: 'collect', label: t('首页 · 工作台与快捷入口', 'Home · Studio hub'), keywords: 'home 首页 工作台', space: 'home' },
      { id: 'downloader-parse', group: 'collect', label: t('社媒下载器 · 解析与下载', 'Downloader · Parse & download'), keywords: 'parse download 解析 下载 抖音 链接', space: 'downloader', sub: 'parse' },
      { id: 'downloader-list', group: 'collect', label: t('社媒下载器 · 下载管理列表', 'Downloader · Download list'), keywords: 'list 下载管理 任务', space: 'downloader', sub: 'list', shortcut: sc.openDownloads },
      { id: 'downloader-browser', group: 'collect', label: t('社媒下载器 · 内置浏览器与嗅探', 'Downloader · Built-in browser'), keywords: 'browser 浏览器 嗅探', space: 'downloader', sub: 'browser', shortcut: sc.openBrowser },
      // 处理
      { id: 'summary-create', group: 'process', label: t('视频总结问答 · 创建 AI 总结', 'AI Summary · New summary'), keywords: 'summary ai 总结 问答 视频', space: 'summary', sub: 'create' },
      { id: 'summary-list', group: 'process', label: t('视频总结问答 · 总结库', 'AI Summary · Library'), keywords: 'summary library 总结 列表', space: 'summary', sub: 'list' },
      { id: 'subtitle', group: 'process', label: t('字幕编辑器 · 打轴与双语压制', 'Subtitles · Waveform editor'), keywords: 'subtitle 字幕 打轴 压制', space: 'subtitle' },
      { id: 'av-workbench', group: 'process', label: t('音视频工具 · 批处理工作台', 'AV Tools · Batch workbench'), keywords: 'av 音视频 转码 批处理 pipeline', space: 'avtools', sub: 'workbench' },
      { id: 'av-mux', group: 'process', label: t('音视频工具 · 合并封装', 'AV Tools · Mux'), keywords: 'mux 合并 封装', space: 'avtools', sub: 'mux' },
      { id: 'av-detext', group: 'process', label: t('音视频工具 · AI 视频去文字 / 擦除', 'AV Tools · AI detext'), keywords: 'ai detext erase 去文字 擦除', space: 'avtools', sub: 'detext' },
      { id: 'image-tools', group: 'process', label: t('图片工具 · 翻译 / 擦除 / 超清 / 转动漫', 'Image Tools · Translate / Erase / Upscale'), keywords: 'image 图片 翻译 擦除 超清 动漫', space: 'imagetools', sub: 'translate' },
      // 产出
      { id: 'copy-asr', group: 'produce', label: t('视频提取文案 · 智能字幕 / 语音转文字', 'Copywriting · Extract & ASR'), keywords: 'copy asr 文案 提取 转文字', space: 'copywriting', sub: 'asr' },
      { id: 'copy-creator', group: 'produce', label: t('视频提取文案 · 博主主页批量', 'Copywriting · Creator batch'), keywords: 'creator 博主 批量', space: 'copywriting', sub: 'creator' },
      { id: 'assets', group: 'produce', label: t('素材资产库 · 下载产物与标签', 'Assets · Library & tags'), keywords: 'assets 素材 资产库 标签 下载产物', space: 'assets' },
      // 设置
      { id: 'set-network', group: 'settings', label: t('设置 · 网络代理与出口测速', 'Settings · Proxy & speed test'), keywords: 'network proxy 网络 代理 ip', space: 'settings', sub: 'network' },
      { id: 'set-providers', group: 'settings', label: t('设置 · 服务商与提示词', 'Settings · Providers & prompts'), keywords: 'provider api key 提示词 模型', space: 'settings', sub: 'providers' },
      { id: 'set-cookies', group: 'settings', label: t('设置 · Cookie 管理', 'Settings · Cookies'), keywords: 'cookie 登录 账号', space: 'settings', sub: 'cookies' },
      { id: 'set-shortcuts', group: 'settings', label: t('设置 · 快捷键配置', 'Settings · Shortcuts'), keywords: 'shortcut 快捷键 键盘', space: 'settings', sub: 'shortcuts' },
      { id: 'set-menu', group: 'settings', label: t('设置 · 外观、托盘与动效', 'Settings · Appearance, tray & motion'), keywords: 'theme tray reduce motion 主题 托盘 动效 减弱', space: 'settings', sub: 'menu', shortcut: sc.toggleTheme },
      { id: 'set-privacy', group: 'settings', label: t('设置 · 隐私与安全透明中心', 'Settings · Privacy center'), keywords: 'privacy security data 隐私 安全 数据 清理 外联', space: 'settings', sub: 'privacy' },
      { id: 'set-about', group: 'settings', label: t('设置 · 关于、更新与诊断', 'Settings · About, updates & diagnostics'), keywords: 'about update diagnostic 关于 更新 诊断 日志 版本', space: 'settings', sub: 'about' },
      // 动作
      {
        id: 'act-theme',
        group: 'action',
        label: t(`切换主题（当前：${mode === 'light' ? '浅色' : '深色'}）`, `Toggle theme (now: ${mode})`),
        keywords: 'theme dark light 主题 深色 浅色 切换',
        shortcut: sc.toggleTheme,
        run: () => {
          setMode(mode === 'light' ? 'dark' : 'light');
          message.success(t('已切换主题', 'Theme switched'));
        }
      },
      {
        id: 'act-bundle',
        group: 'action',
        label: t('生成脱敏诊断包（用于反馈问题）', 'Create redacted diagnostic bundle'),
        keywords: 'diagnostic bundle 诊断包 反馈 bug 日志 脱敏',
        run: async () => {
          const res = await window.videobox.createDiagnosticBundle({ page: 'command-palette' });
          if (res.ok && res.path) {
            message.success(t(`诊断包已生成：${res.path}`, `Bundle created: ${res.path}`), 4);
            void window.videobox.showInFolder(res.path);
          } else {
            message.error(res.error || t('诊断包生成失败', 'Failed to create bundle'));
          }
        }
      },
      {
        id: 'act-browser',
        group: 'action',
        label: t('打开内置嗅探浏览器', 'Open built-in capture browser'),
        keywords: 'browser 浏览器 打开 内置',
        shortcut: sc.openBrowser,
        run: async () => {
          const res = await window.videobox.openCaptureBrowser();
          if (!res.ok) message.error(res.error || t('打开失败', 'Failed to open'));
        }
      },
      {
        id: 'act-data-dir',
        group: 'action',
        label: t('打开应用数据目录', 'Open app data folder'),
        keywords: 'data folder 数据目录 打开 文件夹',
        run: async () => {
          const res = await window.videobox.openDataDir();
          if (!res.ok) message.error(res.error || t('打开失败', 'Failed to open'));
        }
      }
    ];
    return list;
  }, [t, settings?.shortcuts, mode, setMode, message]);

  const norm = (s: string): string => s.toLowerCase().trim();
  const score = (cmd: PaletteCmd, q: string): number => {
    if (!q) return 1;
    const hay = norm(`${cmd.label} ${cmd.keywords} ${cmd.id}`);
    if (hay.includes(q)) return 100 - hay.indexOf(q) + (norm(cmd.label).startsWith(q) ? 30 : 0);
    // 子序列模糊匹配
    let qi = 0;
    let gaps = 0;
    let last = -1;
    for (let i = 0; i < hay.length && qi < q.length; i += 1) {
      if (hay[i] === q[qi]) {
        if (last >= 0) gaps += i - last - 1;
        last = i;
        qi += 1;
      }
    }
    if (qi < q.length) return 0;
    return Math.max(1, 50 - gaps);
  };

  const detected = firstUrl(query);
  const trimmed = norm(query);
  const recentIds = open ? readRecent() : [];

  const filtered = useMemo(() => {
    const scored = commands
      .map((cmd) => ({ cmd, s: score(cmd, trimmed) }))
      .filter((x) => x.s > 0);
    scored.sort((a, b) => {
      if (trimmed) return b.s - a.s;
      // 空查询：先按工作流分组排序（采集→处理→产出→设置→动作），组内最近使用的排前，避免分组标题重复出现
      const groupOrder: Record<PaletteCmd['group'], number> = { collect: 0, process: 1, produce: 2, settings: 3, action: 4 };
      const gDiff = groupOrder[a.cmd.group] - groupOrder[b.cmd.group];
      if (gDiff !== 0) return gDiff;
      const ra = recentIds.indexOf(a.cmd.id);
      const rb = recentIds.indexOf(b.cmd.id);
      return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
    });
    return scored.map((x) => x.cmd);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commands, trimmed, open, query]);

  const groupMeta: Record<PaletteCmd['group'], { label: string; accent: string }> = {
    collect: { label: t('采集 · Collect', 'Collect'), accent: 'var(--vb-brand-primary, #2563EB)' },
    process: { label: t('处理 · Process', 'Process'), accent: 'var(--vb-brand-ai, #7C3AED)' },
    produce: { label: t('产出 · Produce', 'Produce'), accent: 'var(--vb-brand-success, #059669)' },
    settings: { label: t('设置 · Settings', 'Settings'), accent: 'var(--sg-text-3)' },
    action: { label: t('快捷动作 · Actions', 'Actions'), accent: 'var(--vb-brand-warning, #F59E0B)' }
  };

  // 扁平列表：首项为可选的“立即解析 URL”
  const flat = useMemo(() => {
    const arr: Array<{ key: string; type: 'url' } | { key: string; type: 'cmd'; cmd: PaletteCmd }> = [];
    if (detected) arr.push({ key: '__url__', type: 'url' });
    for (const c of filtered) arr.push({ key: c.id, type: 'cmd', cmd: c });
    return arr;
  }, [filtered, detected]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return undefined;
    setQuery('');
    setActiveIdx(0);
    // Modal 动画结束后确保焦点落在命令输入框（autoFocus 在重复打开时可能丢失）
    const t1 = window.setTimeout(() => inputRef.current?.focus({ cursor: 'end' }), 60);
    const t2 = window.setTimeout(() => inputRef.current?.focus({ cursor: 'end' }), 220);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [open]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>('[data-cmd-active="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx, open, query]);

  const runCmd = (cmd: PaletteCmd): void => {
    writeRecent(cmd.id);
    setQuery('');
    onClose();
    if (cmd.run) {
      void Promise.resolve(cmd.run()).catch((e: unknown) => {
        message.error(e instanceof Error ? e.message : String(e));
      });
    } else if (cmd.space) {
      navigate(cmd.space, cmd.sub ?? '');
    }
  };

  const runDirectUrl = (): void => {
    if (!detected) return;
    dispatchHandoff({ target: 'downloader', subTab: 'parse', url: detected });
    setQuery('');
    onClose();
  };

  const runActive = (): void => {
    const item = flat[Math.min(activeIdx, Math.max(0, flat.length - 1))];
    if (!item) return;
    if (item.type === 'url') runDirectUrl();
    else runCmd(item.cmd);
  };

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (flat.length ? (i + 1) % flat.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (flat.length ? (i - 1 + flat.length) % flat.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      runActive();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      setActiveIdx((i) => (flat.length ? (i + (e.shiftKey ? -1 : 1) + flat.length) % flat.length : 0));
    }
  };

  let lastGroup: PaletteCmd['group'] | null = null;
  const urlOffset = detected ? 1 : 0;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      closable={false}
      width={640}
      centered
      className="sg-cmd-modal"
      styles={{ body: { padding: 0 } }}
      destroyOnClose={false}
    >
      <div className="sg-cmd">
        <div className="sg-cmd-input-row">
          <SearchOutlined className="sg-cmd-search-icon" />
          <Input
            ref={inputRef}
            variant="borderless"
            autoFocus
            size="large"
            placeholder={t('搜索功能、设置或动作，或直接粘贴视频链接解析…', 'Search tools, settings or actions — or paste a video URL…')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label={t('命令面板搜索', 'Command palette search')}
            role="combobox"
            aria-expanded="true"
            aria-controls="vb-cmd-list"
            aria-activedescendant={flat[activeIdx] ? `vb-cmd-${flat[activeIdx].key}` : undefined}
          />
          <kbd className="sg-cmd-esc">Esc</kbd>
        </div>

        <div className="sg-cmd-list" id="vb-cmd-list" role="listbox" ref={listRef}>
          {flat.length === 0 && (
            <div className="sg-cmd-empty">
              <div className="sg-cmd-empty-title">{t('没有匹配的功能或动作', 'No matching commands')}</div>
              <div className="sg-cmd-empty-hint">{t('试试「下载」「字幕」「隐私」「诊断」等关键词', 'Try “download”, “subtitle”, “privacy”…')}</div>
            </div>
          )}
          {flat.map((item, idx) => {
            const active = idx === activeIdx;
            if (item.type === 'url') {
              return (
                <div
                  key={item.key}
                  id="vb-cmd-__url__"
                  data-vb-list-row="true"
                  data-cmd-active={active ? 'true' : 'false'}
                  role="option"
                  aria-selected={active}
                  className={`sg-cmd-item sg-cmd-url ${active ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={runDirectUrl}
                >
                  <span className="sg-cmd-icon" style={{ color: 'var(--vb-brand-primary, #2563EB)' }}>
                    <ThunderboltOutlined />
                  </span>
                  <span className="sg-cmd-text">
                    <strong>{t('立即解析链接', 'Parse URL now')}</strong>
                    <span className="vb-mono">{detected.slice(0, 58)}</span>
                  </span>
                  <kbd className="sg-cmd-kbd">↵</kbd>
                </div>
              );
            }
            const cmd = item.cmd;
            const showHeader = !trimmed && cmd.group !== lastGroup && (() => { lastGroup = cmd.group; return true; })();
            const g = groupMeta[cmd.group];
            return (
              <Fragment key={cmd.id}>
                {showHeader && (
                  <div className="sg-cmd-group-head" style={{ ['--cmd-accent' as string]: g.accent }}>
                    <span className="sg-cmd-group-dot" />
                    {g.label}
                  </div>
                )}
                <div
                  id={`vb-cmd-${cmd.id}`}
                  data-vb-list-row="true"
                  data-cmd-active={active ? 'true' : 'false'}
                  data-cmd-id={cmd.id}
                  role="option"
                  aria-selected={active}
                  className={`sg-cmd-item ${active ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => runCmd(cmd)}
                >
                  <span className="sg-cmd-icon" style={{ color: g.accent }}>
                    {idx - urlOffset < recentIds.length && !trimmed ? <CheckCircleOutlined /> : cmd.space ? SPACE_META[cmd.space].icon : <ThunderboltOutlined />}
                  </span>
                  <span className="sg-cmd-text">
                    <span>{cmd.label}</span>
                  </span>
                  {cmd.shortcut && <kbd className="sg-cmd-kbd">{cmd.shortcut}</kbd>}
                  <span className="sg-cmd-group-tag" style={{ color: g.accent }}>{g.label.split(' ')[0]}</span>
                </div>
              </Fragment>
            );
          })}
        </div>

        <div className="sg-cmd-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> {t('选择', 'Navigate')}</span>
          <span><kbd>Tab</kbd> {t('切换', 'Next')}</span>
          <span><kbd>↵</kbd> {t('执行', 'Run')}</span>
          <span><kbd>Esc</kbd> {t('关闭', 'Close')}</span>
          <span className="sg-cmd-footer-count">{t(`${commands.length} 个命令`, `${commands.length} commands`)}</span>
        </div>
      </div>
    </Modal>
  );
}