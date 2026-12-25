/**
 * 抖音长文章（图文长文 / aweme_type=163）解析引擎：
 * - 移动端 _ROUTER_DATA 分享页不含长文章正文（iesdouyin 没有 share/article 路由），
 *   改由隐藏窗口加载 www.douyin.com/article/{id}，由页面自身发起
 *   `aweme/v1/web/aweme/detail/` 请求，CDP 拦截返回的 JSON，读取
 *   article_info.article_content（内含 markdown 全文）与 fe_data（封面图）。
 * - 产出可直接落盘的 Markdown / TXT 文本变体（Variant.textContent），由下载队列直接写入文件。
 */
import { BrowserWindow, session } from 'electron';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { ParseResult, Variant } from '../../shared/types';
import { isBlockedIp } from '../net/ssrf';

const TRACE = process.env.VIDEOBOX_DY_TRACE === '1';
function trace(msg: string): void {
  if (!TRACE) return;
  try {
    fs.appendFileSync(path.join(os.tmpdir(), 'vb-dy-article-trace.log'), `${Date.now()} ${msg}\n`);
  } catch {
    // ignore
  }
}

const PARTITION = 'persist:videobox-douyin-article';
export const DOUYIN_ARTICLE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface UrlHolder {
  url_list?: string[];
}

export interface DouyinArticleDetail {
  aweme_id?: string;
  aweme_type?: number;
  desc?: string;
  create_time?: number;
  author?: { nickname?: string };
  article_info?: {
    article_id?: string;
    article_title?: string;
    article_content?: string;
    read_time?: number;
    fe_data?: string;
  } | null;
  video?: { cover?: UrlHolder; origin_cover?: UrlHolder } | null;
}

function isPublicHttpUrl(raw?: string): raw is string {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.replace(/^\[/, '').replace(/\]$/, '');
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':')) {
      return !isBlockedIp(host);
    }
    return true;
  } catch {
    return false;
  }
}

function pickFirstUrl(list?: string[]): string | undefined {
  if (!Array.isArray(list)) return undefined;
  for (const u of list) {
    if (isPublicHttpUrl(u)) return u;
  }
  return undefined;
}

