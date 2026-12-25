/**
 * 内置独立抓取与嗅探浏览器（Electron 持久化 Session）：
 * - 用户正常登录抖音/小红书/B站/YouTube/TikTok/X/Instagram；
 * - 自动拦截 .m3u8 / .mpd / .mp4 / 音频流推入嗅探列表；
 * - 一键同步当前会话 Cookie 到 VideoBox 设置；
 * - 一键采集当前浏览页面（博主主页/搜索页/合集页）的视频作品链接。
 */
import { BrowserWindow, ipcMain, session } from 'electron';
import * as path from 'path';
import { getSettings, updateSettings } from './settings';
import { recordSniffedExternal } from './bridge';
import { validatePublicHttpUrl } from '../net/ssrf';
import { getAppIcon } from '../util/appIcon';
import { CAPTURE_PARTITION, ensureBrowserAdblockReady, getAdblockState } from './browserAdblock';
import { IPC, type BrowserCapturedItem } from '../../shared/types';

const PARTITION = CAPTURE_PARTITION;
let captureWin: BrowserWindow | null = null;
let interceptorAttached = false;
let captureIpcBound = false;
const CAPTURE_PRELOAD = path.join(__dirname, '../../preload/captureOverlay.js');
let cachedLogoDataUrl = '';

function getLogoDataUrl(): string {
  if (cachedLogoDataUrl) return cachedLogoDataUrl;
  try {
    const img = getAppIcon();
    if (img && !img.isEmpty()) {
      const resized = img.resize({ width: 64, height: 64, quality: 'best' });
      const png = resized.toPNG();
      if (png && png.length > 0) {
        cachedLogoDataUrl = `data:image/png;base64,${png.toString('base64')}`;
      }
    }
  } catch {
    // 图标读取失败时保留兜底图形
  }
  return cachedLogoDataUrl;
}

function sendCaptureState(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  try {
    const wc = win.webContents;
    wc.send('capture:state', {
      title: wc.getTitle(),
      url: wc.getURL(),
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      maximized: win.isMaximized() || win.isFullScreen(),
      logo: getLogoDataUrl(),
      adblock: getAdblockState()
    });
  } catch {
    // 页面切换瞬间 webContents 可能尚未就绪，忽略
  }
}

function ensureCaptureIpc(): void {
  if (captureIpcBound) return;
  captureIpcBound = true;
  ipcMain.on('capture:nav', (e, action: unknown) => {
    if (!captureWin || captureWin.isDestroyed() || e.sender !== captureWin.webContents) return;
    const nh = captureWin.webContents.navigationHistory;
    if (action === 'back' && nh.canGoBack()) nh.goBack();
    else if (action === 'forward' && nh.canGoForward()) nh.goForward();
    else if (action === 'reload') captureWin.webContents.reload();
  });
  ipcMain.on('capture:win', (e, action: unknown) => {
    if (!captureWin || captureWin.isDestroyed() || e.sender !== captureWin.webContents) return;
    if (action === 'minimize') captureWin.minimize();
    else if (action === 'maximize') {
      if (captureWin.isMaximized()) captureWin.unmaximize();
      else captureWin.maximize();
    } else if (action === 'close') captureWin.close();
  });
  ipcMain.on('capture:ready', (e) => {
    if (!captureWin || captureWin.isDestroyed() || e.sender !== captureWin.webContents) return;
    sendCaptureState(captureWin);
  });
}

const MEDIA_URL_RE = /\.(m3u8|mpd|mp4|flv|webm|m4a|mp3)(\?|$)/i;
const MEDIA_MIME_RE = /(mpegurl|dash\+xml|video\/|audio\/)/i;

function broadcastCaptured(items: BrowserCapturedItem[]): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed() && w !== captureWin) {
      w.webContents.send(IPC.browserCapturedEvent, items);
    }
  }
}

