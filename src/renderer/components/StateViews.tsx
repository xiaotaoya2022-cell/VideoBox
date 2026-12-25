/**
 * 统一四态组件（Empty / Loading / Error / Offline）与焦点/离线横幅。
 * 第一性原理：完成度下限由空态、加载、失败、离线与敏感用户场景决定。
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Button } from 'antd';
import {
  DisconnectOutlined,
  InboxOutlined,
  ReloadOutlined,
  WarningOutlined
} from '@ant-design/icons';

export function LoadingState({
  label,
  rows = 3,
  compact = false
}: {
  label?: ReactNode;
  rows?: number;
  compact?: boolean;
}) {
  return (
    <div className={`vb-state vb-state-loading ${compact ? 'compact' : ''}`} role="status" aria-live="polite">
      {label && <div className="vb-state-title">{label}</div>}
      <div className="vb-skeleton-list" aria-hidden="true">
        {Array.from({ length: rows }).map((_, i) => (
          <div className="vb-skeleton-row" key={i} style={{ animationDelay: `${i * 90}ms` }}>
            <span className="vb-skeleton-avatar" />
            <span className="vb-skeleton-lines">
              <span className="vb-skeleton-line w60" />
              <span className="vb-skeleton-line w35" />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="vb-state vb-state-empty">
      <div className="vb-state-icon" aria-hidden="true">
        {icon ?? <InboxOutlined />}
      </div>
      <div className="vb-state-title">{title}</div>
      {description && <div className="vb-state-desc">{description}</div>}
      {action && <div className="vb-state-action">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title,
  description,
  onRetry,
  retryLabel = '重试'
}: {
  title?: ReactNode;
  description?: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="vb-state vb-state-error" role="alert">
      <div className="vb-state-icon error" aria-hidden="true">
        <WarningOutlined />
      </div>
      <div className="vb-state-title">{title ?? '出了点问题'}</div>
      {description && <div className="vb-state-desc">{description}</div>}
      {onRetry && (
        <div className="vb-state-action">
          <Button icon={<ReloadOutlined />} onClick={onRetry}>
            {retryLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  useEffect(() => {
    const on = (): void => setOnline(true);
    const off = (): void => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function OfflineBanner() {
  const online = useOnlineStatus();
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (online) setDismissed(false);
  }, [online]);
  if (online || dismissed) return null;
  return (
    <div className="vb-offline-banner" role="status" aria-live="polite">
      <span className="vb-offline-dot">
        <DisconnectOutlined />
      </span>
      <span className="vb-offline-text">
        <strong>当前离线</strong>
        <span>在线解析、AI 服务与规则更新不可用；本地文件处理、预览与素材库仍可正常使用。</span>
      </span>
      <button type="button" className="vb-offline-dismiss" onClick={() => setDismissed(true)}>
        知道了
      </button>
    </div>
  );
}