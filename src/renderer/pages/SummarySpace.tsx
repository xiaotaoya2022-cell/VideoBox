/**
 * AI 视频总结问答空间（Spatial Glass）：
 * 1. 创建：多链接 / 本地音视频 / 纯文本 + 转录配置 + 同步下载视频画质开关 + 选提示词 + 「仅获取字幕 / 立即总结」+ 近期总结
 * 2. 我的列表：标题搜索、排序、网格/列表视图切换
 * 3. 沉浸式详情阅读器（超越原软件核心亮点）：
 *    左：真实 <video> 播放器 + 一键截帧保存 + 点击时间戳跳转逐字稿
 *    右：一键切换 7 大提示词模板重新生成 + Markdown 结构化总结 + 溯源多轮问答（回答内 [MM:SS] 点击跳播）+ 导出 Markdown
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  App as AntApp,
  Button,
  Empty,
  Input,
  Select,
  Space,
  Switch,
  Tag
} from 'antd';
import {
  AppstoreOutlined,
  ArrowLeftOutlined,
  CameraOutlined,
  DeleteOutlined,
  DownloadOutlined,
  FileTextOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  SearchOutlined,
  SendOutlined,
  UnorderedListOutlined,
  UploadOutlined
} from '@ant-design/icons';
import type { PromptTemplateRow, SummaryRecordRow } from '../../shared/types';
import { useAppStore, vbMediaUrl } from '../theme';
import { extractUrls } from '../utils/extract';
import StatusTag from '../components/StatusTag';

type SumTab = 'create' | 'list' | 'detail';

export default function SummarySpace() {
  const { message } = AntApp.useApp();
  const { t, subTab, handoff, clearHandoff } = useAppStore();

  const [tab, setTab] = useState<SumTab>((subTab as SumTab) || 'create');
  const [summaries, setSummaries] = useState<SummaryRecordRow[]>([]);
  const [prompts, setPrompts] = useState<PromptTemplateRow[]>([]);
  const [activeRec, setActiveRec] = useState<SummaryRecordRow | null>(null);

  // Create form
  const [sourceType, setSourceType] = useState<'url' | 'file' | 'text'>('url');
  const [urlOrText, setUrlOrText] = useState('');
  const [selectedFile, setSelectedFile] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [asrProvider, setAsrProvider] = useState<'local' | 'cloud' | 'auto'>('local');
  const [promptId, setPromptId] = useState<string>('sys-general');
  const [downloadVideo, setDownloadVideo] = useState(true);
  const [downloadQuality, setDownloadQuality] = useState<'lowest' | 'medium' | 'best'>('lowest');
  const [submitting, setSubmitting] = useState(false);

  // List filter
  const [searchQ, setSearchQ] = useState('');
  const [sortBy, setSortBy] = useState<'updated' | 'created'>('updated');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Detail reader
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [regenLoading, setRegenLoading] = useState(false);
  const [capturedFrames, setCapturedFrames] = useState<Array<{ sec: number; path: string }>>([]);
  const [streaming, setStreaming] = useState<{
    streamId: string;
    target: 'create' | 'regenerate' | 'ask';
    text: string;
  } | null>(null);

  const makeStreamId = (): string =>
    `vb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  useEffect(() => {
    const off = window.videobox.onAiStreamEvent((ev) => {
      if (!ev || !ev.streamId) return;
      setStreaming((prev) => {
        if (!prev || prev.streamId !== ev.streamId) return prev;
        if (ev.type === 'start') return { ...prev, text: '' };
        if (ev.type === 'delta' && ev.text) return { ...prev, text: prev.text + ev.text };
        if (ev.type === 'error' && ev.error) message.error(ev.error);
        return prev;
      });
    });
    return off;
  }, [message]);

  const stopGenerating = () => {
    if (!streaming) return;
    window.videobox.abortAiStream(streaming.streamId);
  };

  const loadData = async () => {
    try {
      const [sList, pList] = await Promise.all([
        window.videobox.listSummaries(),
        window.videobox.listPrompts()
      ]);
      setSummaries(sList);
      setPrompts(pList);
      const def = pList.find((p) => p.isDefault);
      if (def) setPromptId((cur) => cur || def.id);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  useEffect(() => {
    if (subTab && ['create', 'list'].includes(subTab)) setTab(subTab as SumTab);
  }, [subTab]);

  useEffect(() => {
    if (!handoff || handoff.target !== 'summary') return;
    if (handoff.summaryId) {
      void window.videobox.getSummary(handoff.summaryId).then((r) => {
        if (r) {
          setActiveRec(r);
          setTab('detail');
        }
      });
    } else if (handoff.filePath) {
      setCustomTitle(handoff.title || '');
      setTab('create');
      // 文本类文件（如抖音长文章 .md/.txt）不能按本地音视频文件送去转写：直接读正文走「直接粘贴文本」模式
      const isTextFile = /\.(md|markdown|txt|json)$/i.test(handoff.filePath);
      if (isTextFile) {
        void window.videobox.readTextFile(handoff.filePath).then((r) => {
          setSourceType('text');
          setUrlOrText(r.content ?? '');
          setSelectedFile('');
        });
      } else {
        setSourceType('file');
        setSelectedFile(handoff.filePath);
      }
    } else if (handoff.url) {
      const isUrl = /^https?:\/\//i.test(handoff.url.trim());
      setSourceType(isUrl ? 'url' : 'text');
      setUrlOrText(handoff.url);
      setCustomTitle(handoff.title || '');
      setTab('create');
    }
    clearHandoff();
  }, [handoff]);

  const handleSubmit = async (onlySubtitle: boolean) => {
    setSubmitting(true);
    try {
      if (sourceType === 'url') {
        const urls = extractUrls(urlOrText);
        if (urls.length === 0) {
          message.warning('请粘贴至少一个视频链接');
          return;
        }
        let last: SummaryRecordRow | null = null;
        for (const u of urls) {
          const sid = onlySubtitle ? undefined : makeStreamId();
          if (sid) setStreaming({ streamId: sid, target: 'create', text: '' });
          try {
            last = await window.videobox.createSummary({
              sourceType: 'url',
              sourceRef: u,
              title: urls.length === 1 ? customTitle : undefined,
              promptId,
              onlySubtitle,
              asrProvider,
              downloadVideo,
              downloadQuality,
              streamId: sid
            });
          } finally {
            if (sid) setStreaming(null);
          }
        }
        await loadData();
        if (last) {
          setActiveRec(last);
          setTab('detail');
          if (last.status === 'failed') message.warning(`已保存记录，但出现错误：${last.error}`);
          else message.success(onlySubtitle ? '已获取字幕' : 'AI 总结已完成');
        }
      } else if (sourceType === 'file') {
        if (!selectedFile) {
          message.warning('请先选择本地音视频文件');
          return;
        }
        const sid = onlySubtitle ? undefined : makeStreamId();
        if (sid) setStreaming({ streamId: sid, target: 'create', text: '' });
        let rec: SummaryRecordRow;
        try {
          rec = await window.videobox.createSummary({
            sourceType: 'file',
            sourceRef: selectedFile,
            title: customTitle || undefined,
            promptId,
            onlySubtitle,
            asrProvider,
            streamId: sid
          });
        } finally {
          if (sid) setStreaming(null);
        }
        await loadData();
        setActiveRec(rec);
        setTab('detail');
      } else {
        if (!urlOrText.trim()) {
          message.warning('请粘贴需要总结的文本或字幕内容');
          return;
        }
        const sid = onlySubtitle ? undefined : makeStreamId();
        if (sid) setStreaming({ streamId: sid, target: 'create', text: '' });
        let rec: SummaryRecordRow;
        try {
          rec = await window.videobox.createSummary({
            sourceType: 'text',
            sourceRef: urlOrText.trim(),
            title: customTitle || undefined,
            promptId,
            onlySubtitle,
            streamId: sid
          });
        } finally {
          if (sid) setStreaming(null);
        }
        await loadData();
        setActiveRec(rec);
        setTab('detail');
        if (rec.status === 'failed') message.error(rec.error || '总结失败');
        else message.success('AI 文本总结已完成');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openDetail = (rec: SummaryRecordRow) => {
    setActiveRec(rec);
    setCapturedFrames([]);
    setTab('detail');
  };

  const seekTo = (sec: number) => {
    if (videoRef.current) {
      videoRef.current.currentTime = Math.max(0, sec);
      void videoRef.current.play().catch(() => undefined);
    }
  };

  const captureCurrentFrame = async () => {
    if (!activeRec?.videoPath) {
      message.info('当前记录未关联本地视频文件');
      return;
    }
    const sec = videoRef.current?.currentTime ?? 1;
    const res = await window.videobox.mediaExtractFrame(activeRec.videoPath, sec);
    if (res.ok && res.path) {
      setCapturedFrames((prev) => [...prev, { sec, path: res.path! }]);
      message.success(`已截取 ${fmtMmSs(sec)} 关键帧并保存`);
    } else {
      message.error(res.error || '截帧失败');
    }
  };

  const handleRegenerate = async (nextPromptId: string) => {
    if (!activeRec) return;
    setRegenLoading(true);
    const sid = makeStreamId();
    setStreaming({ streamId: sid, target: 'regenerate', text: '' });
    try {
      const res = await window.videobox.regenerateSummary(activeRec.id, nextPromptId, sid);
      if ('error' in res && res.error) {
        if (res.error.includes('已停止生成')) message.info('已停止生成，保留当前总结');
        else message.error(res.error);
      } else if ('id' in res) {
        setActiveRec(res);
        await loadData();
        message.success('已按新提示词重新生成总结');
      }
    } finally {
      setStreaming(null);
      setRegenLoading(false);
    }
  };

  const handleAsk = async () => {
    if (!activeRec || !question.trim()) return;
    setAsking(true);
    const sid = makeStreamId();
    setStreaming({ streamId: sid, target: 'ask', text: '' });
    try {
      const res = await window.videobox.askSummary(activeRec.id, question.trim(), sid);
      if ('error' in res && res.error) {
        if (res.error.includes('已停止生成')) message.info('已停止生成');
        else message.error(res.error);
      } else if ('id' in res) {
        setActiveRec(res);
        setQuestion('');
        await loadData();
      }
    } finally {
      setStreaming(null);
      setAsking(false);
    }
  };

  const filteredList = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return summaries
      .filter((s) => (!q ? true : s.title.toLowerCase().includes(q) || s.summaryMd.toLowerCase().includes(q)))
      .sort((a, b) => (sortBy === 'created' ? b.createdAt - a.createdAt : b.updatedAt - a.updatedAt));
  }, [summaries, searchQ, sortBy]);

  const fmtMmSs = (sec: number) =>
    `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

  /** 将文本中的 [MM:SS] 渲染为可点击跳转视频播放器的时间徽章 */
  const renderWithTimestamps = (content: string) => {
    const parts = content.split(/(\[\d{1,2}:\d{2}\])/g);
    return parts.map((part, i) => {
      const m = part.match(/^\[(\d{1,2}):(\d{2})\]$/);
      if (m) {
        const sec = Number(m[1]) * 60 + Number(m[2]);
        return (
          <span
            key={i}
            className="vb-mono"
            onClick={() => seekTo(sec)}
            style={{
              color: 'var(--sg-accent)',
              cursor: 'pointer',
              padding: '0 4px',
              borderRadius: 4,
              background: 'var(--sg-accent-soft)',
              margin: '0 2px'
            }}
          >
            {part}
          </span>
        );
      }
      return <span key={i}>{part}</span>;
    });
  };

  return (
    <div className="sg-container">
      <div className="sg-space-head">
        <div>
          <h1 className="sg-title">{t('视频 / 音频 AI 总结问答', 'AI Video Summary & Q&A')}</h1>
          <p className="sg-subtitle">
            {t('自动提取官方字幕或本地转写，结合 7 套专业提示词生成总结与溯源对话', 'Smart transcription, multi-template summaries, frame capture & timestamped Q&A')}
          </p>
        </div>

        <div className="sg-subtabs">
          <button className={`sg-subtab ${tab === 'create' ? 'active' : ''}`} onClick={() => setTab('create')}>
            <PlusOutlined /> {t('创建总结', 'Create')}
          </button>
          <button className={`sg-subtab ${tab === 'list' ? 'active' : ''}`} onClick={() => setTab('list')}>
            {t(`我的列表 (${summaries.length})`, `Library (${summaries.length})`)}
          </button>
          {activeRec && (
            <button className={`sg-subtab ${tab === 'detail' ? 'active' : ''}`} onClick={() => setTab('detail')}>
              <RobotOutlined /> {t('联动阅读器', 'Reader')}
            </button>
          )}
        </div>
      </div>

      {/* ================= TAB 1: 创建总结 ================= */}
      {tab === 'create' && (
        <div className="sg-panel sg-panel--scroll sg-panel--fill">
          <div className={`sg-beam-wrap sg-hero-input ${submitting ? 'active' : ''}`}>
            <div
              className="sg-beam-inner"
              style={{
                padding: 16,
                display: 'grid',
                gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
                gap: 14
              }}
            >
              {/* Left Source Input */}
              <div style={{ gridColumn: 'span 7', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 650, fontSize: 14 }}>内容来源</span>
                  <div className="sg-subtabs">
                    <button className={`sg-subtab ${sourceType === 'url' ? 'active' : ''}`} onClick={() => setSourceType('url')} style={{ padding: '4px 12px', fontSize: 12 }}>
                      视频链接
                    </button>
                    <button className={`sg-subtab ${sourceType === 'file' ? 'active' : ''}`} onClick={() => setSourceType('file')} style={{ padding: '4px 12px', fontSize: 12 }}>
                      本地音视频
                    </button>
                    <button className={`sg-subtab ${sourceType === 'text' ? 'active' : ''}`} onClick={() => setSourceType('text')} style={{ padding: '4px 12px', fontSize: 12 }}>
                      直接粘贴文本
                    </button>
                  </div>
                </div>

                <Input
                  allowClear
                  className="sg-well-input"
                  placeholder="可选：自定义标题（留空则自动识别）"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  style={{ background: 'var(--sg-well)', height: 38 }}
                />

                {sourceType === 'file' ? (
                  <div className="sg-well" style={{ padding: 22, borderRadius: 12, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                    <Button
                      icon={<UploadOutlined />}
                      onClick={async () => {
                        const f = await window.videobox.chooseFiles({
                          title: '选择本地音视频',
                          extensions: ['mp4', 'mkv', 'mov', 'webm', 'mp3', 'm4a', 'wav'],
                          multi: false
                        });
                        if (f[0]) setSelectedFile(f[0]);
                      }}
                    >
                      选择本地视频 / 音频文件
                    </Button>
                    <span className="vb-mono" style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>
                      {selectedFile || '支持 MP4 / MKV / MOV / MP3 / WAV'}
                    </span>
                  </div>
                ) : (
                  <Input.TextArea
                    allowClear
                    rows={6}
                    className="sg-well-input"
                    data-testid="summary-source-input"
                    placeholder={
                      sourceType === 'url'
                        ? '粘贴一个或多个视频链接（每行一个，支持 YouTube / B站 / 抖音 / 小红书 / TikTok / X 等）'
                        : '直接粘贴任意文章、字幕或语音稿，零等待调用大模型总结与多轮问答'
                    }
                    value={urlOrText}
                    onChange={(e) => setUrlOrText(e.target.value)}
                    style={{ background: 'var(--sg-well)', borderRadius: 12, padding: '10px 12px', fontSize: 13.5, lineHeight: 1.6 }}
                  />
                )}

                <div style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>
                  提示：优先自动拉取官方字幕，无字幕自动走本地免费 Whisper 转写；总结调用你配置的 AI 大模型（零额外平台额度限制）。
                </div>
              </div>

              {/* Right Configuration */}
              <div
                className="sg-well"
                style={{ gridColumn: 'span 5', padding: 14, borderRadius: 12, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ fontWeight: 650, fontSize: 14 }}>转录与总结设置</div>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>总结提示词模板</div>
                    <Select
                      style={{ width: '100%' }}
                      value={promptId}
                      onChange={setPromptId}
                      options={prompts.map((p) => ({
                        value: p.id,
                        label: `${p.name}${p.isSystem ? '（系统）' : '（自定义）'}`
                      }))}
                    />
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>无官方字幕时的转录通道</div>
                    <Select
                      style={{ width: '100%' }}
                      value={asrProvider}
                      onChange={setAsrProvider}
                      options={[
                        { value: 'local', label: '本地免费 faster-whisper' },
                        { value: 'cloud', label: '云端自定义 ASR API' }
                      ]}
                    />
                  </div>
                  {sourceType === 'url' && (
                    <div className="sg-well" style={{ padding: 12, borderRadius: 10, display: 'flex', flexDirection: 'column', gap: 10, background: 'var(--sg-surface)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 500 }}>同步下载视频到本地</div>
                          <div style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>用于详情页联动播放、关键帧截图与抽帧</div>
                        </div>
                        <Switch checked={downloadVideo} onChange={setDownloadVideo} />
                      </div>
                      {downloadVideo && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>下载画质</span>
                          <Select
                            size="small"
                            value={downloadQuality}
                            onChange={setDownloadQuality}
                            style={{ width: 120 }}
                            options={[
                              { value: 'lowest', label: '最低清（省空间）' },
                              { value: 'medium', label: '标清均衡' },
                              { value: 'best', label: '最高画质' }
                            ]}
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 10 }}>
                  <Button
                    style={{ flex: 1, height: 40 }}
                    disabled={submitting}
                    onClick={() => void handleSubmit(true)}
                  >
                    仅获取字幕
                  </Button>
                  <button
                    className="sg-primary-btn"
                    data-testid="summary-submit-btn"
                    disabled={submitting}
                    onClick={() => void handleSubmit(false)}
                    style={{ flex: 1.3, height: 40 }}
                  >
                    <RobotOutlined /> {submitting ? '生成中…' : '立即总结'}
                  </button>
                </div>
                {streaming?.target === 'create' && (
                  <div className="sg-well" data-testid="summary-stream-preview" style={{ padding: 14, borderRadius: 12, marginTop: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--sg-accent)' }}>AI 正在流式生成总结…</span>
                      <Button size="small" danger data-testid="summary-stop-create" onClick={stopGenerating}>停止生成</Button>
                    </div>
                    <div style={{ fontSize: 13, lineHeight: 1.7, whiteSpace: 'pre-wrap', maxHeight: 220, overflowY: 'auto' }}>
                      {streaming.text ? renderWithTimestamps(streaming.text) : '正在获取字幕 / 转写文本，随后开始逐字输出…'}
                      <span className="vb-stream-cursor">▍</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Recent Summaries：撑满创建面板剩余高度，仅在窗口过矮时随面板滚动 */}
          <div className="sg-glass sg-list-card" style={{ padding: 18, flex: '1 1 0', minHeight: 220 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flex: 'none' }}>
              <span style={{ fontWeight: 650 }}>近期总结</span>
              <span style={{ fontSize: 12, color: 'var(--sg-accent)', cursor: 'pointer' }} onClick={() => setTab('list')}>
                查看全部 »
              </span>
            </div>
            <div className="sg-list-scroll">
            {summaries.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="提交后可在此查看进度，完成后点击即可进入联动阅读器与 AI 对话" />
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
                {summaries.slice(0, 6).map((s) => (
                  <div
                    key={s.id}
                    className="sg-well sg-card-hover"
                    onClick={() => openDetail(s)}
                    style={{ padding: 14, borderRadius: 12, display: 'flex', flexDirection: 'column', gap: 6 }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 600, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {s.title}
                      </span>
                      <StatusTag status={s.status} />
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--sg-text-2)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                      {s.summaryMd || s.rawText || s.error || '处理中…'}
                    </div>
                    <div className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)', marginTop: 2 }}>
                      {s.platform || s.sourceType} · {new Date(s.updatedAt).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: 我的列表 ================= */}
      {tab === 'list' && (
        <div className="sg-glass sg-list-card" style={{ padding: 18 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <button className="sg-primary-btn" onClick={() => setTab('create')}>
              <PlusOutlined /> 新建总结任务
            </button>
            <Space wrap>
              <Input
                allowClear
                prefix={<SearchOutlined />}
                placeholder="搜索标题或总结内容"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                style={{ width: 230 }}
              />
              <Select
                value={sortBy}
                onChange={setSortBy}
                style={{ width: 130 }}
                options={[
                  { value: 'updated', label: '最近更新' },
                  { value: 'created', label: '最新创建' }
                ]}
              />
              <Button icon={<AppstoreOutlined />} type={viewMode === 'grid' ? 'primary' : 'default'} onClick={() => setViewMode('grid')} />
              <Button icon={<UnorderedListOutlined />} type={viewMode === 'list' ? 'primary' : 'default'} onClick={() => setViewMode('list')} />
              <Button icon={<ReloadOutlined />} onClick={() => void loadData()} />
            </Space>
          </div>

          <div className="sg-list-scroll">
          {filteredList.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="还没有任何总结记录" />
          ) : viewMode === 'grid' ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 12 }}>
              {filteredList.map((s) => (
                <div
                  key={s.id}
                  className="sg-well"
                  style={{ padding: 14, borderRadius: 12, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 10 }}
                >
                  <div onClick={() => openDetail(s)} style={{ cursor: 'pointer' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontWeight: 600, fontSize: 14 }}>{s.title}</span>
                      <StatusTag status={s.status} />
                    </div>
                    <p style={{ fontSize: 12.5, color: 'var(--sg-text-2)', margin: '8px 0 0', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                      {s.summaryMd || s.rawText || s.error}
                    </p>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)' }}>
                      {s.chat.length / 2} 轮对话 · {new Date(s.createdAt).toLocaleDateString()}
                    </span>
                    <Space size={4}>
                      <Button size="small" onClick={() => openDetail(s)}>打开</Button>
                      <Button
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        onClick={async () => {
                          await window.videobox.deleteSummary(s.id);
                          await loadData();
                        }}
                      />
                    </Space>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filteredList.map((s) => (
                <div
                  key={s.id}
                  className="sg-well"
                  data-vb-list-row="true"
                  style={{ padding: '10px 14px', borderRadius: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}
                >
                  <div onClick={() => openDetail(s)} style={{ cursor: 'pointer', flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{s.title}</div>
                    <div className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
                      {s.sourceType} · {new Date(s.updatedAt).toLocaleString()}
                    </div>
                  </div>
                  <Space>
                    <StatusTag status={s.status} />
                    <Button size="small" type="primary" onClick={() => openDetail(s)}>进入阅读器</Button>
                    <Button
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={async () => {
                        await window.videobox.deleteSummary(s.id);
                        await loadData();
                      }}
                    />
                  </Space>
                </div>
              ))}
            </div>
          )}
          </div>
        </div>
      )}

      {/* ================= TAB 3: 沉浸式联动阅读器 ================= */}
      {tab === 'detail' && activeRec && (
        <div className="sg-panel">
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <Space>
              <Button icon={<ArrowLeftOutlined />} onClick={() => setTab('list')}>返回列表</Button>
              <span style={{ fontWeight: 650, fontSize: 16 }}>{activeRec.title}</span>
              <StatusTag status={activeRec.status} />
            </Space>
            <Space wrap>
              <Select
                size="small"
                style={{ width: 170 }}
                value={activeRec.promptId || undefined}
                placeholder="切换提示词重新生成"
                onChange={(pid) => void handleRegenerate(pid)}
                loading={regenLoading}
                options={prompts.map((p) => ({ value: p.id, label: p.name }))}
              />
              {streaming?.target === 'regenerate' && (
                <Button size="small" danger data-testid="summary-stop-regenerate" onClick={stopGenerating}>停止生成</Button>
              )}
              <Button
                size="small"
                icon={<DownloadOutlined />}
                onClick={async () => {
                  const r = await window.videobox.exportSummaryMd(activeRec.id);
                  if (r.ok) message.success(`Markdown 已导出：${r.path}`);
                }}
              >
                导出 Markdown
              </Button>
            </Space>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gap: 16, flex: '1 1 0', minHeight: 0 }}>
            {/* Left: Video Player + Frame Capture + Clickable Transcript */}
            <div className="sg-glass sg-list-card" style={{ gridColumn: 'span 5', padding: 16, gap: 12 }}>
              {activeRec.videoPath ? (
                <div>
                  <video
                    ref={videoRef}
                    controls
                    src={vbMediaUrl(activeRec.videoPath)}
                    style={{ width: '100%', borderRadius: 14, background: '#000', maxHeight: 240 }}
                  />
                  <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>点击下方任意时间码同步跳转</span>
                    <Button size="small" icon={<CameraOutlined />} onClick={() => void captureCurrentFrame()}>
                      截帧插入笔记
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="sg-well" style={{ padding: 12, fontSize: 12, color: 'var(--sg-text-2)' }}>
                  <FileTextOutlined /> 纯文本/无本地视频模式（创建时开启「同步下载视频」可启用联动播放与截帧）
                </div>
              )}

              {capturedFrames.length > 0 && (
                <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
                  {capturedFrames.map((f, idx) => (
                    <div key={idx} className="sg-well" data-vb-list-row="true" style={{ padding: 4, flex: 'none' }}>
                      <img src={vbMediaUrl(f.path)} alt="" style={{ width: 92, height: 54, objectFit: 'cover', borderRadius: 6 }} />
                      <div className="vb-mono" style={{ fontSize: 10.5, textAlign: 'center', marginTop: 2 }}>{fmtMmSs(f.sec)}</div>
                    </div>
                  ))}
                </div>
              )}

              <div style={{ fontWeight: 600, fontSize: 13 }}>逐字稿（{activeRec.transcript.length || 1} 段）</div>
              <div className="sg-list-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {activeRec.transcript.length > 0 ? (
                  activeRec.transcript.map((seg, i) => (
                    <div
                      key={i}
                      className="sg-well"
                      data-vb-list-row="true"
                      onClick={() => seekTo(seg.start)}
                      style={{ padding: '8px 10px', cursor: 'pointer', fontSize: 12.5, lineHeight: 1.55 }}
                    >
                      <Tag className="vb-mono" color="cyan" style={{ marginRight: 6 }}>
                        {fmtMmSs(seg.start)}
                      </Tag>
                      <span>{seg.text}</span>
                    </div>
                  ))
                ) : (
                  <div className="sg-well" style={{ padding: 12, fontSize: 12.5, whiteSpace: 'pre-wrap', lineHeight: 1.65 }}>
                    {activeRec.rawText || '暂无逐字稿'}
                  </div>
                )}
              </div>
            </div>

            {/* Right: AI Summary + Grounded Multi-turn Q&A */}
            <div className="sg-glass sg-list-card" style={{ gridColumn: 'span 7', padding: 18, justifyContent: 'space-between', gap: 14 }}>
              <div className="sg-list-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div>
                  <div style={{ fontWeight: 650, fontSize: 14, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <RobotOutlined style={{ color: 'var(--sg-ai)' }} />
                    <span>AI 结构化总结</span>
                  </div>
                  {activeRec.error && (
                    <div style={{ color: 'var(--sg-err)', fontSize: 12.5, marginBottom: 8 }}>{activeRec.error}</div>
                  )}
                  <div
                    className="sg-well"
                    data-testid="summary-markdown-body"
                    style={{ padding: 14, fontSize: 13.5, lineHeight: 1.75, whiteSpace: 'pre-wrap' }}
                  >
                    {streaming?.target === 'regenerate' ? (
                      <>
                        {streaming.text ? renderWithTimestamps(streaming.text) : '正在生成…'}
                        <span className="vb-stream-cursor">▍</span>
                      </>
                    ) : activeRec.summaryMd ? (
                      renderWithTimestamps(activeRec.summaryMd)
                    ) : (
                      '暂无总结，可点击上方选择提示词生成'
                    )}
                  </div>
                </div>

                <div>
                  <div style={{ fontWeight: 650, fontSize: 14, marginBottom: 8 }}>溯源多轮对话</div>
                  {activeRec.chat.length === 0 ? (
                    <div style={{ fontSize: 12.5, color: 'var(--sg-text-3)' }}>
                      围绕视频细节继续提问，AI 会引用逐字稿中的 `[MM:SS]` 时间码回答，点击即可跳播。
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {activeRec.chat.map((c, idx) => (
                        <div
                          key={idx}
                          style={{
                            alignSelf: c.role === 'user' ? 'flex-end' : 'flex-start',
                            maxWidth: '88%',
                            padding: '10px 14px',
                            borderRadius: 14,
                            background: c.role === 'user' ? 'var(--sg-accent-soft)' : 'var(--sg-glass-subtle)',
                            border: `1px solid ${c.role === 'user' ? 'var(--sg-accent-border)' : 'var(--sg-border-soft)'}`,
                            fontSize: 13,
                            lineHeight: 1.65,
                            whiteSpace: 'pre-wrap'
                          }}
                        >
                          {renderWithTimestamps(c.content)}
                        </div>
                      ))}
                    </div>
                  )}
                  {streaming?.target === 'ask' && (
                    <div
                      style={{
                        alignSelf: 'flex-start',
                        maxWidth: '88%',
                        padding: '10px 14px',
                        borderRadius: 14,
                        background: 'var(--sg-glass-subtle)',
                        border: '1px solid var(--sg-border-soft)',
                        fontSize: 13,
                        lineHeight: 1.65,
                        whiteSpace: 'pre-wrap',
                        marginTop: 8
                      }}
                    >
                      {streaming.text ? renderWithTimestamps(streaming.text) : '正在思考…'}
                      <span className="vb-stream-cursor">▍</span>
                    </div>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, paddingTop: 10, borderTop: '1px solid var(--sg-border-soft)' }}>
                <Input
                  allowClear
                  placeholder="针对该视频内容继续追问…"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onPressEnter={() => void handleAsk()}
                />
                <button className="sg-primary-btn" disabled={asking} onClick={() => void handleAsk()}>
                  <SendOutlined /> {asking ? '思考中' : '发送'}
                </button>
                {asking && (
                  <Button danger data-testid="summary-stop-ask" onClick={stopGenerating}>停止</Button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
