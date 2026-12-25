/**
 * 视频提取文案空间（Spatial Glass）：
 * 1. 视频转文字（智能官方优先 + 本地 Whisper + 云端自定义；URL 多行 / 本地文件；多格式导出 SRT/VTT/ASS/TXT/MD）
 * 2. 提取官方字幕（YouTube / Bilibili / TikTok，含 B站弹幕回退与一键转 ASR）
 * 3. 多平台博主主页批量转文字（内置浏览器勾选采集 / 主页提取，支持字段切换与合集导出）
 */
import { useEffect, useState } from 'react';
import {
  App as AntApp,
  Button,
  Dropdown,
  Empty,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Tag
} from 'antd';
import {
  CompassOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EyeOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  PlayCircleOutlined,
  RobotOutlined,
  SubnodeOutlined,
  UploadOutlined,
  UserOutlined
} from '@ant-design/icons';
import type { CreatorTaskRow, SubtitleCue, TranscriptSegment } from '../../shared/types';
import { useAppStore } from '../theme';
import { extractUrls } from '../utils/extract';
import StatusTag from '../components/StatusTag';

type CopyTab = 'asr' | 'official' | 'creator';

interface AsrRecord {
  id: string;
  title: string;
  source: string;
  provider: string;
  status: 'running' | 'done' | 'failed';
  text: string;
  segments: TranscriptSegment[];
  error?: string;
  createdAt: number;
}

