/**
 * 抖音移动端分享页免 Cookie 解析引擎（douyinMobile）：
 * - 通过请求 iesdouyin.com 移动端分享页 HTML（经 requestValidated 逐跳 SSRF 校验），
 *   提取 window._ROUTER_DATA 中的作品元数据、无水印视频直链（playwm -> play）、
 *   图文笔记图片列表及背景音乐直链；
 * - 零 Cookie、零第三方服务依赖，作为抖音平台的首选解析通道。
 */
import { requestValidated, probeMediaContentLength } from '../net/http';
import { isBlockedIp } from '../net/ssrf';
import type { ParseResult, Variant } from '../../shared/types';
import { fetchDouyinWebVariants } from './douyinWebDetail';
import { sanitizeSegment } from '../services/naming';
import { douyinArticleParse } from './douyinArticle';

export const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

const MAX_HTML_BYTES = 4 * 1024 * 1024;

interface UrlHolder {
  uri?: string;
  url_list?: string[];
}

interface RouterItem {
  aweme_id?: string;
  /** 2 = 图文笔记；4/0 = 视频；其余为抖音扩展类型 */
  aweme_type?: number;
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
  images?: Array<{ url_list?: string[]; width?: number; height?: number }>;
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
  // 只接受真正的 videoId（字母数字/下划线/连字符）；图文笔记的 play_addr 里塞的是对象存储 URL，不能当 videoId 用
  const validId = (s?: string): string | undefined => {
    const v = (s || '').trim();
    return v && /^[A-Za-z0-9_-]{3,}$/.test(v) ? v : undefined;
  };
  const rawUri = validId(playAddr?.uri);
  if (rawUri) return rawUri;
  if (Array.isArray(playAddr?.url_list)) {
    for (const u of playAddr.url_list) {
      if (!u) continue;
      const m = u.match(/[?&]video_id=([^&]+)/i);
      if (m?.[1]) {
        try {
          const decoded = validId(decodeURIComponent(m[1]));
          if (decoded) return decoded;
        } catch {
          if (validId(m[1])) return validId(m[1]);
        }
      }
    }
  }
  return undefined;
}

/** 根据图片 URL 后缀推断真实扩展名（抖音图集直链通常是 .webp / .jpeg，写错后缀会导致打不开） */
export function imageExtFromUrl(raw: string): string {
  try {
    const m = new URL(raw).pathname.match(/\.(jpe?g|png|webp|gif|heic|avif)$/i);
    if (m) {
      const e = m[1].toLowerCase();
      return e === 'jpeg' ? 'jpg' : e;
    }
  } catch {
    // ignore malformed url
  }
  return 'jpg';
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
  const hasImages = Array.isArray(item.images) && item.images.length > 0;
  // 图文笔记（aweme_type=2 或视频时长为 0）：只有图片 + 原声，没有可下载的视频轨
  const isImageNote = hasImages && (item.aweme_type === 2 || !(item.video?.duration && item.video.duration > 0));
  // 图文笔记的图片/原声统一归入「平台目录/作品名」子文件夹，多个图文作品不会混在一个目录里
  const noteTitle = (item.desc || '').trim();
  const noteFolder = isImageNote
    ? noteTitle
      ? sanitizeSegment(noteTitle, 60)
      : `douyin_${item.aweme_id || 'note'}`
    : undefined;

  // 图文笔记（多张无水印图片）
  if (hasImages) {
    item.images!.forEach((img, idx) => {
      const imgUrl = pickFirstUrl(img?.url_list);
      if (imgUrl) {
        variants.push({
          quality: `image${idx + 1}`,
          url: imgUrl,
          ext: imageExtFromUrl(imgUrl),
          engine: 'direct',
          headers: mobileHeaders,
          width: typeof img?.width === 'number' && img.width > 0 ? img.width : undefined,
          height: typeof img?.height === 'number' && img.height > 0 ? img.height : undefined,
          subfolder: noteFolder
        });
      }
    });
  }

  // 视频（优先用 video_id 构造真实多档无水印直链：1080p / 720p / 540p / original）
  if (!isImageNote) {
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
  }

  // 背景音乐 / 原声
  const musicUrl = pickFirstUrl(item.music?.play_url?.url_list);
  if (musicUrl) {
    variants.push({
      quality: 'audio',
      url: musicUrl,
      ext: 'mp3',
      engine: 'direct',
      headers: mobileHeaders,
      subfolder: noteFolder
    });
  } else if (isImageNote) {
    // 图文笔记的 music.play_url 常缺失，此时 video.play_addr 指向的就是原声文件（audio/mp4 → m4a）
    const noteAudio = isPublicHttpUrl(item.video?.play_addr?.uri)
      ? item.video!.play_addr!.uri
      : pickFirstUrl(item.video?.play_addr?.url_list);
    if (noteAudio && isPublicHttpUrl(noteAudio)) {
      variants.push({
        quality: 'audio',
        url: noteAudio,
        ext: 'm4a',
        engine: 'direct',
        headers: mobileHeaders,
        subfolder: noteFolder
      });
    }
  }

  if (variants.length === 0) {
    throw new Error('抖音作品中未找到可下载的视频/图片/音频直链');
  }

  const coverUrl = isImageNote
    ? pickFirstUrl(item.images?.[0]?.url_list) || pickFirstUrl(item.video?.cover?.url_list)
    : pickFirstUrl(item.video?.cover?.url_list) ||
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
    variants,
    mediaKind: isImageNote ? 'images' : 'video'
  };
}