function attachSniffer(ses: Electron.Session): void {
  if (interceptorAttached) return;
  interceptorAttached = true;
  ses.webRequest.onResponseStarted((details) => {
    const u = details.url || '';
    if (!/^https?:\/\//i.test(u)) return;
    const ctHeader = details.responseHeaders?.['content-type'] ?? details.responseHeaders?.['Content-Type'];
    const ct = Array.isArray(ctHeader) ? ctHeader[0] : '';
    const clHeader = details.responseHeaders?.['content-length'] ?? details.responseHeaders?.['Content-Length'];
    const cl = Array.isArray(clHeader) ? Number(clHeader[0]) || undefined : undefined;
    if (MEDIA_URL_RE.test(u) || MEDIA_MIME_RE.test(ct)) {
      if (cl !== undefined && cl > 0 && cl < 50_000 && !/\.(m3u8|mpd)(\?|$)/i.test(u)) return;
      recordSniffedExternal({
        url: u,
        contentType: ct,
        contentLength: cl
      });
    }
  });
}

function injectToolbarScript(): string {
  return `(() => {
    if (document.getElementById('__vb_capture_bar')) return;
    const bar = document.createElement('div');
    bar.id = '__vb_capture_bar';
    bar.style.cssText = 'position:fixed;bottom:18px;right:18px;z-index:2147483647;display:flex;gap:8px;align-items:center;padding:8px 14px;border-radius:999px;background:rgba(10,13,22,0.92);color:#f1f5f9;font:12px/1.4 -apple-system,Segoe UI,sans-serif;border:1px solid rgba(56,189,248,0.45);box-shadow:0 12px 32px rgba(0,0,0,0.45);backdrop-filter:blur(16px);';
    bar.innerHTML = '<span style="width:8px;height:8px;border-radius:50%;background:#38bdf8;display:inline-block;"></span><strong style="margin-right:4px;">VideoBox 嗅探中</strong><span style="opacity:.75;">在主窗口点「采集当前页作品」或「同步 Cookie」</span>';
    document.body.appendChild(bar);
  })();`;
}

export async function openCaptureBrowser(initialUrl: string): Promise<{ ok: boolean; error?: string }> {
  const target = initialUrl.trim() || 'https://www.bilibili.com/';
  const check = await validatePublicHttpUrl(target);
  if (!check.ok) {
    return { ok: false, error: `地址未通过安全校验：${check.reason ?? 'invalid'}` };
  }
  const ses = session.fromPartition(PARTITION);
  attachSniffer(ses);
  // 页面发起的 openExternal 权限请求全部拒绝，彻底避免 bitbrowser:// 等外部协议弹窗
  try {
    ses.setPermissionRequestHandler((_wc, permission, callback) => {
      if (permission === 'openExternal') {
        callback(false);
        return;
      }
      callback(true);
    });
    ses.setPermissionCheckHandler((_wc, permission) => permission !== 'openExternal');
  } catch {
    // ignore
  }

  if (captureWin && !captureWin.isDestroyed()) {
    captureWin.focus();
    try {
      await ensureBrowserAdblockReady();
      await captureWin.loadURL(target);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!msg.includes('ERR_ABORTED')) return { ok: false, error: msg };
    }
    return { ok: true };
  }

  captureWin = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'VideoBox 内置嗅探与采集浏览器',
    icon: getAppIcon(),
    frame: false,
    thickFrame: true,
    autoHideMenuBar: true,
    backgroundColor: '#0f172a',
    webPreferences: {
      session: ses,
      preload: CAPTURE_PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  ensureCaptureIpc();
  await ensureBrowserAdblockReady();
  const notifyState = (): void => {
    if (captureWin && !captureWin.isDestroyed()) sendCaptureState(captureWin);
  };
  captureWin.on('maximize', notifyState);
  captureWin.on('unmaximize', notifyState);
  captureWin.on('enter-full-screen', notifyState);
  captureWin.on('leave-full-screen', notifyState);

  captureWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void captureWin?.loadURL(url);
    }
    return { action: 'deny' };
  });

  captureWin.webContents.on('did-finish-load', () => {
    void captureWin?.webContents.executeJavaScript(injectToolbarScript()).catch(() => undefined);
  });
  captureWin.webContents.on('dom-ready', notifyState);
  captureWin.webContents.on('did-navigate', notifyState);
  captureWin.webContents.on('did-navigate-in-page', notifyState);
  captureWin.webContents.on('did-finish-load', notifyState);
  captureWin.webContents.on('page-title-updated', notifyState);

  captureWin.on('closed', () => {
    captureWin = null;
  });

  try {
    await captureWin.loadURL(target);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!msg.includes('ERR_ABORTED')) return { ok: false, error: msg };
  }
  return { ok: true };
}

