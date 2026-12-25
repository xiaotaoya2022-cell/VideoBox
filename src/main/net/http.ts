/**
 * 下载用 HTTP 客户端：手动跟随重定向，每一跳重做 SSRF 校验（《实施规范》§6）。
 * 不得使用 http(s).request 的自动跟随（无法逐跳校验）。
 */
import * as http from 'http';
import * as https from 'https';
import { URL } from 'url';
import { validatePublicHttpUrl } from './ssrf';

export interface RequestResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  res: http.IncomingMessage;
  finalUrl: string;
}

export class HttpRequestError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface RequestOptions {
  headers?: Record<string, string>;
  method?: 'GET' | 'HEAD';
  maxRedirects?: number;
  onEachHop?: (url: string) => void;
  timeoutMs?: number;
  /** 手动代理连接工厂（每跳重建连接；重定向后以新的目标 URL 调用） */
  connectionFactory?: (target: URL) => Promise<import('net').Socket>;
}

/** 发起 GET/HEAD：先校验 URL（含 DNS 解析），3xx 手动跟随且每跳复检。 */
export async function requestValidated(rawUrl: string, opts: RequestOptions = {}): Promise<RequestResult> {
  const maxRedirects = opts.maxRedirects ?? 5;
  let current = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = await validatePublicHttpUrl(current);
    if (!check.ok) {
      throw new HttpRequestError('ssrf_blocked', `URL 校验未通过(${check.reason}): ${current}`);
    }
    opts.onEachHop?.(current);
    const u = new URL(current);
    const mod = u.protocol === 'https:' ? https : http;
    const preConn = opts.connectionFactory ? await opts.connectionFactory(u) : undefined;
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const req = mod.request(u, {
        method: opts.method ?? 'GET',
        headers: opts.headers,
        timeout: opts.timeoutMs ?? 20000,
        createConnection: preConn
          ? () => {
              return preConn;
            }
          : undefined
      });
      req.on('response', resolve);
      req.on('timeout', () => {
        req.destroy(new HttpRequestError('timeout', `请求超时: ${current}`));
      });
      req.on('error', reject);
      req.end();
    });
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400) {
      res.resume(); // 丢弃重定向响应体
      const loc = res.headers.location;
      if (!loc) throw new HttpRequestError('redirect_no_location', `重定向缺少 Location: ${status}`);
      const next = new URL(loc, u).toString();
      res.destroy();
      if (hop === maxRedirects) {
        throw new HttpRequestError('too_many_redirects', '重定向次数超限');
      }
      current = next;
      continue;
    }
    return { status, headers: res.headers, res, finalUrl: current };
  }
  throw new HttpRequestError('too_many_redirects', '重定向次数超限');
}

/**
 * 从响应头中提取真实媒体文件大小：
 * - 只信任 200/206 成功响应，避免把 403/404 错误页的 Content-Length（如 32 B）当成视频体积；
 * - 优先解析 Content-Range 的总长度（Range: bytes=0-0 探测）；
 * - 类型声明为 text/json/html 时即使状态异常也返回 undefined。
 */
export function extractMediaContentLength(
  status: number,
  contentType: string | undefined,
  contentRange: string | undefined,
  contentLength: string | undefined
): number | undefined {
  if (status !== 200 && status !== 206) return undefined;
  const ct = (contentType ?? '').toLowerCase();
  if (ct.startsWith('text/') || ct.includes('json') || ct.includes('html')) return undefined;
  const crMatch = /\/(\d+)\s*$/.exec(contentRange ?? '');
  const rangeTotal = crMatch ? Number(crMatch[1]) : NaN;
  if (Number.isFinite(rangeTotal) && rangeTotal > 0) return rangeTotal;
  const len = Number(contentLength ?? 0);
  if (Number.isFinite(len) && len > 0) return len;
  return undefined;
}

export interface ProbeLengthResult {
  status: number;
  contentType?: string;
  sizeBytes?: number;
  finalUrl: string;
}

/**
 * 探测远端媒体真实体积：优先 Range GET（bytes=0-0，直接取 Content-Range 总长度），
 * 失败再回退 HEAD。很多视频 CDN 拒绝 HEAD（403）或对 HEAD 返回错误页体积，不能直接信任 HEAD。
 */
export async function probeMediaContentLength(
  rawUrl: string,
  headers: Record<string, string> = {},
  timeoutMs = 6000
): Promise<ProbeLengthResult> {
  const tryOnce = async (method: 'GET' | 'HEAD'): Promise<ProbeLengthResult> => {
    const h: Record<string, string> = { ...headers };
    if (method === 'GET') h.Range = 'bytes=0-0';
    const res = await requestValidated(rawUrl, { method, headers: h, timeoutMs });
    const ct = res.headers['content-type'];
    const cr = res.headers['content-range'];
    const cl = res.headers['content-length'];
    const sizeBytes = extractMediaContentLength(res.status, Array.isArray(ct) ? ct[0] : ct, Array.isArray(cr) ? cr[0] : cr, Array.isArray(cl) ? cl[0] : cl);
    const out: ProbeLengthResult = {
      status: res.status,
      contentType: Array.isArray(ct) ? ct[0] : ct,
      sizeBytes,
      finalUrl: res.finalUrl
    };
    // 立即释放连接，不下载响应体
    res.res.destroy();
    return out;
  };

  let lastErr: unknown = null;
  try {
    const g = await tryOnce('GET');
    if (g.sizeBytes && g.status >= 200 && g.status < 300) return g;
    lastErr = g;
  } catch (e) {
    lastErr = e;
  }
  try {
    const h = await tryOnce('HEAD');
    if (h.sizeBytes && h.status >= 200 && h.status < 300) return h;
  } catch (e) {
    lastErr = e;
  }
  if (lastErr instanceof Error) throw lastErr;
  throw new HttpRequestError('probe_failed', '无法探测媒体文件大小');
}

export function httpErrCode(e: unknown): string {
  if (e instanceof HttpRequestError) return e.code;
  const code = (e as NodeJS.ErrnoException)?.code;
  return code ? String(code) : 'http_error';
}

export function httpErrMsg(e: unknown): string {
  if (e instanceof HttpRequestError) return e.message;
  return e instanceof Error ? e.message : String(e);
}
