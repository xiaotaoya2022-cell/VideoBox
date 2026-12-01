import { useEffect, useMemo, useState } from 'react';
import {
  App as AntApp,
  Button,
  Card,
  Empty,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Progress,
  Select,
  Space,
  Tag,
  Typography
} from 'antd';
import { CaretRightOutlined, FileAddOutlined, PauseOutlined } from '@ant-design/icons';
import { fmtEta, fmtSpeed } from '../components/format';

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

const OPS: Array<{ op: string; label: string; group: string; needsAudio2?: boolean; needsImage?: boolean; needsSub?: boolean }> = [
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

const STATUS_COLOR: Record<string, string> = {
  pending: 'default',
  running: 'processing',
  done: 'success',
  failed: 'error',
  canceled: 'default'
};

export default function MediaPage() {
  const { message } = AntApp.useApp();
  const [op, setOp] = useState('convert');
  const [inputs, setInputs] = useState<string[]>([]);
  const [info, setInfo] = useState<MediaInfo | null>(null);
  const [jobs, setJobs] = useState<MediaJobRow[]>([]);
  const [audio2, setAudio2] = useState('');
  const [imagePath, setImagePath] = useState('');
  const [subPath, setSubPath] = useState('');
  const [params, setParams] = useState<Record<string, number | string>>({ format: 'mp4', speedFactor: 1, pitch: 1 });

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

  async function chooseFiles() {
    const files = await window.videobox.mediaChooseInput();
    setInputs(files);
    if (files.length === 1) {
      setInfo(await window.videobox.mediaProbe(files[0]));
    } else {
      setInfo(null);
    }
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

  return (
    <div style={{ maxWidth: 980, margin: '0 auto' }}>
      <Card title="媒体处理工作台（FFmpeg）" size="small" style={{ marginBottom: 16 }}>
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Space size={8} wrap>
            <Button icon={<FileAddOutlined />} onClick={() => void chooseFiles()}>
              选择文件（可多选用于合并）
            </Button>
            <Select style={{ minWidth: 160 }} value={op} onChange={setOp} options={OPS.map((o) => ({ value: o.op, label: `${o.group} · ${o.label}` }))} />
          </Space>
          {inputs.length > 0 && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis>
              {inputs.map((i) => i.split(/[\\/]/).pop()).join(' | ')}
            </Typography.Text>
          )}
          {info && info.durationSec > 0 && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              时长 {info.durationSec.toFixed(1)}s · {info.width}x{info.height} · 视频 {info.hasVideo ? '✓' : '✗'} 音频{' '}
              {info.hasAudio ? '✓' : '✗'}
            </Typography.Text>
          )}
          {opDef.needsAudio2 && (
            <Input placeholder="第二路音频/视频路径（混音/封装）" value={audio2} onChange={(e) => setAudio2(e.target.value)} />
          )}
          {opDef.needsImage && <Input placeholder="水印图片路径（png）" value={imagePath} onChange={(e) => setImagePath(e.target.value)} />}
          {opDef.needsSub && <Input placeholder="字幕文件路径（srt/ass）" value={subPath} onChange={(e) => setSubPath(e.target.value)} />}
          <Space size={12} wrap>
            {op === 'convert' && (
              <Form.Item label="目标格式" style={{ marginBottom: 0 }}>
                <Select style={{ width: 100 }} value={String(params.format)} onChange={(v) => setParams((p) => ({ ...p, format: v }))} options={['mp4', 'mkv', 'webm', 'mov', 'avi', 'mp3', 'm4a', 'gif'].map((f) => ({ value: f, label: f }))} />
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
                <Select style={{ width: 100 }} value={String(params.flipDir ?? 'h')} onChange={(v) => setParams((p) => ({ ...p, flipDir: v }))} options={[{ value: 'h', label: '水平' }, { value: 'v', label: '垂直' }]} />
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
            <Button type="primary" onClick={() => void submit()}>
              开始处理
            </Button>
          </Space>
        </Space>
      </Card>

      <Card title="处理队列" size="small">
        {jobs.length === 0 ? (
          <Empty description="暂无处理任务" />
        ) : (
          jobs.map((j) => (
            <div key={j.id} style={{ padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
              <Space size={8} style={{ width: '100%', justifyContent: 'space-between' }}>
                <Space size={8}>
                  <Tag color={STATUS_COLOR[j.status] ?? 'default'}>{j.label}</Tag>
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
              <Progress percent={Math.round(j.progress)} size="small" status={j.status === 'failed' ? 'exception' : j.status === 'done' ? 'success' : 'active'} />
              {j.error && (
                <Typography.Text type="danger" style={{ fontSize: 12 }}>
                  {j.error}
                </Typography.Text>
              )}
            </div>
          ))
        )}
      </Card>
    </div>
  );
}
