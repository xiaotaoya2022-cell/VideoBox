/**
 * 内置嗅探浏览器（外站页面）的自绘标题栏：
 * - 使用 VideoBox 真实软件 Logo；
 * - 前进/后退/刷新、页面标题与地址展示、最小化/最大化/关闭；
 * - 去广告开关（默认开启）、元素拾取、规则管理中心入口；
 * 仅在隔离的 Shadow DOM 中使用 ipcRenderer 白名单 IPC，不向页面暴露任何 Node 能力。
 */
import { ipcRenderer } from 'electron';
import type { AdblockUiState } from '../shared/types';
import { createElementPicker, createRulesPanel } from './captureAdblock';

const BAR_HEIGHT = 40;
const HOST_ID = '__vb_capture_titlebar__';

interface CaptureState {
  title?: string;
  url?: string;
  canGoBack?: boolean;
  canGoForward?: boolean;
  maximized?: boolean;
  logo?: string;
  adblock?: AdblockUiState;
}

const MIN_SVG =
  '<svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><path d="M1.5 5.5h8" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>';
const MAX_SVG =
  '<svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><rect x="1" y="1" width="9" height="9" rx="1" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>';
const RESTORE_SVG =
  '<svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><rect x="3.2" y="1" width="6.8" height="6.8" rx="1" fill="none" stroke="currentColor" stroke-width="1.1"/><rect x="1" y="3.2" width="6.8" height="6.8" rx="1" fill="#0f172a" stroke="currentColor" stroke-width="1.1"/></svg>';
const CLOSE_SVG =
  '<svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><path d="M1.6 1.6l7.8 7.8M9.4 1.6L1.6 9.4" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>';
const BACK_SVG =
  '<svg width="15" height="15" viewBox="0 0 15 15" aria-hidden="true"><path d="M9.2 2.8L4.6 7.5l4.6 4.7" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const FWD_SVG =
  '<svg width="15" height="15" viewBox="0 0 15 15" aria-hidden="true"><path d="M5.8 2.8l4.6 4.7-4.6 4.7" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const RELOAD_SVG =
  '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M11.3 5.2A5 5 0 1 0 12 8.2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M11.8 2.4v3.1H8.7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SHIELD_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l7.2 2.9v5.8c0 4.6-3 8.4-7.2 9.9-4.2-1.5-7.2-5.3-7.2-9.9V5.4L12 2.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8.8 12l2.1 2.1 4.3-4.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PICK_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v4M12 18v4M2 12h4M18 12h4" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/><circle cx="12" cy="12" r="5.2" fill="none" stroke="currentColor" stroke-width="1.9"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/></svg>';
const RULES_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/><circle cx="19" cy="18" r="2.1" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';

