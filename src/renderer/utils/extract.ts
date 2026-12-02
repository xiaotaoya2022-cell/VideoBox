/**
 * 输入容错工具（DECISIONS D24）：从整段分享文本中提取链接；
 * 渲染侧平台识别（与主进程 detectPlatform 对齐的子集，仅用于展示）。
 * 纯净模块：不得依赖 electron / antd。
 */

/** 提取文本中的 http/https 链接（按出现顺序、去重、去除尾部标点） */
export function extractUrls(text: string): string[] {
  const out: string[] = [];
  const re = /https?:\/\/[^\s"'<>()（）【】《》，。！？；：]+/gi;
  for (const m of text.matchAll(re)) {
    let u = m[0].replace(/[),.;!?！？。，、）】"']+$/g, '');
    if (u && !out.includes(u)) out.push(u);
  }
  return out;
}

/** 提取第一个链接；无链接返回空串 */
export function firstUrl(text: string): string {
  return extractUrls(text)[0] ?? '';
}

/** 平台识别（展示用）：返回平台名与中文标签 */
export function platformFromUrl(url: string): { key: string; label: string } {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return { key: 'unknown', label: '未知来源' };
  }
  const table: Array<[RegExp, string, string]> = [
    [/(^|\.)douyin\.com$|(^|\.)iesdouyin\.com$/, 'douyin', '抖音'],
    [/(^|\.)bilibili\.com$|(^|\.)b23\.tv$/, 'bilibili', '哔哩哔哩'],
    [/(^|\.)xiaohongshu\.com$|(^|\.)xhslink\.com$/, 'xhs', '小红书'],
    [/(^|\.)kuaishou\.com$|(^|\.)kwai\.com$/, 'kuaishou', '快手'],
    [/(^|\.)youtube\.com$|(^|\.)youtu\.be$/, 'youtube', 'YouTube'],
    [/(^|\.)tiktok\.com$/, 'tiktok', 'TikTok'],
    [/(^|\.)(twitter\.com|x\.com)$/, 'twitter', 'X / Twitter'],
    [/(^|\.)instagram\.com$/, 'instagram', 'Instagram'],
    [/(^|\.)facebook\.com$/, 'facebook', 'Facebook'],
    [/(^|\.)vimeo\.com$/, 'vimeo', 'Vimeo']
  ];
  for (const [re, key, label] of table) {
    if (re.test(host)) return { key, label };
  }
  return { key: 'generic', label: '直链 / 其他' };
}
