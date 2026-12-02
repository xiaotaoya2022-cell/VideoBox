/**
 * 页面容器（DECISIONS D19）：统一页面骨架——标题区 + 内容区，最大宽 1120。
 */
import type { ReactNode } from 'react';

interface Props {
  title: string;
  subtitle?: string;
  extra?: ReactNode;
  children: ReactNode;
}

export default function PageContainer({ title, subtitle, extra, children }: Props) {
  return (
    <div className="vb-page vb-fade">
      <div className="vb-page-head">
        <div>
          <h1 className="vb-page-title">{title}</h1>
          {subtitle && <p className="vb-page-sub">{subtitle}</p>}
        </div>
        {extra && <div style={{ flex: 'none' }}>{extra}</div>}
      </div>
      {children}
    </div>
  );
}
