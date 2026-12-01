/**
 * 代理路由（M2-5 国内/国际分流）：
 * 平台 → 分组（domestic/international），分组可独立配置"跟随系统/手动代理/直连"。
 */
import type { AppSettings } from '../../shared/types';

export type ProxyGroup = 'domestic' | 'international';

/** 平台 → 分组映射（《总设计书》§4.3 domestic/international 分组） */
const PLATFORM_GROUP: Record<string, ProxyGroup> = {
  douyin: 'domestic',
  bilibili: 'domestic',
  kuaishou: 'domestic',
  xhs: 'domestic',
  tiktok: 'international',
  youtube: 'international',
  twitter: 'international',
  instagram: 'international',
  facebook: 'international',
  vimeo: 'international',
  generic: 'international'
};

export function platformGroup(platform: string): ProxyGroup {
  return PLATFORM_GROUP[platform] ?? 'international';
}

export interface ResolvedProxy {
  /** yt-dlp --proxy 参数值；undefined = 不设置 */
  ytdlpProxy?: string;
  /** direct/自定义 http 客户端用的代理 agent 参数；undefined = 不设置 */
  clientProxy?: string;
}

export function resolveProxyForPlatform(settings: AppSettings, platform: string): ResolvedProxy {
  const group = platformGroup(platform);
  const manual = settings.proxyMode === 'manual' ? settings.proxyUrl : undefined;
  // v1：全局 manual 代理同时作用于两个分组（分流粒度=分组独立开关，M2 简化为统一 manual + 每组开关）
  const groupEnabled =
    group === 'domestic' ? settings.proxyDomestic !== false : settings.proxyInternational !== false;
  if (manual && groupEnabled) {
    return { ytdlpProxy: manual, clientProxy: manual };
  }
  return {};
}
