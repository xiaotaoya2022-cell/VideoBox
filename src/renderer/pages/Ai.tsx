import { useEffect, useRef, useState } from 'react';
import {
  App as AntApp,
  Button,
  Card,
  Empty,
  Input,
  Radio,
  Space,
  Spin,
  Tag,
  Typography
} from 'antd';
import { FileAddOutlined, RobotOutlined, SendOutlined } from '@ant-design/icons';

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
  const [file, setFile] = useState('');
  const [provider, setProvider] = useState<'local' | 'cloud'>('local');
  const [transcribing, setTranscribing] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [segments, setSegments] = useState<Segment[]>([]);
  const [providerTag, setProviderTag] = useState('');
  const [summary, setSummary] = useState('');
  const [summarizing, setSummarizing] = useState(false);
  const [question, setQuestion] = useState('');
  const [chatLog, setChatLog] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([]);
  const [chatting, setChatting] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatLog]);

  async function chooseFile() {
    const files = await window.videobox.mediaChooseInput();
    if (files.length > 0) setFile(files[0]);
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
      // 问答：把转写文本作为首条上下文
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
    <div style={{ maxWidth: 960, margin: '0 auto' }}>
      <Card title="语音转写与 AI 理解" size="small" style={{ marginBottom: 16 }}>
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Space size={8} wrap>
            <Button icon={<FileAddOutlined />} onClick={() => void chooseFile()}>
              选择音视频文件
            </Button>
            {file && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis>
                {file}
              </Typography.Text>
            )}
          </Space>
          <Space size={8} wrap>
            <Radio.Group value={provider} onChange={(e) => setProvider(e.target.value)}>
              <Radio value="local">本地 faster-whisper（免费离线）</Radio>
              <Radio value="cloud">云端接口（自己的 Key）</Radio>
            </Radio.Group>
            <Button type="primary" loading={transcribing} onClick={() => void runTranscribe()}>
              开始转写
            </Button>
          </Space>
          {transcribing && <Spin tip="转写中（首次运行会下载模型文件）...">
            <div style={{ height: 12 }} />
          </Spin>}
        </Space>
      </Card>

      {transcript && (
        <Card
          title={
            <Space>
              转写结果
              {providerTag && <Tag color="blue">{providerTag === 'local' ? '本地' : '云端'}</Tag>}
            </Space>
          }
          size="small"
          style={{ marginBottom: 16 }}
          extra={
            <Space>
              <Button size="small" onClick={() => void navigator.clipboard.writeText(transcript)}>
                复制
              </Button>
              <Button size="small" type="primary" loading={summarizing} icon={<RobotOutlined />} onClick={() => void runSummarize()}>
                AI 总结
              </Button>
            </Space>
          }
        >
          <Typography.Paragraph style={{ maxHeight: 200, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
            {transcript}
          </Typography.Paragraph>
          {segments.length > 0 && (
            <div style={{ maxHeight: 180, overflow: 'auto', fontSize: 12, color: '#666' }}>
              {segments.map((s, i) => (
                <div key={i}>
                  [{fmtT(s.start)}→{fmtT(s.end)}] {s.text}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {summary && (
        <Card title="AI 总结" size="small" style={{ marginBottom: 16 }}>
          <Typography.Paragraph style={{ whiteSpace: 'pre-wrap' }}>{summary}</Typography.Paragraph>
        </Card>
      )}

      <Card title="内容问答（基于转写文本）" size="small">
        {chatLog.length === 0 && <Empty description="转写后可对内容提问" image={Empty.PRESENTED_IMAGE_SIMPLE} />}
        {chatLog.map((h, i) => (
          <div key={i} style={{ marginBottom: 8 }}>
            <Tag color={h.role === 'user' ? 'blue' : 'green'}>{h.role === 'user' ? '问' : '答'}</Tag>
            <Typography.Text style={{ whiteSpace: 'pre-wrap' }}>{h.content}</Typography.Text>
          </div>
        ))}
        <div ref={chatEndRef} />
        <Space.Compact style={{ width: '100%', marginTop: 8 }}>
          <Input
            placeholder="针对视频内容提问（需先完成转写）"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onPressEnter={() => void ask()}
            disabled={!transcript || chatting}
          />
          <Button type="primary" icon={<SendOutlined />} loading={chatting} onClick={() => void ask()} disabled={!transcript}>
            提问
          </Button>
        </Space.Compact>
      </Card>
    </div>
  );
}
