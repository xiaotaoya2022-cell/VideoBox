/**
 * 抖音解析服务客户端（本地自托管薄包装服务，引擎 douyin-tiktok-scraper）。
 * 《实施规范》§6：本地解析服务是"受信通道"，走本专用实现（固定 baseURL + token），
 * 不走通用 SSRF 校验器；该通道之外的一切请求一律过校验器。
 * 服务返回的下载直链仍逐条过"私有/保留 IP"检查后才入库（见 DECISIONS#8）。
 */
import type { ParseResult, Variant } from '../../../shared/types';
import { isBlockedIp } from '../../net/ssrf';
import type { ParseCtx } from '../types';

export interface DouyinClientConfig {
  baseUrl: string;
  token: string;
}

export class DouyinServiceError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface UrlListHolder {
  url_list?: string[];
}

interface HybridResult {
  type?: string; // video | image
  platform?: string;
  aweme_id?: string;
  desc?: string;
  create_time?: number;
  author?: { nickname?: string };
  cover_data?: {
    cover?: UrlListHolder;
    origin_cover?: UrlListHolder;
    dynamic_cover?: UrlListHolder;
  };
  video_data?: {
    nwm_video_url?: string;
    nwm_video_url_HQ?: string;
    wm_video_url?: string;
    wm_video_url_HQ?: string;
  };
  image_data?: {
    no_watermark_image_list?: string[];
    watermark_image_list?: string[];
  };
  music?: { play_url?: UrlListHolder };
}

/** 下载直链也要过私有/保留 IP 检查（域名为公网 CDN） */
function isPublicUrl(u: string): boolean {
  try {
    const url = new URL(u);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    const host = url.hostname.replace(/^\[/, '').replace(/\]$/, '');
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) return !isBlockedIp(host);
    if (host.includes(':')) return !isBlockedIp(host);
    return true;
  } catch {
    return false;
  }
}

function pickUrl(list?: string[]): string {
  if (!list || list.length === 0) return '';
  for (const u of list) {
    if (u && isPublicUrl(u)) return u;
  }
  return '';
}

function safeUrl(u?: string): string {
  return u && isPublicUrl(u) ? u : '';
}

export async function douyinParse(
  shareUrl: string,
  cfg: DouyinClientConfig,
  _ctx: ParseCtx = {}
): Promise<ParseResult> {
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const endpoint = `${base}/api/hybrid/video_data?url=${encodeURIComponent(shareUrl)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      headers: cfg.token ? { Authorization: `Bearer ${cfg.token}` } : undefined,
      signal: ctrl.signal
    });
  } catch (e) {
    clearTimeout(timer);
    throw new DouyinServiceError(
      'service_unavailable',
      `抖音解析服务不可用(${base})：${e instanceof Error ? e.message : String(e)}`
    );
  }
  clearTimeout(timer);
  if (res.status === 401 || res.status === 403) {
    throw new DouyinServiceError('service_auth_failed', `抖音解析服务鉴权失败(HTTP ${res.status})`);
  }
  if (!res.ok) {
    throw new DouyinServiceError('service_bad_status', `抖音解析服务返回 HTTP ${res.status}`);
  }
  let body: { code?: number; message?: string; data?: HybridResult | null };
  try {
    body = (await res.json()) as typeof body;
  } catch {
    throw new DouyinServiceError('service_bad_response', '抖音解析服务返回非 JSON');
  }
  if (body.code !== 200 || !body.data) {
    throw new DouyinServiceError(
      'parse_failed',
      body.message ? `解析服务返回失败: ${body.message.slice(0, 300)}` : '解析服务未返回数据'
    );
  }
  const data = body.data;
  const variants: Variant[] = [];
  if (data.type === 'image') {
    const images = (data.image_data?.no_watermark_image_list ?? []).filter(isPublicUrl);
    images.forEach((u, i) => {
      variants.push({
        quality: `image${i + 1}`,
        url: u,
        ext: 'jpg',
        engine: 'douyinApi'
      });
    });
  }
  const videoHd = safeUrl(data.video_data?.nwm_video_url_HQ);
  const videoSd = safeUrl(data.video_data?.nwm_video_url);
  if (videoHd) {
    variants.push({ quality: 'hd', url: videoHd, ext: 'mp4', engine: 'douyinApi' });
  }
  if (videoSd && videoSd !== videoHd) {
    variants.push({ quality: 'sd', url: videoSd, ext: 'mp4', engine: 'douyinApi' });
  }
  const musicUrl = pickUrl(data.music?.play_url?.url_list);
  if (musicUrl) {
    variants.push({ quality: 'audio', url: musicUrl, ext: 'mp3', engine: 'douyinApi' });
  }
  if (variants.length === 0) {
    throw new DouyinServiceError('parse_empty', '解析结果中无可用直链');
  }
  return {
    platform: data.platform === 'bilibili' ? 'bilibili' : data.platform === 'tiktok' ? 'tiktok' : 'douyin',
    canonicalUrl: shareUrl,
    title: data.desc || 'douyin_media',
    coverUrl: pickUrl(data.cover_data?.origin_cover?.url_list) || pickUrl(data.cover_data?.cover?.url_list) || undefined,
    uploader: data.author?.nickname,
    videoId: data.aweme_id,
    variants
  };
}
