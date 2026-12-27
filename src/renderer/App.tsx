/**
 * VideoBox 2.0 根装配（Spatial Glass · 选型 01 空间悬浮舱）：
 * 无传统固定侧栏，采用流动极光底板 + 顶部融合栏与交互「灵动岛」+ 全幅沉浸工作区 + 底部弹簧悬浮 Dock + 全局 Ctrl+K 命令面板。
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import { useAppStore, type SpaceId } from './theme';
import { SpatialCommandPalette, SpatialDock, SpatialTopBar } from './components/SpatialChrome';
import WorkflowRail from './components/WorkflowRail';
import { LoadingState, OfflineBanner } from './components/StateViews';
import { InputContextMenu } from './components/InputContextMenu';
import ListHoverCursor from './components/ListHoverCursor';
import KeyboardListNav from './components/KeyboardListNav';
import SlidingTabsEnhancer from './components/SlidingTabs';
import GlobalShortcuts from './components/GlobalShortcuts';
import HomeSpace from './pages/HomeSpace';
import DownloaderSpace from './pages/DownloaderSpace';

// 低频重页面按空间懒加载，降低冷启动解析与首屏内存占用
const CopywritingSpace = lazy(() => import('./pages/CopywritingSpace'));
const SummarySpace = lazy(() => import('./pages/SummarySpace'));
const SubtitleSpace = lazy(() => import('./pages/SubtitleSpace'));
const AvToolsSpace = lazy(() => import('./pages/AvToolsSpace'));
const ImageToolsSpace = lazy(() => import('./pages/ImageToolsSpace'));
const AssetsSpace = lazy(() => import('./pages/AssetsSpace'));
const SettingsSpace = lazy(() => import('./pages/SettingsSpace'));

export default function App() {
  const { space, navigate } = useAppStore();
  const [cmdOpen, setCmdOpen] = useState(false);

  // 窗口拖动缩放期间禁用布局宽度过渡（例如跨断点时侧栏 220ms 宽度动画）并暂时隐藏列表高亮光标，
  // 让内部布局在同一帧内紧跟原生窗口边界；旧帧残影的根因由 Electron 39（Chromium 修复）解决。
  useEffect(() => {
    let timer: number | undefined;
    const root = document.documentElement;
    const onResize = (): void => {
      root.classList.add('vb-resizing');
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        root.classList.remove('vb-resizing');
        timer = undefined;
      }, 160);
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      if (timer) window.clearTimeout(timer);
      root.classList.remove('vb-resizing');
    };
  }, []);

  // 系统托盘快捷入口：主进程发送空间切换指令后直接跳转
  useEffect(() => {
    if (!window.videobox.onTrayNavigate) return;
    const allowed: SpaceId[] = ['home', 'downloader', 'copywriting', 'summary', 'subtitle', 'avtools', 'imagetools', 'assets', 'settings'];
    return window.videobox.onTrayNavigate((payload) => {
      if (allowed.includes(payload.space as SpaceId)) {
        navigate(payload.space as SpaceId, payload.subTab ?? '');
      }
    });
  }, [navigate]);

  return (
    <div className="sg-shell">
      {/* 流动极光底板 */}
      <div className="sg-aura-canvas" aria-hidden="true">
        <div className="sg-orb sg-orb-1" />
        <div className="sg-orb sg-orb-2" />
        <div className="sg-orb sg-orb-3" />
      </div>

      {/* 顶部融合工具条 + 交互灵动岛 */}
      <SpatialTopBar onOpenCmd={() => setCmdOpen(true)} />

      {/*
        三阶段工作流（采集 / 处理 / 产出）：常驻侧栏 + 9 大空间主舞台
      */}
      <div className="sg-body">
        <WorkflowRail />
        <main className="sg-stage">
          <Suspense fallback={<LoadingState label="正在加载工作空间…" rows={4} />}>
            {space === 'home' && <HomeSpace />}
            {space === 'downloader' && <DownloaderSpace />}
            {space === 'copywriting' && <CopywritingSpace />}
            {space === 'summary' && <SummarySpace />}
            {space === 'subtitle' && <SubtitleSpace />}
            {space === 'avtools' && <AvToolsSpace />}
            {space === 'imagetools' && <ImageToolsSpace />}
            {space === 'assets' && <AssetsSpace />}
            {space === 'settings' && <SettingsSpace />}
          </Suspense>
        </main>
      </div>

      {/* 离线状态提示（全局） */}
      <OfflineBanner />

      {/* 底部无色毛玻璃渐隐层：遮住滚动到 Dock 后方的内容，避免遮挡/重叠 */}
      <div className="sg-dock-scrim" aria-hidden="true" />

      {/* 底部弹簧悬浮 Dock */}
      <SpatialDock />

      {/* 全局 Ctrl+K 命令面板 */}
      <SpatialCommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />

      {/* 全局快捷键调度（可在 设置 → 快捷键 中键入式自定义） */}
      <GlobalShortcuts cmdOpen={cmdOpen} setCmdOpen={setCmdOpen} />

      {/* 输入框右键编辑菜单（撤销 / 重做 / 剪切 / 复制 / 粘贴 / 全选） */}
      <InputContextMenu />

      {/* 全局分段控件滑块增强（所有 .sg-subtabs 复用同一滑动指示块） */}
      <SlidingTabsEnhancer />

      {/* 全局列表滑动高亮光标（参考 MEMORA 的 hover cursor 效果） */}
      <ListHoverCursor />

      {/* 全局列表键盘语义（↑↓ / Home / End 移动，Enter / Space 激活） */}
      <KeyboardListNav />
    </div>
  );
}
