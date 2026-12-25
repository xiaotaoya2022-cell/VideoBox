/**
 * 音视频工具空间（Spatial Glass）：
 * 1. 批处理工作台：三栏玻璃 IDE（素材池 | 18+ 项能力矩阵 & 多步 Pipeline 串联 | 参数/方案预设/结果查看）
 * 2. 音视频合并：视频轨 + 音频轨无损封装
 * 3. 音频图片合并：多图 + 音频 + 单图时长 + 720P/1080P/竖屏合成视频
 * 4. AI 视频去文字：火山引擎 BYOK + 本地截帧拉框 Delogo 双引擎 + 历史记录
 * 5. AI 视频擦除：火山引擎 BYOK + 本地截帧拉框 Delogo 双引擎 + 历史记录
 */
import { useEffect, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Checkbox,
  Empty,
  Input,
  InputNumber,
  Progress,
  Select,
  Slider,
  Space,
  Tag
} from 'antd';
import {
  DeleteOutlined,
  FolderOpenOutlined,
  MergeCellsOutlined,
  PictureOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  ScissorOutlined,
  SettingOutlined,
  UploadOutlined
} from '@ant-design/icons';
import type { AiMediaTaskRow, MediaOpName } from '../../shared/types';
import { useAppStore, vbMediaUrl } from '../theme';
import { fmtDuration, isTaskError } from '../components/format';
import StatusTag from '../components/StatusTag';

type AvTab = 'workbench' | 'mux' | 'audioImage' | 'detext' | 'erase';

interface MediaItem {
  path: string;
  name: string;
  checked: boolean;
  info?: { durationSec: number; width: number; height: number; hasVideo: boolean; hasAudio: boolean };
}

interface SavedPreset {
  name: string;
  op: MediaOpName;
  params: Record<string, unknown>;
}

const PRESETS_KEY = 'videobox_av_presets_v2';

const OP_CATALOG: Array<{ op: MediaOpName; label: string; desc: string; group: string }> = [
  { op: 'convert', label: '格式转换', desc: 'MP4 / MKV / MOV / WebM', group: '常用' },
  { op: 'compress', label: '视频压缩', desc: 'CRF 控体积 · H.264/H.265', group: '常用' },
  { op: 'extractAudio', label: '提取音频', desc: 'MP3 / M4A / WAV / FLAC', group: '常用' },
  { op: 'separateAv', label: '音视频分离', desc: '同时拆出无声视频与独立音频', group: '常用' },
  { op: 'reencode', label: '编码转换', desc: 'H.264 ↔ H.265 / VP9', group: '常用' },
  { op: 'trim', label: '剪切片段', desc: '起止秒无损极速截取', group: '视频' },
  { op: 'concat', label: '视频拼接', desc: '多段素材首尾合并', group: '视频' },
  { op: 'crop', label: '画面裁剪', desc: '按宽高与坐标裁切画面', group: '视频' },
  { op: 'speed', label: '倍速调整', desc: '0.25x ~ 4x 音画同步调速', group: '视频' },
  { op: 'toGif', label: '转 GIF 动图', desc: '自适应调色板高质量动图', group: '视频' },
  { op: 'flip', label: '画面翻转', desc: '水平镜像 / 垂直翻转', group: '视频' },
  { op: 'denoise', label: '音频降噪', desc: 'FFmpeg 频域降噪滤镜', group: '音频' },
  { op: 'vocalRemoval', label: '人声分离', desc: '消人声保留伴奏', group: '音频' },
  { op: 'audioPitch', label: '音频变调', desc: '0.5x ~ 2x 音高调节', group: '音频' },
  { op: 'audioEqualizer', label: '均衡器 EQ', desc: '低频/高频增益调节', group: '音频' },
  { op: 'audioReverse', label: '音频倒放', desc: '声轨倒序导出', group: '音频' },
  { op: 'image', label: '截取封面帧', desc: '按秒截取高清 JPG', group: '视频' }
];

