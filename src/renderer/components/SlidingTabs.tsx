/**
 * 全局分段控件滑块增强（与底部 Dock 同款「真滑块」交互）：
 * 1. 为页面上所有 .sg-subtabs 注入统一的白瓷滑动指示块，切换标签时以同一弹簧曲线滑到目标按钮；
 * 2. 支持鼠标按住拖动：按住任意标签即进入保持态（按在未选中项上滑块先滑过去并停在上面），
 *    移动后滑块 1:1 跟手并在标签间吸附高亮，松手落位并切换到目标标签。
 * 采用 DOM 增强而非逐页改写，新挂载 / 换页 / 主题切换 / 窗口缩放均自动生效。
 */
import { useEffect } from 'react';

const THUMB_CLASS = 'sg-subtab-thumb';
const TAB_SELECTOR = '.sg-subtab';

interface SliderState {
  thumb: HTMLSpanElement;
  ro: ResizeObserver;
  mo: MutationObserver;
  raf: number;
  placed: boolean;
  drag: DragState | null;
  cleanup: () => void;
}

interface DragState {
  pointerId: number;
  startX: number;
  thumbLeft: number;
  thumbWidth: number;
  thumbHeight: number;
  thumbTop: number;
  trackMin: number;
  trackMax: number;
  moved: boolean;
  pressed: HTMLElement;
  near: HTMLElement;
}

interface BoxMetrics {
  tabs: HTMLElement[];
  boxRect: DOMRect;
  trackMin: number;
  trackMax: number;
}

function metrics(box: HTMLElement): BoxMetrics | null {
  const boxRect = box.getBoundingClientRect();
  const tabs = Array.from(box.querySelectorAll<HTMLElement>(`:scope > ${TAB_SELECTOR}`)).filter(
    (t) => t.getBoundingClientRect().width > 0
  );
  if (tabs.length < 2) return null;
  let trackMin = Number.POSITIVE_INFINITY;
  let trackMax = 0;
  for (const t of tabs) {
    const r = t.getBoundingClientRect();
    const left = r.left - boxRect.left;
    trackMin = Math.min(trackMin, left);
    trackMax = Math.max(trackMax, left + r.width);
  }
  return { tabs, boxRect, trackMin, trackMax };
}

function tabRect(box: HTMLElement, tab: HTMLElement): { x: number; y: number; w: number; h: number } {
  const c = box.getBoundingClientRect();
  const b = tab.getBoundingClientRect();
  return {
    x: Math.round((b.left - c.left - box.clientLeft) * 10) / 10,
    y: Math.round((b.top - c.top - box.clientTop) * 10) / 10,
    w: Math.round(b.width * 10) / 10,
    h: Math.round(b.height * 10) / 10
  };
}

