/**
 * 抖音移动端分享页免 Cookie 解析引擎（douyinMobile）：
 * - 通过请求 iesdouyin.com 移动端分享页 HTML（经 requestValidated 逐跳 SSRF 校验），
 *   提取 window._ROUTER_DATA 中的作品元数据、无水印视频直链（playwm -> play）、
 *   图文笔记图片列表及背景音乐直链；
 * - 零 Cookie、零第三方服务依赖，作为抖音平台的首选解析通道。
 */
import { requestValidated } from '../net/http';
import { isBlockedIp } from '../net/ssrf';
import type { ParseResult, Variant } from '../../shared/types';

export const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const MAX_HTML_BYTES = 4 * 1024 * 1024;

interface UrlHolder {
  uri?: string;
  url_list?: string[];
}

interface RouterItem {
  aweme_id?: string;
  desc?: string;
  create_time?: number;
  author?: { nickname?: string };
  video?: {
    duration?: number;
    width?: number;
    height?: number;
    play_addr?: UrlHolder;
    cover?: UrlHolder;
    origin_cover?: UrlHolder;
  };
  images?: Array<{ url_list?: string[] }>;
  music?: { play_url?: UrlHolder };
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

/** 从 play_addr.uri 或 url_list 的 video_id 参数提取抖音 videoId，用于构造多清晰度无水印直链 */
export function extractDouyinVideoId(playAddr?: UrlHolder): string | undefined {
  const rawUri = playAddr?.uri?.trim();
  if (rawUri && /^[A-Za-z0-9_-]{8,}$/.test(rawUri)) {
    return rawUri;
  }
  if (Array.isArray(playAddr?.url_list)) {
    for (const u of playAddr.url_list) {
      if (!u) continue;
      const m = u.match(/[?&]video_id=([^&]+)/i);
      if (m?.[1]) {
        try {
          const decoded = decodeURIComponent(m[1]).trim();
          if (decoded) return decoded;
        } catch {
          if (m[1].trim()) return m[1].trim();
        }
      }
    }
  }
  return undefined;
}

const DOUYIN_RATIOS: Array<{ quality: string; ratio: string }> = [
  { quality: '1080p', ratio: '1080p' },
  { quality: '720p', ratio: '720p' },
  { quality: '540p', ratio: '540p' },
  { quality: 'original', ratio: 'default' }
];

function formatUnixDate(sec?: number): string | undefined {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return undefined;
  const d = new Date(sec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 纯函数：解析 iesdouyin 移动端 HTML 中的 window._ROUTER_DATA 为 ParseResult */
export function parseDouyinRouterHtml(html: string, canonicalUrl: string): ParseResult {
  const m = html.match(/window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})\s*<\/script>/);
  if (!m) {
    throw new Error('抖音分享页未包含 _ROUTER_DATA（可能链接已失效或触发验证）');
  }
  let data: {
    loaderData?: Record<
      string,
      {
        videoInfoRes?: {
          item_list?: RouterItem[];
        };
      }
    >;
  };
  try {
    data = JSON.parse(m[1]) as typeof data;
  } catch {
    throw new Error('抖音 _ROUTER_DATA JSON 解析失败');
  }

  const loaderData = data.loaderData ?? {};
  const pageEntry = Object.entries(loaderData).find(
    ([key, val]) =>
      (key.includes('video_') || key.includes('note_')) &&
      Array.isArray(val?.videoInfoRes?.item_list) &&
      val.videoInfoRes!.item_list!.length > 0
  );
  const item = pageEntry?.[1]?.videoInfoRes?.item_list?.[0];
  if (!item) {
    throw new Error('抖音分享页未返回作品详情（可能作品已删除或私密）');
  }

  const variants: Variant[] = [];
  const mobileHeaders: Record<string, string> = { 'User-Agent': MOBILE_UA };

  // 图文笔记（多张无水印图片）
  if (Array.isArray(item.images) && item.images.length > 0) {
    item.images.forEach((img, idx) => {
      const imgUrl = pickFirstUrl(img?.url_list);
      if (imgUrl) {
        variants.push({
          quality: `image${idx + 1}`,
          url: imgUrl,
          ext: 'jpg',
          engine: 'direct',
          headers: mobileHeaders
        });
      }
    });
  }

  // 视频（优先用 video_id 构造真实多档无水印直链：1080p / 720p / 540p / original）
  const videoId = extractDouyinVideoId(item.video?.play_addr);
  if (videoId) {
    const encodedId = encodeURIComponent(videoId);
    for (const spec of DOUYIN_RATIOS) {
      variants.push({
        quality: spec.quality,
        url: `https://aweme.snssdk.com/aweme/v1/play/?video_id=${encodedId}&ratio=${spec.ratio}&line=0`,
        ext: 'mp4',
        engine: 'direct',
        headers: mobileHeaders
      });
    }
  } else {
    const rawPlayUrl = pickFirstUrl(item.video?.play_addr?.url_list);
    if (rawPlayUrl) {
      const nwmUrl = rawPlayUrl.replace('/playwm/', '/play/').replace('playwm', 'play');
      if (isPublicHttpUrl(nwmUrl)) {
        const h = item.video?.height ?? 0;
        const w = item.video?.width ?? 0;
        const maxEdge = Math.max(h, w);
        const minEdge = Math.min(h, w);
        const isHd = minEdge >= 1080 || maxEdge >= 1920;
        variants.push({
          quality: isHd ? '1080p' : '720p',
          url: nwmUrl,
          ext: 'mp4',
          engine: 'direct',
          headers: mobileHeaders
        });
      }
    }
  }

  // 背景音乐
  const musicUrl = pickFirstUrl(item.music?.play_url?.url_list);
  if (musicUrl) {
    variants.push({
      quality: 'audio',
      url: musicUrl,
      ext: 'mp3',
      engine: 'direct',
      headers: mobileHeaders
    });
  }

  if (variants.length === 0) {
    throw new Error('抖音作品中未找到可下载的视频/图片/音频直链');
  }

  const coverUrl =
    pickFirstUrl(item.video?.cover?.url_list) ||
    pickFirstUrl(item.video?.origin_cover?.url_list) ||
    pickFirstUrl(item.images?.[0]?.url_list);

  const durationMs = item.video?.duration;
  const durationSec =
    typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
      ? Math.round(durationMs / 1000)
      : undefined;

  return {
    platform: 'douyin',
    canonicalUrl,
    title: (item.desc || '').trim() || 'douyin_video',
    coverUrl,
    durationSec,
    uploader: item.author?.nickname || undefined,
    videoId: item.aweme_id || undefined,
    uploadDate: formatUnixDate(item.create_time),
    description: (item.desc || '').trim() || undefined,
    variants
  };
}

/** 将 douyin.com 长链规整为 iesdouyin.com 移动端分享页链接（v.douyin.com 短链直接保留待重定向） */
export function normalizeDouyinShareTarget(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const videoMatch = trimmed.match(/douyin\.com\/video\/(\d+)/i);
  if (videoMatch && !/v\.douyin\.com/i.test(trimmed)) {
    return `https://www.iesdouyin.com/share/video/${videoMatch[1]}/`;
  }
  const noteMatch = trimmed.match(/douyin\.com\/note\/(\d+)/i);
  if (noteMatch && !/v\.douyin\.com/i.test(trimmed)) {
    return `https://www.iesdouyin.com/share/note/${noteMatch[1]}/`;
  }
  return trimmed;
}

function readStreamText(stream: NodeJS.ReadableStream, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    stream.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        reject(new Error('抖音分享页响应体过大'));
        return;
      }
      chunks.push(buf);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    stream.on('error', reject);
  });
}