export default function AvToolsSpace() {
  const { message } = AntApp.useApp();
  const { t, subTab, navigate, handoff, clearHandoff, mediaJobs, settings } = useAppStore();

  const [tab, setTab] = useState<AvTab>((subTab as AvTab) || 'workbench');

  // Workbench 3-column state
  const [pool, setPool] = useState<MediaItem[]>([]);
  const [manualPath, setManualPath] = useState('');
  const [selectedOp, setSelectedOp] = useState<MediaOpName>('convert');
  const [opGroup, setOpGroup] = useState<string>('全部');
  const [rightTab, setRightTab] = useState<'params' | 'results'>('params');
  const [params, setParams] = useState<Record<string, unknown>>({
    format: 'mp4',
    crf: 23,
    vcodec: 'libx264',
    resolution: 'source',
    audioFormat: 'mp3',
    startSec: 0,
    endSec: 10,
    speedFactor: 1.5,
    flipDir: 'h',
    pitch: 1.2,
    bassDb: 4,
    trebleDb: 2,
    atSec: 1,
    width: 640,
    height: 360,
    x: 0,
    y: 0
  });
  const [pipeline, setPipeline] = useState<Array<{ op: MediaOpName; label: string; params: Record<string, unknown> }>>([]);
  const [presets, setPresets] = useState<SavedPreset[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(PRESETS_KEY) || '[]') as SavedPreset[];
    } catch {
      return [];
    }
  });
  const [presetName, setPresetName] = useState('');
  const [runningBatch, setRunningBatch] = useState(false);

  // Mux tab
  const [muxVideo, setMuxVideo] = useState('');
  const [muxAudio, setMuxAudio] = useState('');

  // Audio + Image Mux tab
  const [imgMuxImages, setImgMuxImages] = useState<string[]>([]);
  const [imgMuxAudio, setImgMuxAudio] = useState('');
  const [secPerImage, setSecPerImage] = useState(3);
  const [imgMuxRes, setImgMuxRes] = useState('720p');

  // AI Detext & Erase tabs
  const [eraseVideo, setEraseVideo] = useState('');
  const [eraseFrame, setEraseFrame] = useState('');
  const [eraseEngine, setEraseEngine] = useState<'local' | 'volcengine'>('local');
  const [eraseEncode, setEraseEncode] = useState<'quality' | 'speed'>('quality');
  const [boxX, setBoxX] = useState(40);
  const [boxY, setBoxY] = useState(40);
  const [boxW, setBoxW] = useState(220);
  const [boxH, setBoxH] = useState(64);
  const [eraseSubTab, setEraseSubTab] = useState<'run' | 'history'>('run');
  const [eraseRunning, setEraseRunning] = useState(false);
  const [eraseHistory, setEraseHistory] = useState<AiMediaTaskRow[]>([]);

  const volcConfigured = Boolean(settings?.providers?.volcengine?.enabled && (settings.providers.volcengine.apiKey || settings.providers.volcengine.accessKeyId));

  const loadEraseHistory = async (kind: 'video_detext' | 'video_erase') => {
    try {
      setEraseHistory(await window.videobox.listAiMediaTasks(kind));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (subTab && ['workbench', 'mux', 'audioImage', 'detext', 'erase'].includes(subTab)) {
      setTab(subTab as AvTab);
    }
  }, [subTab]);

  useEffect(() => {
    if (tab === 'detext') void loadEraseHistory('video_detext');
    if (tab === 'erase') void loadEraseHistory('video_erase');
  }, [tab]);

  const addFilesToPool = async (paths: string[]) => {
    const unique = paths.filter((p) => p && !pool.some((m) => m.path === p));
    if (unique.length === 0) return;
    const added: MediaItem[] = unique.map((p) => ({
      path: p,
      name: p.split(/[\\/]/).pop() || p,
      checked: true
    }));
    setPool((prev) => [...prev, ...added]);
    for (const item of added) {
      const info = await window.videobox.mediaProbe(item.path).catch(() => undefined);
      if (info) {
        setPool((prev) => prev.map((x) => (x.path === item.path ? { ...x, info } : x)));
      }
    }
  };

  useEffect(() => {
    if (!handoff || handoff.target !== 'avtools') return;
    if (handoff.subTab && ['workbench', 'mux', 'audioImage', 'detext', 'erase'].includes(handoff.subTab)) {
      setTab(handoff.subTab as AvTab);
    }
    if (handoff.filePath) {
      void addFilesToPool([handoff.filePath]);
    }
    clearHandoff();
  }, [handoff]);

  const runBatchOrPipeline = async () => {
    const selected = pool.filter((m) => m.checked);
    if (selected.length === 0) {
      message.warning('请先导入并勾选至少 1 个音视频素材');
      return;
    }
    setRunningBatch(true);
    setRightTab('results');
    try {
      if (pipeline.length > 0) {
        let ok = 0;
        for (const m of selected) {
          const r = await window.videobox.mediaRunPipeline({
            input: m.path,
            steps: pipeline.map((st) => ({ op: st.op, params: st.params }))
          });
          if (r.ok) ok += 1;
          else message.error(`${m.name} 流水线失败：${r.error}`);
        }
        if (ok > 0) message.success(`多步 Pipeline 已完成（${ok}/${selected.length} 个素材）`);
      } else if (selectedOp === 'concat') {
        if (selected.length < 2) {
          message.warning('视频拼接至少需要勾选 2 个文件');
          return;
        }
        const r = await window.videobox.mediaRun({
          op: 'concat',
          input: selected.map((s) => s.path).join('|'),
          params
        });
        if (isTaskError(r)) message.error(r.error);
        else message.success('已提交拼接任务');
      } else {
        let ok = 0;
        for (const m of selected) {
          const r = await window.videobox.mediaRun({ op: selectedOp, input: m.path, params });
          if (isTaskError(r)) message.error(`${m.name}: ${r.error}`);
          else ok += 1;
        }
        if (ok > 0) message.success(`已提交 ${ok} 项批处理作业`);
      }
    } finally {
      setRunningBatch(false);
    }
  };

  const savePreset = () => {
    const name = presetName.trim();
    if (!name) {
      message.warning('请输入方案名称');
      return;
    }
    const next = [...presets.filter((p) => p.name !== name), { name, op: selectedOp, params: { ...params } }];
    setPresets(next);
    localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
    setPresetName('');
    message.success(`已保存方案：${name}`);
  };

  const runVideoErase = async (kind: 'video_detext' | 'video_erase') => {
    if (!eraseVideo) {
      message.warning('请先上传或选择目标视频文件');
      return;
    }
    setEraseRunning(true);
    try {
      const res = await window.videobox.runAiMediaTask({
        kind,
        sourcePath: eraseVideo,
        params: {
          engine: eraseEngine,
          encodeMode: eraseEncode,
          x: boxX,
          y: boxY,
          w: boxW,
          h: boxH
        }
      });
      await loadEraseHistory(kind);
      if (res.status === 'done') {
        message.success(`处理完成：${res.outputPath}`);
        setEraseSubTab('history');
      } else {
        message.error(res.error || '处理失败');
      }
    } finally {
      setEraseRunning(false);
    }
  };

  const pickVideoForErase = async () => {
    const f = await window.videobox.chooseFiles({
      title: '选择视频文件',
      extensions: ['mp4', 'mov', 'avi', 'mkv', 'webm'],
      multi: false
    });
    if (!f[0]) return;
    setEraseVideo(f[0]);
    const frame = await window.videobox.mediaExtractFrame(f[0], 1);
    if (frame.ok && frame.path) setEraseFrame(frame.path);
  };

  const visibleOps = OP_CATALOG.filter((o) => opGroup === '全部' || o.group === opGroup);

  return (
    <div className="sg-container">
      <div className="sg-space-head">
        <div>
          <h1 className="sg-title">{t('音视频工具箱', 'Audio & Video Studio')}</h1>
          <p className="sg-subtitle">
            {t('三栏批处理 + 多步 Pipeline 串联 + 音视频/图音合成 + 云端/本地双引擎去文字擦除', '3-column batch IDE, multi-step pipelines, muxers & dual-engine watermark removal')}
          </p>
        </div>
        <div className="sg-subtabs">
          {(
            [
              ['workbench', '批处理工作台'],
              ['mux', '音视频合并'],
              ['audioImage', '音频图片合并'],
              ['detext', 'AI 视频去文字'],
              ['erase', 'AI 视频擦除']
            ] as Array<[AvTab, string]>
          ).map(([id, label]) => (
            <button key={id} className={`sg-subtab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* ================= TAB 1: 三栏批处理工作台 ================= */}
      {tab === 'workbench' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gap: 12, alignItems: 'stretch', flex: '1 1 0', minHeight: 0 }}>
          {/* Col 1: 素材池 */}
          <div className="sg-glass sg-list-card" style={{ gridColumn: 'span 3', padding: 16, gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <span style={{ fontWeight: 650, fontSize: 13.5 }}>
                {t('素材池', 'Media Pool')} <span className="vb-num" style={{ color: 'var(--sg-text-3)' }}>{pool.length}</span>
              </span>
              <Space size={4}>
                <Button
                  size="small"
                  icon={<UploadOutlined />}
                  onClick={async () => {
                    const files = await window.videobox.mediaChooseInput();
                    await addFilesToPool(files);
                  }}
                >
                  添加
                </Button>
                {pool.length > 0 && (
                  <Button size="small" danger icon={<DeleteOutlined />} onClick={() => setPool([])} />
                )}
              </Space>
            </div>

            <Space.Compact size="small" style={{ width: '100%' }}>
              <Input
                allowClear
                placeholder="粘贴本地路径回车添加"
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
                onPressEnter={() => {
                  if (manualPath.trim()) {
                    void addFilesToPool([manualPath.trim()]);
                    setManualPath('');
                  }
                }}
              />
              <Button
                onClick={() => {
                  if (manualPath.trim()) {
                    void addFilesToPool([manualPath.trim()]);
                    setManualPath('');
                  }
                }}
              >
                +
              </Button>
            </Space.Compact>

            <div className="sg-list-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {pool.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="点击「添加」导入多文件批处理" />
              ) : (
                pool.map((m) => (
                  <div key={m.path} className="sg-well" data-vb-list-row="true" style={{ padding: '8px 10px', borderRadius: 9, fontSize: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Checkbox
                        checked={m.checked}
                        onChange={(e) =>
                          setPool((prev) => prev.map((x) => (x.path === m.path ? { ...x, checked: e.target.checked } : x)))
                        }
                      />
                      <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                        {m.name}
                      </span>
                      <DeleteOutlined
                        style={{ color: 'var(--sg-text-3)', cursor: 'pointer' }}
                        onClick={() => setPool((prev) => prev.filter((x) => x.path !== m.path))}
                      />
                    </div>
                    {m.info && (
                      <div className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)', paddingLeft: 24, marginTop: 3 }}>
                        {fmtDuration(m.info.durationSec)} · {m.info.width}×{m.info.height}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Col 2: 能力矩阵 & 多步 Pipeline */}
          <div className="sg-glass sg-list-card" style={{ gridColumn: 'span 5', padding: 16, gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <span style={{ fontWeight: 650, fontSize: 13.5 }}>{t('能力矩阵', 'Capability Matrix')} <span className="vb-num" style={{ color: 'var(--sg-text-3)' }}>{OP_CATALOG.length}</span></span>
              <Space size={4}>
                {['全部', '常用', '视频', '音频'].map((g) => (
                  <span key={g} className={opGroup === g ? 'sg-badge-accent' : 'sg-chip'} onClick={() => setOpGroup(g)}>
                    {g}
                  </span>
                ))}
              </Space>
            </div>

            <div className="sg-list-scroll" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, alignContent: 'start' }}>
              {visibleOps.map((item) => {
                const active = selectedOp === item.op;
                return (
                  <div
                    key={item.op}
                    onClick={() => setSelectedOp(item.op)}
                    className="sg-well sg-card-hover"
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      borderColor: active ? 'var(--sg-accent-border)' : undefined,
                      background: active ? 'var(--sg-blue-soft)' : undefined
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontWeight: 600, fontSize: 13 }}>{item.label}</span>
                      <span style={{ fontSize: 11, color: 'var(--sg-text-3)' }}>{item.group}</span>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--sg-text-2)', marginTop: 3 }}>{item.desc}</div>
                  </div>
                );
              })}
            </div>

            {/* Multi-Step Pipeline Builder */}
            <div className="sg-well" style={{ padding: 12, borderRadius: 10, display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--sg-surface)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                <span style={{ fontWeight: 600 }}>多步串联 Pipeline（选填，留空则执行当前单步）</span>
                <Space size={6}>
                  <Button
                    size="small"
                    icon={<PlusOutlined />}
                    onClick={() => {
                      const meta = OP_CATALOG.find((o) => o.op === selectedOp);
                      setPipeline((prev) => [...prev, { op: selectedOp, label: meta?.label || selectedOp, params: { ...params } }]);
                    }}
                  >
                    追加当前步骤
                  </Button>
                  {pipeline.length > 0 && (
                    <Button size="small" onClick={() => setPipeline([])}>清空</Button>
                  )}
                </Space>
              </div>
              {pipeline.length === 0 ? (
                <div style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
                  示例：先「音频降噪」→ 再「视频压缩」→ 再「提取音频」，一次批量跑完。
                </div>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  {pipeline.map((st, idx) => (
                    <span key={idx} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Tag
                        closable
                        style={{ margin: 0, background: 'var(--sg-blue-soft)', color: 'var(--sg-accent)', borderColor: 'var(--sg-accent-border)' }}
                        onClose={() => setPipeline((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        {idx + 1}. {st.label}
                      </Tag>
                      {idx < pipeline.length - 1 && <span>→</span>}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Col 3: 参数预设与执行结果 */}
          <div className="sg-glass sg-list-card" style={{ gridColumn: 'span 4', padding: 16, justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 650, fontSize: 13.5 }}>{t('参数与执行', 'Params & Run')}</span>
                <div className="sg-subtabs">
                  <button className={`sg-subtab ${rightTab === 'params' ? 'active' : ''}`} onClick={() => setRightTab('params')} style={{ padding: '3px 10px', fontSize: 12 }}>
                    {t('参数', 'Params')}
                  </button>
                  <button className={`sg-subtab ${rightTab === 'results' ? 'active' : ''}`} onClick={() => setRightTab('results')} style={{ padding: '3px 10px', fontSize: 12 }}>
                    {t('结果', 'Results')} ({mediaJobs.length})
                  </button>
                </div>
              </div>

              {rightTab === 'params' ? (
                <div className="sg-list-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12.5 }}>
                  {/* Preset selector */}
                  <div className="sg-well" style={{ padding: 10, borderRadius: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <Select
                      size="small"
                      placeholder="套用已保存方案（自定义）"
                      allowClear
                      style={{ width: '100%' }}
                      onChange={(name) => {
                        const hit = presets.find((p) => p.name === name);
                        if (hit) {
                          setSelectedOp(hit.op);
                          setParams((prev) => ({ ...prev, ...hit.params }));
                          message.success(`已套用方案：${hit.name}`);
                        }
                      }}
                      options={presets.map((p) => ({ value: p.name, label: `${p.name} (${p.op})` }))}
                    />
                    <Space.Compact size="small" style={{ width: '100%' }}>
                      <Input allowClear placeholder="新方案名" value={presetName} onChange={(e) => setPresetName(e.target.value)} />
                      <Button icon={<SaveOutlined />} onClick={savePreset}>存为方案</Button>
                    </Space.Compact>
                  </div>

                  {/* Dynamic params for selectedOp */}
                  {(selectedOp === 'convert' || selectedOp === 'reencode') && (
                    <>
                      <div>
                        <div style={{ marginBottom: 4, color: 'var(--sg-text-2)' }}>目标格式</div>
                        <Select
                          style={{ width: '100%' }}
                          value={String(params.format)}
                          onChange={(v) => setParams({ ...params, format: v })}
                          options={[
                            { value: 'mp4', label: 'MP4（通用兼容最佳）' },
                            { value: 'mkv', label: 'MKV（多轨封装）' },
                            { value: 'mov', label: 'MOV（剪辑友好）' },
                            { value: 'webm', label: 'WebM（网页轻量）' }
                          ]}
                        />
                      </div>
                      <div>
                        <div style={{ marginBottom: 4, color: 'var(--sg-text-2)' }}>视频编码器</div>
                        <Select
                          style={{ width: '100%' }}
                          value={String(params.vcodec)}
                          onChange={(v) => setParams({ ...params, vcodec: v })}
                          options={[
                            { value: 'libx264', label: 'H.264 (AVC)' },
                            { value: 'libx265', label: 'H.265 (HEVC · 体积更小)' }
                          ]}
                        />
                      </div>
                    </>
                  )}

                  {selectedOp === 'compress' && (
                    <>
                      <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--sg-text-2)' }}>
                          <span>画质等级 CRF（越小越清晰）</span>
                          <span className="vb-mono" style={{ color: 'var(--sg-accent)' }}>{Number(params.crf)}</span>
                        </div>
                        <Slider min={16} max={32} value={Number(params.crf)} onChange={(v) => setParams({ ...params, crf: v })} />
                      </div>
                      <div>
                        <div style={{ marginBottom: 4, color: 'var(--sg-text-2)' }}>目标分辨率</div>
                        <Select
                          style={{ width: '100%' }}
                          value={String(params.resolution)}
                          onChange={(v) => setParams({ ...params, resolution: v })}
                          options={[
                            { value: 'source', label: '保持原始分辨率' },
                            { value: '1080p', label: '1080P (1920×1080)' },
                            { value: '720p', label: '720P (1280×720)' },
                            { value: 'vertical_1080', label: '竖屏 9:16 (1080×1920)' }
                          ]}
                        />
                      </div>
                    </>
                  )}

                  {selectedOp === 'extractAudio' && (
                    <div>
                      <div style={{ marginBottom: 4, color: 'var(--sg-text-2)' }}>输出音频格式</div>
                      <Select
                        style={{ width: '100%' }}
                        value={String(params.audioFormat)}
                        onChange={(v) => setParams({ ...params, audioFormat: v })}
                        options={[
                          { value: 'mp3', label: 'MP3 (192kbps)' },
                          { value: 'm4a', label: 'M4A (AAC)' },
                          { value: 'wav', label: 'WAV（无损 PCM）' },
                          { value: 'flac', label: 'FLAC（无损压缩）' }
                        ]}
                      />
                    </div>
                  )}

                  {selectedOp === 'trim' && (
                    <Space>
                      <span>起(s) <InputNumber min={0} value={Number(params.startSec)} onChange={(v) => setParams({ ...params, startSec: v ?? 0 })} /></span>
                      <span>止(s) <InputNumber min={1} value={Number(params.endSec)} onChange={(v) => setParams({ ...params, endSec: v ?? 10 })} /></span>
                    </Space>
                  )}

                  {selectedOp === 'speed' && (
                    <div>
                      <div style={{ marginBottom: 4 }}>倍速：{Number(params.speedFactor)}x</div>
                      <Slider min={0.25} max={4} step={0.25} value={Number(params.speedFactor)} onChange={(v) => setParams({ ...params, speedFactor: v })} />
                    </div>
                  )}

                  {selectedOp === 'flip' && (
                    <Select
                      style={{ width: '100%' }}
                      value={String(params.flipDir)}
                      onChange={(v) => setParams({ ...params, flipDir: v })}
                      options={[
                        { value: 'h', label: '水平镜像翻转' },
                        { value: 'v', label: '垂直上下翻转' }
                      ]}
                    />
                  )}
                </div>
              ) : (
                <div className="sg-list-scroll" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {mediaJobs.length === 0 ? (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无处理结果" />
                  ) : (
                    mediaJobs.slice(0, 15).map((j) => (
                      <div key={j.id} className="sg-well" data-vb-list-row="true" style={{ padding: 10, fontSize: 12 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontWeight: 600 }}>{j.label}</span>
                          <StatusTag status={j.status} />
                        </div>
                        <div className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)', marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {j.output.split(/[\\/]/).pop()}
                        </div>
                        {j.status === 'running' && <Progress percent={Math.round(j.progress)} size="small" />}
                        {j.status === 'done' && (
                          <Button size="small" type="link" style={{ padding: 0, marginTop: 4 }} onClick={() => void window.videobox.showInFolder(j.output)}>
                            打开所在目录
                          </Button>
                        )}
                        {j.error && <div style={{ color: 'var(--sg-err)', marginTop: 2 }}>{j.error}</div>}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Button
                onClick={async () => {
                  const failed = mediaJobs.filter((j) => j.status === 'failed');
                  if (failed.length === 0) {
                    message.info('当前没有失败项');
                    return;
                  }
                  for (const f of failed) {
                    await window.videobox.mediaRun({ op: f.op, input: f.inputs[0] });
                  }
                  message.success(`已重试 ${failed.length} 个失败项`);
                }}
              >
                重试失败项 ({mediaJobs.filter((j) => j.status === 'failed').length})
              </Button>
              <button className="sg-primary-btn" disabled={runningBatch} onClick={() => void runBatchOrPipeline()} style={{ width: '100%', padding: '10px 16px' }}>
                <PlayCircleOutlined /> {pipeline.length > 0 ? `运行 ${pipeline.length} 步 Pipeline` : '开始批量处理'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: 音视频合并 ================= */}
      {tab === 'mux' && (
        <div className="sg-glass" style={{ maxWidth: 'min(1080px, 100%)', margin: '0 auto', padding: 24, display: 'flex', flexDirection: 'column', gap: 16, flex: '1 1 0', minHeight: 0, overflowY: 'auto' }}>
          <div>
            <span className="sg-badge-accent">AUDIO + VIDEO</span>
            <h2 style={{ margin: '8px 0 4px', fontSize: 20 }}>音视频合并</h2>
            <div style={{ fontSize: 13, color: 'var(--sg-text-2)' }}>选择视频轨道和音频轨道后，无损直出封装为单个 MP4 文件。</div>
          </div>
          <div className="sg-well" style={{ padding: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div>
              <div style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>视频轨道</div>
              <div className="vb-mono" style={{ fontSize: 13, marginTop: 4 }}>{muxVideo || '未选择任何视频文件'}</div>
            </div>
            <Button
              type="primary"
              onClick={async () => {
                const f = await window.videobox.chooseFiles({ title: '选择视频', extensions: ['mp4', 'mkv', 'mov', 'webm'], multi: false });
                if (f[0]) setMuxVideo(f[0]);
              }}
            >
              选择视频
            </Button>
          </div>
          <div className="sg-well" style={{ padding: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div>
              <div style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>音频轨道</div>
              <div className="vb-mono" style={{ fontSize: 13, marginTop: 4 }}>{muxAudio || '未选择任何音频文件'}</div>
            </div>
            <Button
              type="primary"
              onClick={async () => {
                const f = await window.videobox.chooseFiles({ title: '选择音频', extensions: ['mp3', 'm4a', 'aac', 'wav', 'flac'], multi: false });
                if (f[0]) setMuxAudio(f[0]);
              }}
            >
              选择音频
            </Button>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              className="sg-primary-btn"
              disabled={!muxVideo || !muxAudio}
              onClick={async () => {
                const r = await window.videobox.mediaRun({ op: 'mux', input: muxVideo, audio2: muxAudio });
                if (isTaskError(r)) message.error(r.error);
                else message.success('已开始音视频无损合并，可在灵动岛查看进度');
              }}
            >
              <MergeCellsOutlined /> 合并导出
            </button>
          </div>
        </div>
      )}

      {/* ================= TAB 3: 音频图片合并 ================= */}
      {tab === 'audioImage' && (
        <div className="sg-glass" style={{ maxWidth: 'min(1080px, 100%)', margin: '0 auto', padding: 24, display: 'flex', flexDirection: 'column', gap: 16, flex: '1 1 0', minHeight: 0, overflowY: 'auto' }}>
          <div>
            <span className="sg-badge-accent">AUDIO + IMAGE</span>
            <h2 style={{ margin: '8px 0 4px', fontSize: 20 }}>音频图片合并</h2>
            <div style={{ fontSize: 13, color: 'var(--sg-text-2)' }}>选择单张或多张图片与背景音频，配置切换时长与横/竖屏分辨率，一键合成 MP4 视频。</div>
          </div>
          <div className="sg-well" style={{ padding: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div>
              <div style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>图片轨道（已选 {imgMuxImages.length} 张）</div>
              <div className="vb-mono" style={{ fontSize: 12, marginTop: 4 }}>
                {imgMuxImages.length > 0 ? imgMuxImages.map((x) => x.split(/[\\/]/).pop()).join(' · ') : '未选择任何图片文件'}
              </div>
            </div>
            <Button
              type="primary"
              icon={<PictureOutlined />}
              onClick={async () => {
                const f = await window.videobox.chooseFiles({ title: '选择图片（可多选）', extensions: ['png', 'jpg', 'jpeg', 'webp'], multi: true });
                if (f.length) setImgMuxImages(f);
              }}
            >
              选择图片
            </Button>
          </div>
          <div className="sg-well" style={{ padding: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div>
              <div style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>音频轨道</div>
              <div className="vb-mono" style={{ fontSize: 12.5, marginTop: 4 }}>{imgMuxAudio || '未选择任何音频文件'}</div>
            </div>
            <Button
              type="primary"
              onClick={async () => {
                const f = await window.videobox.chooseFiles({ title: '选择音频', extensions: ['mp3', 'm4a', 'aac', 'wav'], multi: false });
                if (f[0]) setImgMuxAudio(f[0]);
              }}
            >
              选择音频
            </Button>
          </div>
          <div className="sg-well" style={{ padding: 16, display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'center' }}>
            <span>
              每张图片时长：<InputNumber min={1} max={120} value={secPerImage} onChange={(v) => setSecPerImage(v ?? 3)} style={{ width: 76 }} /> 秒
            </span>
            <span>
              视频分辨率：
              <Select
                value={imgMuxRes}
                onChange={setImgMuxRes}
                style={{ width: 200 }}
                options={[
                  { value: '720p', label: '720P (1280×720)' },
                  { value: '1080p', label: '1080P (1920×1080)' },
                  { value: 'vertical_1080', label: '竖屏 1080P (1080×1920)' },
                  { value: 'vertical_720', label: '竖屏 720P (720×1280)' }
                ]}
              />
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              className="sg-primary-btn"
              disabled={imgMuxImages.length === 0 || !imgMuxAudio}
              onClick={async () => {
                const r = await window.videobox.mediaRun({
                  op: 'audioImageMux',
                  input: imgMuxImages[0],
                  audio2: imgMuxAudio,
                  params: { images: imgMuxImages, secPerImage, resolution: imgMuxRes }
                });
                if (isTaskError(r)) message.error(r.error);
                else message.success('已开始合成音频图片视频');
              }}
            >
              合并生成视频
            </button>
          </div>
        </div>
      )}

      {/* ================= TAB 4 & 5: AI 视频去文字 / AI 视频擦除 ================= */}
      {(tab === 'detext' || tab === 'erase') && (
        <div className="sg-glass" style={{ maxWidth: 'min(1240px, 100%)', margin: '0 auto', padding: 22, display: 'flex', flexDirection: 'column', gap: 16, flex: '1 1 0', minHeight: 0, overflowY: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <span className="sg-badge-ai">{tab === 'detext' ? 'AI 视频去文字' : 'AI 视频擦除'}</span>
              <h2 style={{ margin: '6px 0 2px', fontSize: 20 }}>
                {tab === 'detext' ? '智能去除视频文字、烧录字幕与文字水印' : '擦除视频台标水印与多余元素'}
              </h2>
            </div>
            <div className="sg-subtabs">
              <button className={`sg-subtab ${eraseSubTab === 'run' ? 'active' : ''}`} onClick={() => setEraseSubTab('run')}>
                开始处理
              </button>
              <button className={`sg-subtab ${eraseSubTab === 'history' ? 'active' : ''}`} onClick={() => setEraseSubTab('history')}>
                历史记录 ({eraseHistory.length})
              </button>
            </div>
          </div>

          {eraseEngine === 'volcengine' && !volcConfigured && (
            <Alert
              type="warning"
              showIcon
              message="尚未配置火山引擎 API Key（或可切换为「本地拉框免费引擎」立即去水印）"
              action={
                <Button size="small" icon={<SettingOutlined />} onClick={() => navigate('settings', 'providers')}>
                  前往设置
                </Button>
              }
            />
          )}

          {eraseSubTab === 'run' ? (
            <>
              <div className="sg-well" style={{ padding: 20, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                <Button type="primary" icon={<UploadOutlined />} onClick={() => void pickVideoForErase()}>
                  选择 / 上传视频文件（MP4 / MOV / AVI）
                </Button>
                <span className="vb-mono" style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>
                  {eraseVideo || '选择视频后将自动抽取参考帧，便于预览定位水印/字幕框'}
                </span>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'center', justifyContent: 'space-between' }}>
                <Space wrap>
                  <span>
                    执行引擎：
                    <Select
                      size="small"
                      value={eraseEngine}
                      onChange={setEraseEngine}
                      style={{ width: 205 }}
                      options={[
                        { value: 'local', label: '本地免费引擎（可视化拉框 Delogo）' },
                        { value: 'volcengine', label: '火山引擎云端 AI（需配置 Key）' }
                      ]}
                    />
                  </span>
                  <span>
                    编码模式：
                    <Select
                      size="small"
                      value={eraseEncode}
                      onChange={setEraseEncode}
                      style={{ width: 120 }}
                      options={[
                        { value: 'quality', label: '画质优先' },
                        { value: 'speed', label: '速度优先' }
                      ]}
                    />
                  </span>
                </Space>
                <button
                  className="sg-primary-btn"
                  disabled={eraseRunning || !eraseVideo}
                  onClick={() => void runVideoErase(tab === 'detext' ? 'video_detext' : 'video_erase')}
                >
                  <ScissorOutlined /> {eraseRunning ? '擦除处理中…' : '立即执行擦除'}
                </button>
              </div>

              {eraseEngine === 'local' && (
                <div className="sg-well" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', fontSize: 12.5 }}>
                    <span>擦除区域像素坐标：</span>
                    <span>X <InputNumber size="small" min={1} value={boxX} onChange={(v) => setBoxX(v ?? 20)} style={{ width: 72 }} /></span>
                    <span>Y <InputNumber size="small" min={1} value={boxY} onChange={(v) => setBoxY(v ?? 20)} style={{ width: 72 }} /></span>
                    <span>宽 W <InputNumber size="small" min={10} value={boxW} onChange={(v) => setBoxW(v ?? 200)} style={{ width: 78 }} /></span>
                    <span>高 H <InputNumber size="small" min={10} value={boxH} onChange={(v) => setBoxH(v ?? 60)} style={{ width: 78 }} /></span>
                  </div>
                  {eraseFrame && (
                    <div style={{ position: 'relative', display: 'inline-block', maxWidth: '100%' }}>
                      <img src={vbMediaUrl(eraseFrame)} alt="" style={{ maxHeight: 300, borderRadius: 10, display: 'block' }} />
                      <div
                        style={{
                          position: 'absolute',
                          left: Math.min(boxX, 240),
                          top: Math.min(boxY, 180),
                          width: Math.min(boxW, 240),
                          height: Math.min(boxH, 100),
                          border: '2px solid var(--sg-err)',
                          background: 'rgba(251, 113, 133, 0.22)',
                          pointerEvents: 'none',
                          borderRadius: 4
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button size="small" icon={<ReloadOutlined />} onClick={() => void loadEraseHistory(tab === 'detext' ? 'video_detext' : 'video_erase')}>
                  刷新
                </Button>
              </div>
              {eraseHistory.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无视频擦除任务记录" />
              ) : (
                eraseHistory.map((row) => (
                  <div key={row.id} className="sg-well" data-vb-list-row="true" style={{ padding: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div>
                      <div style={{ fontWeight: 600 }}>{row.title}</div>
                      <div className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
                        {row.outputPath || row.error || '处理中'}
                      </div>
                    </div>
                    <Space>
                      <StatusTag status={row.status} />
                      {row.outputPath && (
                        <Button size="small" icon={<FolderOpenOutlined />} onClick={() => void window.videobox.showInFolder(row.outputPath!)}>
                          目录
                        </Button>
                      )}
                      <Button
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        onClick={async () => {
                          await window.videobox.deleteAiMediaTask(row.id);
                          await loadEraseHistory(tab === 'detext' ? 'video_detext' : 'video_erase');
                        }}
                      />
                    </Space>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
