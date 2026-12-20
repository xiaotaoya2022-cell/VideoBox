/**
 * VideoBox 2.0 根装配（Spatial Glass · 选型 01 空间悬浮舱）：
 * 无传统固定侧栏，采用流动极光底板 + 顶部融合栏与交互「灵动岛」+ 全幅沉浸工作区 + 底部弹簧悬浮 Dock + 全局 Ctrl+K 命令面板。
 */
import { useState } from 'react';
import { useAppStore } from './theme';
import { SpatialCommandPalette, SpatialDock, SpatialTopBar } from './components/SpatialChrome';
import HomeSpace from './pages/HomeSpace';
import DownloaderSpace from './pages/DownloaderSpace';
import CopywritingSpace from './pages/CopywritingSpace';
import SummarySpace from './pages/SummarySpace';
import SubtitleSpace from './pages/SubtitleSpace';
import AvToolsSpace from './pages/AvToolsSpace';
import ImageToolsSpace from './pages/ImageToolsSpace';
import SettingsSpace from './pages/SettingsSpace';

export default function App() {
  const { space } = useAppStore();
  const [cmdOpen, setCmdOpen] = useState(false);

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

      {/* 8 大空间主舞台 */}
      <main className="sg-stage">
        {space === 'home' && <HomeSpace />}
        {space === 'downloader' && <DownloaderSpace />}
        {space === 'copywriting' && <CopywritingSpace />}
        {space === 'summary' && <SummarySpace />}
        {space === 'subtitle' && <SubtitleSpace />}
        {space === 'avtools' && <AvToolsSpace />}
        {space === 'imagetools' && <ImageToolsSpace />}
        {space === 'settings' && <SettingsSpace />}
      </main>

      {/* 底部弹簧悬浮 Dock */}
      <SpatialDock />

      {/* 全局 Ctrl+K 命令面板 */}
      <SpatialCommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
    </div>
  );
}
