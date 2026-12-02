/**
 * 转写 / AI（第二轮重设计，DECISIONS D33/D34/D37）：
 * - 双入口：文件转写（本地 whisper 或云端）与 粘贴文本 直接进入 AI 理解；
 * - 转写结果可保存 TXT / 复制；手动路径输入兼容自动化与长路径场景；
 * - AI 服务状态提示（未配置时如实提示而非报错）。
 */
import { useEffect, useRef, useState } from 'react';
import {
  App as AntApp,
  Button,
  Empty,
  Input,
  Radio,
  Segmented,
  Space,
  Spin,
  Tag,
  Typography
} from 'antd';
import {
  CopyOutlined,
  FileAddOutlined,
  FileTextOutlined,
  RobotOutlined,
  SendOutlined
} from '@ant-design/icons';
import type { AppSettings } from '../../shared/types';
import PageContainer from '../components/PageContainer';

interface Segment {
  start: number;
  end: number;
  text: string;
}

function fmtT(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

export default function AiPage() {
  const { message } = AntApp.useApp();
  const [sourceMode, setSourceMode] = useState<'file' | 'paste'>('file');
  const [file, setFile] = useState('');
  const [manualPath, setManualPath] = useState('');
  const [provider, setProvider] = useState<'local' | 'cloud'>('local');
  const [transcribing, setTranscribing] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [pasted, setPasted] = useState('');
  const [segments, setSegments] = useState<Segment[]>([]);
  const [providerTag, setProviderTag] = useState('');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [summary, setSummary] = useState('');
  const [summarizing, setSummarizing] = useState(false);
  const [question, setQuestion] = useState('');
  const [chatLog, setChatLog] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([]);
  const [chatting, setChatting] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatLog]);

  useEffect(() => {
    void window.videobox.getSettings().then(setSettings);
  }, []);

  const llmReady = !!settings?.llmBaseUrl;

  async function chooseFile() {
    const files = await window.videobox.mediaChooseInput();
    if (files.length > 0) setFile(files[0]);
  }

  function useManualPath() {
    const p = manualPath.trim().replace(/^"|"$/g, '');
    if (p) {
      setFile(p);
      setManualPath('');
    }
  }

  async function runTranscribe() {
    if (!file) {
      message.warning('请先选择音视频文件');
      return;
    }
    setTranscribing(true);
    setTranscript('');
    setSegments([]);
    try {
      const r = await window.videobox.transcribe({ file, provider });
      if (r.error) {
        message.error(r.error);
      } else {
        setTranscript(r.text ?? '');
        setSegments(r.segments ?? []);
        setProviderTag(r.provider ?? '');
        message.success('转写完成');
      }
    } finally {
      setTranscribing(false);
    }
  }

  function usePasted() {
    const t = pasted.trim();
    if (!t) {
      message.warning('请先粘贴文本');
      return;
    }
    setTranscript(t);
    setSegments([]);
    setProviderTag('pasted');
    message.success('已载入文本，可直接总结或提问');
  }

  async function saveTranscript() {
    if (!transcript) return;
    const res = await window.videobox.saveTextAsset({
      title: `转写-${new Date().toISOString().slice(0, 10)}`,
      content: transcript
    });
    if (res.ok) message.success(`已保存：${res.path}`);
    else message.error('保存失败');
  }

  async function runSummarize() {
    if (!transcript) {
      message.warning('请先完成转写或粘贴文本');
      return;
    }
    setSummarizing(true);
    try {
      const r = await window.videobox.aiChat([
        { role: 'system', content: 'summarize' },
        { role: 'user', content: transcript }
      ]);
      if (r.error) message.error(r.error);
      else setSummary(r.text ?? '');
    } finally {
      setSummarizing(false);
    }
  }

  async function ask() {
    const q = question.trim();
    if (!q || !transcript) {
      message.warning('需要先有转写文本，再输入问题');
      return;
    }
    const history = [...chatLog, { role: 'user' as const, content: q }];
    setChatLog(history);
    setQuestion('');
    setChatting(true);
    try {
      const r = await window.videobox.aiChat([
        { role: 'system', content: 'answer' },
        { role: 'user', content: transcript.slice(0, 12000) },
        ...history.slice(-6).map((h) => ({ role: h.role, content: h.content }))
      ]);
      if (r.error) message.error(r.error);
      setChatLog([...history, { role: 'assistant', content: r.text ?? '（无回答）' }]);
    } finally {
      setChatting(false);
    }
  }

  return (
    <PageContainer title="转写 / AI" subtitle="语音转文字，或直接粘贴文本做总结与问答">
      {/* ① 内容来源 */}
      <div className="vb-panel" data-testid="ai-source">
        <h3 className="vb-panel-title">① 内容来源</h3>
        <Segmented
          options={[
            { label: '音视频转写', value: 'file' },
            { label: '粘贴文本', value: 'paste' }
          ]}
          value={sourceMode}
          onChange={(v) => setSourceMode(v as 'file' | 'paste')}
        />
        {sourceMode === 'file' ? (
          <Space direction="vertical" size={12} style={{ width: '100%', marginTop: 12 }}>
            <Space size={8} wrap>
              <Button icon={<FileAddOutlined />} onClick={() => void chooseFile()}>
                选择音视频文件
              </Button>
              <Input
                data-testid="ai-manual-path"
                style={{ width: 340 }}
                placeholder="或直接粘贴文件路径"
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
                onPressEnter={useManualPath}
              />
              <Button onClick={useManualPath} disabled={!manualPath.trim()}>
                使用
              </Button>
            </Space>
            {file && (
              <div className="vb-mono vb-text-2" data-testid="ai-file-chosen">
                {file}
              </div>
            )}
            <Space size={8} wrap>
              <Radio.Group
                value={provider}
                onChange={(e) => setProvider(e.target.value as 'local' | 'cloud')}
              >
                <Radio value="local">本地 faster-whisper（免费离线）</Radio>
                <Radio value="cloud">云端接口（自己的 Key）</Radio>
              </Radio.Group>
              <Button
                type="primary"
                loading={transcribing}
                disabled={!file}
                onClick={() => void runTranscribe()}
                data-testid="ai-transcribe-btn"
              >
                开始转写
              </Button>
            </Space>
          </Space>
        ) : (
          <Space direction="vertical" size={8} style={{ width: '100%', marginTop: 12 }}>
            <Input.TextArea
              data-testid="ai-paste-area"
              rows={5}
              placeholder="粘贴任意文本（访谈、课程、字幕……），载入后即可总结 / 问答"
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
            />
            <Button type="primary" onClick={usePasted} data-testid="ai-paste-load">
              载入文本
            </Button>
          </Space>
        )}
        {transcribing && (
          <Spin tip="转写中（首次运行会下载模型文件）…">
            <div style={{ height: 12 }} />
          </Spin>
        )}
      </div>

      {/* ② 转写/文本结果 */}
      {transcript && (
        <div className="vb-panel vb-rise" data-testid="ai-transcript">
          <Space style={{ width: '100%', justifyContent: 'space-between' }}>
            <Space size={8}>
              <h3 className="vb-panel-title" style={{ margin: 0 }}>
                文本内容
              </h3>
              {providerTag && (
                <Tag color="processing">
                  {providerTag === 'local' ? '本地转写' : providerTag === 'cloud' ? '云端转写' : '粘贴文本'}
                </Tag>
              )}
            </Space>
            <Space size={6}>
              <Button size="small" icon={<CopyOutlined />} onClick={() => void navigator.clipboard.writeText(transcript)}>
                复制
              </Button>
              <Button size="small" icon={<FileTextOutlined />} onClick={() => void saveTranscript()} data-testid="ai-save-txt">
                保存 TXT
              </Button>
              <Button
                size="small"
                type="primary"
                loading={summarizing}
                icon={<RobotOutlined />}
                onClick={() => void runSummarize()}
                data-testid="ai-summarize-btn"
              >
                AI 总结
              </Button>
            </Space>
          </Space>
          <Typography.Paragraph style={{ maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap', marginTop: 12 }}>
            {transcript}
          </Typography.Paragraph>
          {segments.length > 0 && (
            <div style={{ maxHeight: 180, overflow: 'auto', fontSize: 12 }} className="vb-text-2 vb-mono">
              {segments.map((s, i) => (
                <div key={i}>
                  [{fmtT(s.start)}→{fmtT(s.end)}] {s.text}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ③ AI 理解 */}
      {(summary || chatLog.length > 0 || llmReady) && (
        <div className="vb-panel" data-testid="ai-understand" style={{ marginTop: 16 }}>
          <Space style={{ width: '100%', justifyContent: 'space-between' }}>
            <h3 className="vb-panel-title" style={{ margin: 0 }}>
              ③ AI 理解
            </h3>
            <span className="vb-text-3" style={{ fontSize: 12 }}>
              {llmReady ? 'AI 服务已配置' : 'AI 服务未配置（设置 → AI 服务）'}
            </span>
          </Space>
          {summary && (
            <div className="vb-panel vb-rise" style={{ marginTop: 12, background: 'var(--vb-panel-2)' }}>
              <b>AI 总结</b>
              <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>
                {summary}
              </Typography.Paragraph>
            </div>
          )}
          <div style={{ marginTop: 12 }}>
            {chatLog.length === 0 && (
              <Empty description="基于上方文本提问" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            )}
            {chatLog.map((h, i) => (
              <div key={i} style={{ marginBottom: 8 }}>
                <Tag color={h.role === 'user' ? 'processing' : 'success'}>{h.role === 'user' ? '问' : '答'}</Tag>
                <Typography.Text style={{ whiteSpace: 'pre-wrap' }}>{h.content}</Typography.Text>
              </div>
            ))}
            <div ref={chatEndRef} />
            <Space.Compact style={{ width: '100%', marginTop: 8 }}>
              <Input
                placeholder="针对内容提问（需先有文本）"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onPressEnter={() => void ask()}
                disabled={!transcript || chatting}
                data-testid="ai-question"
              />
              <Button
                type="primary"
                icon={<SendOutlined />}
                loading={chatting}
                onClick={() => void ask()}
                disabled={!transcript}
                data-testid="ai-ask-btn"
              >
                提问
              </Button>
            </Space.Compact>
          </div>
        </div>
      )}
    </PageContainer>
  );
}