function parseJsonSafe<T>(raw?: string | null): T | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function formatUnixDate(sec?: number): string | undefined {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return undefined;
  const d = new Date(sec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 粗略字数：中文字符数 + 英文/数字词数 */
export function countArticleWords(markdown: string): number {
  const cjk = (markdown.match(/[\u4e00-\u9fff]/g) || []).length;
  const latin = (markdown.match(/[A-Za-z0-9]+/g) || []).length;
  return cjk + latin;
}

/** Markdown → 纯文本（保存 TXT 用） */
export function markdownToPlainText(md: string): string {
  return md
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => (alt ? `[图片：${alt}]` : '[图片]'))
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1（$2）')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*([-*_])\1{2,}\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 纯函数：把网页详情 aweme_detail 转成文章 ParseResult（markdown + txt 两个文本变体） */
export function buildDouyinArticleResult(detail: DouyinArticleDetail, canonicalUrl: string): ParseResult {
  const info = detail?.article_info || {};
  const content = parseJsonSafe<{ markdown?: string; long_article_abstract?: string }>(info.article_content);
  const md = String(content?.markdown || '').trim();
  if (!md) {
    throw new Error('抖音文章正文为空（文章可能已删除、私密或需要登录）');
  }
  const fe = parseJsonSafe<{
    head_poster_list?: UrlHolder;
    pre_cover?: UrlHolder;
    cover?: UrlHolder;
  }>(info.fe_data);
  const coverUrl =
    pickFirstUrl(fe?.head_poster_list?.url_list) ||
    pickFirstUrl(fe?.pre_cover?.url_list) ||
    pickFirstUrl(fe?.cover?.url_list) ||
    pickFirstUrl(detail.video?.cover?.url_list) ||
    pickFirstUrl(detail.video?.origin_cover?.url_list);

  const title = (info.article_title || detail.desc || '').trim() || 'douyin_article';
  const author = detail.author?.nickname || undefined;
  const uploadDate = formatUnixDate(detail.create_time);
  const words = countArticleWords(md);
  const metaLine = [author ? `作者：${author}` : '', uploadDate ? `发布日期：${uploadDate}` : '', `原文链接：${canonicalUrl}`]
    .filter(Boolean)
    .join(' · ');
  const markdownDoc = [`# ${title}`, '', metaLine, '', md].join('\n');
  const plainDoc = [title, '', metaLine, '', markdownToPlainText(md)].join('\n');
  const abstract = String(content?.long_article_abstract || '').trim();

  const variants: Variant[] = [
    { quality: 'article-md', url: 'inline://article-md', ext: 'md', engine: 'direct', textContent: markdownDoc },
    { quality: 'article-txt', url: 'inline://article-txt', ext: 'txt', engine: 'direct', textContent: plainDoc }
  ];

  return {
    platform: 'douyin',
    canonicalUrl,
    title,
    coverUrl,
    uploader: author,
    videoId: String(detail.aweme_id || info.article_id || ''),
    uploadDate,
    description: abstract || markdownToPlainText(md).slice(0, 160) || undefined,
    variants,
    mediaKind: 'article',
    articleMarkdown: md,
    articleWords: words
  };
}

let sessionReady = false;
function ensureArticleSession(): Electron.Session {
  const ses = session.fromPartition(PARTITION);
  if (!sessionReady) {
    sessionReady = true;
    ses.setUserAgent(DOUYIN_ARTICLE_UA, 'zh-CN,zh;q=0.9');
    try {
      ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
      ses.setPermissionCheckHandler(() => false);
    } catch {
      // ignore
    }
    ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      const type = details.resourceType;
      if (type === 'media' || type === 'font') {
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

/** 在隐藏窗口里加载文章页，拦截 aweme/v1/web/aweme/detail/ 响应拿到 article_info */
function fetchArticleOnce(articleId: string, timeoutMs: number): Promise<DouyinArticleDetail | null> {
  return new Promise((resolve) => {
    trace('fetchArticleOnce start ' + articleId);
    let finished = false;
    let win: BrowserWindow | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (detail: DouyinArticleDetail | null): void => {
      if (finished) return;
      trace('finish detail=' + (detail ? 'yes' : 'null'));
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
      const ses = ensureArticleSession();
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
      const w = win;
      w.webContents.setAudioMuted(true);
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      w.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
        trace('did-fail-load ' + code + ' ' + desc + ' ' + String(url).slice(0, 90) + ' main=' + isMain);
      });
      w.webContents.on('did-finish-load', () => {
        const landed = w.webContents.getURL();
        trace('did-finish-load ' + landed.slice(0, 90));
        // 被重定向到首页 / 验证页时不会再有文章详情响应，直接结束本次尝试交给上层重试
        if (!/\/article\//i.test(landed)) {
          trace('unexpected landing page, abort attempt');
          finish(null);
        }
      });
      w.webContents.on('will-navigate', (e, url) => {
        if (!isAllowedDouyinPage(url)) e.preventDefault();
      });
      w.webContents.on('will-redirect', (e, url) => {
        if (!isAllowedDouyinPage(url)) e.preventDefault();
      });

      const dbg = w.webContents.debugger;
      const pendingIds = new Set<string>();
      let respCount = 0;
      dbg.on('message', (_event, method: string, params: Record<string, unknown>) => {
        if (method === 'Network.responseReceived') {
          respCount += 1;
          const resp = params.response as { url?: string; status?: number } | undefined;
          const url = resp?.url ?? '';
          if (/\/aweme\/v1\/web\/aweme\/detail\//.test(url)) {
            trace('detail resp status=' + resp?.status + ' ' + url.slice(0, 90));
          }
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
                const text =
                  res.base64Encoded && res.body ? Buffer.from(res.body, 'base64').toString('utf-8') : res.body || '';
                trace('body len=' + text.length);
                const json = JSON.parse(text) as { aweme_detail?: DouyinArticleDetail };
                const detail = json?.aweme_detail;
                if (detail?.article_info?.article_content) {
                  finish(detail);
                } else {
                  trace('detail without article_content keys=' + Object.keys(detail || {}).slice(0, 15).join(','));
                }
              } catch (e) {
                trace('body parse err ' + (e instanceof Error ? e.message : String(e)));
              }
            })
            .catch((e) => trace('getResponseBody err ' + (e instanceof Error ? e.message : String(e))));
        }
      });
      try {
        dbg.attach('1.3');
        trace('debugger attached');
      } catch (e) {
        trace('attach err ' + (e instanceof Error ? e.message : String(e)));
      }
      void dbg
        .sendCommand('Network.enable')
        .then(() => trace('network enabled'))
        .catch((e) => trace('network.enable err ' + (e instanceof Error ? e.message : String(e))));
      timer = setTimeout(() => {
        trace('timeout respCount=' + respCount);
        finish(null);
      }, timeoutMs);
      void win
        .loadURL(`https://www.douyin.com/article/${encodeURIComponent(articleId)}`)
        .then(() => trace('loadURL resolved'))
        .catch((e) => trace('loadURL err ' + (e instanceof Error ? e.message : String(e))));
    } catch (e) {
      trace('outer err ' + (e instanceof Error ? e.message : String(e)));
      finish(null);
    }
  });
}

let queue: Promise<unknown> = Promise.resolve();
const articleCache = new Map<string, { at: number; result: ParseResult }>();
const CACHE_TTL_MS = 5 * 60 * 1000;

/** 解析抖音长文章（串行 + 5 分钟缓存） */
export function douyinArticleParse(articleId: string, canonicalUrl: string): Promise<ParseResult> {
  const key = String(articleId || '').trim();
  if (!/^\d{6,}$/.test(key)) {
    return Promise.reject(new Error('抖音文章链接缺少有效文章 ID'));
  }
  const cached = articleCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return Promise.resolve({ ...cached.result, canonicalUrl: canonicalUrl || cached.result.canonicalUrl });
  }
  const run = async (): Promise<ParseResult> => {
    // 抖音网页版偶发验证页 / 空响应：最多尝试两次
    let detail: DouyinArticleDetail | null = null;
    for (let attempt = 0; attempt < 2 && !detail; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 800));
      detail = await fetchArticleOnce(key, attempt === 0 ? 12000 : 14000);
    }
    if (!detail) {
      throw new Error('抖音文章详情获取失败（可能文章已删除、仅自己可见或需要登录）');
    }
    const result = buildDouyinArticleResult(detail, canonicalUrl || `https://www.douyin.com/article/${key}`);
    articleCache.set(key, { at: Date.now(), result });
    return result;
  };
  const task = queue.then(run, run);
  queue = task.then(
    () => undefined,
    () => undefined
  );
  return task;
}