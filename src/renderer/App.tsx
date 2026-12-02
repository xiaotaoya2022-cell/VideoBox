/**
 * 全局布局（DECISIONS D19/D20/D35）：
 * 左侧分组导航（下载 / 工作台 / 系统）+ 顶部工具栏（网络状态、打开下载目录、主题切换）。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Layout, Menu, Tooltip, Typography } from 'antd';
import {
  BgColorsOutlined,
  DownloadOutlined,
  FolderOpenOutlined,
  HomeOutlined,
  RobotOutlined,
  ScissorOutlined,
  SettingOutlined,
  UnorderedListOutlined
} from '@ant-design/icons';
import HomePage from './pages/Home';
import TasksPage from './pages/Tasks';
import SettingsPage from './pages/Settings';
import MediaPage from './pages/Media';
import AiPage from './pages/Ai';
import { useTheme, BRAND } from './theme';
import type { DiagnosticsReport } from '../shared/types';

const { Sider, Content } = Layout;

type PageKey = 'home' | 'tasks' | 'media' | 'ai' | 'settings';

const NET_POLL_MS = 30000;

export default function App() {
  const [page, setPage] = useState<PageKey>('home');
  const { mode, setMode } = useTheme();
  const [diag, setDiag] = useState<DiagnosticsReport | null>(null);

  // 网络状态灯：周期性诊断本地解析服务（D35）。失败不打扰用户，灯变红即可。
  const refreshDiag = useCallback(() => {
    window.videobox
      .diagnostics()
      .then(setDiag)
      .catch(() => setDiag(null));
  }, []);

  useEffect(() => {
    refreshDiag();
    const t = setInterval(refreshDiag, NET_POLL_MS);
    return () => clearInterval(t);
  }, [refreshDiag]);

  const items = useMemo(
    () => [
      {
        type: 'group' as const,
        label: '下载',
        children: [
          { key: 'home', icon: <HomeOutlined />, label: '解析下载' },
          { key: 'tasks', icon: <UnorderedListOutlined />, label: '任务中心' }
        ]
      },
      {
        type: 'group' as const,
        label: '工作台',
        children: [
          { key: 'media', icon: <ScissorOutlined />, label: '媒体处理' },
          { key: 'ai', icon: <RobotOutlined />, label: '转写 / AI' }
        ]
      },
      {
        type: 'group' as const,
        label: '系统',
        children: [{ key: 'settings', icon: <SettingOutlined />, label: '设置' }]
      }
    ],
    []
  );

  // 网络灯判定：本地解析服务可达 = 绿；不可达 = 红；未知 = 灰
  const netItem = diag?.items.find((i) => i.key === 'parseService');
  const netDot = !diag ? '' : netItem?.ok ? 'ok' : 'err';
  const netLabel = !diag ? '检测中…' : netItem?.ok ? '服务在线' : '服务离线';
  const netTip = diag
    ? diag.items.map((i) => `${i.ok ? '✓' : '✗'} ${i.label}：${i.detail}`).join('\n')
    : '诊断不可用';

  const openDownloadDir = () => {
    void window.videobox.getSettings().then((s) => window.videobox.openPath(s.downloadDir));
  };

  return (
    <Layout style={{ height: '100vh', flexDirection: 'row' }}>
      <Sider width={196} className="vb-sider" collapsedWidth={64} trigger={null}>
        <div
          style={{
            height: 52,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            borderBottom: '1px solid var(--vb-border)',
            flex: 'none'
          }}
        >
          <DownloadOutlined style={{ fontSize: 20, color: BRAND.primary }} />
          <Typography.Title level={5} style={{ margin: 0 }}>
            VideoBox
          </Typography.Title>
        </div>
        <Menu
          mode="inline"
          selectedKeys={[page]}
          items={items}
          onClick={(e) => setPage(e.key as PageKey)}
          style={{ borderInlineEnd: 'none', marginTop: 8, background: 'transparent' }}
        />
      </Sider>
      <Layout style={{ flexDirection: 'column', minWidth: 0 }}>
        <div className="vb-topbar">
          <div className="vb-topbar-brand">
            <span style={{ color: 'var(--vb-text-3)', fontSize: 13 }}>
              {page === 'home' && '解析下载'}
              {page === 'tasks' && '任务中心'}
              {page === 'media' && '媒体处理'}
              {page === 'ai' && '转写 / AI'}
              {page === 'settings' && '设置'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Tooltip title={<pre style={{ margin: 0, fontSize: 12 }}>{netTip}</pre>}>
              <div
                data-testid="net-pill"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '2px 10px',
                  borderRadius: 999,
                  background: 'var(--vb-accent-soft)',
                  fontSize: 12,
                  color: 'var(--vb-text-2)',
                  cursor: 'default'
                }}
              >
                <span className={`vb-dot ${netDot} ${netDot === 'ok' ? 'live' : ''}`} />
                {netLabel}
              </div>
            </Tooltip>
            <FolderOpenOutlined
              title="打开下载目录"
              onClick={openDownloadDir}
              style={{ fontSize: 16, color: 'var(--vb-text-2)', cursor: 'pointer' }}
            />
            <BgColorsOutlined
              title={mode === 'dark' ? '切换到亮色' : '切换到暗色'}
              data-testid="theme-toggle"
              onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')}
              style={{ fontSize: 16, color: 'var(--vb-text-2)', cursor: 'pointer' }}
            />
          </div>
        </div>
        <Content style={{ overflow: 'auto', background: 'var(--vb-bg)' }}>
          {page === 'home' && <HomePage />}
          {page === 'tasks' && <TasksPage />}
          {page === 'media' && <MediaPage />}
          {page === 'ai' && <AiPage />}
          {page === 'settings' && <SettingsPage />}
        </Content>
      </Layout>
    </Layout>
  );
}