/** 提取抖音长文章 ID（www.douyin.com/article/{id} 或 iesdouyin.com/share/article/{id}） */
export function extractDouyinArticleId(rawUrl: string): string | undefined {
  const m = rawUrl.match(/douyin\.com\/(?:share\/)?article\/(\d{6,})/i);
  return m?.[1];
}

/** 将 douyin.com 长链规整为 iesdouyin.com 移动端分享页链接（v.douyin.com 短链直接保留待重定向） */
export function normalizeDouyinShareTarget(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const shortLink = /v\.douyin\.com/i.test(trimmed);
  const articleMatch = trimmed.match(/douyin\.com\/(?:share\/)?article\/(\d{6,})/i);
  if (articleMatch && !shortLink) {
    return `https://www.douyin.com/article/${articleMatch[1]}`;
  }
  const videoMatch = trimmed.match(/douyin\.com\/video\/(\d+)/i);
  if (videoMatch && !shortLink) {
    return `https://www.iesdouyin.com/share/video/${videoMatch[1]}/`;
  }
  const noteMatch = trimmed.match(/douyin\.com\/note\/(\d+)/i);
  if (noteMatch && !shortLink) {
    return `https://www.iesdouyin.com/share/note/${noteMatch[1]}/`;
  }
  // m.douyin.com/share/video|note/{id}
  const mShareMatch = trimmed.match(/m\.douyin\.com\/share\/(video|note)\/(\d+)/i);
  if (mShareMatch) {
    return `https://www.iesdouyin.com/share/${mShareMatch[1].toLowerCase()}/${mShareMatch[2]}/`;
  }
  // 网页版弹层链接：www.douyin.com/discover?modal_id=xxx / ?modal_id=xxx
  const modalMatch = trimmed.match(/douyin\.com\/[^?#]*\?[^#]*\bmodal_id=(\d+)/i);
  if (modalMatch) {
    return `https://www.iesdouyin.com/share/video/${modalMatch[1]}/`;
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
  // 抖音长文章（aweme_type=163，article_info.markdown）走网页版详情通道
  const directArticleId = extractDouyinArticleId(rawUrl);
  if (directArticleId) {
    return douyinArticleParse(directArticleId, rawUrl.trim());
  }
  const targetUrl = normalizeDouyinShareTarget(rawUrl);
  if (/live\.douyin\.com/i.test(targetUrl)) {
    throw new Error('暂不支持抖音直播间链接（目前支持：视频、图文笔记、长文章、合集/主页）');
  }
  if (/douyin\.com\/user\//i.test(targetUrl)) {
    throw new Error('这是抖音博主主页链接，请切换到「用户主页下载」或使用内置浏览器「采集当前页」');
  }
  if (/douyin\.com\/collection\//i.test(targetUrl)) {
    throw new Error('这是抖音合集链接，请切换到「播放列表下载」，或在作品页展开合集后用内置浏览器采集');
  }
  if (/douyin\.com\/(?:search|hashtag|jingxuan|discover)(?:\/|\?|$)/i.test(targetUrl) && !/modal_id=/i.test(targetUrl)) {
    throw new Error('这是抖音发现 / 搜索页链接，请打开具体作品后复制作品链接再解析（支持视频、图文、长文章）');
  }
  const res = await requestValidated(targetUrl, {
    method: 'GET',
    headers: {
      'User-Agent': MOBILE_UA,
      'Accept-Language': 'zh-CN,zh;q=0.9'
    },
    timeoutMs: 15000
  });
  // 短链可能重定向到长文章页（www.douyin.com/article/{id}）
  const redirectedArticleId = extractDouyinArticleId(res.finalUrl || targetUrl);
  if (redirectedArticleId) {
    res.res.resume();
    return douyinArticleParse(redirectedArticleId, rawUrl.trim());
  }
  if (res.status < 200 || res.status >= 300) {
    res.res.resume();
    throw new Error(`抖音分享页 HTTP ${res.status}`);
  }
  const html = await readStreamText(res.res, MAX_HTML_BYTES);
  const parsed = parseDouyinRouterHtml(html, rawUrl.trim());
  const videoVariants = parsed.variants.filter((v) => v.ext === 'mp4');

  // 与移动端 HEAD 体积探测并行：通过隐藏窗口补全网页版详情里的 4K/2K 档位
  const webVariantsPromise =
    parsed.videoId && videoVariants.length > 0
      ? fetchDouyinWebVariants(parsed.videoId).catch(() => null)
      : Promise.resolve(null);

  // Best-effort 并行探测所有 mp4 清晰度的真实文件体积（单档 6s 超时，失败不阻断解析）
  // 使用 Range GET（bytes=0-0）+ Content-Range 总长度：抖音部分 CDN 会拒绝 HEAD（403，错误体恰好 32 B），
  // 直接把 HEAD 的 Content-Length 当作视频大小会显示「original 32 B」的假体积。
  if (videoVariants.length > 0) {
    await Promise.allSettled(
      videoVariants.map(async (v) => {
        try {
          const probed = await probeMediaContentLength(
            v.url,
            { 'User-Agent': MOBILE_UA, ...(v.headers ?? {}) },
            6000
          );
          if (probed.sizeBytes && probed.sizeBytes > 0) {
            v.sizeBytes = probed.sizeBytes;
          }
        } catch {
          // ignore single probe failure
        }
      })
    );
  }

  // 合并网页详情返回的 4K / 2K / 1080p / 720p / 540p MP4 档位；original 与音频保持在后
  const webVariants = await webVariantsPromise;
  if (webVariants && webVariants.length > 0) {
    const webByQuality = new Map(webVariants.map((v) => [v.quality.toLowerCase(), v]));
    const mobileVideos = parsed.variants.filter((v) => v.ext === 'mp4');
    const mobileByQuality = new Map(mobileVideos.map((v) => [v.quality.toLowerCase(), v]));
    const orderedVideos: Variant[] = [];
    const used = new Set<string>();
    for (const q of ['4k', '2k', '1080p', '720p', '540p']) {
      const web = webByQuality.get(q);
      const mobile = mobileByQuality.get(q);
      if (web) {
        orderedVideos.push(web);
        used.add(q);
      } else if (mobile) {
        orderedVideos.push(mobile);
        used.add(q);
      }
    }
    for (const v of mobileVideos) {
      const q = v.quality.toLowerCase();
      if (!used.has(q)) orderedVideos.push(v);
    }
    parsed.variants = [...orderedVideos, ...parsed.variants.filter((v) => v.ext !== 'mp4')];
  }

  return parsed;
}
