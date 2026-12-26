/**
 * 封面/图片 URL 规范化：
 * - 渲染层 CSP 仅允许 https 图片（img-src https:），而 B 站等平台元数据常返回 http:// 封面；
 *   在进入解析结果与素材库前统一升级为 https，避免封面被 CSP 拦截显示空白/破图。
 * - 协议相对地址 //host/path 补全 https:。
 */
export function normalizeCoverUrl(url?: string | null): string | null {
  if (!url) return null;
  const s = url.trim();
  if (!s) return null;
  if (/^http:\/\//i.test(s)) return `https://${s.slice(7)}`;
  if (s.startsWith('//')) return `https:${s}`;
  return s;
}