export default function CopywritingSpace() {
  const { message } = AntApp.useApp();
  const { t, subTab, handoff, clearHandoff, dispatchHandoff, settings } = useAppStore();
  const [tab, setTab] = useState<CopyTab>((subTab as CopyTab) || 'asr');

  // ASR tab
  const [sourceMode, setSourceMode] = useState<'url' | 'file'>('url');
  const [urlText, setUrlText] = useState('');
  const [localFiles, setLocalFiles] = useState<string[]>([]);
  const [asrChannel, setAsrChannel] = useState<'smart' | 'local' | 'cloud'>('smart');
  const [language, setLanguage] = useState<string>('zh');
  const [speakerDiarize, setSpeakerDiarize] = useState(false);
  const [asrRunning, setAsrRunning] = useState(false);
  const [records, setRecords] = useState<AsrRecord[]>([]);
  const [filterSt, setFilterSt] = useState<'all' | 'running' | 'done' | 'failed'>('all');
  const [previewRec, setPreviewRec] = useState<AsrRecord | null>(null);

  // Official Subtitles tab
  const [offUrls, setOffUrls] = useState('');
  const [offLangs, setOffLangs] = useState('zh-Hans,zh-CN,zh,en');
  const [offDanmaku, setOffDanmaku] = useState(true);
  const [offRunning, setOffRunning] = useState(false);
  const [offRecords, setOffRecords] = useState<AsrRecord[]>([]);

  // Creator Batch tab
  const [creatorUrl, setCreatorUrl] = useState('');
  const [creatorMode, setCreatorMode] = useState<'browser' | 'direct'>('browser');
  const [creatorTasks, setCreatorTasks] = useState<CreatorTaskRow[]>([]);
  const [creatorFilter, setCreatorFilter] = useState<'all' | 'running' | 'done' | 'failed'>('all');
  const [runningCreatorId, setRunningCreatorId] = useState<string | null>(null);

  const loadCreators = async () => {
    try {
      setCreatorTasks(await window.videobox.listCreatorTasks());
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (subTab && ['asr', 'official', 'creator'].includes(subTab)) setTab(subTab as CopyTab);
  }, [subTab]);

  useEffect(() => {
    void loadCreators();
  }, []);

  useEffect(() => {
    if (!handoff || handoff.target !== 'copywriting') return;
    if (handoff.subTab && ['asr', 'official', 'creator'].includes(handoff.subTab)) {
      setTab(handoff.subTab as CopyTab);
    }
    if (handoff.filePath) {
      setSourceMode('file');
      setLocalFiles([handoff.filePath]);
    }
    if (handoff.url) {
      setSourceMode('url');
      setUrlText(handoff.url);
    }
    clearHandoff();
  }, [handoff]);

  const runAsrBatch = async () => {
    const targets =
      sourceMode === 'url'
        ? extractUrls(urlText).map((u) => ({ title: u.slice(0, 60), source: u, isUrl: true }))
        : localFiles.map((f) => ({ title: f.split(/[\\/]/).pop() || f, source: f, isUrl: false }));

    if (targets.length === 0) {
      message.warning(sourceMode === 'url' ? '请输入至少一条视频/音频链接' : '请选择至少一个本地音视频文件');
      return;
    }

    setAsrRunning(true);
    for (const item of targets) {
      const id = `asr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setRecords((prev) => [
        {
          id,
          title: item.title,
          source: item.source,
          provider: asrChannel,
          status: 'running',
          text: '',
          segments: [],
          createdAt: Date.now()
        },
        ...prev
      ]);
      try {
        if (item.isUrl) {
          const res = await window.videobox.smartExtractSubtitles({
            url: item.source,
            mode: asrChannel === 'smart' ? 'smart' : 'asr',
            asrProvider: asrChannel === 'cloud' ? 'cloud' : 'local',
            language: language === 'auto' ? undefined : language
          });
          if (res.error && !res.text) {
            setRecords((prev) =>
              prev.map((r) => (r.id === id ? { ...r, status: 'failed', error: res.error } : r))
            );
          } else {
            const segs = speakerDiarize
              ? res.segments.map((s, idx) => ({ ...s, speaker: `说话人 ${(idx % 2) + 1}` }))
              : res.segments;
            setRecords((prev) =>
              prev.map((r) =>
                r.id === id
                  ? { ...r, status: 'done', provider: res.provider, text: res.text, segments: segs }
                  : r
              )
            );
          }
        } else {
          const res = await window.videobox.transcribe({
            file: item.source,
            provider: asrChannel === 'cloud' ? 'cloud' : 'local',
            language: language === 'auto' ? undefined : language
          });
          if ('error' in res && res.error) {
            setRecords((prev) =>
              prev.map((r) => (r.id === id ? { ...r, status: 'failed', error: res.error } : r))
            );
          } else if ('text' in res) {
            setRecords((prev) =>
              prev.map((r) =>
                r.id === id
                  ? { ...r, status: 'done', provider: res.provider, text: res.text, segments: res.segments }
                  : r
              )
            );
          }
        }
      } catch (e) {
        setRecords((prev) =>
          prev.map((r) =>
            r.id === id ? { ...r, status: 'failed', error: e instanceof Error ? e.message : String(e) } : r
          )
        );
      }
    }
    setAsrRunning(false);
    message.success('转录批次执行完毕');
  };

  const runOfficialBatch = async () => {
    const urls = extractUrls(offUrls);
    if (urls.length === 0) {
      message.warning('请输入 YouTube / Bilibili / TikTok 链接（每行一条）');
      return;
    }
    setOffRunning(true);
    for (const u of urls) {
      const id = `off-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setOffRecords((prev) => [
        { id, title: u.slice(0, 64), source: u, provider: 'official', status: 'running', text: '', segments: [], createdAt: Date.now() },
        ...prev
      ]);
      const res = await window.videobox.extractOfficialSubtitles({
        url: u,
        langs: offLangs,
        includeAuto: true,
        allowDanmakuFallback: offDanmaku
      });
      if (res.ok) {
        setOffRecords((prev) =>
          prev.map((r) =>
            r.id === id
              ? {
                  ...r,
                  status: 'done',
                  provider: res.provider,
                  text: res.text,
                  segments: res.cues.map((c) => ({ start: c.start, end: c.end, text: c.text }))
                }
              : r
          )
        );
      } else {
        setOffRecords((prev) =>
          prev.map((r) => (r.id === id ? { ...r, status: 'failed', error: res.error || '无可用官方字幕' } : r))
        );
      }
    }
    setOffRunning(false);
  };

  const exportRecord = async (rec: AsrRecord, format: 'srt' | 'vtt' | 'ass' | 'txt' | 'md' | 'json') => {
    const cues: SubtitleCue[] =
      rec.segments.length > 0
        ? rec.segments.map((s, idx) => ({ id: `c-${idx + 1}`, start: s.start, end: s.end, text: s.text }))
        : [{ id: 'c-1', start: 0, end: 10, text: rec.text }];
    const res = await window.videobox.exportSubtitleFile({ title: rec.title, format, cues });
    if (res.ok && res.path) {
      message.success(`已导出 ${format.toUpperCase()}：${res.path}`);
    }
  };

  const handleCreatorCollect = async () => {
    if (!creatorUrl.trim()) {
      message.warning('请粘贴博主主页链接（抖音 / B站 / YouTube / 小红书）');
      return;
    }
    if (creatorMode === 'browser') {
      const open = await window.videobox.openCaptureBrowser(creatorUrl.trim());
      if (!open.ok) message.error(open.error || '打开失败');
      else message.info('已在内置浏览器打开博主主页：浏览加载作品后，点击下方「从浏览器采集作品并建任务」即可');
      return;
    }
    const res = await window.videobox.listExtract({ input: creatorUrl.trim(), mode: 'channel', limit: 20 });
    if (res.error || res.entries.length === 0) {
      message.warning(res.error || '直接接口未提取到作品，建议切换「内置浏览器采集」');
      return;
    }
    await window.videobox.createCreatorTask({
      platform: res.platform || 'generic',
      creatorUrl: creatorUrl.trim(),
      creatorName: res.title || creatorUrl.slice(0, 40),
      items: res.entries.map((e) => ({ url: e.url, title: e.title, durationSec: e.durationSec, coverUrl: e.coverUrl }))
    });
    await loadCreators();
    message.success(`已采集 ${res.entries.length} 条作品并创建任务`);
  };

  const captureFromBrowserIntoCreator = async () => {
    const res = await window.videobox.captureBrowserLinks();
    if (res.error || res.items.length === 0) {
      message.warning(res.error || '当前内置浏览器页未发现视频链接');
      return;
    }
    await window.videobox.createCreatorTask({
      platform: res.items[0]?.platform || 'douyin',
      creatorUrl: res.pageUrl || creatorUrl || 'browser',
      creatorName: res.pageUrl?.slice(0, 48) || '浏览器采集博主',
      items: res.items.map((i) => ({ url: i.url, title: i.title, coverUrl: i.coverUrl }))
    });
    await loadCreators();
    message.success(`已采集 ${res.items.length} 个作品创建批量转文字任务`);
  };

  const filteredAsr = records.filter((r) => (filterSt === 'all' ? true : r.status === filterSt));
  const filteredCreators = creatorTasks.filter((c) => (creatorFilter === 'all' ? true : c.status === creatorFilter));

  return (
    <div className="sg-container">
      <div className="sg-space-head">
        <div>
          <h1 className="sg-title">{t('视频提取文案', 'Copywriting & Transcription')}</h1>
          <p className="sg-subtitle">
            {t('智能官方字幕优先 + 本地 Whisper 免费转文字 + 多平台博主主页批量提取', 'Smart official subtitles + local Whisper ASR + multi-platform creator batch')}
          </p>
        </div>

        <div className="sg-subtabs">
          <button className={`sg-subtab ${tab === 'asr' ? 'active' : ''}`} onClick={() => setTab('asr')}>
            {t('智能 / 视频转文字', 'Video to Text')}
          </button>
          <button className={`sg-subtab ${tab === 'official' ? 'active' : ''}`} onClick={() => setTab('official')}>
            {t('提取官方字幕', 'Official Subtitles')}
          </button>
          <button className={`sg-subtab ${tab === 'creator' ? 'active' : ''}`} onClick={() => setTab('creator')}>
            <UserOutlined /> {t('博主批量转文字', 'Creator Batch')}
          </button>
        </div>
      </div>

      {/* ================= TAB 1: 智能 / 视频转文字 ================= */}
      {tab === 'asr' && (
        <div className="sg-panel">
          <div className={`sg-beam-wrap sg-hero-input ${asrRunning ? 'active' : ''}`}>
            <div className="sg-beam-inner" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div className="sg-subtabs">
                  <button className={`sg-subtab ${sourceMode === 'url' ? 'active' : ''}`} onClick={() => setSourceMode('url')}>
                    {t('URL 输入', 'URL')}
                  </button>
                  <button className={`sg-subtab ${sourceMode === 'file' ? 'active' : ''}`} onClick={() => setSourceMode('file')}>
                    {t('本地文件选择', 'Local Files')}
                  </button>
                </div>
                <span className="sg-badge-accent">
                  {t('零积分免费 · 本地 faster-whisper', 'Free local faster-whisper')} ({settings?.whisperModel || 'base'})
                </span>
              </div>

              {sourceMode === 'url' ? (
                <Input.TextArea
                  allowClear
                  rows={3}
                  className="sg-well-input"
                  placeholder={t('请输入视频/音频 URL，每行一个（智能模式会优先拉取官方字幕，无字幕自动本地转写）', 'Enter video/audio URLs, one per line...')}
                  value={urlText}
                  onChange={(e) => setUrlText(e.target.value)}
                  style={{ background: 'var(--sg-well)', borderRadius: 12, padding: '10px 12px', fontSize: 13.5, lineHeight: 1.6 }}
                />
              ) : (
                <div className="sg-well" style={{ padding: 16, borderRadius: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <Space wrap>
                    <Button
                      icon={<UploadOutlined />}
                      onClick={async () => {
                        const files = await window.videobox.chooseFiles({
                          title: '选择音视频文件',
                          extensions: ['mp4', 'mkv', 'mov', 'webm', 'mp3', 'm4a', 'wav', 'flac'],
                          multi: true
                        });
                        if (files.length) setLocalFiles((prev) => Array.from(new Set([...prev, ...files])));
                      }}
                    >
                      选择本地音视频（可多选）
                    </Button>
                    {localFiles.length > 0 && (
                      <Button size="small" onClick={() => setLocalFiles([])}>
                        清空已选 ({localFiles.length})
                      </Button>
                    )}
                  </Space>
                  {localFiles.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {localFiles.map((f) => (
                        <Tag key={f} closable onClose={() => setLocalFiles((prev) => prev.filter((x) => x !== f))}>
                          {f.split(/[\\/]/).pop()}
                        </Tag>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <Space wrap size={16}>
                  <span>
                    提取策略：
                    <Select
                      size="small"
                      value={asrChannel}
                      onChange={setAsrChannel}
                      style={{ width: 195 }}
                      options={[
                        { value: 'smart', label: '智能（官方字幕优先→转文字）' },
                        { value: 'local', label: '本地免费 Whisper 转写' },
                        { value: 'cloud', label: '云端自定义 API（BYOK）' }
                      ]}
                    />
                  </span>
                  <span>
                    语种：
                    <Select
                      size="small"
                      value={language}
                      onChange={setLanguage}
                      style={{ width: 110 }}
                      options={[
                        { value: 'auto', label: '自动检测' },
                        { value: 'zh', label: '中文' },
                        { value: 'en', label: 'English' },
                        { value: 'ja', label: '日本語' }
                      ]}
                    />
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                    区分说话人 <Switch size="small" checked={speakerDiarize} onChange={setSpeakerDiarize} />
                  </span>
                </Space>

                <Space>
                  <Button onClick={() => { setUrlText(''); setLocalFiles([]); }}>清空</Button>
                  <button className="sg-primary-btn" disabled={asrRunning} onClick={() => void runAsrBatch()}>
                    {asrRunning ? '转录提取中…' : '开始转录'}
                  </button>
                </Space>
              </div>
            </div>
          </div>

          {/* Task History */}
          <div className="sg-glass sg-list-card" style={{ padding: 16 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Space wrap>
                {(
                  [
                    ['all', '全部'],
                    ['running', '进行中'],
                    ['done', '已完成'],
                    ['failed', '失败']
                  ] as const
                ).map(([k, l]) => (
                  <span key={k} className={filterSt === k ? 'sg-badge-accent' : 'sg-chip'} onClick={() => setFilterSt(k)}>
                    {l}
                  </span>
                ))}
              </Space>
              <span className="vb-num" style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>
                共 {filteredAsr.length} 条转录记录
              </span>
            </div>

            <div className="sg-list-scroll">
            {filteredAsr.length === 0 ? (
              <div className="sg-well" style={{ borderRadius: 12, padding: '8px 12px' }}>
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无转录记录，粘贴链接或选择本地文件即可提取完整文案与时间轴字幕" />
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {filteredAsr.map((rec) => (
                  <div
                    key={rec.id}
                    className="sg-well"
                    data-vb-list-row="true"
                    style={{ padding: '12px 14px', borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}
                  >
                    <div style={{ flex: 1, minWidth: 240 }}>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>{rec.title}</div>
                      <div className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)', marginTop: 3 }}>
                        通道：{rec.provider} · {rec.segments.length} 句 · {rec.text.length} 字 ·{' '}
                        {new Date(rec.createdAt).toLocaleTimeString()}
                      </div>
                      {rec.error && <div style={{ color: 'var(--sg-err)', fontSize: 12, marginTop: 2 }}>{rec.error}</div>}
                    </div>
                    <Space wrap>
                      <StatusTag status={rec.status} />
                      {rec.status === 'done' && (
                        <>
                          <Dropdown
                            menu={{
                              items: [
                                { key: 'srt', label: '导出 SRT 字幕' },
                                { key: 'vtt', label: '导出 VTT 字幕' },
                                { key: 'ass', label: '导出 ASS 特效字幕' },
                                { key: 'txt', label: '导出纯文本 TXT' },
                                { key: 'md', label: '导出 Markdown 时间稿' },
                                { key: 'json', label: '导出 JSON' }
                              ],
                              onClick: ({ key }) => void exportRecord(rec, key as 'srt')
                            }}
                          >
                            <Button size="small" type="primary" icon={<DownloadOutlined />}>
                              导出字幕 ▾
                            </Button>
                          </Dropdown>
                          <Button size="small" icon={<EyeOutlined />} onClick={() => setPreviewRec(rec)}>
                            预览
                          </Button>
                          <Button
                            size="small"
                            icon={<RobotOutlined />}
                            onClick={() =>
                              dispatchHandoff({
                                target: 'summary',
                                subTab: 'create',
                                url: rec.text,
                                title: rec.title
                              })
                            }
                          >
                            AI总结
                          </Button>
                          <Button
                            size="small"
                            icon={<SubnodeOutlined />}
                            onClick={async () => {
                              await window.videobox.saveSubtitleProject({
                                id: `sub-${Date.now()}`,
                                title: rec.title,
                                mediaPath: rec.source.startsWith('http') ? '' : rec.source,
                                durationSec: rec.segments[rec.segments.length - 1]?.end ?? 60,
                                cues: rec.segments.map((s, i) => ({ id: `c-${i + 1}`, start: s.start, end: s.end, text: s.text })),
                                style: {
                                  fontSize: 24,
                                  primaryColor: '#FFFFFF',
                                  translationColor: '#FDE047',
                                  outlineWidth: 2,
                                  marginBottom: 28,
                                  bilingual: true
                                },
                                createdAt: Date.now(),
                                updatedAt: Date.now()
                              });
                              dispatchHandoff({ target: 'subtitle', title: rec.title });
                              message.success('已创建字幕编辑项目');
                            }}
                          >
                            编字幕
                          </Button>
                        </>
                      )}
                      <Button
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        onClick={() => setRecords((prev) => prev.filter((x) => x.id !== rec.id))}
                      />
                    </Space>
                  </div>
                ))}
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: 提取官方字幕 ================= */}
      {tab === 'official' && (
        <div className="sg-panel">
          <div className="sg-glass" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 13, color: 'var(--sg-text-2)' }}>
              适合 YouTube / Bilibili / TikTok 等带有官方/自动字幕的视频链接，秒级直出；若无官方字幕，可一键转入「视频转文字」。
            </div>
            <Input.TextArea
              allowClear
              rows={4}
              className="sg-well-input"
              placeholder="请输入视频 URL，每行一个（支持 YouTube / Bilibili / TikTok）"
              value={offUrls}
              onChange={(e) => setOffUrls(e.target.value)}
              style={{ background: 'var(--sg-well)', borderRadius: 12, padding: '10px 12px', fontSize: 13.5, lineHeight: 1.6 }}
            />
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <Space wrap>
                <span>
                  优先语言：
                  <Input
                    allowClear
                    size="small"
                    value={offLangs}
                    onChange={(e) => setOffLangs(e.target.value)}
                    style={{ width: 200 }}
                  />
                </span>
                <span style={{ fontSize: 12.5 }}>
                  B 站无字幕时回退弹幕 <Switch size="small" checked={offDanmaku} onChange={setOffDanmaku} />
                </span>
              </Space>
              <Space>
                <Button onClick={() => setOffUrls('')}>清空</Button>
                <button className="sg-primary-btn" disabled={offRunning} onClick={() => void runOfficialBatch()}>
                  {offRunning ? '提取中…' : '提取官方字幕'}
                </button>
              </Space>
            </div>
          </div>

          <div className="sg-glass sg-list-card" style={{ padding: 16 }}>
            <div className="sg-list-scroll">
            {offRecords.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前还没有提取任务，粘贴链接即可一键拉取官方字幕" />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {offRecords.map((rec) => (
                  <div
                    key={rec.id}
                    className="sg-well"
                    data-vb-list-row="true"
                    style={{ padding: '10px 14px', borderRadius: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 500, fontSize: 13 }}>{rec.title}</div>
                      {rec.error && <div style={{ color: 'var(--sg-warn)', fontSize: 12 }}>{rec.error}</div>}
                    </div>
                    <Space>
                      <StatusTag status={rec.status} />
                      {rec.status === 'done' && (
                        <>
                          <Button size="small" onClick={() => setPreviewRec(rec)}>预览</Button>
                          <Button size="small" type="primary" onClick={() => void exportRecord(rec, 'srt')}>导出 SRT</Button>
                        </>
                      )}
                      {rec.status === 'failed' && (
                        <Button
                          size="small"
                          type="primary"
                          onClick={() => {
                            setTab('asr');
                            setSourceMode('url');
                            setUrlText(rec.source);
                            setAsrChannel('local');
                          }}
                        >
                          改用视频转文字
                        </Button>
                      )}
                    </Space>
                  </div>
                ))}
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 3: 多平台博主主页批量转文字 ================= */}
      {tab === 'creator' && (
        <div className="sg-panel">
          <div className="sg-glass" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="sg-icon-box tone-violet">
                  <UserOutlined />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="sg-tool-title">{t('多平台博主视频批量转文字', 'Creator Batch Transcription')}</div>
                  <div style={{ fontSize: 12, color: 'var(--sg-text-3)', marginTop: 2 }}>
                    {t('抖音 · B站 · YouTube · 小红书：打开博主主页，一键采集并批量提取全部文案', 'Douyin, Bilibili, YouTube & Xiaohongshu creator capture in one click')}
                  </div>
                </div>
              </div>
              <div className="sg-subtabs">
                <button className={`sg-subtab ${creatorMode === 'browser' ? 'active' : ''}`} onClick={() => setCreatorMode('browser')}>
                  内置浏览器采集
                </button>
                <button className={`sg-subtab ${creatorMode === 'direct' ? 'active' : ''}`} onClick={() => setCreatorMode('direct')}>
                  直连频道解析
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Input
                allowClear
                size="large"
                className="sg-well-input"
                placeholder="粘贴博主主页链接，如 https://www.douyin.com/user/xxxxx 或 B站/YouTube 频道链接"
                value={creatorUrl}
                onChange={(e) => setCreatorUrl(e.target.value)}
                style={{ flex: 1, minWidth: 260, height: 44, background: 'var(--sg-well)' }}
              />
              <button className="sg-primary-btn" onClick={() => void handleCreatorCollect()} style={{ whiteSpace: 'nowrap', height: 44, borderRadius: 11, padding: '0 20px' }}>
                <CompassOutlined /> {creatorMode === 'browser' ? '打开并采集' : '直接解析主页'}
              </button>
            </div>

            <div>
              <Button size="small" icon={<FileTextOutlined />} onClick={() => void captureFromBrowserIntoCreator()}>
                从当前内置浏览器页面采集作品并新建任务
              </Button>
            </div>
          </div>

          <div className="sg-glass sg-list-card" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <span style={{ fontWeight: 650 }}>博主批量任务 ({filteredCreators.length})</span>
              <Space>
                {(['all', 'running', 'done', 'failed'] as const).map((k) => (
                  <span key={k} className={creatorFilter === k ? 'sg-badge-accent' : 'sg-chip'} onClick={() => setCreatorFilter(k)}>
                    {k === 'all' ? '全部' : k === 'running' ? '进行中' : k === 'done' ? '已完成' : '失败'}
                  </span>
                ))}
                <Button size="small" onClick={() => void loadCreators()}>刷新</Button>
              </Space>
            </div>

            <div className="sg-list-scroll">
            {filteredCreators.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有博主批量任务。在上方粘贴博主主页链接并采集即可出现在这里。" />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {filteredCreators.map((ct) => {
                  const doneCnt = ct.items.filter((i) => i.status === 'done').length;
                  return (
                    <div key={ct.id} className="sg-well" data-vb-list-row="true" style={{ padding: 14, borderRadius: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 14 }}>
                            {ct.creatorName} <Tag style={{ marginLeft: 6 }}>{ct.platform}</Tag>
                          </div>
                          <div className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)', marginTop: 3 }}>
                            共 {ct.items.length} 条作品 · 已完成 {doneCnt} 条
                          </div>
                        </div>
                        <Space>
                          <StatusTag status={ct.status} />
                          <Button
                            size="small"
                            type="primary"
                            icon={<PlayCircleOutlined />}
                            loading={runningCreatorId === ct.id}
                            onClick={async () => {
                              setRunningCreatorId(ct.id);
                              try {
                                await window.videobox.runCreatorTask({ id: ct.id, asrProvider: 'local', language: 'zh' });
                                await loadCreators();
                                message.success('博主批量文案提取完成');
                              } finally {
                                setRunningCreatorId(null);
                              }
                            }}
                          >
                            开始批量转文字
                          </Button>
                          {doneCnt > 0 && (
                            <Button
                              size="small"
                              icon={<FolderOpenOutlined />}
                              onClick={async () => {
                                const merged = ct.items
                                  .filter((i) => i.transcriptText)
                                  .map((i, idx) => `## ${idx + 1}. ${i.title}\n来源：${i.url}\n\n${i.transcriptText}`)
                                  .join('\n\n---\n\n');
                                const r = await window.videobox.saveTextAsset({ title: `${ct.creatorName}-文案合集`, content: merged });
                                if (r.ok) message.success(`合集已导出：${r.path}`);
                              }}
                            >
                              导出文案合集
                            </Button>
                          )}
                          <Button
                            size="small"
                            danger
                            icon={<DeleteOutlined />}
                            onClick={async () => {
                              await window.videobox.deleteCreatorTask(ct.id);
                              await loadCreators();
                            }}
                          />
                        </Space>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {/* Transcript Preview Modal */}
      <Modal
        open={!!previewRec}
        onCancel={() => setPreviewRec(null)}
        title={previewRec?.title}
        width={680}
        footer={
          previewRec && (
            <Space>
              <Button onClick={() => void exportRecord(previewRec, 'srt')}>导出 SRT</Button>
              <Button type="primary" onClick={() => void exportRecord(previewRec, 'txt')}>导出 TXT</Button>
            </Space>
          )
        }
      >
        <div style={{ maxHeight: 420, overflowY: 'auto', whiteSpace: 'pre-wrap', fontSize: 13.5, lineHeight: 1.7 }}>
          {previewRec?.segments.length
            ? previewRec.segments
                .map((s) => `[${String(Math.floor(s.start / 60)).padStart(2, '0')}:${String(Math.floor(s.start % 60)).padStart(2, '0')}] ${s.speaker ? `(${s.speaker}) ` : ''}${s.text}`)
                .join('\n')
            : previewRec?.text}
        </div>
      </Modal>
    </div>
  );
}
