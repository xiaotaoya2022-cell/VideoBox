/**
 * 内置浏览器：元素拾取器 + 去广告规则管理中心（隔离 Shadow DOM UI）。
 * 仅使用 ipcRenderer 调用主进程白名单 adblock:* IPC，不向页面暴露任何 Node 能力。
 */
import { ipcRenderer } from 'electron';
import type { AdblockListState, AdblockRuleState, AdblockUiState, AdblockUpdateResponse } from '../shared/types';

function escHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cssEscape(value: string): string {
  try {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
  } catch {
    // ignore
  }
  return value.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
}

function buildSelector(el: Element): string {
  if (!(el instanceof Element)) return '';
  if (el.id) {
    const idSel = `#${cssEscape(el.id)}`;
    try {
      if (document.querySelectorAll(idSel).length === 1) return idSel;
    } catch {
      // ignore
    }
  }
  const stableClasses = (node: Element): string[] =>
    Array.from(node.classList || [])
      .filter((c) => c && c.length <= 40 && !/^(active|hover|focus|selected|show|open|hidden|visible)$/i.test(c))
      .filter((c) => !/^[a-z0-9]{10,}$/i.test(c) || /^[a-z]+[A-Z]/.test(c))
      .slice(0, 2);

  const tag = el.tagName.toLowerCase();
  const cls = stableClasses(el);
  const simple = `${tag}${cls.map((c) => `.${cssEscape(c)}`).join('')}`;
  try {
    if (document.querySelectorAll(simple).length === 1) return simple;
  } catch {
    // ignore
  }

  const parts: string[] = [];
  let cur: Element | null = el;
  let depth = 0;
  while (cur && cur !== document.documentElement && depth < 6) {
    if (cur.id) {
      parts.unshift(`#${cssEscape(cur.id)}`);
      const candidate = parts.join(' > ');
      try {
        if (document.querySelectorAll(candidate).length === 1) return candidate;
      } catch {
        // ignore
      }
      break;
    }
    const node: Element = cur;
    const c = stableClasses(node);
    let part = node.tagName.toLowerCase() + c.map((x) => `.${cssEscape(x)}`).join('');
    const parent: Element | null = node.parentElement;
    if (parent) {
      const sameTag = Array.from(parent.children).filter((s) => s.tagName === node.tagName);
      if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(node) + 1})`;
    }
    parts.unshift(part);
    if (parts.length >= 2) {
      const candidate = parts.join(' > ');
      try {
        if (document.querySelectorAll(candidate).length === 1) return candidate;
      } catch {
        // ignore
      }
    }
    cur = parent;
    depth += 1;
  }
  // fallback: full nth-of-type path
  const chain: string[] = [];
  cur = el;
  while (cur && cur !== document.documentElement) {
    const node: Element = cur;
    if (node.id) {
      chain.unshift(`#${cssEscape(node.id)}`);
      break;
    }
    let part = node.tagName.toLowerCase();
    const parent: Element | null = node.parentElement;
    if (parent) {
      const sameTag = Array.from(parent.children).filter((s) => s.tagName === node.tagName);
      if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(node) + 1})`;
    }
    chain.unshift(part);
    cur = parent;
  }
  return chain.join(' > ');
}

function describeElement(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  const cls = Array.from(el.classList || [])
    .slice(0, 2)
    .map((c) => `.${c}`)
    .join('');
  return `${tag}${id}${cls}`.slice(0, 64);
}

export interface PickerOptions {
  isEnabled: () => boolean;
  onActiveChange: (active: boolean) => void;
}

export function createElementPicker(options: PickerOptions): {
  start: () => void;
  stop: () => void;
  isActive: () => boolean;
} {
  let host: HTMLDivElement | null = null;
  let shadow: ShadowRoot | null = null;
  let box: HTMLDivElement | null = null;
  let label: HTMLDivElement | null = null;
  let toast: HTMLDivElement | null = null;
  let catcher: HTMLDivElement | null = null;
  let active = false;
  let lastTarget: Element | null = null;
  let pendingPoint: { x: number; y: number } | null = null;
  let pickHideTimer: ReturnType<typeof setTimeout> | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  const OWN_IDS = ['__vb_picker_overlay__', '__vb_capture_titlebar__', '__vb_rules_panel__'];

  const isOwnNode = (node: EventTarget | null): boolean => {
    if (!(node instanceof Element)) return false;
    if (OWN_IDS.includes(node.id)) return true;
    try {
      const root = node.getRootNode();
      if (root instanceof ShadowRoot && root.host instanceof Element && OWN_IDS.includes(root.host.id)) return true;
    } catch {
      // ignore
    }
    return false;
  };

  const getTargetAt = (x: number, y: number): Element | null => {
    let list: Element[] = [];
    try {
      list = document.elementsFromPoint(x, y);
    } catch {
      const single = document.elementFromPoint(x, y);
      if (single) list = [single];
    }
    for (const el of list) {
      if (!(el instanceof Element)) continue;
      if (isOwnNode(el)) continue;
      if (el === document.documentElement || el === document.body) continue;
      return el;
    }
    return null;
  };

  const showToast = (msg: string, tone: 'ok' | 'err' = 'ok', persist = false): void => {
    if (!toast) return;
    toast.textContent = msg;
    toast.dataset.tone = tone;
    toast.style.opacity = '1';
    toast.style.transform = 'translate(-50%, 0)';
    if (toastTimer) clearTimeout(toastTimer);
    if (!persist) {
      toastTimer = setTimeout(() => {
        if (toast) {
          toast.style.opacity = '0';
          toast.style.transform = 'translate(-50%, -6px)';
        }
      }, 2200);
    }
  };

  const ensureHost = (): void => {
    if (host) return;
    host = document.createElement('div');
    host.id = '__vb_picker_overlay__';
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        * { box-sizing: border-box; }
        .catcher {
          position: fixed; left: 0; right: 0; top: 40px; bottom: 0;
          z-index: 1; pointer-events: auto; cursor: crosshair; background: transparent;
        }
        .box {
          position: fixed; left: 0; top: 0; display: none; pointer-events: none; z-index: 2;
          border: 2px solid #3b82f6; border-radius: 4px;
          background: rgba(59, 130, 246, 0.16);
          box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.45), 0 8px 26px rgba(2, 6, 23, 0.35);
          transition: left 60ms ease, top 60ms ease, width 60ms ease, height 60ms ease;
          font: 11px/1.2 "Segoe UI", "Microsoft YaHei UI", sans-serif;
        }
        .box .tag {
          position: absolute; left: -2px; bottom: calc(100% + 4px);
          background: #1d4ed8; color: #fff; padding: 3px 7px; border-radius: 5px;
          white-space: nowrap; max-width: 360px; overflow: hidden; text-overflow: ellipsis;
          box-shadow: 0 4px 12px rgba(2, 6, 23, 0.35);
        }
        .hud {
          position: fixed; top: 52px; left: 50%; transform: translateX(-50%); z-index: 3;
          display: flex; align-items: center; gap: 8px;
          background: rgba(15, 23, 42, 0.94); color: #e2e8f0;
          border: 1px solid rgba(96, 165, 250, 0.45);
          border-radius: 999px; padding: 7px 14px;
          font: 12px/1.3 "Segoe UI", "Microsoft YaHei UI", sans-serif;
          box-shadow: 0 12px 30px rgba(2, 6, 23, 0.42);
          backdrop-filter: blur(12px);
          pointer-events: none; white-space: nowrap;
        }
        .hud b { color: #93c5fd; font-weight: 600; }
        .toast {
          position: fixed; top: 96px; left: 50%; transform: translate(-50%, 0); z-index: 4;
          background: #0f172a; color: #f8fafc; border: 1px solid rgba(148, 163, 184, 0.3);
          border-radius: 10px; padding: 9px 14px; font: 12px/1.3 "Segoe UI", "Microsoft YaHei UI", sans-serif;
          box-shadow: 0 14px 34px rgba(2, 6, 23, 0.45); opacity: 0; transition: opacity 180ms ease, transform 180ms ease;
          max-width: 80vw; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; pointer-events: none;
        }
        .toast[data-tone='ok'] { border-color: rgba(52, 211, 153, 0.5); }
        .toast[data-tone='err'] { border-color: rgba(248, 113, 113, 0.55); }
      </style>
      <div class="catcher"></div>
      <div class="box"><div class="tag"></div></div>
      <div class="hud"><b>拾取模式</b><span>移动鼠标高亮目标 · 左键点击拦截 · 右键或 Esc 取消</span></div>
      <div class="toast"></div>`;
    box = shadow.querySelector('.box') as HTMLDivElement;
    label = shadow.querySelector('.box .tag') as HTMLDivElement;
    toast = shadow.querySelector('.toast') as HTMLDivElement;
    catcher = shadow.querySelector('.catcher') as HTMLDivElement;
    const swallowClick = (e: Event): void => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    catcher.addEventListener('click', swallowClick, true);
    catcher.addEventListener('mousedown', swallowClick, true);
    catcher.addEventListener('mouseup', swallowClick, true);
    document.documentElement.appendChild(host);
  };

  const updateHighlight = (): void => {
    if (!active || !pendingPoint || !box || !label) return;
    const el = getTargetAt(pendingPoint.x, pendingPoint.y);
    if (!el) {
      box.style.display = 'none';
      lastTarget = null;
      return;
    }
    lastTarget = el;
    const r = el.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = `${Math.max(0, r.left)}px`;
    box.style.top = `${Math.max(0, r.top)}px`;
    box.style.width = `${Math.max(2, r.width)}px`;
    box.style.height = `${Math.max(2, r.height)}px`;
    label.textContent = describeElement(el);
    const labelBelow = r.top < 36;
    label.style.bottom = labelBelow ? 'auto' : 'calc(100% + 4px)';
    label.style.top = labelBelow ? 'calc(100% + 4px)' : 'auto';
  };

  const onMouseMove = (e: MouseEvent): void => {
    if (!active) return;
    pendingPoint = { x: e.clientX, y: e.clientY };
    updateHighlight();
  };

  const onViewportChange = (): void => {
    if (!active || !pendingPoint) return;
    updateHighlight();
  };

  const onWheel = (e: WheelEvent): void => {
    if (!active) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      window.scrollBy(e.deltaX, e.deltaY);
    } catch {
      // ignore
    }
    if (pendingPoint) updateHighlight();
  };

  const applyPick = (target: Element): void => {
    const selector = buildSelector(target);
    if (!selector) {
      cancel();
      return;
    }
    const domain = location.hostname.toLowerCase().replace(/^www\./, '');
    active = false;
    cleanupListeners();
    options.onActiveChange(false);
    if (box) box.style.display = 'none';
    if (shadow) {
      const hud = shadow.querySelector('.hud') as HTMLElement | null;
      if (hud) hud.style.display = 'none';
    }
    if (catcher) {
      catcher.style.cursor = 'default';
      if (pickHideTimer) clearTimeout(pickHideTimer);
      pickHideTimer = setTimeout(() => {
        pickHideTimer = null;
        if (catcher) {
          catcher.style.pointerEvents = 'none';
          catcher.style.display = 'none';
        }
      }, 160);
    }
    if (toast) {
      showToast(`正在保存规则：${domain}##${selector}`, 'ok', true);
    }
    void ipcRenderer
      .invoke('adblock:addRule', { source: 'picked', domain, selector })
      .then(() => {
        showToast(`已拦截该元素并保存规则：${domain}##${selector}`, 'ok');
        setTimeout(() => {
          teardown();
        }, 2300);
      })
      .catch(() => {
        showToast('保存规则失败，请重试', 'err');
        setTimeout(teardown, 1800);
      });
  };

  const onPointerDown = (e: PointerEvent): void => {
    if (!active) return;
    if (e.button !== 0) return;
    const target = getTargetAt(e.clientX, e.clientY) ?? lastTarget;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (!target) return;
    applyPick(target);
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (!active) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  };

  const onContextMenu = (e: MouseEvent): void => {
    if (!active) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    cancel();
  };

  const cleanupListeners = (): void => {
    if (catcher) {
      catcher.removeEventListener('mousemove', onMouseMove, true);
      catcher.removeEventListener('pointerdown', onPointerDown, true);
      catcher.removeEventListener('wheel', onWheel);
    }
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('contextmenu', onContextMenu, true);
    window.removeEventListener('scroll', onViewportChange, true);
    window.removeEventListener('resize', onViewportChange, true);
  };

  const cancel = (): void => {
    active = false;
    cleanupListeners();
    options.onActiveChange(false);
    teardown();
  };

  const teardown = (): void => {
    cleanupListeners();
    if (pickHideTimer) {
      clearTimeout(pickHideTimer);
      pickHideTimer = null;
    }
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (host) {
      host.remove();
      host = null;
      shadow = null;
      box = null;
      label = null;
      toast = null;
      catcher = null;
    }
  };

  const start = (): void => {
    if (active) return;
    if (!options.isEnabled()) return;
    active = true;
    lastTarget = null;
    pendingPoint = null;
    if (pickHideTimer) {
      clearTimeout(pickHideTimer);
      pickHideTimer = null;
    }
    ensureHost();
    if (box) box.style.display = 'none';
    if (toast) toast.style.opacity = '0';
    if (catcher) {
      catcher.style.display = 'block';
      catcher.style.pointerEvents = 'auto';
      catcher.style.cursor = 'crosshair';
      catcher.addEventListener('mousemove', onMouseMove, true);
      catcher.addEventListener('pointerdown', onPointerDown, true);
      catcher.addEventListener('wheel', onWheel, { passive: false });
    }
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange, true);
    options.onActiveChange(true);
  };

  const stop = (): void => {
    if (!active) return;
    cancel();
  };

  return {
    start,
    stop,
    isActive: () => active
  };
}

