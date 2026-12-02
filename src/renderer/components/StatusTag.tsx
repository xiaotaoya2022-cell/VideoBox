/**
 * 统一状态标签（DECISIONS D21）：所有状态语义 → 固定颜色映射，杜绝页面各写一套。
 */
import { Tag } from 'antd';

const MAP: Record<string, { color: string; label: string }> = {
  pending: { color: 'default', label: '等待中' },
  downloading: { color: 'processing', label: '下载中' },
  parsing: { color: 'processing', label: '解析中' },
  paused: { color: 'warning', label: '已暂停' },
  running: { color: 'processing', label: '处理中' },
  done: { color: 'success', label: '已完成' },
  failed: { color: 'error', label: '失败' },
  canceled: { color: 'default', label: '已取消' },
  queued: { color: 'default', label: '排队中' }
};

export default function StatusTag({ status, label }: { status: string; label?: string }) {
  const meta = MAP[status] ?? { color: 'default', label: status };
  return <Tag color={meta.color}>{label ?? meta.label}</Tag>;
}
