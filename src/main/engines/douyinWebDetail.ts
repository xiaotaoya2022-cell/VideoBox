/**
 * 抖音网页版详情补全（4K / 2K 档位）：
 * 移动端免 Cookie 分享页只提供 1080p/720p/540p/original，但抖音网页版
 * `aweme/v1/web/aweme/detail/`（需页面自身生成的签名）会返回 video.bit_rate 列表，
 * 其中包含 4K（adapt_lowest_4_1）与 2K（adapt_lowest_1440_1）等 MP4 转码档。
 * 这里用隐藏的 Electron 窗口加载视频页，由页面自己发请求，再用 CDP 拦截详情 JSON。
 * 失败/超时静默降级，不影响免 Cookie 移动端解析结果。
 */
import { BrowserWindow, session } from 'electron';
import type { Variant } from '../../shared/types';
import { isBlockedIp } from '../net/ssrf';

const PARTITION = 'persist:videobox-douyin-web';
export const DOUYIN_DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface BitRateAddr {
  url_list?: string[];
  data_size?: number;
  width?: number;
  height?: number;
  uri?: string;
}

interface BitRateItem {
  gear_name?: string;
  bit_rate?: number;
  quality_type?: number;
  format?: string;
  is_hdr?: number | null;
  play_addr?: BitRateAddr;
}

interface AwemeDetail {
  video?: {
    width?: number;
    height?: number;
    bit_rate?: BitRateItem[] | null;
  };
}

const TIER_ORDER = ['4k', '2k', '1080p', '720p', '540p'] as const;

function tierForEdge(maxEdge: number): (typeof TIER_ORDER)[number] | null {
  if (!Number.isFinite(maxEdge) || maxEdge <= 0) return null;
  if (maxEdge >= 3000) return '4k';
  if (maxEdge >= 2200) return '2k';
  if (maxEdge >= 1700) return '1080p';
  if (maxEdge >= 1100) return '720p';
  return '540p';
}

function pickPublicHttpUrl(list?: string[]): string | undefined {
  if (!Array.isArray(list)) return undefined;
  for (const raw of list) {
    if (!raw) continue;
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') continue;
      const host = u.hostname.replace(/^\[/, '').replace(/\]$/, '');
      if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':')) {
        if (isBlockedIp(host)) continue;
      }
      return raw;
    } catch {
      // ignore invalid url
    }
  }
  return undefined;
}

/** 纯函数：把 web detail 的 video.bit_rate 映射为 4K/2K/1080p/720p/540p 变体 */
export function buildDouyinWebVariants(detail: AwemeDetail): Variant[] {
  const bitRates = Array.isArray(detail?.video?.bit_rate) ? detail.video!.bit_rate! : [];
  if (bitRates.length === 0) return [];

  const headers: Record<string, string> = {
    'User-Agent': DOUYIN_DESKTOP_UA,
    Referer: 'https://www.douyin.com/'
  };

  const buckets = new Map<string, { item: BitRateItem; url: string; maxEdge: number; br: number }>();
  for (const item of bitRates) {
    const pa = item?.play_addr;
    if (!pa || !Array.isArray(pa.url_list) || pa.url_list.length === 0) continue;
    const format = String(item.format ?? '').toLowerCase();
    if (format && format !== 'mp4') continue; // dash 需要分离音轨合并，跳过
    const w = Number(pa.width ?? 0);
    const h = Number(pa.height ?? 0);
    const maxEdge = Math.max(w, h);
    const tier = tierForEdge(maxEdge);
    if (!tier) continue;
    const url = pickPublicHttpUrl(pa.url_list);
    if (!url) continue;
    const br = Number(item.bit_rate ?? 0);
    const prev = buckets.get(tier);
    if (!prev || br > prev.br) {
      buckets.set(tier, { item, url, maxEdge, br });
    }
  }

  const out: Variant[] = [];
  for (const tier of TIER_ORDER) {
    const hit = buckets.get(tier);
    if (!hit) continue;
    const size = Number(hit.item.play_addr?.data_size ?? 0);
    out.push({
      quality: tier,
      url: hit.url,
      ext: 'mp4',
      sizeBytes: Number.isFinite(size) && size > 0 ? size : undefined,
      engine: 'direct',
      headers
    });
  }
  return out;
}

