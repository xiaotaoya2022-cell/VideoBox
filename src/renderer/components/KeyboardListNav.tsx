/**
 * 全局列表键盘焦点语义：
 * - ArrowUp / ArrowDown / Home / End 在可见列表行之间移动焦点；
 * - Enter / Space 激活当前行（预览、打开、切换等复用原有 onClick）；
 * - 统一为 data-vb-list-row 提供 tabindex=-1 与清晰焦点环，不干扰输入框与弹窗。
 */
import { useEffect } from 'react';

const ROW_SELECTOR = '[data-vb-list-row]';

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return Boolean(el.closest('.ant-modal-wrap, .ant-select-dropdown, .ant-dropdown, .sg-context-menu'));
}

function visibleRows(): HTMLElement[] {
  const all = Array.from(document.querySelectorAll<HTMLElement>(ROW_SELECTOR));
  return all.filter((el) => {
    if (!el.isConnected) return false;
    const hiddenModal = el.closest('.ant-modal-wrap');
    if (hiddenModal && window.getComputedStyle(hiddenModal).display === 'none') return false;
    const cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
}

export default function KeyboardListNav(): null {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) return;
      const key = e.key;
      const rows = visibleRows();
      if (rows.length === 0) return;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>(ROW_SELECTOR) : null;
      const curIdx = active ? rows.indexOf(active) : -1;

      if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
        e.preventDefault();
        let next = curIdx;
        if (key === 'ArrowDown') next = curIdx < 0 ? 0 : (curIdx + 1) % rows.length;
        else if (key === 'ArrowUp') next = curIdx < 0 ? rows.length - 1 : (curIdx - 1 + rows.length) % rows.length;
        else if (key === 'Home') next = 0;
        else next = rows.length - 1;
        const row = rows[next];
        if (row) {
          if (!row.hasAttribute('tabindex')) row.setAttribute('tabindex', '-1');
          row.focus({ preventScroll: false });
          row.scrollIntoView({ block: 'nearest' });
        }
        return;
      }

      if ((key === 'Enter' || key === ' ') && active) {
        // 如果行内已有聚焦的可交互控件，交给它自己处理
        const focusedEl = document.activeElement;
        if (focusedEl && focusedEl !== active && active.contains(focusedEl)) {
          const interactive = focusedEl.closest('button, a, input, [role="button"]');
          if (interactive) return;
        }
        e.preventDefault();
        active.click();
      }
    };

    const onFocusIn = (e: FocusEvent): void => {
      if (!(e.target instanceof Element)) return;
      const row = e.target.closest<HTMLElement>(ROW_SELECTOR);
      document.querySelectorAll('.vb-list-row-focused').forEach((n) => n.classList.remove('vb-list-row-focused'));
      if (row) row.classList.add('vb-list-row-focused');
    };
    const onFocusOut = (e: FocusEvent): void => {
      if (!(e.target instanceof Element)) return;
      const row = e.target.closest<HTMLElement>(ROW_SELECTOR);
      if (row) row.classList.remove('vb-list-row-focused');
    };

    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);
  return null;
}