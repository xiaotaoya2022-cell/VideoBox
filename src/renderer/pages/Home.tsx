import { useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Empty,
  Image,
  Input,
  Select,
  Space,
  Tag,
  Typography,
  message
} from 'antd';
import { CloudDownloadOutlined, LinkOutlined } from '@ant-design/icons';
import type { ParseResult, ParseTaskRow } from '../../shared/types';
import { fmtDuration } from '../components/format';

interface ParsedEntry {
  task: ParseTaskRow;
  result: ParseResult;
}

const PLATFORM_LABEL: Record<string, string> = {
  douyin: '抖音',
  bilibili: '哔哩哔哩',
  xhs: '小红书',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  twitter: 'X/Twitter',
  instagram: 'Instagram',
  facebook: 'Facebook',
  kuaishou: '快手',
  vimeo: 'Vimeo',
  direct: '直链',
  generic: '通用'
};

export default function HomePage() {
  const [input, setInput] = useState('');
  const [parsing, setParsing] = useState(false);
  const [entries, setEntries] = useState<ParsedEntry[]>([]);
  const [lastError, setLastError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [messageApi, contextHolder] = message.useMessage();

  async function doParse(urlOverride?: string) {
    const url = (urlOverride ?? input).trim();
    if (!url) return;
    setParsing(true);
    setLastError(null);
    try {
      const { task, result, error } = await window.videobox.parse(url);
      if (error || !result) {
        setLastError(error ?? '解析失败');
        messageApi.error('解析失败');
      } else {
        setEntries((prev) => [{ task, result }, ...prev].slice(0, 20));
        setSelected((prev) => ({ ...prev, [task.id]: 0 }));
        messageApi.success('解析成功');
      }
    } catch (e) {
      setLastError(e instanceof Error ? e.message : String(e));
    } finally {
      setParsing(false);
    }
  }

  async function handlePasteAll() {
    // 多链接逐行批量解析（每行一条）
    const lines = input
      .split(/[\n\s]+/)
      .map((l) => l.trim())
      .filter((l) => /^https?:\/\//i.test(l));
    if (lines.length === 0) {
      messageApi.warning('未检测到有效链接');
      return;
    }
    if (lines.length === 1) {
      await doParse(lines[0]);
      return;
    }
    setParsing(true);
    for (const line of lines.slice(0, 20)) {
      try {
        await doParse(line);
      } catch {
        // 单条失败继续
      }
    }
    setParsing(false);
  }

  async function download(entry: ParsedEntry, variantIndex: number) {
    const res = await window.videobox.createDownload({
      parseTaskId: entry.task.id,
      variantIndex
    });
    if ('error' in res) {
      messageApi.error(res.error);
    } else {
      messageApi.success('已加入下载队列');
    }
  }

  return (
    <div style={{ maxWidth: 960, margin: '0 auto' }}>
      {contextHolder}
      <Card size="small" style={{ marginBottom: 16 }}>
        <Input.TextArea
          rows={3}
          placeholder="粘贴分享链接（支持抖音/B站/小红书/YouTube/X/IG/TikTok 等，可多行批量），Ctrl+Enter 解析"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onPressEnter={(e) => {
            if ((e as unknown as { ctrlKey?: boolean }).ctrlKey) void handlePasteAll();
          }}
        />
        <Space style={{ marginTop: 12 }}>
          <Button
            type="primary"
            icon={<LinkOutlined />}
            loading={parsing}
            onClick={() => void handlePasteAll()}
          >
            解析
          </Button>
          <Button onClick={() => setInput('')} disabled={parsing}>
            清空
          </Button>
        </Space>
        {lastError && (
          <Alert type="error" showIcon style={{ marginTop: 12 }} message={lastError} />
        )}
      </Card>

      {entries.length === 0 ? (
        <Empty description="粘贴链接开始解析" style={{ marginTop: 80 }} />
      ) : (
        entries.map((entry) => {
          const selIdx = selected[entry.task.id] ?? 0;
          const variant = entry.result.variants[selIdx];
          return (
            <Card key={entry.task.id} style={{ marginBottom: 16 }} size="small">
              <div style={{ display: 'flex', gap: 16 }}>
                {entry.result.coverUrl && (
                  <Image
                    src={entry.result.coverUrl}
                    width={180}
                    height={120}
                    style={{ objectFit: 'cover', borderRadius: 6 }}
                    fallback="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4="
                  />
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Typography.Paragraph
                    strong
                    ellipsis={{ rows: 2 }}
                    style={{ marginBottom: 4 }}
                  >
                    {entry.result.title}
                  </Typography.Paragraph>
                  <Space size={8} wrap style={{ marginBottom: 8 }}>
                    <Tag color="blue">
                      {PLATFORM_LABEL[entry.result.platform] ?? entry.result.platform}
                    </Tag>
                    {entry.result.uploader && <Tag>{entry.result.uploader}</Tag>}
                    {entry.result.durationSec != null && (
                      <Tag>{fmtDuration(entry.result.durationSec)}</Tag>
                    )}
                  </Space>
                  <Space size={8} wrap>
                    <Select
                      style={{ minWidth: 220 }}
                      value={selIdx}
                      onChange={(v) =>
                        setSelected((prev) => ({ ...prev, [entry.task.id]: v }))
                      }
                      options={entry.result.variants.map((v, i) => ({
                        value: i,
                        label: `${v.quality} · ${v.ext}${v.sizeBytes ? ` · ${Math.round(v.sizeBytes / 1024 / 1024)}MB` : ''}`
                      }))}
                    />
                    <Button
                      type="primary"
                      icon={<CloudDownloadOutlined />}
                      disabled={!variant}
                      onClick={() => void download(entry, selIdx)}
                    >
                      下载
                    </Button>
                    <Button
                      onClick={async () => {
                        const idxs = entry.result.variants
                          .map((v, i) => (v.quality.toLowerCase() === 'audio' || v.quality.startsWith('image') ? -1 : i))
                          .filter((i) => i >= 0);
                        const res = await window.videobox.createDownloadBatch({
                          parseTaskId: entry.task.id,
                          variantIndexes: idxs.length > 0 ? idxs : [0]
                        });
                        if ('error' in res) messageApi.error(res.error);
                        else messageApi.success(`已批量加入 ${res.length} 个下载任务`);
                      }}
                    >
                      下载全部画质
                    </Button>
                    {entry.result.platform === 'bilibili' && (
                      <Button
                        onClick={async () => {
                          const r = await window.videobox.danmaku(entry.result.canonicalUrl || input);
                          if (r.error) messageApi.error(r.error);
                          else messageApi.success(`弹幕已保存 ${r.count} 条 → ${r.srtPath}`);
                        }}
                      >
                        下载弹幕(SRT)
                      </Button>
                    )}
                  </Space>
                </div>
              </div>
            </Card>
          );
        })
      )}
    </div>
  );
}