function mountCaptureTitlebar(): void {
  if (document.getElementById(HOST_ID)) return;
  if (!document.documentElement) return;

  // 为页面内容让出 40px 顶部空间，避免标题栏遮挡站点首屏
  const style = document.createElement('style');
  style.id = `${HOST_ID}_spacer`;
  style.textContent = `html { padding-top: ${BAR_HEIGHT}px !important; box-sizing: border-box !important; }`;
  (document.head || document.documentElement).appendChild(style);

  // 自绘滚动条：替换 Chromium 默认的系统滚动条，去除上下箭头，统一为细圆角悬浮滑块
  const sbStyle = document.createElement('style');
  sbStyle.id = `${HOST_ID}_scrollbar`;
  sbStyle.textContent = `
    html, body { scrollbar-width: thin !important; scrollbar-color: rgba(100, 116, 139, 0.42) transparent !important; }
    html::-webkit-scrollbar, body::-webkit-scrollbar { width: 10px !important; height: 10px !important; }
    html::-webkit-scrollbar-track, body::-webkit-scrollbar-track { background: transparent !important; }
    html::-webkit-scrollbar-thumb, body::-webkit-scrollbar-thumb {
      background: rgba(100, 116, 139, 0.38) !important;
      border-radius: 999px !important;
      border: 3px solid transparent !important;
      background-clip: content-box !important;
      min-height: 36px;
    }
    html::-webkit-scrollbar-thumb:hover, body::-webkit-scrollbar-thumb:hover {
      background: rgba(71, 85, 105, 0.64) !important;
      border: 2px solid transparent !important;
      background-clip: content-box !important;
    }
    html::-webkit-scrollbar-thumb:active, body::-webkit-scrollbar-thumb:active {
      background: rgba(37, 99, 235, 0.72) !important;
      border: 2px solid transparent !important;
      background-clip: content-box !important;
    }
    html::-webkit-scrollbar-button, body::-webkit-scrollbar-button,
    html::-webkit-scrollbar-corner, body::-webkit-scrollbar-corner { display: none !important; width: 0 !important; height: 0 !important; background: transparent !important; }
    *::-webkit-scrollbar { width: 9px; height: 9px; }
    *::-webkit-scrollbar-track { background: transparent; }
    *::-webkit-scrollbar-thumb {
      background: rgba(100, 116, 139, 0.36);
      border-radius: 999px;
      border: 2px solid transparent;
      background-clip: content-box;
      min-height: 30px;
    }
    *::-webkit-scrollbar-thumb:hover { background: rgba(71, 85, 105, 0.62); background-clip: content-box; }
    *::-webkit-scrollbar-thumb:active { background: rgba(37, 99, 235, 0.68); background-clip: content-box; }
    *::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
    *::-webkit-scrollbar-corner { background: transparent; }
  `;
  (document.head || document.documentElement).appendChild(sbStyle);

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = `position:fixed;top:0;left:0;right:0;height:${BAR_HEIGHT}px;z-index:2147483647;pointer-events:auto;`;
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      *, *::before, *::after { box-sizing: border-box; }
      .bar {
        height: ${BAR_HEIGHT}px;
        display: flex;
        align-items: center;
        background: #0f172a;
        color: #f8fafc;
        font: 12px/1.2 "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif;
        border-bottom: 1px solid rgba(51, 65, 85, 0.9);
        user-select: none;
        -webkit-user-select: none;
        -webkit-app-region: drag;
      }
      .brand {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 0 8px 0 12px;
        flex: none;
        pointer-events: none;
      }
      .mark {
        width: 23px;
        height: 23px;
        border-radius: 6px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        flex: none;
        filter: drop-shadow(0 2px 4px rgba(2, 6, 23, 0.45));
      }
      .logo-img { width: 100%; height: 100%; object-fit: contain; display: none; border-radius: 6px; }
      .logo-fallback {
        width: 100%; height: 100%; border-radius: 6px;
        background: linear-gradient(180deg, #ffffff, #e2e8f0);
        display: inline-flex; align-items: center; justify-content: center;
        box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.14);
      }
      .word { font-size: 12.5px; font-weight: 650; letter-spacing: 0.01em; color: #f8fafc; }
      .badge {
        font-size: 10.5px;
        color: #94a3b8;
        border: 1px solid rgba(148, 163, 184, 0.3);
        padding: 1px 6px;
        border-radius: 999px;
        line-height: 14px;
        white-space: nowrap;
      }
      .nav { display: flex; align-items: center; gap: 2px; padding: 0 3px; flex: none; -webkit-app-region: no-drag; }
      .navbtn {
        width: 28px;
        height: 28px;
        border: none;
        border-radius: 7px;
        background: transparent;
        color: #cbd5e1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        padding: 0;
        transition: background-color 120ms ease, color 120ms ease, scale 90ms cubic-bezier(0.16, 1, 0.3, 1);
      }
      .navbtn:hover { background: rgba(255, 255, 255, 0.10); color: #ffffff; }
      .navbtn:active { background: rgba(255, 255, 255, 0.16); scale: 0.92; }
      .navbtn[disabled] { opacity: 0.32; cursor: default; }
      .navbtn[disabled]:hover { background: transparent; color: #cbd5e1; }
      .adblock-ctl {
        display: flex; align-items: center; gap: 5px; padding: 0 10px 0 4px; flex: none;
        -webkit-app-region: no-drag;
      }
      .adbtn {
        height: 28px; padding: 0 8px; border-radius: 7px;
        border: 1px solid rgba(148, 163, 184, 0.2);
        background: rgba(255, 255, 255, 0.055);
        color: #cbd5e1; font: inherit; font-size: 11.5px; font-weight: 550;
        display: inline-flex; align-items: center; gap: 5px;
        cursor: pointer; white-space: nowrap;
        transition: background-color 130ms ease, border-color 130ms ease, color 130ms ease, opacity 130ms ease, scale 90ms cubic-bezier(0.16, 1, 0.3, 1);
      }
      .adbtn:hover { background: rgba(255, 255, 255, 0.12); color: #ffffff; border-color: rgba(148, 163, 184, 0.36); }
      .adbtn:active { background: rgba(255, 255, 255, 0.18); scale: 0.95; }
      .adbtn[disabled] { opacity: 0.5; cursor: default; }
      .adbtn.adtoggle.on {
        color: #dbeafe; border-color: rgba(96, 165, 250, 0.4);
        background: rgba(37, 99, 235, 0.2);
      }
      .adbtn.active {
        color: #fde68a; border-color: rgba(251, 191, 36, 0.5);
        background: rgba(180, 83, 9, 0.35);
      }
      .adbtn.denied { animation: vbDeny 260ms ease; }
      @keyframes vbDeny {
        0%, 100% { transform: translateX(0); }
        30% { transform: translateX(-3px); }
        65% { transform: translateX(3px); }
      }
      .adbtn .sw {
        width: 24px; height: 14px; border-radius: 999px; background: rgba(148, 163, 184, 0.38);
        position: relative; flex: none;
        transition: background-color 160ms ease, scale 110ms cubic-bezier(0.16, 1, 0.3, 1);
      }
      .adbtn:active .sw { scale: 1.02 0.86; }
      .adbtn .sw i {
        position: absolute; top: 2px; left: 2px; width: 10px; height: 10px; border-radius: 50%;
        background: #ffffff; box-shadow: 0 1px 2px rgba(2, 6, 23, 0.35);
        transition: transform 200ms cubic-bezier(0.34, 1.3, 0.64, 1), scale 140ms cubic-bezier(0.34, 1.18, 0.64, 1);
      }
      .adbtn:active .sw i { scale: 0.88 1.1; }
      .adbtn.adtoggle.on .sw { background: #3b82f6; }
      .adbtn.adtoggle.on .sw i { transform: translateX(10px); }
      .adbtn .count {
        min-width: 15px; height: 15px; padding: 0 4px; border-radius: 999px;
        background: rgba(96, 165, 250, 0.24); color: #bfdbfe;
        font-size: 9.5px; font-weight: 650; display: inline-flex; align-items: center; justify-content: center;
        font-variant-numeric: tabular-nums;
      }
      .info {
        flex: 1;
        min-width: 60px;
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 1px;
        padding: 0 10px 0 8px;
        overflow: hidden;
        pointer-events: none;
      }
      .title { font-size: 12px; font-weight: 600; letter-spacing: 0.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 14px; }
      .url { font-size: 10px; color: #94a3b8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 12px; font-family: "Cascadia Mono", "Consolas", monospace; }
      .win { display: flex; align-items: stretch; height: ${BAR_HEIGHT}px; flex: none; -webkit-app-region: no-drag; }
      .winbtn {
        width: 46px;
        height: ${BAR_HEIGHT}px;
        border: none;
        border-radius: 0;
        background: transparent;
        color: #cbd5e1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        padding: 0;
        transition: background-color 120ms ease, color 120ms ease;
      }
      .winbtn:hover { background: rgba(255, 255, 255, 0.10); color: #ffffff; }
      .winbtn:active { background: rgba(255, 255, 255, 0.16); }
      .winbtn.close:hover { background: #e81123; color: #ffffff; }
      .winbtn.close:active { background: #c50f1f; color: #ffffff; }
      .winbtn svg, .navbtn svg, .adbtn svg { display: block; }
      .bar-toast {
        position: fixed; top: 48px; left: 50%; transform: translate(-50%, -6px);
        background: rgba(15, 23, 42, 0.96); color: #f8fafc;
        border: 1px solid rgba(96, 165, 250, 0.4);
        border-radius: 9px; padding: 7px 13px;
        font: 11.5px/1.3 "Segoe UI", "Microsoft YaHei UI", sans-serif;
        box-shadow: 0 10px 26px rgba(2, 6, 23, 0.45);
        opacity: 0; pointer-events: none; transition: opacity 160ms ease, transform 160ms ease;
        white-space: nowrap; z-index: 2147483647;
      }
      .bar-toast.show { opacity: 1; transform: translate(-50%, 0); }
      @media (max-width: 1120px) {
        .adbtn .label { display: none; }
        .badge { display: none; }
      }
    </style>
    <div class="bar">
      <div class="brand">
        <span class="mark">
          <img class="logo-img" id="logoImg" alt="VideoBox" />
          <span class="logo-fallback" id="logoFallback"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.1 2.2v7.6L10 6z" fill="#0f172a"/></svg></span>
        </span>
        <span class="word">VideoBox</span>
        <span class="badge">内置嗅探浏览器</span>
      </div>
      <div class="nav">
        <button class="navbtn" id="back" title="后退" aria-label="后退">${BACK_SVG}</button>
        <button class="navbtn" id="forward" title="前进" aria-label="前进">${FWD_SVG}</button>
        <button class="navbtn" id="reload" title="刷新" aria-label="刷新">${RELOAD_SVG}</button>
      </div>
      <div class="info">
        <div class="title" id="title">加载中…</div>
        <div class="url" id="url"></div>
      </div>
      <div class="adblock-ctl">
        <button class="adbtn adtoggle" id="adToggle" title="去广告开关">
          ${SHIELD_SVG}<span class="label">去广告</span><span class="sw"><i></i></span>
        </button>
        <button class="adbtn" id="pickBtn" title="拾取网页元素并拦截">
          ${PICK_SVG}<span class="label">拾取</span>
        </button>
        <button class="adbtn" id="rulesBtn" title="去广告规则管理中心">
          ${RULES_SVG}<span class="label">规则</span><span class="count" id="ruleCount" style="display:none">0</span>
        </button>
      </div>
      <div class="win">
        <button class="winbtn" id="min" title="最小化" aria-label="最小化">${MIN_SVG}</button>
        <button class="winbtn" id="max" title="最大化" aria-label="最大化">${MAX_SVG}</button>
        <button class="winbtn close" id="close" title="关闭" aria-label="关闭">${CLOSE_SVG}</button>
      </div>
    </div>
    <div class="bar-toast" id="barToast"></div>`;

  document.documentElement.appendChild(host);

  const $ = <T extends Element>(sel: string): T => shadow.querySelector(sel) as T;
  const titleEl = $<HTMLElement>('#title');
  const urlEl = $<HTMLElement>('#url');
  const backBtn = $<HTMLButtonElement>('#back');
  const fwdBtn = $<HTMLButtonElement>('#forward');
  const reloadBtn = $<HTMLButtonElement>('#reload');
  const minBtn = $<HTMLButtonElement>('#min');
  const maxBtn = $<HTMLButtonElement>('#max');
  const closeBtn = $<HTMLButtonElement>('#close');
  const logoImg = $<HTMLImageElement>('#logoImg');
  const logoFallback = $<HTMLElement>('#logoFallback');
  const adToggle = $<HTMLButtonElement>('#adToggle');
  const pickBtn = $<HTMLButtonElement>('#pickBtn');
  const rulesBtn = $<HTMLButtonElement>('#rulesBtn');
  const ruleCount = $<HTMLElement>('#ruleCount');
  const barToast = $<HTMLElement>('#barToast');

  let adState: AdblockUiState | null = null;
  let toggleBusy = false;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  const showBarToast = (msg: string): void => {
    barToast.textContent = msg;
    barToast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => barToast.classList.remove('show'), 2000);
  };

  const picker = createElementPicker({
    isEnabled: () => Boolean(adState?.enabled),
    onActiveChange: (active) => {
      pickBtn.classList.toggle('active', active);
      pickBtn.title = active ? '正在拾取元素…左键选择 · 右键或 Esc 取消' : '拾取网页元素并拦截';
    }
  });

  const panel = createRulesPanel({
    onClose: (dirty) => {
      rulesBtn.classList.remove('active');
      if (dirty) ipcRenderer.send('capture:reload');
    },
    onStartPicker: () => {
      if (!adState?.enabled) {
        showBarToast('去广告已关闭，请先开启「去广告」开关');
        pickBtn.classList.add('denied');
        setTimeout(() => pickBtn.classList.remove('denied'), 300);
        return;
      }
      picker.start();
    }
  });

  const updateAdblockUI = (): void => {
    const on = Boolean(adState?.enabled);
    adToggle.classList.toggle('on', on);
    adToggle.disabled = toggleBusy;
    adToggle.title = on ? '去广告已开启（点击关闭）' : '去广告已关闭（点击开启）';
    const total = adState?.counts?.total ?? 0;
    ruleCount.textContent = String(total);
    ruleCount.style.display = total > 0 ? 'inline-flex' : 'none';
    pickBtn.classList.toggle('disabled', !on);
    if (adState) panel.updateState(adState);
  };

  const applyAdblockState = (st: AdblockUiState | undefined): void => {
    if (!st) return;
    adState = st;
    updateAdblockUI();
  };

  adToggle.addEventListener('click', async () => {
    if (toggleBusy || !adState) return;
    toggleBusy = true;
    updateAdblockUI();
    const next = !adState.enabled;
    try {
      const updated = (await ipcRenderer.invoke('adblock:setEnabled', { enabled: next })) as AdblockUiState;
      if (updated) adState = updated;
    } catch {
      showBarToast('切换去广告失败，请重试');
    }
    toggleBusy = false;
    updateAdblockUI();
    setTimeout(() => ipcRenderer.send('capture:reload'), 100);
  });

  pickBtn.addEventListener('click', () => {
    if (picker.isActive()) {
      picker.stop();
      return;
    }
    if (!adState?.enabled) {
      showBarToast('去广告已关闭，请先开启「去广告」开关');
      pickBtn.classList.add('denied');
      setTimeout(() => pickBtn.classList.remove('denied'), 300);
      return;
    }
    if (panel.isOpen()) panel.close();
    picker.start();
  });

  rulesBtn.addEventListener('click', async () => {
    if (panel.isOpen()) {
      panel.close();
      rulesBtn.classList.remove('active');
      return;
    }
    if (picker.isActive()) picker.stop();
    try {
      const st = (await ipcRenderer.invoke('adblock:getState')) as AdblockUiState;
      if (st) adState = st;
    } catch {
      // ignore
    }
    if (!adState) return;
    rulesBtn.classList.add('active');
    panel.open(adState);
  });

  backBtn.addEventListener('click', () => ipcRenderer.send('capture:nav', 'back'));
  fwdBtn.addEventListener('click', () => ipcRenderer.send('capture:nav', 'forward'));
  reloadBtn.addEventListener('click', () => ipcRenderer.send('capture:nav', 'reload'));
  minBtn.addEventListener('click', () => ipcRenderer.send('capture:win', 'minimize'));
  maxBtn.addEventListener('click', () => ipcRenderer.send('capture:win', 'maximize'));
  closeBtn.addEventListener('click', () => ipcRenderer.send('capture:win', 'close'));

  const applyLogo = (logo?: string): void => {
    if (!logo) return;
    if (logoImg.dataset.applied === logo) return;
    logoImg.dataset.applied = logo;
    logoImg.onload = () => {
      logoImg.style.display = 'block';
      logoFallback.style.display = 'none';
    };
    logoImg.onerror = () => {
      logoImg.style.display = 'none';
      logoFallback.style.display = 'inline-flex';
    };
    logoImg.src = logo;
  };

  const applyState = (st: CaptureState): void => {
    titleEl.textContent = st.title || '内置嗅探浏览器';
    urlEl.textContent = st.url || location.href;
    backBtn.disabled = st.canGoBack === false;
    fwdBtn.disabled = st.canGoForward === false;
    if (st.logo) applyLogo(st.logo);
    if (st.adblock) applyAdblockState(st.adblock);
    const isMax = Boolean(st.maximized);
    if (maxBtn.dataset.maximized !== String(isMax)) {
      maxBtn.dataset.maximized = String(isMax);
      maxBtn.innerHTML = isMax ? RESTORE_SVG : MAX_SVG;
      maxBtn.title = isMax ? '向下还原' : '最大化';
      maxBtn.setAttribute('aria-label', isMax ? '向下还原' : '最大化');
    }
  };

  ipcRenderer.on('capture:state', (_e, st: CaptureState) => applyState(st));
  ipcRenderer.on('capture:adblockState', (_e, st: AdblockUiState) => applyAdblockState(st));
  applyState({
    title: document.title || '内置嗅探浏览器',
    url: location.href,
    canGoBack: false,
    canGoForward: false,
    maximized: false
  });
  updateAdblockUI();
  ipcRenderer.send('capture:ready');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountCaptureTitlebar, { once: true });
} else {
  mountCaptureTitlebar();
}