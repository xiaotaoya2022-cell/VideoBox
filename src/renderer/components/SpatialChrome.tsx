/**
 * Native Desktop Studio 全局外壳组件：
 * - 极简顶部栏 + 主题自适应状态胶囊（不再出现白底黑坨）
 * - 底部克制单色悬浮 Dock（图标 + 标签，支持自定义显隐与排序）
 * - 全局 Ctrl+K 命令面板（搜索全模块或直接粘贴链接立刻解析）
 */
import { useEffect, useMemo, useState } from 'react';
import { App as AntApp, Input, Modal, Progress, Tooltip } from 'antd';
import {
  BgColorsOutlined,
  CompassOutlined,
  DownloadOutlined,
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
  SubnodeOutlined
} from '@ant-design/icons';
import { useAppStore, type SpaceId } from '../theme';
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
    dispatchHandoff
  } = useAppStore();
  const [expanded, setExpanded] = useState(false);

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
  const ytdlpOk = diag?.items.find((i) => i.key === 'venv')?.ok;
  const healthy = ffmpegOk !== false && ytdlpOk !== false;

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
      {/* Clean Minimal Brand */}
      <div className="sg-brand" onClick={() => navigate('home')}>
        <img src={logoUrl} alt="VideoBox" className="sg-brand-logo" />
        <span style={{ fontWeight: 600, fontSize: 15, letterSpacing: '-0.02em', color: 'var(--sg-text)' }}>
          VideoBox
        </span>
      </div>

      {/* Theme-Matched Center Status Capsule */}
      <div className="sg-island-anchor">
        <div
          data-testid="dynamic-island"
          className={`sg-island ${expanded ? 'expanded' : ''}`}
          onClick={() => {
            if (!expanded) setExpanded(true);
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <span className={`sg-dot ${totalActive > 0 ? 'live' : healthy ? 'ok' : 'err'}`} />
              <span
                style={{
                  fontWeight: 500,
                  color: 'var(--sg-text)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: expanded ? 240 : 165
                }}
              >
                {leadDl
                  ? leadDl.title
                  : activeMedia[0]
                    ? `${activeMedia[0].label} · ${Math.round(activeMedia[0].progress)}%`
                    : t('引擎就绪', 'Engines Ready')}
              </span>
            </div>
            <div className="vb-mono" style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 'none' }}>
              {totalActive > 0 ? (
                <span style={{ color: 'var(--sg-accent)', fontWeight: 600 }}>
                  {totalSpeed > 0 ? fmtSpeed(totalSpeed) : `${totalActive} 运行中`}
                </span>
              ) : (
                <span style={{ color: 'var(--sg-text-3)' }}>
                  {downloads.length} {t('项资产', 'items')}
                </span>
              )}
              <span
                style={{ color: 'var(--sg-text-3)', cursor: 'pointer', fontSize: 10 }}
                onClick={(e) => {
                  e.stopPropagation();
                  setExpanded((v) => !v);
                }}
              >
                {expanded ? '▲' : '▼'}
              </span>
            </div>
          </div>

          {expanded && (
            <div
              style={{
                marginTop: 12,
                paddingTop: 12,
                borderTop: '1px solid var(--sg-border-soft)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                fontSize: 12
              }}
            >
              {activeDownloads.length === 0 && activeMedia.length === 0 ? (
                <div style={{ color: 'var(--sg-text-2)', padding: '4px 0' }}>
                  {t('当前无进行中的后台任务。', 'No active background jobs.')}
                </div>
              ) : (
                <>
                  {activeDownloads.slice(0, 3).map((d) => (
                    <div key={d.id} className="sg-well" style={{ padding: '8px 10px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ color: 'var(--sg-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {d.title}
                        </span>
                        <span className="vb-mono" style={{ color: 'var(--sg-accent)', flex: 'none' }}>
                          {d.progress.toFixed(0)}%
                        </span>
                      </div>
                      <Progress
                        percent={Math.round(d.progress)}
                        showInfo={false}
                        size="small"
                        strokeColor="var(--sg-accent)"
                        style={{ margin: '4px 0' }}
                      />
                      <div
                        className="vb-mono"
                        style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--sg-text-3)' }}
                      >
                        <span>
                          {fmtBytes(d.downloadedBytes)} / {fmtBytes(d.totalBytes)} · {fmtSpeed(d.speed)}
                        </span>
                        <span style={{ display: 'flex', gap: 8 }}>
                          {d.status === 'downloading' ? (
                            <PauseCircleOutlined
                              style={{ cursor: 'pointer', color: 'var(--sg-warn)' }}
                              onClick={() => void window.videobox.pause(d.id)}
                            />
                          ) : (
                            <PlayCircleOutlined
                              style={{ cursor: 'pointer', color: 'var(--sg-ok)' }}
                              onClick={() => void window.videobox.resume(d.id)}
                            />
                          )}
                        </span>
                      </div>
                    </div>
                  ))}
                  {activeMedia.slice(0, 2).map((m) => (
                    <div
                      key={m.id}
                      className="sg-well"
                      style={{
                        padding: '8px 10px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                      }}
                    >
                      <span style={{ color: 'var(--sg-text)' }}>
                        {m.label} · {m.inputs[0]?.split(/[\\/]/).pop()}
                      </span>
                      <span className="vb-mono" style={{ color: 'var(--sg-accent)' }}>
                        {Math.round(m.progress)}%
                      </span>
                    </div>
                  ))}
                </>
              )}

              {recentDone.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <div style={{ color: 'var(--sg-text-3)', fontSize: 11 }}>
                    {t('最近完成', 'Recently Completed')}
                  </div>
                  {recentDone.map((d) => (
                    <div
                      key={d.id}
                      className="sg-well"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '6px 10px'
                      }}
                    >
                      <span style={{ color: 'var(--sg-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {d.title}
                      </span>
                      <div style={{ display: 'flex', gap: 8, flex: 'none' }}>
                        <span
                          style={{ color: 'var(--sg-accent)', cursor: 'pointer' }}
                          onClick={() => {
                            setExpanded(false);
                            dispatchHandoff({ target: 'summary', subTab: 'create', filePath: d.savePath, title: d.title });
                          }}
                        >
                          总结
                        </span>
                        <span
                          style={{ color: 'var(--sg-text-2)', cursor: 'pointer' }}
                          onClick={() => {
                            setExpanded(false);
                            dispatchHandoff({ target: 'subtitle', filePath: d.savePath, title: d.title });
                          }}
                        >
                          字幕
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingTop: 8,
                  borderTop: '1px solid var(--sg-border-soft)',
                  color: 'var(--sg-text-2)'
                }}
              >
                <span
                  style={{ cursor: 'pointer', color: 'var(--sg-accent)', fontWeight: 500 }}
                  onClick={() => {
                    setExpanded(false);
                    navigate('downloader', 'list');
                  }}
                >
                  {t('下载资产库 →', 'Download Library →')}
                </span>
                <span
                  style={{ cursor: 'pointer' }}
                  onClick={() => {
                    setExpanded(false);
                    navigate('settings', 'network');
                  }}
                >
                  {t('网络与诊断', 'Network')}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right Utility Controls */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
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
      </div>
    </header>
  );
}

export function SpatialDock() {
  const { space, navigate, t, downloads, mediaJobs, dockConfig } = useAppStore();
  const activeCount =
    downloads.filter((d) => d.status === 'downloading' || d.status === 'pending').length +
    mediaJobs.filter((j) => j.status === 'running').length;

  const visibleItems = dockConfig.filter((item) => item.id === 'settings' || item.visible);

  return (
    <>
      <div className="sg-bottom-fade" />
      <nav className="sg-dock-wrap" aria-label="Primary Workspace Dock">
        <div className="sg-dock">
          {visibleItems.map((cfg) => {
            const id = cfg.id as SpaceId;
            const meta = SPACE_META[id];
            if (!meta) return null;
            const active = space === id;
            return (
              <button
                key={id}
                data-testid={`dock-${id}`}
                className={`sg-dock-item ${active ? 'active' : ''}`}
                onClick={() => navigate(id)}
              >
                <span style={{ fontSize: 13.5, display: 'inline-flex', alignItems: 'center' }}>{meta.icon}</span>
                <span>{t(meta.zh, meta.en)}</span>
                {id === 'downloader' && activeCount > 0 && (
                  <span className="sg-dock-badge">{activeCount}</span>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}

export function SpatialCommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, navigate, dispatchHandoff } = useAppStore();
  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (open) onClose();
        else document.querySelector<HTMLButtonElement>('[data-testid="btn-cmd-palette"]')?.click();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const commands = useMemo(
    () => [
      { label: t('社媒下载器 · 单视频 / 批量 / 主页解析', 'Downloader · Parse & Batch'), space: 'downloader' as SpaceId, sub: 'parse' },
      { label: t('社媒下载器 · 下载资产列表', 'Downloader · Asset List'), space: 'downloader' as SpaceId, sub: 'list' },
      { label: t('社媒下载器 · 内置嗅探浏览器与流捕获', 'Downloader · Built-in Browser'), space: 'downloader' as SpaceId, sub: 'browser' },
      { label: t('视频提取文案 · 智能字幕 / Whisper 转文字', 'Copywriting · Smart Extract & ASR'), space: 'copywriting' as SpaceId, sub: 'asr' },
      { label: t('视频提取文案 · 博主主页批量转文字', 'Copywriting · Creator Batch ASR'), space: 'copywriting' as SpaceId, sub: 'creator' },
      { label: t('视频总结问答 · 创建 AI 深度总结', 'AI Summary · Create Note'), space: 'summary' as SpaceId, sub: 'create' },
      { label: t('视频总结问答 · 我的总结列表与阅读器', 'AI Summary · Library'), space: 'summary' as SpaceId, sub: 'list' },
      { label: t('字幕编辑器 · 音频波形打轴与双语压制', 'Subtitle Editor · Waveform NLE'), space: 'subtitle' as SpaceId, sub: '' },
      { label: t('音视频工具 · 批处理工作台 & Pipeline 串联', 'AV Tools · Batch Workbench'), space: 'avtools' as SpaceId, sub: 'workbench' },
      { label: t('音视频工具 · 音视频合并 / 音频图片合并', 'AV Tools · Mux & Audio+Image'), space: 'avtools' as SpaceId, sub: 'mux' },
      { label: t('音视频工具 · AI 视频去文字 / 视频擦除', 'AV Tools · AI Detext / Erase'), space: 'avtools' as SpaceId, sub: 'detext' },
      { label: t('图片工具 · 图片翻译 / 擦除 / 超清 / 转动漫 / 本地批处理', 'Image Tools · Translate / Erase / Upscale'), space: 'imagetools' as SpaceId, sub: 'translate' },
      { label: t('设置 · 网络代理与出口测速仪', 'Settings · Proxy & Speed Test'), space: 'settings' as SpaceId, sub: 'network' },
      { label: t('设置 · 服务商 API Key 与总结提示词', 'Settings · Providers & Prompts'), space: 'settings' as SpaceId, sub: 'providers' }
    ],
    [t]
  );

  const detected = firstUrl(query);
  const filtered = commands.filter((c) => c.label.toLowerCase().includes(query.trim().toLowerCase()));

  const runDirectUrl = () => {
    if (!detected) return;
    dispatchHandoff({ target: 'downloader', subTab: 'parse', url: detected });
    setQuery('');
    onClose();
  };

  return (
    <Modal open={open} onCancel={onClose} footer={null} closable={false} width={540} centered>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Input
          autoFocus
          size="large"
          prefix={<SearchOutlined style={{ color: 'var(--sg-text-3)' }} />}
          placeholder={t('搜索功能模块，或粘贴视频链接回车解析…', 'Search tools or paste a video URL...')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onPressEnter={() => {
            if (detected) runDirectUrl();
            else if (filtered[0]) {
              navigate(filtered[0].space, filtered[0].sub);
              setQuery('');
              onClose();
            }
          }}
        />
        {detected && (
          <div
            onClick={runDirectUrl}
            style={{
              padding: '9px 12px',
              borderRadius: 8,
              background: 'var(--sg-accent-soft)',
              border: '1px solid var(--sg-accent-border)',
              cursor: 'pointer',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: 13
            }}
          >
            <span>
              <strong>{t('立即解析：', 'Parse URL: ')}</strong>
              <span className="vb-mono">{detected.slice(0, 48)}</span>
            </span>
            <span className="vb-mono" style={{ color: 'var(--sg-accent)' }}>
              ↵
            </span>
          </div>
        )}
        <div style={{ maxHeight: 320, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
          {filtered.map((cmd, idx) => (
            <div
              key={idx}
              onClick={() => {
                navigate(cmd.space, cmd.sub);
                setQuery('');
                onClose();
              }}
              style={{
                padding: '8px 12px',
                borderRadius: 8,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                background: idx === 0 ? 'var(--sg-glass-subtle)' : 'transparent',
                fontSize: 13
              }}
            >
              <span>{cmd.label}</span>
              <span className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)' }}>
                {cmd.space}
              </span>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
