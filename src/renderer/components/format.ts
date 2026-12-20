import { DownloadTaskRow } from '../../shared/types';

export function fmtBytes(n: number | undefined): string {
  if (!n || n <= 0) return '-';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function fmtSpeed(n: number | undefined): string {
  if (!n || n <= 0) return '-';
  return `${fmtBytes(n)}/s`;
}

export function fmtEta(sec: number | undefined): string {
  if (!sec || sec <= 0) return '-';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (m <= 0) return `${s}s`;
  if (m < 60) return `${m}m${s}s`;
  const h = Math.floor(m / 60);
  return `${h}h${m % 60}m`;
}

export function fmtDuration(sec: number | undefined): string {
  if (!sec || sec <= 0) return '-';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export const STATUS_LABEL: Record<string, string> = {
  pending: '等待中',
  downloading: '下载中',
  paused: '已暂停',
  done: '已完成',
  failed: '失败',
  canceled: '已取消',
  parsing: '解析中'
};

export function statusIsTerminal(row: DownloadTaskRow): boolean {
  return row.status === 'done' || row.status === 'failed' || row.status === 'canceled';
}

/** 任务/错误联合类型守卫 */
export function isTaskError(res: unknown): res is { error: string } {
  return typeof res === 'object' && res !== null && 'error' in res && typeof (res as { error?: unknown }).error === 'string';
}

