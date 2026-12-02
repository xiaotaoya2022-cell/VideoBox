/**
 * 解析下载主页（第二轮重设计，DECISIONS D24/D25/D26/D27）：
 * - 输入容错：整段分享文本自动提取链接；
 * - 解析透明度：实时计时 + 平台预判 + 失败重试卡；
 * - 产物矩阵：逐画质 下载 / 复制直链，封面与文案资产，批量入队；
 * - 站点矩阵：8 平台外链（默认浏览器打开，不做内嵌浏览器）。
 */
import { useRef, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Descriptions,
  Image,
  Input,
  Skeleton,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography
} from 'antd';
import {
  CloudDownloadOutlined,
  CopyOutlined,
  FileTextOutlined,
  LinkOutlined,
  PictureOutlined,
  ReloadOutlined
} from '@ant-design/icons';
import type { ParseResult, ParseTaskRow, Variant } from '../../shared/types';
import PageContainer from '../components/PageContainer';
import { fmtBytes, fmtDuration, isTaskError } from '../components/format';
import { copyText } from '../utils/clipboard';
import { extractUrls, firstUrl, platformFromUrl } from '../utils/extract';

interface ParsedEntry {
  task: ParseTaskRow;
  result: ParseResult;
}

/** 站点矩阵（D27）：展示用清单，点击走系统默认浏览器 */
const SITE_MATRIX: Array<{ label: string; url: string }> = [
  { label: '抖音', url: 'https://www.douyin.com/' },
  { label: '哔哩哔哩', url: 'https://www.bilibili.com/' },
  { label: '小红书', url: 'https://www.xiaohongshu.com/' },
  { label: '快手', url: 'https://www.kuaishou.com/' },
  { label: 'YouTube', url: 'https://www.youtube.com/' },
  { label: 'X / Twitter', url: 'https://x.com/' },
  { label: 'Instagram', url: 'https://www.instagram.com/' },
  { label: 'TikTok', url: 'https://www.tiktok.com/' }
];

const ENGINE_LABEL: Record<string, string> = {
  ytdlp: 'yt-dlp',
  direct: '直链',
  douyinApi: '解析服务',
  m3u8: 'M3U8',
  aria2: 'Aria2'
};