export default function SlidingTabsEnhancer() {
  useEffect(() => {
    const states = new WeakMap<HTMLElement, SliderState>();

    const applyThumb = (thumb: HTMLSpanElement, x: number, y: number, w: number, h: number): void => {
      const width = `${Math.round(w * 10) / 10}px`;
      const height = `${Math.round(h * 10) / 10}px`;
      const transform = `translate3d(${Math.round(x * 10) / 10}px, ${Math.round(y * 10) / 10}px, 0)`;
      if (thumb.style.width !== width) thumb.style.width = width;
      if (thumb.style.height !== height) thumb.style.height = height;
      if (thumb.style.transform !== transform) thumb.style.transform = transform;
      if (thumb.style.opacity !== '1') thumb.style.opacity = '1';
    };

    const position = (box: HTMLElement, state: SliderState, instant: boolean): void => {
      if (state.drag) return; // 拖动中由拖动逻辑接管，避免与 Auto 对齐互相打架
      const active = box.querySelector<HTMLElement>(`.sg-subtab.active`);
      if (!active) {
        if (state.thumb.style.opacity !== '0') state.thumb.style.opacity = '0';
        return;
      }
      const r = tabRect(box, active);
      if (r.w < 1 || r.h < 1) {
        if (state.thumb.style.opacity !== '0') state.thumb.style.opacity = '0';
        return;
      }

      const apply = () => applyThumb(state.thumb, r.x, r.y, r.w, r.h);

      if (instant) {
        const prevTransition = state.thumb.style.transition;
        state.thumb.style.transition = 'none';
        apply();
        void state.thumb.offsetWidth;
        state.thumb.style.transition = prevTransition;
      } else {
        apply();
      }
      state.placed = true;
    };

    const schedule = (box: HTMLElement, instant = false): void => {
      const st = states.get(box);
      if (!st) return;
      if (st.raf) cancelAnimationFrame(st.raf);
      st.raf = requestAnimationFrame(() => {
        st.raf = 0;
        position(box, st, instant || !st.placed);
      });
    };

    const setNear = (box: HTMLElement, tab: HTMLElement | null): void => {
      box.querySelectorAll<HTMLElement>(`.${'sg-subtab-near'}`).forEach((el) => {
        if (el !== tab) el.classList.remove('sg-subtab-near');
      });
      if (tab) tab.classList.add('sg-subtab-near');
    };

    /** 指针是否落在标签上；拖动超过阈值后进入 1:1 跟手拖动 */
    const onPointerMove = (box: HTMLElement, st: SliderState, e: PointerEvent): void => {
      const drag = st.drag;
      if (!drag || e.pointerId !== drag.pointerId) return;
      const dx = e.clientX - drag.startX;
      if (!drag.moved && Math.abs(dx) < 4) return;
      const m = metrics(box);
      if (!m) return;
      if (!drag.moved) {
        drag.moved = true;
        box.classList.add('is-dragging');
        document.body.classList.add('sg-subtabs-dragging');
        try {
          box.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
      const pointerX = e.clientX - m.boxRect.left;
      let nearest: HTMLElement = drag.near || drag.pressed;
      let nearestDist = Number.POSITIVE_INFINITY;
      for (const tab of m.tabs) {
        const r = tab.getBoundingClientRect();
        const center = r.left - m.boxRect.left + r.width / 2;
        const dist = Math.abs(pointerX - center);
        if (dist < nearestDist) {
          nearestDist = dist;
          nearest = tab;
        }
      }
      drag.near = nearest;
      setNear(box, nearest);
      const nearRect = tabRect(box, nearest);
      drag.thumbWidth = nearRect.w;
      drag.thumbHeight = nearRect.h;
      drag.thumbTop = nearRect.y;
      const maxLeft = Math.max(m.trackMin, m.trackMax - drag.thumbWidth);
      const left = Math.max(m.trackMin, Math.min(maxLeft, drag.thumbLeft + dx));
      applyThumb(st.thumb, left, drag.thumbTop, drag.thumbWidth, drag.thumbHeight);
    };

    const finishDrag = (box: HTMLElement, st: SliderState, e: PointerEvent, canceled: boolean): void => {
      const drag = st.drag;
      if (!drag || e.pointerId !== drag.pointerId) return;
      st.drag = null;
      const wasDragging = drag.moved;
      box.classList.remove('is-dragging', 'is-holding');
      document.body.classList.remove('sg-subtabs-dragging');
      try {
        if (box.hasPointerCapture(e.pointerId)) box.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (!wasDragging) {
        setNear(box, null);
        // 未发生拖动：交给浏览器原生 click 切换标签，MutationObserver 会把滑块重新对齐
        return;
      }
      // 拖动结束：先吞掉紧随 pointerup 之后浏览器派发的原生 click，
      // 再在下一个任务里由我们切换到最近标签（否则程序化 click 会被拦截器自己吃掉）
      const swallow = (ev: MouseEvent): void => {
        ev.preventDefault();
        ev.stopPropagation();
        box.removeEventListener('click', swallow, true);
      };
      box.addEventListener('click', swallow, true);
      const target = drag.near || drag.pressed;
      setNear(box, null);
      if (canceled) {
        window.setTimeout(() => box.removeEventListener('click', swallow, true), 60);
        schedule(box);
        return;
      }
      window.setTimeout(() => {
        box.removeEventListener('click', swallow, true);
        const current = box.querySelector<HTMLElement>('.sg-subtab.active');
        if (target && target.isConnected && target !== current) {
          target.click();
        }
        schedule(box);
      }, 0);
    };

    const onPointerDown = (box: HTMLElement, st: SliderState, e: PointerEvent): void => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const target = e.target instanceof Element ? e.target.closest<HTMLElement>(TAB_SELECTOR) : null;
      if (!target || target.parentElement !== box) return;
      const m = metrics(box);
      if (!m) return;
      const r = tabRect(box, target);
      const isActive = target.classList.contains('active');
      st.drag = {
        pointerId: e.pointerId,
        startX: e.clientX,
        thumbLeft: r.x,
        thumbWidth: r.w,
        thumbHeight: r.h,
        thumbTop: r.y,
        trackMin: m.trackMin,
        trackMax: m.trackMax,
        moved: false,
        pressed: target,
        near: target
      };
      // 任意标签左键按下即进入保持态；按在未选中项上滑块先滑到该项
      box.classList.add('is-holding');
      document.body.classList.add('sg-subtabs-holding');
      setNear(box, target);
      if (!isActive) {
        applyThumb(st.thumb, r.x, r.y, r.w, r.h);
      }
      void isActive;
    };

    const enhance = (box: HTMLElement): void => {
      if (box.dataset.slidingReady === 'true') return;
      box.querySelectorAll(`:scope > .${THUMB_CLASS}`).forEach((n) => n.remove());
      const thumb = document.createElement('span');
      thumb.className = THUMB_CLASS;
      thumb.setAttribute('aria-hidden', 'true');
      box.prepend(thumb);
      box.dataset.slidingReady = 'true';

      const state: SliderState = {
        thumb,
        ro: new ResizeObserver(() => schedule(box)),
        mo: new MutationObserver((muts) => {
          for (const m of muts) {
            if (m.target instanceof HTMLElement && m.target.classList.contains(THUMB_CLASS)) continue;
            schedule(box);
            return;
          }
        }),
        raf: 0,
        placed: false,
        drag: null,
        cleanup: () => undefined
      };
      state.mo.observe(box, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style'],
        characterData: true
      });
      state.ro.observe(box);

      const handleDown = (e: PointerEvent): void => onPointerDown(box, state, e);
      const handleMove = (e: PointerEvent): void => onPointerMove(box, state, e);
      const handleUp = (e: PointerEvent): void => finishDrag(box, state, e, false);
      const handleCancel = (e: PointerEvent): void => finishDrag(box, state, e, true);
      box.addEventListener('pointerdown', handleDown);
      box.addEventListener('pointermove', handleMove);
      box.addEventListener('pointerup', handleUp);
      box.addEventListener('pointercancel', handleCancel);
      state.cleanup = () => {
        box.removeEventListener('pointerdown', handleDown);
        box.removeEventListener('pointermove', handleMove);
        box.removeEventListener('pointerup', handleUp);
        box.removeEventListener('pointercancel', handleCancel);
      };

      states.set(box, state);
      schedule(box, true);
      // 字体/布局稳定后再校一次位置
      requestAnimationFrame(() => schedule(box, true));
    };

    const scan = (root: ParentNode): void => {
      if (root instanceof HTMLElement && root.matches('.sg-subtabs')) enhance(root);
      if (root instanceof Element || root instanceof Document) {
        (root.querySelectorAll('.sg-subtabs') as NodeListOf<HTMLElement>).forEach((el) => enhance(el));
      }
    };

    const syncAll = (): void => {
      document.querySelectorAll<HTMLElement>('.sg-subtabs').forEach((box) => schedule(box));
    };

    scan(document);
    const docObserver = new MutationObserver((muts) => {
      for (const m of muts) {
        m.addedNodes.forEach((node) => {
          if (!(node instanceof HTMLElement)) return;
          if (node.matches('.sg-subtabs') || node.querySelector('.sg-subtabs')) scan(node);
        });
      }
    });
    docObserver.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', syncAll);
    const onFontsReady = (): void => syncAll();
    if (document.fonts?.ready) void document.fonts.ready.then(onFontsReady).catch(() => undefined);

    return () => {
      docObserver.disconnect();
      window.removeEventListener('resize', syncAll);
    };
  }, []);

  return null;
}