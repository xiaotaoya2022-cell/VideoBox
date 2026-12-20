/**
 * 代理路由（国内/国际分流 + 无代理/跟随系统/HTTP/SOCKS5 四模式）：
 */
import type { AppSettings } from '../../shared/types';

export type ProxyGroup = 'domestic' | 'international';

const PLATFORM_GROUP: Record<string, ProxyGroup> = {
  douyin: 'domestic',
  bilibili: 'domestic',
  kuaishou: 'domestic',
  xhs: 'domestic',
  xiaohongshu: 'domestic',
  xinpianchang: 'domestic',
  tiktok: 'international',
  youtube: 'international',
  twitter: 'international',
  x: 'international',
  instagram: 'international',
  facebook: 'international',
  vimeo: 'international',
  generic: 'international'
};

export function platformGroup(platform: string): ProxyGroup {
  return PLATFORM_GROUP[platform.toLowerCase()] ?? 'international';
}

export interface ResolvedProxy {
  /** yt-dlp --proxy 参数值；"" 表示显式直连不使用代理；undefined 表示跟随系统 */
  ytdlpProxy?: string;
  /** HTTP/Aria2 客户端代理地址；undefined = 不强制代理 */
  clientProxy?: string;
}

export function normalizeProxyUrl(mode: AppSettings['proxyMode'], rawUrl: string): string | undefined {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return undefined;
  if (/^(https?|socks5h?):\/\//i.test(trimmed)) return trimmed;
  if (mode === 'socks5') return `socks5://${trimmed}`;
  return `http://${trimmed}`;
}

export function resolveProxyForPlatform(settings: AppSettings, platform: string): ResolvedProxy {
  if (settings.proxyMode === 'none') {
    return { ytdlpProxy: '', clientProxy: undefined };
  }
  if (settings.proxyMode === 'system') {
    return {};
  }
  const group = platformGroup(platform);
  const groupEnabled =
    group === 'domestic' ? settings.proxyDomestic !== false : settings.proxyInternational !== false;
  if (!groupEnabled) {
    return { ytdlpProxy: '', clientProxy: undefined };
  }
  const normalized = normalizeProxyUrl(settings.proxyMode, settings.proxyUrl);
  if (!normalized) return {};
  return {
    ytdlpProxy: normalized,
    clientProxy: settings.proxyMode === 'socks5' ? undefined : normalized
  };
}
