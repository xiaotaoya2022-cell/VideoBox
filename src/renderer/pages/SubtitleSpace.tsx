/**
 * 独立专业字幕编辑器（NLE 空间工作台）：
 * - 项目列表（新建 / 打开 / 删除，持久化到 SQLite subtitle_project）
 * - 左上：真实 <video> 播放器 + 实时双语字幕叠加渲染（字号/颜色/描边/底部边距/双语开关即时生效）
 * - 右上：逐条双语字幕表格（时间码微调、原文/译文编辑、CPS 语速超限高亮、切分/合并、AI 一键双语翻译）
 * - 下方：真实 FFmpeg 提取的 <canvas> 音频波形时间轴 + 可点击字幕段块 + 实时信号色播放头
 * - 导出：SRT / VTT / ASS / TXT + FFmpeg 一键硬字幕压制 / 软字幕封装
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  App as AntApp,
  Button,
  ColorPicker,
  Empty,
  Input,
  InputNumber,
  Modal,
  Select,
  Slider,
  Space,
  Switch,
  Tag
} from 'antd';
import {
  ArrowLeftOutlined,
  DeleteOutlined,
  DownloadOutlined,
  FolderOpenOutlined,
  MergeCellsOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  RobotOutlined,
  SaveOutlined,
  ScissorOutlined,
  VideoCameraOutlined
} from '@ant-design/icons';
import type { SubtitleCue, SubtitleProjectRow, SubtitleStyle } from '../../shared/types';
import { useAppStore, vbMediaUrl } from '../theme';
import { isTaskError } from '../components/format';

const DEFAULT_STYLE: SubtitleStyle = {
  fontSize: 22,
  primaryColor: '#FFFFFF',
  translationColor: '#FDE047',
  outlineWidth: 2,
  marginBottom: 24,
  bilingual: true
};

function fmtTc(sec: number): string {
  const s = Math.max(0, sec);
  const m = String(Math.floor(s / 60)).padStart(2, '0');
  const r = String(Math.floor(s % 60)).padStart(2, '0');
  const ms = String(Math.floor((s - Math.floor(s)) * 100)).padStart(2, '0');
  return `${m}:${r}.${ms}`;
}

export default function SubtitleSpace() {
  const { message } = AntApp.useApp();
  const { t, handoff, clearHandoff } = useAppStore();

  const [projects, setProjects] = useState<SubtitleProjectRow[]>([]);
  const [active, setActive] = useState<SubtitleProjectRow | null>(null);
  const [newModal, setNewModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newMedia, setNewMedia] = useState('');
  const [newSubFile, setNewSubFile] = useState('');
  const [autoAsr, setAutoAsr] = useState(false);
  const [creating, setCreating] = useState(false);

  // Editor state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selectedCueId, setSelectedCueId] = useState<string>('');
  const [peaks, setPeaks] = useState<number[]>([]);
  const [translating, setTranslating] = useState(false);
  const [targetLang, setTargetLang] = useState('English');
  const [burning, setBurning] = useState(false);

  const loadProjects = async () => {
    try {
      setProjects(await window.videobox.listSubtitleProjects());
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadProjects();
  }, []);

  useEffect(() => {
    if (!handoff || handoff.target !== 'subtitle') return;
    if (handoff.filePath) {
      if (/\.(srt|vtt|ass)$/i.test(handoff.filePath)) {
        setNewSubFile(handoff.filePath);
      } else {
        setNewMedia(handoff.filePath);
      }
      setNewTitle(handoff.title || handoff.filePath.split(/[\\/]/).pop() || '新建字幕项目');
      setNewModal(true);
    } else {
      void loadProjects().then(() => undefined);
    }
    clearHandoff();
  }, [handoff]);

  // Load real audio waveform when opening a project with media
  useEffect(() => {
    if (!active?.mediaPath) {
      setPeaks(Array.from({ length: 140 }, (_, i) => 0.15 + Math.abs(Math.sin(i * 0.35)) * 0.65));
      return;
    }
    void window.videobox
      .mediaWaveform(active.mediaPath, 180)
      .then((res) => {
        setPeaks(res.peaks);
        if (res.durationSec > 0 && active.durationSec === 0) {
          setActive((cur) => (cur ? { ...cur, durationSec: res.durationSec } : cur));
        }
      })
      .catch(() => setPeaks(Array(140).fill(0.25)));
  }, [active?.id, active?.mediaPath]);

  // Draw audio waveform + playhead on Canvas
  useEffect(() => {
    const canvas = waveCanvasRef.current;
    if (!canvas || !active) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const bars = peaks.length || 120;
    const barW = w / bars;
    const dur = Math.max(active.durationSec || 30, 1);
    const playX = Math.min(w, Math.max(0, (currentTime / dur) * w));

    const accent = getComputedStyle(document.documentElement).getPropertyValue('--sg-accent').trim() || '#0a84ff';
    for (let i = 0; i < bars; i++) {
      const amp = peaks[i] ?? 0.2;
      const bh = Math.max(4, amp * (h - 10));
      const x = i * barW;
      ctx.fillStyle = x <= playX ? accent : 'rgba(148, 163, 184, 0.35)';
      ctx.fillRect(x + 1, (h - bh) / 2, Math.max(1.5, barW - 2), bh);
    }

    // Playhead
    ctx.fillStyle = accent;
    ctx.fillRect(playX - 1, 0, 2, h);
  }, [peaks, currentTime, active?.durationSec, active?.id]);

  const activeCue = useMemo(() => {
    if (!active) return null;
    return active.cues.find((c) => currentTime >= c.start && currentTime <= c.end) ?? null;
  }, [active, currentTime]);

  const createProject = async () => {
    setCreating(true);
    try {
      let cues: SubtitleCue[] = [];
      let durationSec = 30;
      if (newMedia) {
        const probe = await window.videobox.mediaProbe(newMedia).catch(() => ({ durationSec: 30 }));
        durationSec = probe.durationSec || 30;
      }
      if (newSubFile) {
        const parsed = await window.videobox.parseSubtitleFile(newSubFile);
        cues = parsed.cues;
      } else if (autoAsr && newMedia) {
        const res = await window.videobox.transcribe({ file: newMedia, provider: 'local' });
        if ('segments' in res && res.segments) {
          cues = res.segments.map((s, idx) => ({ id: `c-${idx + 1}`, start: s.start, end: s.end, text: s.text }));
        }
      }
      if (cues.length === 0) {
        cues = [
          { id: 'c-1', start: 0.5, end: 3.5, text: '第一句字幕示例，点击可编辑原文与双语译文', translation: 'First subtitle cue example' },
          { id: 'c-2', start: 4.0, end: 7.5, text: '点击下方音频波形时间轴可直接跳转播放头', translation: 'Click the waveform timeline below to seek' }
        ];
      }
      const saved = await window.videobox.saveSubtitleProject({
        id: `sub-${Date.now()}`,
        title: newTitle.trim() || newMedia.split(/[\\/]/).pop() || '未命名字幕项目',
        mediaPath: newMedia,
        durationSec,
        cues,
        style: DEFAULT_STYLE,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
      await loadProjects();
      setActive(saved);
      setSelectedCueId(saved.cues[0]?.id ?? '');
      setNewModal(false);
      setNewTitle('');
      setNewMedia('');
      setNewSubFile('');
      message.success('字幕项目已创建');
    } finally {
      setCreating(false);
    }
  };

  const saveActive = async (projOverride?: SubtitleProjectRow) => {
    const target = projOverride ?? active;
    if (!target) return;
    const saved = await window.videobox.saveSubtitleProject(target);
    setActive(saved);
    await loadProjects();
    message.success('字幕项目已保存');
  };

  const updateCue = (id: string, patch: Partial<SubtitleCue>) => {
    if (!active) return;
    setActive({
      ...active,
      cues: active.cues.map((c) => (c.id === id ? { ...c, ...patch } : c))
    });
  };

  const splitCue = (idx: number) => {
    if (!active) return;
    const c = active.cues[idx];
    const mid = Math.round(((c.start + c.end) / 2) * 100) / 100;
    const half = Math.ceil(c.text.length / 2);
    const next = [...active.cues];
    next.splice(
      idx,
      1,
      { ...c, end: mid, text: c.text.slice(0, half) },
      { id: `c-${Date.now()}`, start: mid, end: c.end, text: c.text.slice(half) || '…' }
    );
    setActive({ ...active, cues: next });
  };

  const mergeWithNext = (idx: number) => {
    if (!active || idx >= active.cues.length - 1) return;
    const a = active.cues[idx];
    const b = active.cues[idx + 1];
    const next = [...active.cues];
    next.splice(idx, 2, {
      ...a,
      end: b.end,
      text: `${a.text} ${b.text}`.trim(),
      translation: [a.translation, b.translation].filter(Boolean).join(' ') || undefined
    });
    setActive({ ...active, cues: next });
  };

  const aiTranslateAll = async () => {
    if (!active || active.cues.length === 0) return;
    setTranslating(true);
    try {
      const res = await window.videobox.aiChat(
        [{ role: 'user', content: 'translate' }],
        { cues: active.cues, targetLang }
      );
      if (res.error) message.error(res.error);
      else if (res.cues) {
        const next = { ...active, cues: res.cues };
        setActive(next);
        await saveActive(next);
        message.success(`已完成 ${res.cues.length} 条字幕 AI 双语翻译`);
      }
    } finally {
      setTranslating(false);
    }
  };

  const burnSubtitles = async (mode: 'hardSub' | 'softSub') => {
    if (!active || !active.mediaPath) {
      message.warning('当前项目未绑定视频文件，请先导入视频后再压制');
      return;
    }
    setBurning(true);
    try {
      const exp = await window.videobox.exportSubtitleFile({
        title: active.title,
        format: mode === 'hardSub' ? 'ass' : 'srt',
        cues: active.cues,
        style: active.style
      });
      if (!exp.ok || !exp.path) throw new Error('临时字幕导出失败');
      const job = await window.videobox.mediaRun({
        op: mode,
        input: active.mediaPath,
        subtitlePath: exp.path
      });
      if (isTaskError(job)) message.error(job.error);
      else message.success(`已提交 FFmpeg ${mode === 'hardSub' ? '硬字幕压制' : '软字幕封装'}，可在顶栏灵动岛查看进度`);
    } finally {
      setBurning(false);
    }
  };

  const seekVideo = (sec: number) => {
    setCurrentTime(sec);
    if (videoRef.current) videoRef.current.currentTime = sec;
  };

  // ================= VIEW 1: PROJECT LIST =================
  if (!active) {
    return (
      <div className="sg-container" style={{ paddingBottom: 104 }}>
        <div className="sg-space-head">
          <div>
            <h1 className="sg-title">{t('字幕编辑器 · 工作台', 'Subtitle NLE Studio')}</h1>
            <p className="sg-subtitle">
              {t('音频波形可视化打轴、双语实时样式预览、AI 批量翻译与 FFmpeg 硬/软字幕压制', 'Waveform timeline, bilingual live preview, AI translate & FFmpeg burn-in')}
            </p>
          </div>
          <button className="sg-primary-btn" data-testid="new-sub-project-btn" onClick={() => setNewModal(true)}>
            <PlusOutlined /> {t('新建项目', 'New Project')}
          </button>
        </div>

        <div className="sg-glass sg-list-card" style={{ padding: 20 }}>
          <div className="sg-list-scroll">
          {projects.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无字幕项目，点击右上角「新建项目」导入视频或字幕文件即可开始编辑" />
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 14 }}>
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="sg-well sg-card-hover"
                  style={{ padding: 16, borderRadius: 12, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}
                >
                  <div onClick={() => setActive(p)} style={{ cursor: 'pointer' }}>
                    <div style={{ fontWeight: 650, fontSize: 15 }}>{p.title}</div>
                    <div className="vb-mono" style={{ fontSize: 12, color: 'var(--sg-text-3)', marginTop: 6 }}>
                      {p.cues.length} 条字幕 · {fmtTc(p.durationSec)}
                    </div>
                    <div className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)', marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {p.mediaPath || '纯字幕项目'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <Button size="small" type="primary" onClick={() => setActive(p)}>进入编辑</Button>
                    <Button
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={async () => {
                        await window.videobox.deleteSubtitleProject(p.id);
                        await loadProjects();
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
          </div>
        </div>

        <Modal
          open={newModal}
          onCancel={() => setNewModal(false)}
          title="新建字幕编辑项目"
          confirmLoading={creating}
          onOk={() => void createProject()}
          okText="创建并进入工作台"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>项目名称</div>
              <Input allowClear placeholder="如：产品发布会_双语字幕" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
            </div>
            <div>
              <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>视频 / 音频素材（可选）</div>
              <Space.Compact style={{ width: '100%' }}>
                <Input allowClear value={newMedia} onChange={(e) => setNewMedia(e.target.value)} placeholder="选择本地 MP4 / MKV / MP3" />
                <Button
                  icon={<FolderOpenOutlined />}
                  onClick={async () => {
                    const f = await window.videobox.chooseFiles({
                      title: '选择视频或音频',
                      extensions: ['mp4', 'mkv', 'mov', 'webm', 'mp3', 'm4a', 'wav'],
                      multi: false
                    });
                    if (f[0]) setNewMedia(f[0]);
                  }}
                >
                  选择
                </Button>
              </Space.Compact>
            </div>
            <div>
              <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>导入已有字幕（SRT / VTT，可选）</div>
              <Space.Compact style={{ width: '100%' }}>
                <Input allowClear value={newSubFile} onChange={(e) => setNewSubFile(e.target.value)} placeholder="留空可创建示例轨或自动识别" />
                <Button
                  onClick={async () => {
                    const f = await window.videobox.chooseFiles({
                      title: '选择字幕文件',
                      extensions: ['srt', 'vtt'],
                      multi: false
                    });
                    if (f[0]) setNewSubFile(f[0]);
                  }}
                >
                  选择
                </Button>
              </Space.Compact>
            </div>
            {newMedia && !newSubFile && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12.5 }}>创建时自动运行本地 Whisper 生成字幕</span>
                <Switch checked={autoAsr} onChange={setAutoAsr} />
              </div>
            )}
          </div>
        </Modal>
      </div>
    );
  }

  // ================= VIEW 2: FULL NLE SPATIAL SUBTITLE STUDIO =================
  return (
    <div className="sg-container" style={{ paddingBottom: 104 }}>
      {/* Top NLE Toolbar */}
      <div className="sg-space-head" style={{ marginBottom: 12 }}>
        <Space wrap>
          <Button icon={<ArrowLeftOutlined />} onClick={() => setActive(null)}>项目列表</Button>
          <span style={{ fontWeight: 650, fontSize: 16 }}>{active.title}</span>
          <span className="sg-badge-accent vb-mono">{active.cues.length} 条字幕</span>
        </Space>

        <Space wrap>
          <Select
            size="small"
            value={targetLang}
            onChange={setTargetLang}
            style={{ width: 110 }}
            options={[
              { value: 'English', label: '译为英文' },
              { value: '简体中文', label: '译为中文' },
              { value: '日本語', label: '译为日文' }
            ]}
          />
          <Button size="small" icon={<RobotOutlined />} loading={translating} onClick={() => void aiTranslateAll()}>
            AI 批量翻译双语
          </Button>
          <Button size="small" icon={<SaveOutlined />} onClick={() => void saveActive()}>
            保存
          </Button>
          <Button
            size="small"
            icon={<DownloadOutlined />}
            onClick={async () => {
              const r = await window.videobox.exportSubtitleFile({
                title: active.title,
                format: 'srt',
                cues: active.cues,
                style: active.style
              });
              if (r.ok) message.success(`已导出 SRT：${r.path}`);
            }}
          >
            导出 SRT
          </Button>
          <button className="sg-primary-btn" disabled={burning} onClick={() => void burnSubtitles('hardSub')} style={{ padding: '6px 14px', fontSize: 12.5 }}>
            <VideoCameraOutlined /> {burning ? '压制中…' : 'FFmpeg 压制硬字幕'}
          </button>
        </Space>
      </div>

      {/* Upper Split: Live Styled Preview + Bilingual Cue Editor */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gap: 14, marginBottom: 14, flex: '1 1 0', minHeight: 0 }}>
        {/* Left: Video Canvas + Live Subtitle Overlay + Style Controls */}
        <div className="sg-glass" style={{ gridColumn: 'span 5', padding: 14, display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto' }}>
          <div
            style={{
              position: 'relative',
              width: '100%',
              aspectRatio: '16 / 9',
              background: '#05070c',
              borderRadius: 14,
              overflow: 'hidden',
              border: '1px solid var(--sg-border-soft)'
            }}
          >
            {active.mediaPath ? (
              <video
                ref={videoRef}
                src={vbMediaUrl(active.mediaPath)}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            ) : (
              <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b', fontSize: 12.5 }}>
                实时字幕样式预览画布（未绑定视频文件）
              </div>
            )}

            {/* Live Subtitle Overlay */}
            {(activeCue || active.cues.find((c) => c.id === selectedCueId)) && (
              <div
                style={{
                  position: 'absolute',
                  left: 14,
                  right: 14,
                  bottom: active.style.marginBottom,
                  textAlign: 'center',
                  pointerEvents: 'none'
                }}
              >
                {(() => {
                  const cue = activeCue || active.cues.find((c) => c.id === selectedCueId)!;
                  const stroke = `${active.style.outlineWidth}px`;
                  return (
                    <div style={{ display: 'inline-block', padding: '4px 10px', borderRadius: 8, background: 'rgba(0,0,0,0.52)' }}>
                      <div
                        style={{
                          fontSize: Math.max(12, Math.round(active.style.fontSize * 0.72)),
                          color: active.style.primaryColor,
                          fontWeight: 600,
                          textShadow: `0 1px ${stroke} #000`
                        }}
                      >
                        {cue.text}
                      </div>
                      {active.style.bilingual && cue.translation && (
                        <div
                          style={{
                            fontSize: Math.max(11, Math.round((active.style.fontSize - 4) * 0.72)),
                            color: active.style.translationColor,
                            marginTop: 2,
                            textShadow: `0 1px ${stroke} #000`
                          }}
                        >
                          {cue.translation}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>

          {/* Live Style Controls */}
          <div className="sg-well" style={{ padding: 12, borderRadius: 10, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>双语显示</span>
              <Switch
                size="small"
                checked={active.style.bilingual}
                onChange={(v) => setActive({ ...active, style: { ...active.style, bilingual: v } })}
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ width: 52 }}>字号 {active.style.fontSize}</span>
              <Slider
                min={14}
                max={42}
                value={active.style.fontSize}
                onChange={(v) => setActive({ ...active, style: { ...active.style, fontSize: v } })}
                style={{ flex: 1, margin: 0 }}
              />
              <ColorPicker
                size="small"
                value={active.style.primaryColor}
                onChange={(_c, hex) => setActive({ ...active, style: { ...active.style, primaryColor: hex } })}
              />
              <ColorPicker
                size="small"
                value={active.style.translationColor}
                onChange={(_c, hex) => setActive({ ...active, style: { ...active.style, translationColor: hex } })}
              />
            </div>
          </div>
        </div>

        {/* Right: Editable Bilingual Cue List */}
        <div className="sg-glass sg-list-card" style={{ gridColumn: 'span 7', padding: 14, gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 600, fontSize: 13 }}>双语字幕轨</span>
            <Button
              size="small"
              icon={<PlusOutlined />}
              onClick={() => {
                const lastEnd = active.cues[active.cues.length - 1]?.end ?? 0;
                const id = `c-${Date.now()}`;
                setActive({
                  ...active,
                  cues: [...active.cues, { id, start: lastEnd + 0.2, end: lastEnd + 3.2, text: '新增字幕内容' }]
                });
                setSelectedCueId(id);
              }}
            >
              插入新字幕
            </Button>
          </div>

          <div className="sg-list-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {active.cues.map((cue, idx) => {
              const dur = Math.max(0.2, cue.end - cue.start);
              const cps = Math.round(cue.text.length / dur);
              const isSelected = cue.id === selectedCueId || activeCue?.id === cue.id;
              return (
                <div
                  key={cue.id}
                  onClick={() => {
                    setSelectedCueId(cue.id);
                    seekVideo(cue.start);
                  }}
                  className="sg-well"
                  data-vb-list-row="true"
                  style={{
                    padding: 10,
                    borderRadius: 10,
                    background: isSelected ? 'var(--sg-blue-soft)' : undefined,
                    borderColor: isSelected ? 'var(--sg-accent-border)' : undefined,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <Space size={6}>
                      <span className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-accent)' }}>#{idx + 1}</span>
                      <InputNumber
                        size="small"
                        step={0.1}
                        min={0}
                        value={Number(cue.start.toFixed(2))}
                        onChange={(v) => updateCue(cue.id, { start: Number(v ?? 0) })}
                        style={{ width: 78 }}
                      />
                      <span>→</span>
                      <InputNumber
                        size="small"
                        step={0.1}
                        min={cue.start + 0.1}
                        value={Number(cue.end.toFixed(2))}
                        onChange={(v) => updateCue(cue.id, { end: Number(v ?? cue.start + 1) })}
                        style={{ width: 78 }}
                      />
                      <Tag color={cps > 22 ? 'error' : 'default'} style={{ margin: 0 }}>
                        {cps} 字/s
                      </Tag>
                    </Space>
                    <Space size={4}>
                      <Button size="small" type="text" icon={<ScissorOutlined />} title="切分为两条" onClick={() => splitCue(idx)} />
                      <Button size="small" type="text" icon={<MergeCellsOutlined />} title="与下一条合并" onClick={() => mergeWithNext(idx)} />
                      <Button
                        size="small"
                        type="text"
                        danger
                        icon={<DeleteOutlined />}
                        onClick={() => setActive({ ...active, cues: active.cues.filter((x) => x.id !== cue.id) })}
                      />
                    </Space>
                  </div>
                  <Input
                    size="small"
                    value={cue.text}
                    onChange={(e) => updateCue(cue.id, { text: e.target.value })}
                    placeholder="主字幕原文"
                  />
                  {active.style.bilingual && (
                    <Input
                      size="small"
                      value={cue.translation ?? ''}
                      onChange={(e) => updateCue(cue.id, { translation: e.target.value })}
                      placeholder="第二语言译文（可选，可点击上方 AI 批量翻译）"
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottom Full-Width Real Audio Waveform Timeline */}
      <div className="sg-glass" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
          <Space>
            <Button
              size="small"
              type="primary"
              icon={playing ? <PauseCircleOutlined /> : <PlayCircleOutlined />}
              onClick={() => {
                if (!videoRef.current) return;
                if (videoRef.current.paused) void videoRef.current.play();
                else videoRef.current.pause();
              }}
            >
              {playing ? '暂停' : '播放'}
            </Button>
            <span className="vb-mono" style={{ color: 'var(--sg-accent)', fontWeight: 600 }}>
              {fmtTc(currentTime)} / {fmtTc(active.durationSec || 30)}
            </span>
          </Space>
          <span style={{ color: 'var(--sg-text-3)' }}>点击波形任意位置精准定位播放头</span>
        </div>

        <div className="sg-well" style={{ padding: 8, borderRadius: 10 }}>
          <canvas
            ref={waveCanvasRef}
            width={1160}
            height={58}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = (e.clientX - rect.left) / rect.width;
              seekVideo(Math.max(0, ratio * (active.durationSec || 30)));
            }}
            style={{ width: '100%', height: 58, display: 'block', cursor: 'pointer' }}
          />
          {/* Subtitle Track Segments */}
          <div style={{ position: 'relative', height: 28, marginTop: 6 }}>
            {active.cues.map((c) => {
              const total = Math.max(active.durationSec || 30, 1);
              const leftPct = Math.min(98, (c.start / total) * 100);
              const widthPct = Math.max(2.5, Math.min(100 - leftPct, ((c.end - c.start) / total) * 100));
              const sel = c.id === selectedCueId || activeCue?.id === c.id;
              return (
                <div
                  key={c.id}
                  onClick={() => {
                    setSelectedCueId(c.id);
                    seekVideo(c.start);
                  }}
                  title={`${fmtTc(c.start)} - ${fmtTc(c.end)} ${c.text}`}
                  style={{
                    position: 'absolute',
                    left: `${leftPct}%`,
                    width: `${widthPct}%`,
                    top: 0,
                    bottom: 0,
                    borderRadius: 6,
                    padding: '0 6px',
                    fontSize: 11,
                    display: 'flex',
                    alignItems: 'center',
                    overflow: 'hidden',
                    whiteSpace: 'nowrap',
                    cursor: 'pointer',
                    background: sel ? 'var(--sg-accent-soft)' : 'var(--sg-glass-subtle)',
                    border: `1px solid ${sel ? 'var(--sg-accent)' : 'var(--sg-border)'}`,
                    color: sel ? 'var(--sg-accent)' : 'var(--sg-text-2)'
                  }}
                >
                  {c.text}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
