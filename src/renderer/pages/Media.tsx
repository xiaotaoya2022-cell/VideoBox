/**
 * 媒体处理工作台（第二轮重设计，DECISIONS D30/D37）：
 * 三段式动线：① 选择源文件（对话框或手动路径）→ ② 选操作与参数（含本地预设）→ ③ 提交入队。
 * 预设存 localStorage（纯前端偏好，不入 SQLite）。
 */
import { useEffect, useMemo, useState } from 'react';
import {
  App as AntApp,
  Button,
  Empty,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Progress,
  Segmented,
  Select,
  Space,
  Tag,
  Typography
} from 'antd';
import { CaretRightOutlined, FileAddOutlined, PauseOutlined, SaveOutlined } from '@ant-design/icons';
import PageContainer from '../components/PageContainer';
import StatusTag from '../components/StatusTag';

interface MediaJobRow {
  id: string;
  op: string;
  label: string;
  output: string;
  status: string;
  progress: number;
  error?: string;
}

interface MediaInfo {
  durationSec: number;
  width: number;
  height: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

type OpGroup = '转换' | '视频' | '音频';

const OPS: Array<{
  op: string;
  label: string;
  group: OpGroup;
  needsAudio2?: boolean;
  needsImage?: boolean;
  needsSub?: boolean;
}> = [
  { op: 'convert', label: '格式转换', group: '转换' },
  { op: 'trim', label: '剪切片段', group: '视频' },
  { op: 'concat', label: '多段合并', group: '视频' },
  { op: 'crop', label: '画面裁剪', group: '视频' },
  { op: 'watermark', label: '加图片水印', group: '视频', needsImage: true },
  { op: 'speed', label: '变速', group: '视频' },
  { op: 'toGif', label: '转 GIF', group: '视频' },
  { op: 'flip', label: '镜像翻转', group: '视频' },
  { op: 'mux', label: '音视频封装', group: '视频', needsAudio2: true },
  { op: 'addSubtitle', label: '烧录字幕', group: '视频', needsSub: true },
  { op: 'image', label: '封面提取', group: '视频' },
  { op: 'extractAudio', label: '提取音频', group: '音频' },
  { op: 'audioMix', label: '两轨混音', group: '音频', needsAudio2: true },
  { op: 'audioPitch', label: '变调', group: '音频' },
  { op: 'audioEqualizer', label: '均衡器', group: '音频' },
  { op: 'audioReverse', label: '音频倒放', group: '音频' },
  { op: 'denoise', label: '降噪', group: '音频' },
  { op: 'vocalRemoval', label: '人声消除', group: '音频' }
];

const DEFAULT_PARAMS: Record<string, number | string> = {
  format: 'mp4',
  speedFactor: 1,
  pitch: 1
};

/** 本地预设（localStorage）：{ [op]: [{ name, params }] } */
type PresetStore = Record<string, Array<{ name: string; params: Record<string, number | string> }>>;
const PRESET_KEY = 'vb_media_presets';

function loadPresets(): PresetStore {
  try {
    return JSON.parse(localStorage.getItem(PRESET_KEY) ?? '{}') as PresetStore;
  } catch {
    return {};
  }
}

function savePresets(store: PresetStore): void {
  localStorage.setItem(PRESET_KEY, JSON.stringify(store));
}

export default function MediaPage() {
  const { message } = AntApp.useApp();
  const [op, setOp] = useState('convert');
  const [inputs, setInputs] = useState<string[]>([]);
  const [manualPath, setManualPath] = useState('');
  const [info, setInfo] = useState<MediaInfo | null>(null);
  const [jobs, setJobs] = useState<MediaJobRow[]>([]);
  const [audio2, setAudio2] = useState('');
  const [imagePath, setImagePath] = useState('');
  const [subPath, setSubPath] = useState('');
  const [params, setParams] = useState<Record<string, number | string>>({ ...DEFAULT_PARAMS });
  const [presets, setPresets] = useState<PresetStore>(loadPresets);
  const [presetName, setPresetName] = useState('');

  const opDef = useMemo(() => OPS.find((o) => o.op === op)!, [op]);

  useEffect(() => {
    void window.videobox.mediaList().then((l) => setJobs(l as MediaJobRow[]));
    const off = window.videobox.onMediaUpdate((job) => {
      const j = job as MediaJobRow;
      setJobs((prev) => {
        const idx = prev.findIndex((r) => r.id === j.id);
        if (idx < 0) return [j, ...prev];
        const next = [...prev];
        next[idx] = j;
        return next;
      });
    });
    return () => {
      off();
    };
  }, []);

  function applyFiles(files: string[]) {
    setInputs(files);
    if (files.length === 1) {
      void window.videobox.mediaProbe(files[0]).then(setInfo);
    } else {
      setInfo(null);
    }
  }

  async function chooseFiles() {
    const files = await window.videobox.mediaChooseInput();
    if (files.length > 0) applyFiles(files);
  }

  function addManualPath() {
    const p = manualPath.trim().replace(/^"|"$/g, '');
    if (!p) return;
    applyFiles([...inputs.filter((x) => x !== p), p]);
    setManualPath('');
  }

  async function submit() {
    if (inputs.length === 0) {
      message.warning('请先选择输入文件');
      return;
    }
    if (opDef.needsAudio2 && !audio2) {
      message.warning('该操作需要第二路音频文件');
      return;
    }
    const inputArg = op === 'concat' ? inputs.join('|') : inputs[0];
    const res = (await window.videobox.mediaRun({
      op,
      input: inputArg,
      audio2: opDef.needsAudio2 ? audio2 : undefined,
      watermarkPath: opDef.needsImage ? imagePath || undefined : undefined,
      subtitlePath: opDef.needsSub ? subPath || undefined : undefined,
      params
    })) as { error?: string };
    if (res?.error) {
      message.error(res.error);
    } else {
      message.success('已加入媒体处理队列');
    }
  }

  function applyPreset(name: string) {
    const p = (presets[op] ?? []).find((x) => x.name === name);
    if (p) setParams({ ...DEFAULT_PARAMS, ...p.params });
  }

  function savePreset() {
    const name = presetName.trim();
    if (!name) {
      message.warning('请输入预设名称');
      return;
    }
    const next: PresetStore = { ...presets, [op]: [...(presets[op] ?? []).filter((x) => x.name !== name), { name, params }] };
    setPresets(next);
    savePresets(next);
    setPresetName('');
    message.success(`预设「${name}」已保存`);
  }

  function removePreset(name: string) {
    const next: PresetStore = { ...presets, [op]: (presets[op] ?? []).filter((x) => x.name !== name) };
    setPresets(next);
    savePresets(next);
  }

  const opOptions = OPS.map((o) => ({ value: o.op, label: `${o.group} · ${o.label}` }));

  return (
    <PageContainer title="媒体处理" subtitle="基于 FFmpeg 的本地转码 / 剪辑 / 音频工作台">
      {/* ① 选择源 */}
      <div className="vb-panel" data-testid="media-stage-source">
        <h3 className="vb-panel-title">① 选择源文件</h3>
        <Space size={8} wrap>
          <Button icon={<FileAddOutlined />} onClick={() => void chooseFiles()}>
            选择文件（可多选用于合并）
          </Button>
          <Input
            data-testid="media-manual-path"
            style={{ width: 380 }}
            placeholder="或直接粘贴文件路径（如 D:/video/a.mp4）"
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
            onPressEnter={addManualPath}
          />
          <Button onClick={addManualPath} disabled={!manualPath.trim()} data-testid="media-add-btn">
            添加
          </Button>
        </Space>
        {inputs.length > 0 && (
          <div style={{ marginTop: 10 }}>
            {inputs.map((f, i) => (
              <Tag
                key={f}
                closable
                onClose={() => {
                  const next = inputs.filter((_, j) => j !== i);
                  applyFiles(next);
                }}
              >
                {f.split(/[\\/]/).pop()}
              </Tag>
            ))}
          </div>
        )}
        {info && info.durationSec > 0 && (
          <div className="vb-text-2" style={{ fontSize: 12, marginTop: 8 }}>
            探针：时长 {info.durationSec.toFixed(1)}s · {info.width}x{info.height} · 视频{' '}
            {info.hasVideo ? '✓' : '✗'} · 音频 {info.hasAudio ? '✓' : '✗'}
          </div>
        )}
      </div>

      {/* ② 操作与参数 */}
      <div className="vb-panel" data-testid="media-stage-ops">
        <h3 className="vb-panel-title">② 选择操作与参数</h3>
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Segmented
            options={['转换', '视频', '音频'] as OpGroup[]}
            value={opDef.group}
            onChange={(g) => {
              const first = OPS.find((o) => o.group === g);
              if (first) setOp(first.op);
            }}
          />
          <Select
            style={{ minWidth: 200 }}
            value={op}
            onChange={setOp}
            options={opOptions.filter((o) => o.label.startsWith(opDef.group))}
          />
          {opDef.needsAudio2 && (
            <Input
              placeholder="第二路音频/视频路径（混音 / 封装）"
              value={audio2}
              onChange={(e) => setAudio2(e.target.value)}
            />
          )}
          {opDef.needsImage && (
            <Input placeholder="水印图片路径（png）" value={imagePath} onChange={(e) => setImagePath(e.target.value)} />
          )}
          {opDef.needsSub && (
            <Input placeholder="字幕文件路径（srt / ass）" value={subPath} onChange={(e) => setSubPath(e.target.value)} />
          )}
          <Space size={12} wrap>
            {op === 'convert' && (
              <Form.Item label="目标格式" style={{ marginBottom: 0 }}>
                <Select
                  style={{ width: 100 }}
                  value={String(params.format)}
                  onChange={(v) => setParams((p) => ({ ...p, format: v }))}
                  options={['mp4', 'mkv', 'webm', 'mov', 'avi', 'mp3', 'm4a', 'gif'].map((f) => ({ value: f, label: f }))}
                />
              </Form.Item>
            )}
            {op === 'trim' && (
              <>
                <Form.Item label="开始(s)" style={{ marginBottom: 0 }}>
                  <InputNumber min={0} value={Number(params.startSec ?? 0)} onChange={(v) => setParams((p) => ({ ...p, startSec: v ?? 0 }))} />
                </Form.Item>
                <Form.Item label="结束(s)" style={{ marginBottom: 0 }}>
                  <InputNumber min={0} value={Number(params.endSec ?? 0)} onChange={(v) => setParams((p) => ({ ...p, endSec: v ?? 0 }))} />
                </Form.Item>
              </>
            )}
            {op === 'crop' && (
              <>
                <Form.Item label="宽" style={{ marginBottom: 0 }}>
                  <InputNumber min={2} value={Number(params.width ?? 640)} onChange={(v) => setParams((p) => ({ ...p, width: v ?? 640 }))} />
                </Form.Item>
                <Form.Item label="高" style={{ marginBottom: 0 }}>
                  <InputNumber min={2} value={Number(params.height ?? 360)} onChange={(v) => setParams((p) => ({ ...p, height: v ?? 360 }))} />
                </Form.Item>
                <Form.Item label="X" style={{ marginBottom: 0 }}>
                  <InputNumber min={0} value={Number(params.x ?? 0)} onChange={(v) => setParams((p) => ({ ...p, x: v ?? 0 }))} />
                </Form.Item>
                <Form.Item label="Y" style={{ marginBottom: 0 }}>
                  <InputNumber min={0} value={Number(params.y ?? 0)} onChange={(v) => setParams((p) => ({ ...p, y: v ?? 0 }))} />
                </Form.Item>
              </>
            )}
            {op === 'speed' && (
              <Form.Item label="倍速(0.25-4)" style={{ marginBottom: 0 }}>
                <InputNumber min={0.25} max={4} step={0.25} value={Number(params.speedFactor ?? 1)} onChange={(v) => setParams((p) => ({ ...p, speedFactor: v ?? 1 }))} />
              </Form.Item>
            )}
            {op === 'flip' && (
              <Form.Item label="方向" style={{ marginBottom: 0 }}>
                <Select
                  style={{ width: 100 }}
                  value={String(params.flipDir ?? 'h')}
                  onChange={(v) => setParams((p) => ({ ...p, flipDir: v }))}
                  options={[{ value: 'h', label: '水平' }, { value: 'v', label: '垂直' }]}
                />
              </Form.Item>
            )}
            {op === 'audioPitch' && (
              <Form.Item label="音调系数(0.5-2)" style={{ marginBottom: 0 }}>
                <InputNumber min={0.5} max={2} step={0.1} value={Number(params.pitch ?? 1)} onChange={(v) => setParams((p) => ({ ...p, pitch: v ?? 1 }))} />
              </Form.Item>
            )}
            {op === 'audioEqualizer' && (
              <>
                <Form.Item label="低音增益(dB)" style={{ marginBottom: 0 }}>
                  <InputNumber min={-20} max={20} value={Number(params.bassDb ?? 0)} onChange={(v) => setParams((p) => ({ ...p, bassDb: v ?? 0 }))} />
                </Form.Item>
                <Form.Item label="高音增益(dB)" style={{ marginBottom: 0 }}>
                  <InputNumber min={-20} max={20} value={Number(params.trebleDb ?? 0)} onChange={(v) => setParams((p) => ({ ...p, trebleDb: v ?? 0 }))} />
                </Form.Item>
              </>
            )}
            {op === 'image' && (
              <Form.Item label="截取时刻(s)" style={{ marginBottom: 0 }}>
                <InputNumber min={0} value={Number(params.atSec ?? 0)} onChange={(v) => setParams((p) => ({ ...p, atSec: v ?? 0 }))} />
              </Form.Item>
            )}
          </Space>
          {/* 预设条 */}
          <Space size={8} wrap>
            {(presets[op] ?? []).map((p) => (
              <Tag key={p.name} closable onClose={() => removePreset(p.name)} onClick={() => applyPreset(p.name)} style={{ cursor: 'pointer' }}>
                {p.name}
              </Tag>
            ))}
            <Input
              size="small"
              style={{ width: 140 }}
              placeholder="预设名称"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              onPressEnter={savePreset}
            />
            <Button size="small" icon={<SaveOutlined />} onClick={savePreset}>
              存为预设
            </Button>
          </Space>
        </Space>
      </div>

      {/* ③ 提交与队列 */}
      <div className="vb-panel" data-testid="media-stage-queue">
        <Space style={{ width: '100%', justifyContent: 'space-between' }}>
          <h3 className="vb-panel-title" style={{ margin: 0 }}>
            ③ 处理队列
          </h3>
          <Button type="primary" icon={<CaretRightOutlined />} onClick={() => void submit()} data-testid="media-run">
            开始处理
          </Button>
        </Space>
        {jobs.length === 0 ? (
          <Empty description="暂无处理任务" style={{ marginTop: 16 }} />
        ) : (
          jobs.map((j) => (
            <div key={j.id} className="vb-rise" style={{ padding: '10px 0', borderBottom: '1px solid var(--vb-border)' }}>
              <Space size={8} style={{ width: '100%', justifyContent: 'space-between' }}>
                <Space size={8}>
                  <StatusTag status={j.status} label={j.label} />
                  <Typography.Text style={{ fontSize: 12 }} ellipsis={{ tooltip: j.output }}>
                    {j.output.split(/[\\/]/).pop()}
                  </Typography.Text>
                </Space>
                {(j.status === 'running' || j.status === 'pending') && (
                  <Popconfirm title="取消该任务？" onConfirm={() => void window.videobox.mediaCancel(j.id)}>
                    <Button size="small" danger icon={<PauseOutlined />} />
                  </Popconfirm>
                )}
              </Space>
              <Progress
                percent={Math.round(j.progress)}
                size="small"
                status={j.status === 'failed' ? 'exception' : j.status === 'done' ? 'success' : 'active'}
              />
              {(j.status === 'running' || j.status === 'pending') && (
                <div className="vb-text-3 vb-pulse" style={{ fontSize: 12 }}>
                  处理中…
                </div>
              )}
              {j.error && (
                <Typography.Text type="danger" style={{ fontSize: 12 }}>
                  {j.error}
                </Typography.Text>
              )}
            </div>
          ))
        )}
      </div>
    </PageContainer>
  );
}
