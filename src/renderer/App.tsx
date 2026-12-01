import { useEffect, useMemo, useState } from 'react';
import { Layout, Menu, Typography, message } from 'antd';
import {
  DownloadOutlined,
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

const { Sider, Content } = Layout;

type PageKey = 'home' | 'tasks' | 'media' | 'ai' | 'settings';

export default function App() {
  const [page, setPage] = useState<PageKey>('home');
  const [collapsed, setCollapsed] = useState(false);
  const [messageApi, contextHolder] = message.useMessage();

  useEffect(() => {
    // 全局错误兜底
    const handler = (e: PromiseRejectionEvent) => {
      console.error('unhandled rejection:', e.reason);
    };
    window.addEventListener('unhandledrejection', handler);
    return () => window.removeEventListener('unhandledrejection', handler);
  }, []);

  const items = useMemo(
    () => [
      { key: 'home', icon: <HomeOutlined />, label: '解析下载' },
      { key: 'tasks', icon: <UnorderedListOutlined />, label: '任务列表' },
      { key: 'media', icon: <ScissorOutlined />, label: '媒体处理' },
      { key: 'ai', icon: <RobotOutlined />, label: '转写/AI' },
      { key: 'settings', icon: <SettingOutlined />, label: '设置' }
    ],
    []
  );

  return (
    <Layout style={{ height: '100vh' }}>
      {contextHolder}
      <Sider collapsible collapsed={collapsed} onCollapse={setCollapsed} theme="light" width={190}>
        <div
          style={{
            height: 56,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            borderBottom: '1px solid #f0f0f0'
          }}
        >
          <DownloadOutlined style={{ fontSize: 22, color: '#4f6bed' }} />
          {!collapsed && (
            <Typography.Title level={4} style={{ margin: 0 }}>
              VideoBox
            </Typography.Title>
          )}
        </div>
        <Menu
          mode="inline"
          selectedKeys={[page]}
          items={items}
          onClick={(e) => setPage(e.key as PageKey)}
          style={{ borderInlineEnd: 'none', marginTop: 8 }}
        />
      </Sider>
      <Content style={{ overflow: 'auto', background: '#f5f6fa', padding: 20 }}>
        {page === 'home' && <HomePage />}
        {page === 'tasks' && <TasksPage />}
        {page === 'media' && <MediaPage />}
        {page === 'ai' && <AiPage />}
        {page === 'settings' && <SettingsPage />}
      </Content>
    </Layout>
  );
}
