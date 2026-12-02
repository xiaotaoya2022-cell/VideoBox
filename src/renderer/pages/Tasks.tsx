/**
 * 任务中心（第二轮重设计，DECISIONS D26/D28/D29）：
 * - 分面统计条：全部 / 视频音频 / 图片封面 / 字幕，一键筛选；
 * - 时间线元数据：创建时间、完成耗时、来源平台；
 * - 快动作：失败重下（redo）、打开目录、复制路径；
 * - 解析记录区：解析历史（D26 透明度闭环）。
 */
import { useEffect, useMemo, useState } from 'react';
import {
  App as AntApp,
  Button,
  Empty,
  Popconfirm,
  Progress,
  Segmented,
  Space,
  Table,
  Tooltip,
  Typography
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CaretRightOutlined,
  CopyOutlined,
  DeleteOutlined,
  FolderOpenOutlined,
  PauseOutlined,
  ReloadOutlined,
  RedoOutlined
} from '@ant-design/icons';
import type { DownloadTaskRow, ParseTaskRow } from '../../shared/types';
import PageContainer from '../components/PageContainer';
import StatusTag from '../components/StatusTag';
import { STATUS_LABEL, fmtBytes, fmtEta, fmtSpeed, isTaskError, statusIsTerminal } from '../components/format';

type Facet = 'all' | 'media' | 'image' | 'subtitle';

const FACETS: Array<{ key: Facet; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'media', label: '视频 / 音频' },
  { key: 'image', label: '图片 / 封面' },
  { key: 'subtitle', label: '字幕' }
];

function asRow(v: DownloadTaskRow & { removed?: boolean }): DownloadTaskRow | null {
  if (v.removed) return null;
  return v;
}