let sessionReady = false;
function ensureWebSession(): Electron.Session {
  const ses = session.fromPartition(PARTITION);
  if (!sessionReady) {
    sessionReady = true;
    ses.setUserAgent(DOUYIN_DESKTOP_UA, 'zh-CN,zh;q=0.9');
    // 隐藏详情窗口不需要任何系统权限，彻底阻断外部协议/系统弹窗
    try {
      ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
      ses.setPermissionCheckHandler(() => false);
    } catch {
      // ignore
    }
    // 只保留文档/脚本/XHR，屏蔽图片、音视频、字体以加快静默加载
    ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      const type = details.resourceType;
      if (type === 'image' || type === 'media' || type === 'font') {
        callback({ cancel: true });
        return;
      }
      callback({});
    });
  }
  return ses;
}

function isAllowedDouyinPage(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /(^|\.)douyin\.com$/i.test(u.hostname);
  } catch {
    return false;
  }
}

/** 在隐藏窗口里加载抖音视频页，拦截 detail 接口响应 */
function fetchDetailOnce(awemeId: string, timeoutMs: number): Promise<AwemeDetail | null> {
  return new Promise((resolve) => {
    let finished = false;
    let win: BrowserWindow | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (detail: AwemeDetail | null): void => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      if (win && !win.isDestroyed()) {
        try {
          const dbg = win.webContents.debugger;
          if (dbg.isAttached()) dbg.detach();
        } catch {
          // ignore
        }
        try {
          win.destroy();
        } catch {
          // ignore
        }
      }
      resolve(detail);
    };

    try {
      const ses = ensureWebSession();
      win = new BrowserWindow({
        show: false,
        width: 1280,
        height: 800,
        webPreferences: {
          session: ses,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          backgroundThrottling: false
        }
      });
      win.webContents.setAudioMuted(true);
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', (e, url) => {
        if (!isAllowedDouyinPage(url)) e.preventDefault();
      });
      win.webContents.on('will-redirect', (e, url) => {
        if (!isAllowedDouyinPage(url)) e.preventDefault();
      });
      win.webContents.on('will-frame-navigate', (details) => {
        if (!isAllowedDouyinPage(details.url)) details.preventDefault();
      });

      const dbg = win.webContents.debugger;
      const pendingIds = new Set<string>();
      dbg.on('message', (_event, method: string, params: Record<string, unknown>) => {
        if (method === 'Network.responseReceived') {
          const resp = params.response as { url?: string; status?: number } | undefined;
          const url = resp?.url ?? '';
          if (resp && resp.status === 200 && /\/aweme\/v1\/web\/aweme\/detail\//.test(url)) {
            pendingIds.add(String(params.requestId));
          }
          return;
        }
        if (method === 'Network.loadingFinished') {
          const id = String(params.requestId);
          if (!pendingIds.has(id)) return;
          pendingIds.delete(id);
          void dbg
            .sendCommand('Network.getResponseBody', { requestId: id })
            .then((res: { body?: string; base64Encoded?: boolean }) => {
              if (finished) return;
              try {
                const text = res.base64Encoded && res.body ? Buffer.from(res.body, 'base64').toString('utf-8') : res.body || '';
                const json = JSON.parse(text) as { aweme_detail?: AwemeDetail };
                const detail = json?.aweme_detail;
                if (detail?.video && Array.isArray(detail.video.bit_rate) && detail.video.bit_rate.length > 0) {
                  finish(detail);
                }
              } catch {
                // ignore malformed body
              }
            })
            .catch(() => undefined);
        }
      });
      dbg.attach('1.3');
      void dbg.sendCommand('Network.enable').catch(() => undefined);
      timer = setTimeout(() => finish(null), timeoutMs);
      void win.loadURL(`https://www.douyin.com/video/${encodeURIComponent(awemeId)}`).catch(() => undefined);
    } catch {
      finish(null);
    }
  });
}

let queue: Promise<unknown> = Promise.resolve();
const detailCache = new Map<string, { at: number; variants: Variant[] }>();
const CACHE_TTL_MS = 5 * 60 * 1000;

/** 补全 4K/2K 等网页详情档位；队列串行 + 5 分钟缓存，失败返回 null */
export function fetchDouyinWebVariants(awemeId: string, timeoutMs = 10000): Promise<Variant[] | null> {
  const key = String(awemeId || '').trim();
  if (!/^\d{6,}$/.test(key)) return Promise.resolve(null);
  const cached = detailCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return Promise.resolve(cached.variants.map((v) => ({ ...v })));
  }
  const run = async (): Promise<Variant[] | null> => {
    const detail = await fetchDetailOnce(key, timeoutMs);
    if (!detail) return null;
    const variants = buildDouyinWebVariants(detail).map((v) => ({ ...v }));
    if (variants.length > 0) detailCache.set(key, { at: Date.now(), variants });
    return variants.length > 0 ? variants : null;
  };
  const task = queue.then(run, run);
  queue = task.then(
    () => undefined,
    () => undefined
  );
  return task;
}