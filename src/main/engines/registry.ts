/**
 * URL → 引擎分发（含降级链）：《实施规范》§4。
 * douyin/iesdouyin/v.douyin → douyinApi → ytdlp；其余 → ytdlp → direct 探测。
 * 解析失败如实报错（不做反爬对抗）。
 */
import { DEFAULT_UA, directEngine, httpErrMsg } from './direct';
import { douyinParse, DouyinServiceError } from './douyinApi/client';
import { douyinMobileParse } from './douyinMobile';
import { bridgeParse, BridgeError, type BridgeOptions } from './ytdlp/bridge';
import type { Engine, ParseCtx } from './types';
import type { ParseResult } from '../../shared/types';
import { normalizeCoverUrl } from '../../shared/mediaUrl';

export function detectPlatform(url: string): string {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'unknown';
  }
  if (/(^|\.)douyin\.com$/.test(host) || /(^|\.)iesdouyin\.com$/.test(host)) return 'douyin';
  if (/(^|\.)bilibili\.com$/.test(host) || /(^|\.)b23\.tv$/.test(host)) return 'bilibili';
  if (/(^|\.)xiaohongshu\.com$/.test(host) || /(^|\.)xhslink\.com$/.test(host)) return 'xhs';
  if (/(^|\.)kuaishou\.com$/.test(host) || /(^|\.)kwai\.com$/.test(host)) return 'kuaishou';
  if (/(^|\.)youtube\.com$/.test(host) || /(^|\.)youtu\.be$/.test(host)) return 'youtube';
  if (/(^|\.)tiktok\.com$/.test(host)) return 'tiktok';
  if (/(^|\.)(twitter\.com|x\.com)$/.test(host)) return 'twitter';
  if (/(^|\.)instagram\.com$/.test(host)) return 'instagram';
  if (/(^|\.)facebook\.com$/.test(host)) return 'facebook';
  if (/(^|\.)vimeo\.com$/.test(host)) return 'vimeo';
  return 'generic';
}

export interface ParseOutcome {
  result: ParseResult;
  engineChain: string[];
  /** 降级发生（如 douyinApi → ytdlp） */
  degraded: boolean;
}

export async function parseWithFallback(
  url: string,
  ctx: ParseCtx,
  bridgeOpts: BridgeOptions,
  douyinFn?: (shareUrl: string) => Promise<ParseResult>
): Promise<ParseOutcome> {
  const platform = detectPlatform(url);
  const chain: string[] = [];
  const errors: string[] = [];

  if (platform === 'douyin') {
    // 优先免 Cookie 移动端分享页直解 → douyinApi → ytdlp 降级链
    chain.push('douyinMobile');
    try {
      const result = await douyinMobileParse(url);
      return { result, engineChain: chain, degraded: false };
    } catch (e) {
      errors.push(`douyinMobile: ${e instanceof Error ? e.message : String(e)}`);
    }
    chain.push('douyinApi');
    if (douyinFn) {
      try {
        const result = await douyinFn(url);
        return { result, engineChain: chain, degraded: true };
      } catch (e) {
        errors.push(`douyinApi: ${e instanceof Error ? e.message : String(e)}`);
      }
    } else {
      errors.push('douyinApi: 服务未配置');
    }
    chain.push('ytdlp');
    const r = await tryYtdlp(url, ctx, bridgeOpts);
    if (r) return { result: r, engineChain: chain, degraded: true };
    errors.push('ytdlp: 解析失败');
    throw new Error(`解析失败（已尝试 ${chain.join(' → ')}）：${errors.join(' | ')}`);
  }

  chain.push('ytdlp');
  const r = await tryYtdlp(url, ctx, bridgeOpts);
  if (r) return { result: r, engineChain: chain, degraded: false };

  errors.push('ytdlp: 解析失败');
  // 兜底：URL 本身可能是媒体直链
  chain.push('direct');
  try {
    const result = await directEngine.parse(url, ctx);
    return { result, engineChain: chain, degraded: true };
  } catch (e) {
    errors.push(`direct: ${httpErrMsg(e)}`);
  }
  throw new Error(`解析失败（已尝试 ${chain.join(' → ')}）：${errors.join(' | ')}`);
}

async function tryYtdlp(url: string, ctx: ParseCtx, bridgeOpts: BridgeOptions): Promise<ParseResult | null> {
  try {
    const meta = await bridgeParse(url, bridgeOpts);
    return {
      platform: platformLabel(meta.platform),
      canonicalUrl: meta.canonicalUrl,
      title: meta.title,
      coverUrl: normalizeCoverUrl(meta.coverUrl) ?? undefined,
      durationSec: meta.durationSec,
      uploader: meta.uploader,
      videoId: meta.videoId,
      description: meta.description || undefined,
      variants: meta.variants
    };
  } catch (e) {
    if (e instanceof BridgeError && e.code === 'spawn_failed') {
      throw e; // 环境问题直接上抛（venv 未装）
    }
    return null;
  }
}

function platformLabel(raw: string): string {
  // yt-dlp extractor key → 平台名
  const map: Record<string, string> = {
    bilibili: 'bilibili',
    youtube: 'youtube',
    tiktok: 'tiktok',
    twitter: 'twitter',
    instagram: 'instagram',
    xiaohongshu: 'xhs',
    douyin: 'douyin',
    vimeo: 'vimeo',
    generic: 'direct'
  };
  if (map[raw]) return map[raw];
  if (raw.startsWith('bilibili')) return 'bilibili';
  return raw || 'generic';
}

export function withUa(headers?: Record<string, string>): Record<string, string> {
  return { 'User-Agent': DEFAULT_UA, ...(headers ?? {}) };
}
