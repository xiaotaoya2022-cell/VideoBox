/**
 * 全局快捷键调度：
 * - 从 settings.shortcuts 读取用户配置（缺省回退 DEFAULT_SHORTCUTS）；
 * - 统一处理命令面板、聚焦解析、下载管理、内置浏览器、主题切换、设置中心；
 * - 设置页录制快捷键时会拦截键盘事件，不会误触这里。
 */
import { useEffect } from 'react';
import { App as AntApp } from 'antd';
import { DEFAULT_SHORTCUTS, SHORTCUT_DEFS, type ShortcutActionId } from '../../shared/types';
import { useAppStore } from '../theme';
import { shortcutFromKeyboardEvent } from '../utils/shortcuts';

interface GlobalShortcutsProps {
  cmdOpen: boolean;
  setCmdOpen: (updater: (open: boolean) => boolean) => void;
}

function hasVisibleModal(): boolean {
  const wraps = document.querySelectorAll<HTMLElement>('.ant-modal-wrap');
  for (const el of wraps) {
    const cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    if (el.querySelector('.ant-modal')) return true;
  }
  return false;
}

export default function GlobalShortcuts({ cmdOpen, setCmdOpen }: GlobalShortcutsProps) {
  const { message } = AntApp.useApp();
  const { navigate, mode, setMode, settings } = useAppStore();

  useEffect(() => {
    const focusParseInput = (): void => {
      const tryFocus = (attempt: number): void => {
        const el = document.querySelector<HTMLInputElement>('[data-testid="parse-url-input"]');
        if (el) {
          el.focus();
          el.select();
          return;
        }
        if (attempt < 6) window.setTimeout(() => tryFocus(attempt + 1), 60);
      };
      tryFocus(0);
    };

    const runAction = (action: ShortcutActionId): void => {
      if (action === 'commandPalette') {
        setCmdOpen((v) => !v);
        return;
      }
      if (cmdOpen || hasVisibleModal()) return;
      switch (action) {
        case 'focusParse':
          navigate('downloader', 'parse');
          window.setTimeout(focusParseInput, 70);
          break;
        case 'openDownloads':
          navigate('downloader', 'list');
          break;
        case 'openBrowser':
          void window.videobox
            .openCaptureBrowser('https://www.bilibili.com/')
            .then((res) => {
              if (!res.ok) message.error(res.error || '无法打开内置浏览器');
            })
            .catch((e) => message.error(e instanceof Error ? e.message : '无法打开内置浏览器'));
          break;
        case 'toggleTheme':
          setMode(mode === 'dark' ? 'light' : 'dark');
          break;
        case 'openSettings':
          navigate('settings');
          break;
        default:
          break;
      }
    };

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.repeat || e.isComposing) return;
      const parsed = shortcutFromKeyboardEvent(e);
      if (!parsed.valid || !parsed.combo) return;
      const shortcuts = { ...DEFAULT_SHORTCUTS, ...(settings?.shortcuts || {}) };
      const hit = SHORTCUT_DEFS.find((d) => shortcuts[d.id] && shortcuts[d.id] === parsed.combo);
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      runAction(hit.id);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cmdOpen, setCmdOpen, navigate, mode, setMode, settings?.shortcuts, message]);

  return null;
}