export async function syncBrowserCookies(): Promise<{ syncedDomains: number; cookies: Record<string, string> }> {
  const ses = session.fromPartition(PARTITION);
  const all = await ses.cookies.get({});
  const grouped = new Map<string, string[]>();
  for (const c of all) {
    const dom = (c.domain || '').replace(/^\./, '').toLowerCase();
    if (!dom) continue;
    const list = grouped.get(dom) ?? [];
    list.push(`${c.name}=${c.value}`);
    grouped.set(dom, list);
  }
  const merged: Record<string, string> = { ...getSettings().cookies };
  let count = 0;
  for (const [dom, pairs] of grouped.entries()) {
    if (pairs.length > 0) {
      merged[dom] = pairs.join('; ');
      count += 1;
    }
  }
  const next = updateSettings({ cookies: merged });
  return { syncedDomains: count, cookies: next.cookies };
}

/** 从当前打开的内置浏览器页面采集视频/作品链接（支持抖音/B站/YouTube/小红书/TikTok/X） */
export async function captureCurrentPageLinks(): Promise<{ items: BrowserCapturedItem[]; pageUrl?: string; error?: string }> {
  if (!captureWin || captureWin.isDestroyed()) {
    return { items: [], error: '请先打开内置嗅探浏览器并访问博主主页或搜索结果页' };
  }
  const pageUrl = captureWin.webContents.getURL();
  try {
    const raw = (await captureWin.webContents.executeJavaScript(`(() => {
      const seen = new Set();
      const out = [];
      const host = location.hostname.toLowerCase();
      const anchors = Array.from(document.querySelectorAll('a[href]'));
      const isVideoHref = (href) => {
        return /douyin\\.com\\/(video|note)\\/\\d+/i.test(href)
          || /bilibili\\.com\\/video\\/BV[0-9a-zA-Z]+/i.test(href)
          || /youtube\\.com\\/(watch\\?v=|shorts\\/)/i.test(href)
          || /xiaohongshu\\.com\\/(explore|discovery\\/item)\\/[0-9a-zA-Z]+/i.test(href)
          || /tiktok\\.com\\/@[^/]+\\/video\\/\\d+/i.test(href)
          || /(x\\.com|twitter\\.com)\\/[^/]+\\/status\\/\\d+/i.test(href)
          || /instagram\\.com\\/(p|reel)\\/[^/]+/i.test(href);
      };
      for (const a of anchors) {
        let href = a.href || '';
        if (!href || !isVideoHref(href)) continue;
        try {
          const u = new URL(href);
          if (!u.hostname.includes('youtube.com')) {
            u.search = '';
            u.hash = '';
            href = u.toString();
          }
        } catch {}
        if (seen.has(href)) continue;
        seen.add(href);
        const img = a.querySelector('img');
        const txt = (a.getAttribute('title') || a.innerText || (img && img.alt) || '').replace(/\\s+/g, ' ').trim();
        out.push({
          url: href,
          title: txt.slice(0, 120) || href,
          coverUrl: img ? (img.currentSrc || img.src || '') : '',
          platform: host.includes('douyin') ? 'douyin'
            : host.includes('bilibili') ? 'bilibili'
            : host.includes('youtube') ? 'youtube'
            : host.includes('xiaohongshu') ? 'xhs'
            : host.includes('tiktok') ? 'tiktok'
            : host.includes('instagram') ? 'instagram'
            : (host.includes('x.com') || host.includes('twitter')) ? 'twitter'
            : 'generic'
        });
        if (out.length >= 60) break;
      }
      if (out.length === 0 && isVideoHref(location.href)) {
        out.push({ url: location.href, title: document.title || location.href, platform: 'generic' });
      }
      return out;
    })()`)) as BrowserCapturedItem[];
    broadcastCaptured(raw);
    return { items: raw, pageUrl };
  } catch (e) {
    return { items: [], pageUrl, error: e instanceof Error ? e.message : String(e) };
  }
}
