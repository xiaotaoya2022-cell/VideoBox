import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { EditCommand } from '../../shared/types';
import { useAppStore } from '../theme';

type TextField = HTMLInputElement | HTMLTextAreaElement;

interface MenuState {
  x: number;
  y: number;
  field: TextField;
  editable: boolean;
  hasSelection: boolean;
  hasValue: boolean;
  isPassword: boolean;
}

type MenuEntry =
  | { kind: 'command'; command: EditCommand; label: string; shortcut: string; disabled: boolean }
  | { kind: 'divider'; key: string };

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number']);

function resolveTextField(target: EventTarget | null): TextField | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest('input, textarea');
  if (el instanceof HTMLInputElement) {
    if (!TEXT_INPUT_TYPES.has((el.type || 'text').toLowerCase()) || el.disabled) return null;
    return el;
  }
  if (el instanceof HTMLTextAreaElement) {
    return el.disabled ? null : el;
  }
  return null;
}

/**
 * 输入框右键快捷菜单：
 * 点击右键时保持输入框焦点与选区不变，编辑命令通过主进程 webContents 原生执行，
 * 因此能正确触发 React 受控组件的 onChange，也保留系统级撤销/重做栈。
 */
export function InputContextMenu() {
  const { t } = useAppStore();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [activeIndex, setActiveIndex] = useState(-1);
  const menuRef = useRef<HTMLDivElement>(null);

  const entries = useMemo<MenuEntry[]>(() => {
    if (!menu) return [];
    return [
      { kind: 'command', command: 'undo', label: t('撤销', 'Undo'), shortcut: 'Ctrl+Z', disabled: !menu.editable },
      { kind: 'command', command: 'redo', label: t('重做', 'Redo'), shortcut: 'Ctrl+Y', disabled: !menu.editable },
      { kind: 'divider', key: 'd1' },
      {
        kind: 'command',
        command: 'cut',
        label: t('剪切', 'Cut'),
        shortcut: 'Ctrl+X',
        disabled: !(menu.editable && menu.hasSelection && !menu.isPassword)
      },
      {
        kind: 'command',
        command: 'copy',
        label: t('复制', 'Copy'),
        shortcut: 'Ctrl+C',
        disabled: !(menu.hasSelection && !menu.isPassword)
      },
      { kind: 'command', command: 'paste', label: t('粘贴', 'Paste'), shortcut: 'Ctrl+V', disabled: !menu.editable },
      { kind: 'divider', key: 'd2' },
      { kind: 'command', command: 'selectAll', label: t('全选', 'Select All'), shortcut: 'Ctrl+A', disabled: !menu.hasValue }
    ];
  }, [menu, t]);

  const actionableIndexes = useMemo(
    () => entries.flatMap((entry, idx) => (entry.kind === 'command' && !entry.disabled ? [idx] : [])),
    [entries]
  );
  const actionableRef = useRef<number[]>([]);
  actionableRef.current = actionableIndexes;

  const runCommand = useCallback(
    async (command: EditCommand) => {
      const field = menu?.field;
      setMenu(null);
      setActiveIndex(-1);
      if (!field) return;
      field.focus({ preventScroll: true });
      try {
        if (window.videobox?.editCommand) {
          await window.videobox.editCommand(command);
        } else {
          document.execCommand(command);
        }
      } catch {
        /* 忽略失焦或平台限制造成的编辑命令失败 */
      }
    },
    [menu]
  );

  // 捕获阶段拦截所有文本输入框的右键事件
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      const field = resolveTextField(e.target);
      if (!field) return;
      e.preventDefault();
      e.stopPropagation();

      if (document.activeElement !== field) field.focus({ preventScroll: true });
      const rect = field.getBoundingClientRect();
      const keyboardTriggered = e.clientX === 0 && e.clientY === 0;
      const x = keyboardTriggered ? rect.left + 12 : e.clientX;
      const y = keyboardTriggered ? rect.bottom + 4 : e.clientY;
      const isPassword = field instanceof HTMLInputElement && field.type.toLowerCase() === 'password';
      const hasSelection =
        typeof field.selectionStart === 'number' &&
        typeof field.selectionEnd === 'number' &&
        field.selectionEnd > field.selectionStart;

      setActiveIndex(-1);
      setMenu({
        x,
        y,
        field,
        editable: !field.readOnly,
        hasSelection,
        hasValue: field.value.length > 0,
        isPassword
      });
      setPos({ left: x, top: y });
    };

    document.addEventListener('contextmenu', onContextMenu, true);
    return () => document.removeEventListener('contextmenu', onContextMenu, true);
  }, []);

  // 菜单挂载后按真实尺寸修正到视口内
  useLayoutEffect(() => {
    if (!menu) return;
    const el = menuRef.current;
    const width = el?.offsetWidth ?? 196;
    const height = el?.offsetHeight ?? 280;
    const margin = 8;
    const left = Math.max(margin, Math.min(menu.x, window.innerWidth - width - margin));
    const top = Math.max(margin, Math.min(menu.y, window.innerHeight - height - margin));
    if (left !== pos.left || top !== pos.top) setPos({ left, top });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu]);

  // 点击外部 / 窗口失焦 / 滚动 / 缩放时关闭
  useEffect(() => {
    if (!menu) return;
    const close = () => {
      setMenu(null);
      setActiveIndex(-1);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      close();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    document.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      document.removeEventListener('scroll', close, true);
    };
  }, [menu]);

  // 键盘导航（焦点始终留在输入框内，不打断选区）
  useEffect(() => {
    if (!menu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const list = actionableRef.current;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setMenu(null);
        setActiveIndex(-1);
        return;
      }
      if (list.length === 0) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((cur) => {
          const at = list.indexOf(cur);
          if (at === -1) return e.key === 'ArrowDown' ? list[0] : list[list.length - 1];
          const step = e.key === 'ArrowDown' ? 1 : -1;
          return list[(at + step + list.length) % list.length];
        });
        return;
      }
      if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex(e.key === 'Home' ? list[0] : list[list.length - 1]);
        return;
      }
      if ((e.key === 'Enter' || e.key === ' ') && activeIndex >= 0) {
        e.preventDefault();
        e.stopPropagation();
        const entry = entries[activeIndex];
        if (entry?.kind === 'command' && !entry.disabled) void runCommand(entry.command);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [menu, activeIndex, entries, runCommand]);

  if (!menu) return null;

  return createPortal(
    <div
      ref={menuRef}
      className="sg-context-menu"
      role="menu"
      aria-label={t('输入框编辑菜单', 'Input editing menu')}
      style={{ left: pos.left, top: pos.top }}
      onMouseDown={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {entries.map((entry, idx) => {
        if (entry.kind === 'divider') {
          return <div key={entry.key} className="sg-context-sep" role="separator" />;
        }
        const active = idx === activeIndex;
        return (
          <button
            key={entry.command}
            type="button"
            role="menuitem"
            className={`sg-context-item ${active ? 'active' : ''}`}
            disabled={entry.disabled}
            onMouseEnter={() => setActiveIndex(idx)}
            onClick={() => void runCommand(entry.command)}
          >
            <span>{entry.label}</span>
            <span className="sg-context-shortcut">{entry.shortcut}</span>
          </button>
        );
      })}
    </div>,
    document.body
  );
}