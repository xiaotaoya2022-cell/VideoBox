/**
 * 全局列表滑动高亮光标（参考 MEMORA 的 list-hover-cursor）：
 * - 统一监听带有 data-vb-list-row 的列表行；
 * - 光标在行之间平滑滑动（transform / width / height 过渡）；
 * - 持续对齐当前行矩形，布局变化/弹窗覆盖/列表滚出时立即隐藏，避免错位残留；
 * - 仅覆盖视觉层，pointer-events: none，不影响列表内按钮与文本选择。
 */
import { useEffect } from 'react';

const ROW_SELECTOR = '[data-vb-list-row]';

export default function ListHoverCursor(): null {
  useEffect(() => {
    if (typeof document === 'undefined' || !document.body) return;
    const cursor = document.createElement('div');
    cursor.className = 'vb-list-cursor';
    cursor.setAttribute('aria-hidden', 'true');
    document.body.appendChild(cursor);

    let activeRow: HTMLElement | null = null;
    let pointer = { x: -1, y: -1 };
    let rafId = 0;
    let scrollTimer: ReturnType<typeof setTimeout> | null = null;
    let instantReleaseRaf = 0;
    let lastBox = { l: -1, t: -1, w: -1, h: -1, radius: '', clip: 'none' };
    cursor.style.clipPath = 'none';

    /**
     * 让下一次定位“瞬时吸附”到目标行，不走 transform/width/height 过渡：
     * - 从列表外（上/下边框）首次进入时，若仍从 0×0 或上一行滑动，会看到高亮只长出一角/一条边的“残缺”过程；
     * - 行被滚动容器裁切（顶部/底部半截）时，clipPath 属于目标行，若盒子还在做位移动画会短暂只显示很薄一条；
     * 仅在隐藏→显示、或涉及裁切变化时瞬时定位，完整行之间的日常滑动仍保留平滑过渡。
     */
    const armInstant = (): void => {
      cursor.classList.add('vb-list-cursor--instant');
      if (instantReleaseRaf) cancelAnimationFrame(instantReleaseRaf);
      instantReleaseRaf = requestAnimationFrame(() => {
        instantReleaseRaf = requestAnimationFrame(() => {
          instantReleaseRaf = 0;
          cursor.classList.remove('vb-list-cursor--instant');
        });
      });
    };

    const hide = (): void => {
      activeRow = null;
      lastBox = { l: -1, t: -1, w: -1, h: -1, radius: '', clip: 'none' };
      if (instantReleaseRaf) {
        cancelAnimationFrame(instantReleaseRaf);
        instantReleaseRaf = 0;
      }
      cursor.classList.remove('vb-list-cursor--instant');
      // 关键：hide 时同时清掉真实 DOM 上的 clip-path 并同步基线。
      // 若只重置 lastBox 而保留旧 clip-path，下一次进入完整行时计算出的 none 会与基线相同而被跳过更新，
      // 旧的裁切量就会残留下来，把完整行高亮裁成半截/一条（历史上反复出现的“光标残缺”根因）。
      cursor.style.clipPath = 'none';
      cursor.style.opacity = '0';
    };

    /**
     * 计算行的可见裁切框：逐级与滚动/裁剪祖先的 padding-box 求交。
     * 光标挂在 body 上，若不做裁切，列表滚动时被 overflow 裁掉的行矩形会“越界”画到页头/统计/筛选条上方。
     */
    const visibleClipOf = (row: HTMLElement): { left: number; top: number; right: number; bottom: number } => {
      let left = 0;
      let top = 0;
      let right = window.innerWidth;
      let bottom = window.innerHeight;
      let el: HTMLElement | null = row.parentElement;
      while (el && el !== document.documentElement) {
        const cs = window.getComputedStyle(el);
        const clipY = /(hidden|auto|scroll|clip)/.test(cs.overflowY);
        const clipX = /(hidden|auto|scroll|clip)/.test(cs.overflowX);
        if (clipX || clipY) {
          const r = el.getBoundingClientRect();
          const innerLeft = r.left + el.clientLeft;
          const innerTop = r.top + el.clientTop;
          if (clipX) {
            left = Math.max(left, innerLeft);
            right = Math.min(right, innerLeft + el.clientWidth);
          }
          if (clipY) {
            top = Math.max(top, innerTop);
            bottom = Math.min(bottom, innerTop + el.clientHeight);
          }
        }
        if (right <= left || bottom <= top) break;
        el = el.parentElement;
      }
      return { left, top, right, bottom };
    };

    const hasBlockingOverlay = (): boolean => {
      const selectors = [
        '.ant-modal-wrap',
        '.ant-drawer-content-wrapper',
        '.ant-dropdown:not(.ant-dropdown-hidden)',
        '.ant-select-dropdown:not(.ant-select-dropdown-hidden)',
        '.sg-context-menu'
      ];
      for (const sel of selectors) {
        const nodes = document.querySelectorAll<HTMLElement>(sel);
        for (const el of nodes) {
          const cs = window.getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
          const r = el.getBoundingClientRect();
          if (r.width < 4 || r.height < 4) continue;
          return true;
        }
      }
      return false;
    };

    const findRow = (target: EventTarget | null): HTMLElement | null => {
      if (!(target instanceof Element)) return null;
      const row = target.closest(ROW_SELECTOR);
      if (!(row instanceof HTMLElement)) return null;
      const hiddenModal = row.closest('.ant-modal-wrap');
      if (hiddenModal && window.getComputedStyle(hiddenModal).display === 'none') return null;
      return row;
    };

    const sync = (): void => {
      rafId = 0;
      const row = activeRow;
      if (!row) return;
      if (!row.isConnected || hasBlockingOverlay()) {
        hide();
        return;
      }
      const rect = row.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) {
        hide();
        return;
      }
      // 与滚动容器裁切框求交：被滚动裁掉的部分不绘制，避免高亮越界覆盖页头/筛选条/其他层级
      const clipBound = visibleClipOf(row);
      const visL = Math.max(rect.left, clipBound.left);
      const visT = Math.max(rect.top, clipBound.top);
      const visR = Math.min(rect.right, clipBound.right);
      const visB = Math.min(rect.bottom, clipBound.bottom);
      if (visR - visL < 4 || visB - visT < 4) {
        hide();
        return;
      }
      // 鼠标仍在行内，且该位置没有被其他浮层/遮挡物覆盖，否则立即隐藏
      if (pointer.x >= 0 && pointer.y >= 0) {
        const inside =
          pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top && pointer.y <= rect.bottom;
        if (!inside) {
          hide();
          return;
        }
        const topEl = document.elementFromPoint(pointer.x, pointer.y);
        if (topEl && !(topEl === row || row.contains(topEl))) {
          hide();
          return;
        }
      }
      const cs = window.getComputedStyle(row);
      const radius = cs.borderRadius && cs.borderRadius !== '0px' ? cs.borderRadius : '11px';
      if (radius !== lastBox.radius) {
        cursor.style.borderRadius = radius;
        lastBox.radius = radius;
      }
      const l = Number(rect.left.toFixed(1));
      const t = Number(rect.top.toFixed(1));
      const w = Number(rect.width.toFixed(1));
      const h = Number(rect.height.toFixed(1));
      const clipTop = Math.max(0, Number((clipBound.top - rect.top).toFixed(1)));
      const clipRight = Math.max(0, Number((rect.right - clipBound.right).toFixed(1)));
      const clipBottom = Math.max(0, Number((rect.bottom - clipBound.bottom).toFixed(1)));
      const clipLeft = Math.max(0, Number((clipBound.left - rect.left).toFixed(1)));
      const clip = clipTop || clipRight || clipBottom || clipLeft
        ? `inset(${clipTop}px ${clipRight}px ${clipBottom}px ${clipLeft}px)`
        : 'none';
      const wasVisible = cursor.style.opacity === '1';
      const prevClip = lastBox.clip;
      const shouldSnap = !wasVisible || clip !== 'none' || prevClip !== 'none';
      if (shouldSnap) armInstant();
      if (l !== lastBox.l || t !== lastBox.t || w !== lastBox.w || h !== lastBox.h) {
        cursor.style.transform = `translate3d(${l}px, ${t}px, 0)`;
        cursor.style.width = `${w}px`;
        cursor.style.height = `${h}px`;
        lastBox.l = l;
        lastBox.t = t;
        lastBox.w = w;
        lastBox.h = h;
      }
      if (clip !== lastBox.clip) {
        cursor.style.clipPath = clip;
        lastBox.clip = clip;
      }
      if (cursor.style.opacity !== '1') cursor.style.opacity = '1';
      rafId = requestAnimationFrame(sync);
    };

    const schedule = (): void => {
      if (!rafId && activeRow) rafId = requestAnimationFrame(sync);
    };

    const onMouseMove = (event: MouseEvent): void => {
      pointer = { x: event.clientX, y: event.clientY };
      const row = findRow(event.target);
      if (!row) {
        if (activeRow) hide();
        return;
      }
      if (hasBlockingOverlay()) {
        hide();
        return;
      }
      activeRow = row;
      sync();
    };

    const onScroll = (): void => {
      if (pointer.x < 0 || pointer.y < 0) {
        if (activeRow) schedule();
        return;
      }
      cursor.classList.add('vb-list-cursor--instant');
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        scrollTimer = null;
        cursor.classList.remove('vb-list-cursor--instant');
      }, 140);
      if (hasBlockingOverlay()) {
        hide();
        return;
      }
      // 滚动后鼠标下方可能是另一行，按当前位置重新定位，避免停留在旧行
      const under = document.elementFromPoint(pointer.x, pointer.y);
      const row = findRow(under);
      if (row) {
        activeRow = row;
        sync();
      } else if (activeRow) {
        hide();
      }
    };

    const onResize = (): void => {
      if (activeRow) schedule();
    };

    const onPointerDown = (): void => {
      hide();
    };

    const onWindowBlur = (): void => hide();

    document.addEventListener('mousemove', onMouseMove, { passive: true });
    document.addEventListener('mouseleave', hide);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseleave', hide);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', onWindowBlur);
      if (scrollTimer) clearTimeout(scrollTimer);
      if (rafId) cancelAnimationFrame(rafId);
      if (instantReleaseRaf) cancelAnimationFrame(instantReleaseRaf);
      cursor.remove();
    };
  }, []);

  return null;
}