function facetOf(row: DownloadTaskRow): Exclude<Facet, 'all'> {
  if (row.fileType === 'image' || row.fileType === 'cover') return 'image';
  if (row.fileType === 'subtitle') return 'subtitle';
  return 'media';
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtDurationMs(ms: number): string {
  if (ms <= 0) return '-';
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}m${Math.round(s % 60)}s`;
}

export default function TasksPage() {
  const { message } = AntApp.useApp();
  const [rows, setRows] = useState<DownloadTaskRow[]>([]);
  const [facet, setFacet] = useState<Facet>('all');
  const [history, setHistory] = useState<ParseTaskRow[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  const refresh = () => {
    void window.videobox.listDownloads().then(setRows);
    void window.videobox.listParseHistory().then(setHistory);
  };

  useEffect(() => {
    refresh();
    const off = window.videobox.onTaskUpdate((incoming) => {
      const row = asRow(incoming);
      if (!row) {
        setRows((prev) => prev.filter((r) => r.id !== incoming.id));
        return;
      }
      setRows((prev) => {
        const idx = prev.findIndex((r) => r.id === row.id);
        if (idx < 0) return [row, ...prev];
        const next = [...prev];
        next[idx] = row;
        return next;
      });
    });
    return () => {
      off();
    };
  }, []);

  // 分面统计（含全部）
  const stats = useMemo(() => {
    const c: Record<string, number> = { all: rows.length, media: 0, image: 0, subtitle: 0 };
    for (const r of rows) c[facetOf(r)] += 1;
    return c;
  }, [rows]);

  const visible = useMemo(
    () => (facet === 'all' ? rows : rows.filter((r) => facetOf(r) === facet)),
    [rows, facet]
  );

  async function act(id: string, action: 'pause' | 'resume' | 'cancel' | 'remove') {
    if (action === 'pause') await window.videobox.pause(id);
    if (action === 'resume') await window.videobox.resume(id);
    if (action === 'cancel') await window.videobox.cancel(id);
    if (action === 'remove') await window.videobox.removeTask(id);
  }

  async function redo(row: DownloadTaskRow) {
    const res = await window.videobox.redo(row.id);
    if (isTaskError(res)) message.error(res.error);
    else message.success(`已重新加入下载队列：${res.title}`);
  }

  const columns: ColumnsType<DownloadTaskRow> = [
    {
      title: '文件',
      dataIndex: 'title',
      ellipsis: true,
      width: 280,
      render: (_v, row) => (
        <Tooltip title={row.savePath}>
          <Typography.Text ellipsis style={{ maxWidth: 260 }}>
            {row.title || row.savePath}
          </Typography.Text>
          <div className="vb-text-3" style={{ fontSize: 12 }}>
            {fmtTime(row.createdAt)} · {row.variantQuality} · {row.engine}
          </div>
        </Tooltip>
      )
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 96,
      render: (s: string) => <StatusTag status={s} />
    },
    {
      title: '进度',
      dataIndex: 'progress',
      width: 230,
      render: (_v, row) => (
        <div>
          <Progress
            percent={Math.round(row.progress * 10) / 10}
            size="small"
            status={row.status === 'failed' ? 'exception' : row.status === 'done' ? 'success' : 'active'}
          />
          <div className="vb-text-3" style={{ fontSize: 12 }}>
            {fmtBytes(row.downloadedBytes)} / {fmtBytes(row.totalBytes)} · {fmtSpeed(row.speed)} ·{' '}
            {fmtEta(row.eta)}
          </div>
          {row.error && (
            <Typography.Text type="danger" style={{ fontSize: 12 }} ellipsis={{ tooltip: row.error }}>
              {row.error}
            </Typography.Text>
          )}
        </div>
      )
    },
    {
      title: '操作',
      key: 'actions',
      width: 250,
      render: (_v, row) => (
        <Space size={4}>
          {(row.status === 'downloading' || row.status === 'pending') && (
            <Button size="small" icon={<PauseOutlined />} onClick={() => void act(row.id, 'pause')}>
              暂停
            </Button>
          )}
          {(row.status === 'paused' || row.status === 'failed' || row.status === 'canceled') && (
            <Button
              size="small"
              icon={<CaretRightOutlined />}
              onClick={() => void act(row.id, 'resume')}
            >
              继续
            </Button>
          )}
          {row.status === 'failed' && (
            <Tooltip title="同参数重新加入下载队列">
              <Button
                size="small"
                icon={<RedoOutlined />}
                data-testid="redo-btn"
                onClick={() => void redo(row)}
              >
                重下
              </Button>
            </Tooltip>
          )}
          {!statusIsTerminal(row) && (
            <Popconfirm title="确定取消该任务？" onConfirm={() => void act(row.id, 'cancel')}>
              <Button size="small" danger>
                取消
              </Button>
            </Popconfirm>
          )}
          {row.status === 'done' && (
            <>
              <Button
                size="small"
                icon={<FolderOpenOutlined />}
                onClick={() => void window.videobox.showInFolder(row.savePath)}
              >
                所在目录
              </Button>
              <Tooltip title="复制文件路径">
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() => {
                    void navigator.clipboard.writeText(row.savePath);
                    message.success('路径已复制');
                  }}
                />
              </Tooltip>
            </>
          )}
          {statusIsTerminal(row) && (
            <Button size="small" icon={<DeleteOutlined />} onClick={() => void act(row.id, 'remove')}>
              删除
            </Button>
          )}
        </Space>
      )
    }
  ];

  return (
    <PageContainer
      title="任务中心"
      subtitle="下载与解析记录统一管理"
      extra={
        <Space>
          <Button icon={<ReloadOutlined />} onClick={refresh}>
            刷新
          </Button>
          <Popconfirm
            title="清空已完成与已取消的任务记录？"
            onConfirm={async () => {
              const n = await window.videobox.clearFinished();
              message.success(`已清空 ${n} 条`);
              setRows(await window.videobox.listDownloads());
            }}
          >
            <Button>清空已完成</Button>
          </Popconfirm>
        </Space>
      }
    >
      {/* 分面统计条（D29） */}
      <div className="vb-panel" style={{ padding: '12px 20px' }}>
        <Segmented
          data-testid="facet-bar"
          options={FACETS.map((f) => ({ label: `${f.label} ${stats[f.key]}`, value: f.key }))}
          value={facet}
          onChange={(v) => setFacet(v as Facet)}
        />
      </div>

      {visible.length === 0 ? (
        <Empty description="该分面暂无任务" style={{ marginTop: 60 }} />
      ) : (
        <Table
          className="vb-rise"
          rowKey="id"
          columns={columns}
          dataSource={visible}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          size="small"
          style={{ marginTop: 16 }}
        />
      )}

      {/* 解析记录（D26：解析历史收编到任务中心） */}
      <div className="vb-panel" style={{ marginTop: 16 }} data-testid="parse-history">
        <Space style={{ width: '100%', justifyContent: 'space-between' }}>
          <h3 className="vb-panel-title" style={{ margin: 0 }}>
            解析记录
          </h3>
          <Button size="small" onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? '收起' : `展开（${history.length}）`}
          </Button>
        </Space>
        {showHistory && (
          <Table
            size="small"
            style={{ marginTop: 12 }}
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            rowKey="id"
            dataSource={history}
            columns={[
              {
                title: '地址',
                dataIndex: 'sourceUrl',
                ellipsis: true,
                render: (u: string) => <span className="vb-mono">{u}</span>
              },
              {
                title: '平台',
                dataIndex: 'platform',
                width: 100,
                render: (p: string | null) => p ?? '-'
              },
              {
                title: '状态',
                dataIndex: 'status',
                width: 90,
                render: (s: string) => <StatusTag status={s} />
              },
              {
                title: '时间',
                dataIndex: 'createdAt',
                width: 120,
                render: (t: number) => <span className="vb-text-3">{fmtTime(t)}</span>
              }
            ]}
          />
        )}
      </div>
    </PageContainer>
  );
}
