/**
 * 首页指挥台（Native Desktop Studio）：
 * 简洁克制的万能输入栏 + 6 大单色图标能力卡片 + 最近资产流转区
 */
import { useState, type DragEvent } from 'react';
import { App as AntApp, Input } from 'antd';
import {
  CompassOutlined,
  DownloadOutlined,
  FileImageOutlined,
  FileTextOutlined,
  LinkOutlined,
  RobotOutlined,
  ScissorOutlined,
  SubnodeOutlined
} from '@ant-design/icons';
import { useAppStore } from '../theme';
import { extractUrls, firstUrl } from '../utils/extract';
import { fmtBytes } from '../components/format';

const QUICK_SITES = [
  { name: '抖音', url: 'https://www.douyin.com/' },
  { name: 'Bilibili', url: 'https://www.bilibili.com/' },
  { name: 'YouTube', url: 'https://www.youtube.com/' },
  { name: '小红书', url: 'https://www.xiaohongshu.com/' },
  { name: 'TikTok', url: 'https://www.tiktok.com/' },
  { name: 'X', url: 'https://x.com/' },
  { name: 'Instagram', url: 'https://www.instagram.com/' }
];

export default function HomeSpace() {
  const { message } = AntApp.useApp();
  const { t, navigate, dispatchHandoff, downloads, mediaJobs, settings } = useAppStore();
  const [text, setText] = useState('');
  const [dragging, setDragging] = useState(false);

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

  return (
    <div className="sg-container" style={{ maxWidth: 1080, paddingTop: 22 }}>
      {/* Clean Editorial Header */}
      <div style={{ textAlign: 'center', marginBottom: 24 }}>
        <h1
          style={{
            margin: 0,
            fontSize: 28,
            fontWeight: 650,
            letterSpacing: '-0.025em',
            color: 'var(--sg-text)'
          }}
        >
          {t('下载、转录与剪辑，一处完成', 'Capture, transcribe & produce')}
        </h1>
        <p style={{ margin: '8px 0 0', fontSize: 13.5, color: 'var(--sg-text-2)' }}>
          {t(
            '支持抖音免 Cookie 无水印直解、B站、YouTube、小红书等平台及本地文件处理',
            'Zero-cookie Douyin parsing, Bilibili, YouTube, Xiaohongshu & local studio tools'
          )}
        </p>
      </div>

      {/* Sculptural Universal Input Capsule */}
      <div
        className="sg-beam-wrap"
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        style={{
          marginBottom: 22,
          outline: dragging ? '2px dashed var(--sg-accent)' : 'none',
          outlineOffset: 4
        }}
      >
        <div className="sg-beam-inner" style={{ padding: 14 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <Input
              size="large"
              data-testid="home-universal-input"
              prefix={<LinkOutlined style={{ color: 'var(--sg-text-3)', fontSize: 15 }} />}
              placeholder={t(
                '粘贴分享文案、视频链接、磁力链接，或拖入本地音视频/图片…',
                'Paste share text, video URLs, magnet links, or drop local files...'
              )}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPressEnter={handleSmartSubmit}
              style={{ flex: 1, height: 42 }}
            />
            <button
              className="sg-primary-btn"
              data-testid="home-parse-btn"
              onClick={handleSmartSubmit}
              style={{ height: 42, padding: '0 22px', whiteSpace: 'nowrap' }}
            >
              {t('解析', 'Parse')}
            </button>
          </div>

          <div
            style={{
              marginTop: 10,
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              {QUICK_SITES.map((s) => (
                <span
                  key={s.name}
                  className="sg-chip"
                  onClick={() => void openBrowserAt(s.url)}
                  title={t('在内置嗅探浏览器中打开', 'Open in built-in capture browser')}
                >
                  {s.name}
                </span>
              ))}
              <span
                className="sg-chip"
                style={{ color: 'var(--sg-text)' }}
                onClick={() => navigate('downloader', 'browser')}
              >
                <CompassOutlined />
                <span>{t('嗅探浏览器', 'Browser')}</span>
              </span>
            </div>

            <div style={{ display: 'flex', gap: 6 }}>
              <span className="sg-chip" onClick={() => void pickLocalAndRoute('avtools')}>
                {t('导入音视频', 'Import AV')}
              </span>
              <span className="sg-chip" onClick={() => void pickLocalAndRoute('imagetools')}>
                {t('导入图片', 'Import Image')}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Balanced 3x2 Clean Bento Tool Grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 12,
          marginBottom: 22
        }}
      >
        <div
          className="sg-glass sg-card-hover"
          onClick={() => navigate('downloader', 'parse')}
          style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="sg-icon-box"><DownloadOutlined /></span>
            <span className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
              {activeDownloads} 进行 · {doneDownloads.length} 完成
            </span>
          </div>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--sg-text)' }}>
              {t('社媒下载器', 'Social Downloader')}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)', marginTop: 4, lineHeight: 1.5 }}>
              {t('单视频、批量、主页、列表与内置嗅探浏览器，抖音支持免 Cookie 无水印直解。', 'Single, batch, channel, playlist & built-in browser with zero-cookie Douyin.')}
            </div>
          </div>
        </div>

        <div
          className="sg-glass sg-card-hover"
          onClick={() => navigate('copywriting', 'asr')}
          style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="sg-icon-box"><FileTextOutlined /></span>
            <span className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
              whisper · {settings?.whisperModel || 'base'}
            </span>
          </div>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--sg-text)' }}>
              {t('视频提取文案', 'Copywriting & ASR')}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)', marginTop: 4, lineHeight: 1.5 }}>
              {t('优先提取官方字幕，无字幕自动回退本地 Whisper 或云端 ASR，支持博主批量提取。', 'Official subtitles first, auto-fallback to Whisper or cloud ASR.')}
            </div>
          </div>
        </div>

        <div
          className="sg-glass sg-card-hover"
          onClick={() => navigate('summary', 'create')}
          style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="sg-icon-box"><RobotOutlined /></span>
            <span className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
              7 套模板
            </span>
          </div>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--sg-text)' }}>
              {t('AI 总结问答', 'AI Summary & Q&A')}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)', marginTop: 4, lineHeight: 1.5 }}>
              {t('视频播放器与时间戳逐字稿联动，支持一键截帧插入笔记与多轮溯源对话。', 'Synced video reader with clickable timestamps, frames & multi-turn Q&A.')}
            </div>
          </div>
        </div>

        <div
          className="sg-glass sg-card-hover"
          onClick={() => navigate('subtitle')}
          style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="sg-icon-box"><SubnodeOutlined /></span>
            <span className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
              SRT / ASS
            </span>
          </div>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--sg-text)' }}>
              {t('字幕编辑器', 'Subtitle Editor')}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)', marginTop: 4, lineHeight: 1.5 }}>
              {t('音频波形打轴、双语实时样式预览、AI 批量翻译与 FFmpeg 硬/软字幕压制。', 'Waveform timeline, bilingual styling, AI translation & burn-in export.')}
            </div>
          </div>
        </div>

        <div
          className="sg-glass sg-card-hover"
          onClick={() => navigate('avtools', 'workbench')}
          style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="sg-icon-box"><ScissorOutlined /></span>
            <span className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
              {mediaJobs.length} 作业
            </span>
          </div>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--sg-text)' }}>
              {t('音视频工具箱', 'AV Workbench')}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)', marginTop: 4, lineHeight: 1.5 }}>
              {t('三栏批处理、多步 Pipeline 串联、音视频/图音合并及双引擎去文字擦除。', '3-column batch IDE, pipelines, muxers & dual-engine watermark removal.')}
            </div>
          </div>
        </div>

        <div
          className="sg-glass sg-card-hover"
          onClick={() => navigate('imagetools', 'translate')}
          style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="sg-icon-box"><FileImageOutlined /></span>
            <span className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
              5 项工具
            </span>
          </div>
          <div>
            <div style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--sg-text)' }}>
              {t('图片工具', 'Image Studio')}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)', marginTop: 4, lineHeight: 1.5 }}>
              {t('图片翻译、画笔涂抹擦除、超清修复、转动漫及离线高速批量压图转换。', 'Translate, brush erase, upscale, anime stylize & offline batch processing.')}
            </div>
          </div>
        </div>
      </div>

      {/* Recent Assets List */}
      <div className="sg-glass" style={{ padding: 16 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 10
          }}
        >
          <span style={{ fontWeight: 600, fontSize: 13.5 }}>
            {t('最近资产', 'Recent Assets')}
          </span>
          <span
            style={{ fontSize: 12, color: 'var(--sg-accent)', cursor: 'pointer' }}
            onClick={() => navigate('downloader', 'list')}
          >
            {t(`查看全部 (${downloads.length})`, `View all (${downloads.length})`)}
          </span>
        </div>

        {recentAssets.length === 0 ? (
          <div style={{ padding: '22px 0', textAlign: 'center', color: 'var(--sg-text-3)', fontSize: 13 }}>
            {t('暂无下载记录，粘贴链接开始第一个任务。', 'No downloaded assets yet.')}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {recentAssets.map((item) => (
              <div
                key={item.id}
                className="sg-glass-subtle"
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
                      width: 52,
                      height: 32,
                      borderRadius: 6,
                      overflow: 'hidden',
                      flex: 'none',
                      background: 'var(--sg-well)',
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
                        fontWeight: 500,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      }}
                    >
                      {item.title}
                    </div>
                    <div className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)', marginTop: 1 }}>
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
  );
}
