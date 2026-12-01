/**
 * 抖音解析服务客户端（本地自托管 Evil0ctal/Douyin_TikTok_Download_API）。
 * 《实施规范》§6：本地解析服务是"受信通道"，走本专用实现（固定 baseURL + token），
 * 不走通用 SSRF 校验器；该通道之外的一切请求一律过校验器。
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

interface DouyinBitRate {
  gear_name?: string;
  quality?: string | number;
  play_addr?: { url_list?: string[]; data_size?: number | string };
}
interface DouyinAweme {
  aweme_id?: string;
  desc?: string;
  author?: { nickname?: string };
  video?: {
    cover?: { url_list?: string[] };
    origin_cover?: { url_list?: string[] };
    bit_rate?: DouyinBitRate[];
    play_addr?: { url_list?: string[]; data_size?: number | string };
    duration?: number;
  };
  music?: { play_url?: { url_list?: string[] } };
}

/** douyin CDN 直链也要过私有/保留 IP 检查（不含 localhost/域名黑名单；域名为公网 CDN） */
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

export async function douyinParse(
  shareUrl: string,
  cfg: DouyinClientConfig,
  _ctx: ParseCtx = {}
): Promise<ParseResult> {
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const endpoint = `${base}/api/hybrid/video_data?url=${encodeURIComponent(shareUrl)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  let res: Response;
  try {
    res = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${cfg.token}` },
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
  if (!res.ok) {
    throw new DouyinServiceError(
      res.status === 401 || res.status === 403 ? 'service_auth_failed' : 'service_bad_status',
      `抖音解析服务返回 HTTP ${res.status}`
    );
  }
  let body: { code?: number; data?: { aweme_detail?: DouyinAweme; aweme_list?: DouyinAweme[] } };
  try {
    body = (await res.json()) as typeof body;
  } catch {
    throw new DouyinServiceError('service_bad_response', '抖音解析服务返回非 JSON');
  }
  const aweme =
    body.data?.aweme_detail ??
    body.data?.aweme_list?.[0] ??
    ((body as { aweme_detail?: DouyinAweme }).aweme_detail ?? undefined);
  if (!aweme || (!aweme.video && !aweme.music)) {
    throw new DouyinServiceError('parse_empty', '抖音解析服务未返回可用媒体');
  }
  const variants: Variant[] = [];
  const bitRates = aweme.video?.bit_rate ?? [];
  // 按画质降序：quality/数据量取高者
  const sorted = [...bitRates].sort((a, b) => {
    const qa = Number(a.quality ?? 0);
    const qb = Number(b.quality ?? 0);
    if (qb !== qa) return qb - qa;
    return Number(b.play_addr?.data_size ?? 0) - Number(a.play_addr?.data_size ?? 0);
  });
  for (const br of sorted) {
    const url = pickUrl(br.play_addr?.url_list);
    if (!url) continue;
    variants.push({
      quality: String(br.gear_name ?? br.quality ?? 'hd'),
      url,
      ext: 'mp4',
      sizeBytes: br.play_addr?.data_size ? Number(br.play_addr.data_size) : undefined,
      engine: 'douyinApi'
    });
  }
  const playAddr = pickUrl(aweme.video?.play_addr?.url_list);
  if (playAddr && !variants.some((v) => v.url === playAddr)) {
    variants.unshift({
      quality: 'hd',
      url: playAddr,
      ext: 'mp4',
      engine: 'douyinApi'
    });
  }
  const musicUrl = pickUrl(aweme.music?.play_url?.url_list);
  if (musicUrl) {
    variants.push({
      quality: 'audio',
      url: musicUrl,
      ext: 'mp3',
      engine: 'douyinApi'
    });
  }
  if (variants.length === 0) {
    throw new DouyinServiceError('parse_empty', '抖音解析结果中无可用直链');
  }
  return {
    platform: 'douyin',
    canonicalUrl: shareUrl,
    title: aweme.desc || 'douyin_video',
    coverUrl: pickUrl(aweme.video?.origin_cover?.url_list) || pickUrl(aweme.video?.cover?.url_list) || undefined,
    durationSec: aweme.video?.duration ? Math.round(aweme.video.duration / 1000) : undefined,
    uploader: aweme.author?.nickname,
    videoId: aweme.aweme_id,
    variants
  };
}
