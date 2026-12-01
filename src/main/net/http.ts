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

export function httpErrCode(e: unknown): string {
  if (e instanceof HttpRequestError) return e.code;
  const code = (e as NodeJS.ErrnoException)?.code;
  return code ? String(code) : 'http_error';
}

export function httpErrMsg(e: unknown): string {
  if (e instanceof HttpRequestError) return e.message;
  return e instanceof Error ? e.message : String(e);
}
