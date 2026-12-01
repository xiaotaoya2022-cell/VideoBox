import { useEffect, useState } from 'react';
import {
  App as AntApp,
  Button,
  Empty,
  Popconfirm,
  Progress,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CaretRightOutlined,
  DeleteOutlined,
  FolderOpenOutlined,
  PauseOutlined,
  ReloadOutlined
} from '@ant-design/icons';
import type { DownloadTaskRow } from '../../shared/types';
import { STATUS_LABEL, fmtBytes, fmtEta, fmtSpeed, statusIsTerminal } from '../components/format';

const STATUS_COLOR: Record<string, string> = {
  pending: 'default',
  downloading: 'processing',
  paused: 'warning',
  done: 'success',
  failed: 'error',
  canceled: 'default'
};

function asRow(v: DownloadTaskRow & { removed?: boolean }): DownloadTaskRow | null {
  if (v.removed) return null;
  return v;
}

export default function TasksPage() {
  const { message } = AntApp.useApp();
  const [rows, setRows] = useState<DownloadTaskRow[]>([]);

  useEffect(() => {
    void window.videobox.listDownloads().then(setRows);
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

  async function act(id: string, action: 'pause' | 'resume' | 'cancel' | 'remove') {
    if (action === 'pause') await window.videobox.pause(id);
    if (action === 'resume') await window.videobox.resume(id);
    if (action === 'cancel') await window.videobox.cancel(id);
    if (action === 'remove') await window.videobox.removeTask(id);
  }

  const columns: ColumnsType<DownloadTaskRow> = [
    {
      title: '文件',
      dataIndex: 'title',
      ellipsis: true,
      width: 260,
      render: (_v, row) => (
        <Tooltip title={row.savePath}>
          <Typography.Text ellipsis style={{ maxWidth: 240 }}>
            {row.title || row.savePath}
          </Typography.Text>
          <div style={{ fontSize: 12, color: '#999' }}>
            {row.variantQuality} · {row.engine}
          </div>
        </Tooltip>
      )
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (s: string) => <Tag color={STATUS_COLOR[s] ?? 'default'}>{STATUS_LABEL[s] ?? s}</Tag>
    },
    {
      title: '进度',
      dataIndex: 'progress',
      width: 220,
      render: (_v, row) => (
        <div>
          <Progress
            percent={Math.round(row.progress * 10) / 10}
            size="small"
            status={row.status === 'failed' ? 'exception' : row.status === 'done' ? 'success' : 'active'}
          />
          <div style={{ fontSize: 12, color: '#999' }}>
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
      width: 220,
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
          {!statusIsTerminal(row) && (
            <Popconfirm title="确定取消该任务？" onConfirm={() => void act(row.id, 'cancel')}>
              <Button size="small" danger>
                取消
              </Button>
            </Popconfirm>
          )}
          {row.status === 'done' && (
            <Button
              size="small"
              icon={<FolderOpenOutlined />}
              onClick={() => void window.videobox.showInFolder(row.savePath)}
            >
              打开目录
            </Button>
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
    <div style={{ maxWidth: 1100, margin: '0 auto' }}>
      <Space style={{ marginBottom: 12 }}>
        <Button icon={<ReloadOutlined />} onClick={() => void window.videobox.listDownloads().then(setRows)}>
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
      {rows.length === 0 ? (
        <Empty description="暂无下载任务" style={{ marginTop: 80 }} />
      ) : (
        <Table
          rowKey="id"
          columns={columns}
          dataSource={rows}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          size="small"
        />
      )}
    </div>
  );
}