export interface RulesPanelOptions {
  onClose: (dirty: boolean) => void;
  onStartPicker: () => void;
}

export function createRulesPanel(options: RulesPanelOptions): {
  open: (state: AdblockUiState) => void;
  close: () => void;
  updateState: (state: AdblockUiState) => void;
  isOpen: () => boolean;
} {
  let host: HTMLDivElement | null = null;
  let shadow: ShadowRoot | null = null;
  let open = false;
  let state: AdblockUiState | null = null;
  let dirty = false;
  let busy = false;
  let statusMsg = '';
  let manualValue = '';

  const groupLabel: Record<AdblockListState['group'], string> = {
    core: '核心',
    privacy: '隐私',
    china: '中文',
    annoyance: '清理'
  };

  const applyState = (next: AdblockUiState): void => {
    state = next;
    render();
  };

  const runAction = async (invokeChannel: string, payload: Record<string, unknown>, onDone?: () => void): Promise<void> => {
    if (busy) return;
    busy = true;
    statusMsg = '正在重建过滤引擎…';
    render();
    try {
      const next = (await ipcRenderer.invoke(invokeChannel, payload)) as AdblockUiState;
      if (next && typeof next === 'object') {
        state = next;
        dirty = true;
        if (onDone) onDone();
        else statusMsg = '规则已应用 · 关闭面板后自动刷新当前页面';
      } else {
        statusMsg = '操作未生效';
      }
    } catch {
      statusMsg = '操作失败，请重试';
    } finally {
      busy = false;
      render();
    }
  };

  const handleClick = (e: Event): void => {
    const target = e.target instanceof Element ? e.target.closest('[data-action]') : null;
    if (!target) {
      if (e.target instanceof Element && e.target.classList.contains('backdrop')) {
        doClose();
      }
      return;
    }
    const action = target.getAttribute('data-action') || '';
    const id = target.getAttribute('data-id') || '';
    if (action === 'close') {
      e.preventDefault();
      doClose();
    } else if (action === 'pick') {
      e.preventDefault();
      doClose(false);
      options.onStartPicker();
    } else if (action === 'add-manual') {
      e.preventDefault();
      const rule = manualValue.trim();
      if (!rule) {
        statusMsg = '请输入要添加的过滤规则';
        render();
        return;
      }
      void runAction('adblock:addRule', { source: 'manual', rule }, () => {
        manualValue = '';
      });
    } else if (action === 'toggle-list') {
      e.preventDefault();
      const list = state?.lists.find((x) => x.id === id);
      if (!list) return;
      void runAction('adblock:setList', { id, enabled: !list.enabled });
    } else if (action === 'toggle-rule') {
      e.preventDefault();
      const rule = state?.customRules.find((x) => x.id === id);
      if (!rule) return;
      void runAction('adblock:toggleRule', { id, enabled: !rule.enabled });
    } else if (action === 'remove-rule') {
      e.preventDefault();
      void runAction('adblock:removeRule', { id });
    } else if (action === 'update-lists') {
      e.preventDefault();
      void handleUpdateLists();
    } else if (action === 'toggle-site') {
      e.preventDefault();
      const domain = target.getAttribute('data-domain') || '';
      if (!domain || !state) return;
      const isWhitelisted = state.whitelist.includes(domain);
      void runAction('adblock:setSiteWhitelist', { domain, whitelisted: !isWhitelisted }, () => {
        statusMsg = isWhitelisted ? `已恢复 ${domain} 的去广告拦截` : `已将 ${domain} 加入白名单，该站停用去广告`;
      });
    } else if (action === 'remove-site') {
      e.preventDefault();
      const domain = target.getAttribute('data-domain') || '';
      if (!domain) return;
      void runAction('adblock:setSiteWhitelist', { domain, whitelisted: false }, () => {
        statusMsg = `已将 ${domain} 移出白名单`;
      });
    }
  };

  const handleUpdateLists = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    statusMsg = '正在从 GitHub / jsDelivr CDN 下载最新过滤列表并重建引擎，请稍候…';
    render();
    try {
      const res = (await ipcRenderer.invoke('adblock:updateLists')) as AdblockUpdateResponse;
      if (res && res.state && res.result) {
        state = res.state;
        if (res.result.ok) dirty = true;
        statusMsg = res.result.message;
      } else {
        statusMsg = '更新未返回有效结果';
      }
    } catch (e) {
      statusMsg = `更新失败：${e instanceof Error ? e.message : '网络异常或 GitHub 无法访问'}`;
    } finally {
      busy = false;
      render();
    }
  };

  const handleInput = (e: Event): void => {
    const target = e.target as HTMLInputElement | null;
    if (target && target.id === 'vbManualRuleInput') {
      manualValue = target.value;
    }
  };

  const handleKey = (e: KeyboardEvent): void => {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      doClose();
    } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.id === 'vbManualRuleInput') {
      e.preventDefault();
      const btn = shadow?.querySelector<HTMLButtonElement>('[data-action="add-manual"]');
      btn?.click();
    }
  };

  const render = (): void => {
    if (!shadow || !state) return;
    const s = state;
    const enabledLists = s.lists.filter((l) => l.enabled);
    const totalDefaultRules = s.lists.reduce((sum, l) => sum + (l.enabled ? l.ruleCount : 0), 0);
    const manualRules = s.customRules.filter((r) => r.source === 'manual');
    const pickedRules = s.customRules.filter((r) => r.source === 'picked');
    const whitelist = s.whitelist || [];
    let siteDomain = '';
    try {
      siteDomain = location.hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      siteDomain = '';
    }
    const siteWhitelisted = siteDomain ? whitelist.includes(siteDomain) : false;
    const updatedLabel = s.listsUpdatedAt
      ? new Date(s.listsUpdatedAt).toLocaleString('zh-CN', { hour12: false })
      : '内置离线版本';
    const whitelistRows = whitelist
      .map(
        (domain) => `
        <div class="row">
          <div class="row-main">
            <div class="row-title"><span class="mono">${escHtml(domain)}</span><span class="tag">白名单</span></div>
            <div class="row-desc">该站点下停用广告拦截</div>
          </div>
          <button class="del-btn" data-action="remove-site" data-domain="${escHtml(domain)}" title="移出白名单" aria-label="移出白名单">✕</button>
        </div>`
      )
      .join('');

    const listRows = s.lists
      .map(
        (l) => `
      <div class="row ${l.enabled ? '' : 'off'}">
        <div class="row-main">
          <div class="row-title">${escHtml(l.name)}<span class="tag tag-${l.group}">${groupLabel[l.group]}</span></div>
          <div class="row-desc">${escHtml(l.desc)} · <span class="mono">${l.ruleCount.toLocaleString()} 条</span></div>
        </div>
        <button class="switch ${l.enabled ? 'on' : ''}" data-action="toggle-list" data-id="${escHtml(l.id)}" aria-label="切换 ${escHtml(l.name)}"></button>
      </div>`
      )
      .join('');

    const ruleRow = (r: AdblockRuleState): string => {
      const badge = r.source === 'picked' ? '<span class="tag tag-picked">拾取</span>' : '<span class="tag tag-manual">手动</span>';
      return `
      <div class="row rule-row ${r.enabled ? '' : 'off'}">
        <div class="row-main">
          <div class="rule-text"><code>${escHtml(r.rule)}</code>${badge}</div>
          <div class="row-desc">${r.domain ? `站点 ${escHtml(r.domain)} · ` : ''}${r.enabled ? '已启用' : '已停用'}</div>
        </div>
        <div class="row-actions">
          <button class="switch ${r.enabled ? 'on' : ''}" data-action="toggle-rule" data-id="${escHtml(r.id)}" aria-label="切换规则"></button>
          <button class="del-btn" data-action="remove-rule" data-id="${escHtml(r.id)}" title="删除规则" aria-label="删除规则">✕</button>
        </div>
      </div>`;
    };

    const manualHtml = manualRules.length
      ? manualRules.map(ruleRow).join('')
      : '<div class="empty">还没有手动规则。可在上方输入 Adblock 语法规则，例如 <code>||ads.example.com^</code> 或 <code>example.com##.ad-banner</code>。</div>';
    const pickedHtml = pickedRules.length
      ? pickedRules.map(ruleRow).join('')
      : '<div class="empty">还没有拾取规则。点击右上角「拾取元素」，在网页上悬停高亮并左键点击即可拦截。</div>';

    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        * { box-sizing: border-box; }
        .backdrop {
          position: fixed; inset: 0; z-index: 2147483647;
          background: rgba(8, 13, 25, 0.48); backdrop-filter: blur(4px);
          display: flex; align-items: center; justify-content: center;
          font: 13px/1.45 "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif;
          color: #0f172a; padding: 20px;
          animation: vb-backdrop-in 180ms ease-out backwards;
        }
        @keyframes vb-backdrop-in {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes vb-panel-in {
          from { opacity: 0; transform: translateY(8px) scale(0.975); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        .dialog {
          width: min(860px, 94vw); max-height: min(84vh, 820px);
          background: #f8fafc; border-radius: 18px;
          border: 1px solid rgba(148, 163, 184, 0.35);
          box-shadow: 0 32px 90px rgba(2, 6, 23, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.9);
          display: flex; flex-direction: column; overflow: hidden;
          animation: vb-panel-in 240ms cubic-bezier(0.16, 1, 0.3, 1) backwards;
        }
        .head {
          display: flex; align-items: center; justify-content: space-between; gap: 14px;
          padding: 16px 18px 14px; background: #ffffff; border-bottom: 1px solid #e2e8f0;
        }
        .head-left { display: flex; align-items: center; gap: 12px; min-width: 0; }
        .shield {
          width: 38px; height: 38px; border-radius: 11px; flex: none;
          background: linear-gradient(160deg, #2563eb, #1d4ed8);
          display: inline-flex; align-items: center; justify-content: center;
          color: #fff; box-shadow: 0 6px 16px rgba(37, 99, 235, 0.3);
        }
        .head h2 { margin: 0; font-size: 16px; font-weight: 700; letter-spacing: 0.01em; }
        .head p { margin: 3px 0 0; font-size: 11.5px; color: #64748b; }
        .head-actions { display: flex; align-items: center; gap: 8px; flex: none; }
        button { font: inherit; cursor: pointer; }
        .btn {
          height: 32px; padding: 0 12px; border-radius: 9px; border: 1px solid #cbd5e1;
          background: #ffffff; color: #1e293b; font-size: 12px; font-weight: 600;
          display: inline-flex; align-items: center; gap: 6px;
          transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, scale 90ms cubic-bezier(0.16, 1, 0.3, 1);
        }
        .btn:active:not(:disabled) { scale: 0.95; }
        .btn:hover { background: #f1f5f9; border-color: #94a3b8; }
        .btn.primary { background: #2563eb; border-color: #2563eb; color: #fff; box-shadow: 0 4px 12px rgba(37, 99, 235, 0.25); }
        .btn.primary:hover { background: #1d4ed8; }
        .btn.ghost { border-color: transparent; background: transparent; padding: 0 8px; }
        .btn.ghost:hover { background: #e2e8f0; }
        .close-x { width: 32px; height: 32px; padding: 0; justify-content: center; font-size: 14px; }
        .stats {
          display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
          padding: 10px 18px; background: #f1f5f9; border-bottom: 1px solid #e2e8f0;
          font-size: 11.5px; color: #475569;
        }
        .stat { display: inline-flex; align-items: center; gap: 5px; }
        .stat b { color: #0f172a; font-weight: 700; }
        .dot { width: 7px; height: 7px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.15); }
        .dot.off { background: #f59e0b; box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.16); }
        .body { padding: 14px 18px 16px; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; }
        .banner {
          padding: 9px 12px; border-radius: 10px; background: #fffbeb; border: 1px solid #fde68a;
          color: #92400e; font-size: 12px;
        }
        .section { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 13px; overflow: hidden; flex: none; }
        .section-head {
          display: flex; align-items: center; justify-content: space-between; gap: 10px;
          padding: 11px 14px 8px; border-bottom: 1px solid #f1f5f9;
        }
        .section-head h3 { margin: 0; font-size: 13px; font-weight: 700; color: #0f172a; }
        .section-head span { font-size: 11px; color: #64748b; }
        .section-head .head-right { display: flex; align-items: center; gap: 10px; min-width: 0; }
        .btn.sm { height: 27px; padding: 0 10px; font-size: 11px; border-radius: 8px; }
        .btn:disabled { opacity: 0.55; cursor: not-allowed; }
        .site-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; }
        .rows { display: flex; flex-direction: column; }
        .row {
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          padding: 9px 14px; border-bottom: 1px solid #f1f5f9;
        }
        .row:last-child { border-bottom: none; }
        .row.off { opacity: 0.62; }
        .row-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
        .row-title { display: flex; align-items: center; gap: 7px; font-size: 12.5px; font-weight: 650; color: #0f172a; }
        .row-desc { font-size: 11px; color: #64748b; }
        .mono { font-family: "Cascadia Mono", "Consolas", monospace; font-variant-numeric: tabular-nums; }
        .tag {
          font-size: 9.5px; font-weight: 650; padding: 1px 6px; border-radius: 999px;
          background: #e2e8f0; color: #475569; flex: none;
        }
        .tag-core { background: #dbeafe; color: #1d4ed8; }
        .tag-privacy { background: #ede9fe; color: #6d28d9; }
        .tag-china { background: #fee2e2; color: #b91c1c; }
        .tag-annoyance { background: #dcfce7; color: #15803d; }
        .tag-manual { background: #dbeafe; color: #1d4ed8; }
        .tag-picked { background: #fef3c7; color: #b45309; }
        .switch {
          width: 34px; height: 19px; border-radius: 999px; border: 0; padding: 2px; flex: none;
          background: #cbd5e1; position: relative; cursor: pointer;
          transition: background-color 160ms ease, scale 90ms cubic-bezier(0.16, 1, 0.3, 1);
        }
        .switch:active { scale: 0.92 0.88; }
        .switch::after {
          content: ''; display: block; width: 15px; height: 15px; border-radius: 50%;
          background: #ffffff; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.3);
          transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        .switch.on { background: #2563eb; }
        .switch.on::after { transform: translateX(15px); }
        .add-row { display: flex; gap: 8px; padding: 11px 14px 10px; border-bottom: 1px solid #f1f5f9; }
        .add-row input {
          flex: 1; min-width: 0; height: 34px; border-radius: 9px; border: 1px solid #cbd5e1;
          background: #f8fafc; padding: 0 11px; font: 12px/1.2 "Cascadia Mono", "Consolas", "Microsoft YaHei UI", monospace; color: #0f172a;
          outline: none; transition: border-color 140ms ease, box-shadow 140ms ease;
        }
        .add-row input:focus { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12); background: #fff; }
        .rule-row .row-main { flex: 1; }
        .rule-text { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
        .rule-text code {
          font: 11.5px/1.35 "Cascadia Mono", "Consolas", monospace; color: #0f172a;
          background: #f1f5f9; border-radius: 5px; padding: 2px 6px; word-break: break-all;
        }
        .row-actions { display: flex; align-items: center; gap: 6px; flex: none; }
        .del-btn {
          width: 26px; height: 26px; border-radius: 7px; border: 0; background: transparent;
          color: #94a3b8; font-size: 12px; display: inline-flex; align-items: center; justify-content: center;
          transition: background-color 130ms ease, color 130ms ease;
        }
        .del-btn:hover { background: #fee2e2; color: #dc2626; }
        .empty { padding: 14px; font-size: 12px; color: #64748b; }
        .empty code { font: 11.5px "Cascadia Mono", monospace; background: #f1f5f9; padding: 1px 5px; border-radius: 4px; }
        .foot {
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          padding: 11px 18px; border-top: 1px solid #e2e8f0; background: #ffffff;
          font-size: 11.5px; color: #64748b;
        }
        .foot .status { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .foot .status.err { color: #dc2626; }
        @media (max-width: 640px) {
          .head p { display: none; }
          .head-actions .btn span.text { display: none; }
        }
      </style>
      <div class="backdrop">
        <div class="dialog" role="dialog" aria-modal="true" aria-label="去广告规则中心">
          <div class="head">
            <div class="head-left">
              <span class="shield" aria-hidden="true">
                <svg width="19" height="19" viewBox="0 0 24 24"><path d="M12 2.2l7.5 3v6.1c0 4.8-3.1 8.7-7.5 10.3-4.4-1.6-7.5-5.5-7.5-10.3V5.2L12 2.2z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8.7 12l2.2 2.2 4.4-4.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
              </span>
              <div>
                <h2>去广告规则中心</h2>
                <p>Ghostery AdBlocker · EasyList / EasyPrivacy / uBlock Origin / 中文规则 · 支持在线更新与站点白名单</p>
              </div>
            </div>
            <div class="head-actions">
              <button class="btn primary" data-action="pick" ${s.enabled ? '' : 'disabled title="请先开启去广告"'}>⌖ <span class="text">拾取网页元素</span></button>
              <button class="btn ghost close-x" data-action="close" aria-label="关闭">✕</button>
            </div>
          </div>
          <div class="stats">
            <span class="stat"><span class="dot ${s.enabled ? '' : 'off'}"></span>去广告 <b>${s.enabled ? '已开启' : '已关闭'}</b></span>
            <span class="stat">默认列表 <b>${enabledLists.length}/${s.lists.length}</b> 组 · <b>${totalDefaultRules.toLocaleString()}</b> 条</span>
            <span class="stat">手动规则 <b>${manualRules.length}</b></span>
            <span class="stat">拾取规则 <b>${pickedRules.length}</b></span>
            <span class="stat">白名单 <b>${whitelist.length}</b></span>
            <span class="stat">规则更新 <b>${escHtml(updatedLabel)}</b></span>
            <span class="stat">${s.engineReady ? '引擎已就绪' : '引擎初始化中'}</span>
          </div>
          <div class="body">
            ${s.enabled ? '' : '<div class="banner">去广告当前处于关闭状态：下列规则不会生效。请在浏览器标题栏点击「去广告」开关重新开启。</div>'}
            <div class="section">
              <div class="section-head"><h3>当前站点与白名单</h3><span>白名单站点完全停用去广告 · 修改后关闭面板自动刷新</span></div>
              <div class="site-row">
                <div class="row-main">
                  <div class="row-title">${siteDomain ? `<span class="mono">${escHtml(siteDomain)}</span>${siteWhitelisted ? '<span class="tag tag-picked">已加入白名单</span>' : ''}` : '当前页面没有可识别的域名'}</div>
                  <div class="row-desc">${siteDomain ? (siteWhitelisted ? '此站点当前不拦截任何广告与追踪' : '此站点当前启用去广告拦截') : '请打开 http/https 网页后再设置站点白名单'}</div>
                </div>
                ${
                  siteDomain
                    ? `<button class="btn sm" data-action="toggle-site" data-domain="${escHtml(siteDomain)}" ${busy ? 'disabled' : ''}>${siteWhitelisted ? '恢复此站拦截' : '此站停用去广告'}</button>`
                    : ''
                }
              </div>
              ${whitelistRows ? `<div class="rows">${whitelistRows}</div>` : ''}
            </div>
            <div class="section">
              <div class="section-head">
                <h3>默认过滤列表</h3>
                <div class="head-right">
                  <span>开关即时生效 · 关闭某个列表将重建过滤引擎</span>
                  <button class="btn sm" data-action="update-lists" ${busy ? 'disabled' : ''}>${busy ? '正在更新…' : '在线更新规则'}</button>
                </div>
              </div>
              <div class="rows">${listRows}</div>
            </div>
            <div class="section">
              <div class="section-head"><h3>手动添加规则</h3><span>支持 Adblock / uBlock 语法：<code class="mono">||domain^</code>、<code class="mono">domain##selector</code>、<code class="mono">@@||domain^</code></span></div>
              <div class="add-row">
                <input id="vbManualRuleInput" type="text" spellcheck="false" placeholder="输入过滤规则，例如 ||ads.example.com^ 或 example.com##.ad-banner" value="${escHtml(manualValue)}" />
                <button class="btn primary" data-action="add-manual" ${busy ? 'disabled' : ''}>添加规则</button>
              </div>
              <div class="rows">${manualHtml}</div>
            </div>
            <div class="section">
              <div class="section-head"><h3>元素拾取规则</h3><span>在网页上悬停高亮后左键点击自动生成</span></div>
              <div class="rows">${pickedHtml}</div>
            </div>
          </div>
          <div class="foot">
            <span class="status">${escHtml(statusMsg || '规则保存在 userData/browser-adblock.json；引擎缓存 adblock-engine.bin')}</span>
            <button class="btn" data-action="close">完成</button>
          </div>
        </div>
      </div>`;

    if (busy) {
      const el = shadow.querySelector('.foot .status');
      if (el) el.textContent = statusMsg;
    }
  };

  const doClose = (reloadOnDirty = true): void => {
    if (!open) return;
    open = false;
    if (host) {
      host.remove();
      host = null;
      shadow = null;
    }
    window.removeEventListener('keydown', handleKey, true);
    const wasDirty = dirty;
    dirty = false;
    options.onClose(reloadOnDirty && wasDirty);
  };

  const ensureHost = (): void => {
    if (host) return;
    host = document.createElement('div');
    host.id = '__vb_rules_panel__';
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:auto;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.addEventListener('click', handleClick);
    shadow.addEventListener('input', handleInput);
    document.documentElement.appendChild(host);
  };

  const openPanel = (initial: AdblockUiState): void => {
    if (open) {
      applyState(initial);
      return;
    }
    open = true;
    dirty = false;
    busy = false;
    statusMsg = '';
    state = initial;
    ensureHost();
    window.addEventListener('keydown', handleKey, true);
    render();
  };

  return {
    open: openPanel,
    close: () => doClose(false),
    updateState: (next: AdblockUiState) => {
      if (open && !busy) applyState(next);
    },
    isOpen: () => open
  };
}