export default function HomePage() {
  const { message } = AntApp.useApp();
  const [input, setInput] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parseSeconds, setParseSeconds] = useState(0);
  const [entries, setEntries] = useState<ParsedEntry[]>([]);
  const [lastError, setLastError] = useState<{ url: string; message: string } | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const detectedUrls = extractUrls(input);
  const previewPlatform = detectedUrls.length > 0 ? platformFromUrl(detectedUrls[0]) : null;

  function startTimer() {
    setParseSeconds(0);
    timerRef.current = setInterval(() => setParseSeconds((s) => s + 1), 1000);
  }
  function stopTimer() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  async function doParse(urlOverride?: string) {
    const url = (urlOverride ?? firstUrl(input) ?? input.trim()).trim();
    if (!url) {
      message.warning('请粘贴包含链接的分享文本');
      return;
    }
    setParsing(true);
    setLastError(null);
    startTimer();
    try {
      const { task, result, error } = await window.videobox.parse(url);
      if (error || !result) {
        setLastError({ url, message: error ?? '解析失败' });
        message.error('解析失败：' + (error ?? '未知错误'));
      } else {
        setEntries((prev) => [{ task, result }, ...prev].slice(0, 20));
        message.success(`解析成功：${result.title.slice(0, 30)}`);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setLastError({ url, message: msg });
    } finally {
      stopTimer();
      setParsing(false);
    }
  }

  /** 多链接批量（分享文本含多条时） */
  async function parseAll() {
    const urls = extractUrls(input);
    if (urls.length <= 1) {
      await doParse(urls[0]);
      return;
    }
    let ok = 0;
    for (const u of urls.slice(0, 10)) {
      setParsing(true);
      try {
        const { result, error } = await window.videobox.parse(u);
        if (result && !error) {
          setEntries((prev) =>
            [{ task: { id: '', status: 'done' } as ParseTaskRow, result }, ...prev].slice(0, 20)
          );
          ok += 1;
        }
      } catch {
        // 单条失败继续
      }
    }
    setParsing(false);
    message.info(`批量解析完成：成功 ${ok} / ${Math.min(urls.length, 10)} 条`);
  }

  async function download(entry: ParsedEntry, variantIndex: number) {
    const res = await window.videobox.createDownload({
      parseTaskId: entry.task.id,
      variantIndex
    });
    if (isTaskError(res)) message.error(res.error);
    else message.success(`已加入下载队列：${(res as { title: string }).title}`);
  }

  async function saveCover(entry: ParsedEntry) {
    const res = await window.videobox.saveCoverAsset(entry.task.id);
    if (isTaskError(res)) message.error(res.error);
    else message.success('封面已加入下载队列');
  }

  async function saveText(entry: ParsedEntry) {
    const r = entry.result;
    const lines = [
      `标题：${r.title}`,
      r.uploader ? `作者：${r.uploader}` : null,
      `链接：${r.canonicalUrl}`,
      r.description ? `\n简介：\n${r.description}` : '\n（该内容未提供简介）'
    ].filter(Boolean);
    const res = await window.videobox.saveTextAsset({ title: r.title, content: lines.join('\n') });
    if (res.ok) message.success(`文案已保存：${res.path}`);
    else message.error('保存失败');
  }

  async function copyVariantLink(v: Variant) {
    const ok = await copyText(v.url);
    if (ok) message.success('直链已复制');
    else message.error('复制失败');
  }

  /** 产物矩阵行：画质变体 + 封面伪行 */
  function matrixRows(entry: ParsedEntry): Array<{ key: string; v?: Variant; cover?: boolean }> {
    const rows: Array<{ key: string; v?: Variant; cover?: boolean }> = entry.result.variants.map(
      (v, i) => ({ key: `v${i}`, v })
    );
    if (entry.result.coverUrl) rows.push({ key: 'cover', cover: true });
    return rows;
  }

  return (
    <PageContainer
      title="解析下载"
      subtitle="粘贴链接或整段分享文本，自动提取地址并识别平台"
    >
      {/* 输入区 */}
      <div className="vb-panel">
        <Input.TextArea
          data-testid="parse-input"
          rows={3}
          placeholder="粘贴分享文本或链接（支持抖音 / B站 / 小红书 / YouTube / X / TikTok 等），Ctrl+Enter 开始解析"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onPressEnter={(e) => {
            if ((e as unknown as { ctrlKey?: boolean }).ctrlKey) void parseAll();
          }}
        />
        <Space style={{ marginTop: 12 }} align="center">
          <Button
            type="primary"
            icon={<LinkOutlined />}
            loading={parsing}
            onClick={() => void parseAll()}
            data-testid="parse-btn"
          >
            开始解析
          </Button>
          <Button onClick={() => setInput('')} disabled={parsing || !input}>
            清空
          </Button>
          {detectedUrls.length > 0 && (
            <span className="vb-text-3" data-testid="detect-count">
              识别到 {detectedUrls.length} 条链接
              {previewPlatform && previewPlatform.key !== 'unknown'
                ? ` · 预判平台：${previewPlatform.label}`
                : ''}
            </span>
          )}
        </Space>
      </div>

      {/* 解析透明度：实时计时骨架（D26） */}
      {parsing && (
        <div className="vb-panel vb-rise" data-testid="parse-progress">
          <Space size={12}>
            <span className="vb-dot live" style={{ background: 'var(--vb-accent)' }} />
            <span>
              解析中 · 已用时 <b data-testid="parse-timer">{parseSeconds}s</b>
              {previewPlatform && ` · 目标平台：${previewPlatform.label}`}
            </span>
          </Space>
          <Skeleton active paragraph={{ rows: 2 }} style={{ marginTop: 12 }} />
          <div className="vb-text-3" style={{ fontSize: 12 }}>
            首次解析新视频可能需要 10–30 秒（提取格式清单）
          </div>
        </div>
      )}

      {/* 失败卡：如实报错 + 重试 */}
      {lastError && !parsing && (
        <Alert
          data-testid="parse-failed"
          className="vb-rise"
          type="error"
          showIcon
          style={{ marginTop: 16 }}
          message="解析失败"
          description={
            <Space direction="vertical" size={6}>
              <span className="vb-text-2" style={{ fontSize: 13 }}>{lastError.message}</span>
              <span className="vb-text-3" style={{ fontSize: 12 }}>
                已按引擎链尝试解析（解析失败会如实报告，不做反爬对抗）
              </span>
              <Button
                icon={<ReloadOutlined />}
                size="small"
                data-testid="retry-btn"
                onClick={() => void doParse(lastError.url)}
              >
                重试解析
              </Button>
            </Space>
          }
        />
      )}

      {/* 结果卡 */}
      {entries.map((entry, idx) => {
        const r = entry.result;
        const plat = platformFromUrl(r.canonicalUrl || r.platform);
        const coverOk = !!r.coverUrl;
        return (
          <div
            key={`${entry.task.id || 'e'}-${idx}`}
            className="vb-panel vb-rise"
            data-testid="result-card"
            style={{ marginTop: 16 }}
          >
            <div style={{ display: 'flex', gap: 16 }}>
              {r.coverUrl && (
                <Image
                  src={r.coverUrl}
                  width={200}
                  height={126}
                  style={{ objectFit: 'cover', borderRadius: 8, flex: 'none' }}
                  fallback="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4="
                />
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <Typography.Paragraph strong ellipsis={{ rows: 2 }} style={{ marginBottom: 6, fontSize: 15 }}>
                  {r.title}
                </Typography.Paragraph>
                <Space size={6} wrap style={{ marginBottom: 10 }}>
                  <Tag color="processing">{plat.label}</Tag>
                  {r.uploader && <Tag>{r.uploader}</Tag>}
                  {r.durationSec != null && <Tag>{fmtDuration(r.durationSec)}</Tag>}
                  {r.videoId && (
                    <Tooltip title={`内容 ID：${r.videoId}`}>
                      <Tag className="vb-mono">{String(r.videoId).slice(0, 16)}</Tag>
                    </Tooltip>
                  )}
                </Space>
                {r.description && (
                  <Typography.Paragraph
                    type="secondary"
                    ellipsis={{ rows: 2, expandable: true, symbol: '展开简介' }}
                    style={{ marginBottom: 8, fontSize: 12 }}
                  >
                    {r.description}
                  </Typography.Paragraph>
                )}
                <Space size={8} wrap>
                  <Button icon={<FileTextOutlined />} size="small" onClick={() => void saveText(entry)} data-testid="save-text">
                    保存文案
                  </Button>
                  <Button
                    size="small"
                    onClick={async () => {
                      const idxs = r.variants
                        .map((v, i) => (v.quality.toLowerCase() === 'audio' ? -1 : i))
                        .filter((i) => i >= 0);
                      const res = await window.videobox.createDownloadBatch({
                        parseTaskId: entry.task.id,
                        variantIndexes: idxs.length > 0 ? idxs : [0]
                      });
                      if ('error' in res) message.error(res.error);
                      else message.success(`已批量加入 ${res.length} 个下载任务`);
                    }}
                  >
                    下载全部画质
                  </Button>
                  {r.platform === 'bilibili' && (
                    <Button
                      size="small"
                      onClick={async () => {
                        const res = await window.videobox.danmaku(r.canonicalUrl);
                        if (res.error) message.error(res.error);
                        else message.success(`弹幕已保存 ${res.count} 条 → ${res.srtPath}`);
                      }}
                    >
                      下载弹幕 (SRT)
                    </Button>
                  )}
                </Space>
              </div>
            </div>

            {/* 产物矩阵：逐画质操作（D25） */}
            <Table
              size="small"
              style={{ marginTop: 14 }}
              pagination={false}
              rowKey="key"
              data-testid="variant-table"
              columns={[
                { title: '画质', dataIndex: 'q', key: 'q', width: 130 },
                { title: '格式', dataIndex: 'ext', key: 'ext', width: 80 },
                { title: '大小', dataIndex: 'size', key: 'size', width: 90 },
                { title: '引擎', dataIndex: 'engine', key: 'engine', width: 100 },
                { title: '操作', dataIndex: 'ops', key: 'ops' }
              ]}
              dataSource={matrixRows(entry).map((row) =>
                row.cover
                  ? {
                      key: row.key,
                      q: '封面',
                      ext: 'jpg',
                      size: '-',
                      engine: '直链',
                      ops: (
                        <Space size={6}>
                          <Button size="small" icon={<PictureOutlined />} onClick={() => void saveCover(entry)} data-testid="save-cover">
                            保存封面
                          </Button>
                          <Button size="small" icon={<CopyOutlined />} onClick={() => void copyText(r.coverUrl ?? '')}>
                            复制封面链接
                          </Button>
                        </Space>
                      )
                    }
                  : {
                      key: row.key,
                      q: row.v?.quality ?? '-',
                      ext: row.v?.ext ?? '-',
                      size: fmtBytes(row.v?.sizeBytes),
                      engine: ENGINE_LABEL[row.v?.engine ?? ''] ?? row.v?.engine ?? '-',
                      ops: (
                        <Space size={6}>
                          <Button
                            type="primary"
                            size="small"
                            icon={<CloudDownloadOutlined />}
                            onClick={() => void download(entry, r.variants.findIndex((x) => x === row.v))}
                            data-testid={`variant-download-${row.key}`}
                          >
                            下载
                          </Button>
                          <Button
                            size="small"
                            icon={<CopyOutlined />}
                            onClick={() => void copyVariantLink(row.v as Variant)}
                            data-testid={`copy-link-${row.key}`}
                          >
                            复制直链
                          </Button>
                        </Space>
                      )
                    }
              )}
            />
            <div className="vb-text-3" style={{ fontSize: 12, marginTop: 8 }}>
              源地址：<span className="vb-mono">{r.canonicalUrl}</span>
            </div>
          </div>
        );
      })}

      {/* 空态引导：站点矩阵 */}
      {entries.length === 0 && !parsing && !lastError && (
        <div className="vb-panel vb-fade" style={{ marginTop: 16 }} data-testid="site-matrix">
          <h3 className="vb-panel-title">支持的站点</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {SITE_MATRIX.map((s) => (
              <Button
                key={s.label}
                size="small"
                onClick={() => {
                  void window.videobox.openExternal(s.url).then((res) => {
                    if (!res.ok) message.error(res.error ?? '打开失败');
                  });
                }}
              >
                {s.label}
              </Button>
            ))}
          </div>
          <div className="vb-text-3" style={{ fontSize: 12, marginTop: 10 }}>
            以上站点可直接粘贴分享链接解析；其他站点粘贴视频直链通常也能下载。
          </div>
        </div>
      )}
    </PageContainer>
  );
}
