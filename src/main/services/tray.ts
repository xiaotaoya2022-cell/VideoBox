/**
 * VideoBox 系统托盘：
 * - 左键点击恢复主窗口；右键菜单提供显示/隐藏、快捷空间入口、下载目录、全部暂停/继续与退出
 * - 动态显示下载任务状态；进度更新期间仅在状态签名变化时重建菜单，避免菜单闪烁
 */
import { Menu, shell, Tray, type MenuItemConstructorOptions } from 'electron';
import * as fs from 'fs';
import { loadTrayIcon } from '../util/trayIcon';
import { listDownloadTasks } from './db';
import { getSettings } from './settings';
import { onTaskChange, taskManager } from './taskQueue';

export interface TrayHost {
  getWindow: () => Electron.BrowserWindow | null;
  showWindow: (space?: string, subTab?: string) => void;
  hideWindow: () => void;
  quit: () => void;
}

export interface VideoBoxTrayController {
  refresh: () => void;
  destroy: () => void;
}

export function createVideoBoxTray(host: TrayHost): VideoBoxTrayController | null {
  let tray: Tray;
  try {
    const icon = loadTrayIcon();
    if (icon.isEmpty()) {
      console.error('[tray] 托盘图标资源缺失，跳过系统托盘初始化');
      return null;
    }
    tray = new Tray(icon);
  } catch (e) {
    console.error('[tray] 托盘初始化失败:', e);
    return null;
  }

  let lastSignature = '';
  let refreshTimer: NodeJS.Timeout | null = null;
  let destroyed = false;

  const openDownloadsDir = (): void => {
    try {
      const dir = getSettings().downloadDir;
      if (dir) {
        fs.mkdirSync(dir, { recursive: true });
        void shell.openPath(dir);
      }
    } catch (e) {
      console.error('[tray] 打开下载目录失败:', e);
    }
  };

  const refresh = (): void => {
    if (destroyed) return;
    try {
      const win = host.getWindow();
      const visible = Boolean(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized());
      const rows = listDownloadTasks();
      const active = rows.filter((r) => r.status === 'downloading' || r.status === 'pending').length;
      const paused = rows.filter((r) => r.status === 'paused').length;
      const signature = `${visible ? 1 : 0}|${active}|${paused}`;
      if (signature === lastSignature) return;
      lastSignature = signature;

      const status = active > 0 ? `${active} 个任务进行中` : paused > 0 ? `${paused} 个任务已暂停` : '引擎就绪';
      tray.setToolTip(visible ? `VideoBox · ${status}` : `VideoBox 正在后台运行 · ${status}`);

      const items: MenuItemConstructorOptions[] = [
        { label: `VideoBox · ${status}`, enabled: false },
        {
          label: visible ? '隐藏到系统托盘' : '显示主界面',
          click: () => {
            if (visible) host.hideWindow();
            else host.showWindow();
          }
        },
        { type: 'separator' },
        { label: '社媒下载器 · 解析链接', click: () => host.showWindow('downloader', 'parse') },
        { label: '下载资产库', click: () => host.showWindow('downloader', 'list') },
        { label: '打开下载目录', click: openDownloadsDir }
      ];

      if (active > 0) {
        items.push({
          label: `暂停全部下载 (${active})`,
          click: () => {
            for (const row of listDownloadTasks()) {
              if (row.status === 'downloading' || row.status === 'pending') taskManager.pause(row.id);
            }
            refresh();
          }
        });
      } else if (paused > 0) {
        items.push({
          label: `继续全部下载 (${paused})`,
          click: () => {
            for (const row of listDownloadTasks()) {
              if (row.status === 'paused') taskManager.resume(row.id);
            }
            refresh();
          }
        });
      }

      items.push(
        { type: 'separator' },
        { label: '设置…', click: () => host.showWindow('settings', 'menu') },
        { type: 'separator' },
        { label: '退出 VideoBox', click: () => host.quit() }
      );

      tray.setContextMenu(Menu.buildFromTemplate(items));
    } catch (e) {
      console.error('[tray] 刷新托盘菜单失败:', e);
    }
  };

  const scheduleRefresh = (): void => {
    if (destroyed || refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      refresh();
    }, 180);
  };

  const offTask = onTaskChange(scheduleRefresh);
  tray.on('click', () => host.showWindow());
  tray.on('double-click', () => host.showWindow());

  refresh();
  console.log('[tray] 系统托盘已就绪');

  return {
    refresh,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
      }
      offTask();
      try {
        tray.destroy();
      } catch {
        // ignore
      }
    }
  };
}