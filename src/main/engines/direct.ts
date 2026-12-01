/**
 * 直链引擎：探测 URL 是否为可直接下载的 http(s) 媒体/文件。
 * 探测请求走 requestValidated（SSRF 逐跳校验）。
 */
import { requestValidated, httpErrCode, httpErrMsg, HttpRequestError } from '../net/http';
import type { ParseResult, Variant } from '../../shared/types';
import type { Engine, ParseCtx } from './types';

export function extFromUrlOrType(url: string, contentType?: string): string {
  const ct = (contentType ?? '').split(';')[0].trim().toLowerCase();
  const map: Record<string, string> = {
    'video/mp4': 'mp4',
    'video/x-matroska': 'mkv',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/aac': 'aac',
    'audio/ogg': 'ogg',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'application/octet-stream': 'bin',
    'application/vnd.apple.mpegurl': 'm3u8',
    'application/x-mpegurl': 'm3u8'
  };
  if (map[ct]) return map[ct];
  try {
    const p = new URL(url).pathname;
    const m = p.match(/\.([A-Za-z0-9]{1,6})$/);
    if (m) return m[1].toLowerCase();
  } catch {
    // ignore
  }
  return ct ? ct.split('/')[1] || 'bin' : 'bin';
}

export function looksLikeMediaContent(contentType?: string): boolean {
  const ct = (contentType ?? '').toLowerCase();
  return (
    ct.startsWith('video/') ||
    ct.startsWith('audio/') ||
    ct.startsWith('image/') ||
    ct.includes('mpegurl') ||
    ct.includes('octet-stream') ||
    ct.includes('matroska') ||
    ct === '' // 无 content-type 的下载端点也接受
  );
}

export const directEngine: Engine = {
  id: 'direct',
  match(url: string): boolean {
    return /^https?:\/\//i.test(url);
  },
  async parse(url: string, ctx: ParseCtx): Promise<ParseResult> {
    const headers: Record<string, string> = { 'User-Agent': DEFAULT_UA };
    const res = await requestValidated(url, { method: 'HEAD', headers, timeoutMs: 15000 });
    const ct = res.headers['content-type'] as string | undefined;
    if (!looksLikeMediaContent(ct)) {
      throw new HttpRequestError('not_media', `直链内容类型不可下载: ${ct ?? 'unknown'}`);
    }
    const finalUrl = res.finalUrl;
    const lenRaw = res.headers['content-length'];
    const sizeBytes = lenRaw ? Number(lenRaw) : undefined;
    const ext = extFromUrlOrType(finalUrl, ct);
    const isHls = ext === 'm3u8' || (ct ?? '').toLowerCase().includes('mpegurl');
    const variant: Variant = {
      quality: 'source',
      url: finalUrl,
      ext: isHls ? 'mp4' : ext,
      sizeBytes,
      engine: isHls ? 'm3u8' : 'direct'
    };
    return {
      platform: 'direct',
      canonicalUrl: url,
      title: decodeURIComponent(new URL(url).pathname.split('/').pop() || 'direct_download'),
      coverUrl: undefined,
      variants: [variant]
    };
  }
};

export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export { httpErrCode, httpErrMsg };