/** 发起请求并解析抖音无水印作品信息 */
export async function douyinMobileParse(rawUrl: string): Promise<ParseResult> {
  const targetUrl = normalizeDouyinShareTarget(rawUrl);
  const res = await requestValidated(targetUrl, {
    method: 'GET',
    headers: {
      'User-Agent': MOBILE_UA,
      'Accept-Language': 'zh-CN,zh;q=0.9'
    },
    timeoutMs: 15000
  });
  if (res.status < 200 || res.status >= 300) {
    res.res.resume();
    throw new Error(`抖音分享页 HTTP ${res.status}`);
  }
  const html = await readStreamText(res.res, MAX_HTML_BYTES);
  const parsed = parseDouyinRouterHtml(html, rawUrl.trim());

  // Best-effort 并行 HEAD 探测所有 mp4 清晰度的真实文件体积（单档 5s 超时，失败不阻断解析）
  const videoVariants = parsed.variants.filter((v) => v.ext === 'mp4');
  if (videoVariants.length > 0) {
    await Promise.allSettled(
      videoVariants.map(async (v) => {
        try {
          const headRes = await requestValidated(v.url, {
            method: 'HEAD',
            headers: { 'User-Agent': MOBILE_UA },
            timeoutMs: 5000
          });
          headRes.res.resume();
          const len = Number(headRes.headers['content-length'] ?? 0);
          if (Number.isFinite(len) && len > 0) {
            v.sizeBytes = len;
          }
        } catch {
          // ignore single head probe failure
        }
      })
    );
  }

  return parsed;
}
