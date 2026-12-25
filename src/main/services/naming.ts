/**
 * 命名规则引擎：支持全部 8 个变量 + 兼容别名。
 * 变量：{platform} {user_name} {link_id}/{aweme_id} {date_published} {content} {current_time}/{create_time} {index} {quality} {ext}/{extension}
 * 纯净模块：不得 import electron。
 */
import * as fs from 'fs';
import * as path from 'path';

export interface NamingVars {
  platform: string;
  user_name: string;
  content: string;
  create_time?: string;
  current_time?: string;
  date_published?: string;
  aweme_id?: string;
  link_id?: string;
  index?: string | number;
  quality?: string;
  extension: string;
  ext?: string;
}

const ILLEGAL_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
const RESERVED_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'
]);

/** 单段清洗：控制字符去除，非法字符→_，去首尾空白与点，保留名加前缀，超长截断（保留扩展名） */
export function sanitizeSegment(seg: string, maxLen = 120): string {
  let s = seg.replace(/[\u0000-\u001f]/g, '').replace(ILLEGAL_CHARS, '_').trim();
  s = s.replace(/[\s.]+$/g, '');
  if (!s) s = '_';
  if (s.length > maxLen) {
    // 长标题截断时保留结尾的真实扩展名（如 .mp4 / .webp），避免下载文件名没有后缀
    const extMatch = s.match(/(\.[A-Za-z0-9]{1,8})$/);
    const suffix = extMatch ? extMatch[1] : '';
    s = s.slice(0, Math.max(1, maxLen - suffix.length)) + suffix;
  }
  const stemNoExt = s.replace(/\.[^.]*$/, '');
  if (RESERVED_NAMES.has(stemNoExt.toUpperCase())) s = `_${s}`;
  return s.replace(/[\s.]+$/g, '') || '_';
}

function resolveVars(vars: NamingVars): Record<string, string> {
  const ext = vars.ext || vars.extension || 'mp4';
  const linkId = vars.link_id || vars.aweme_id || '';
  const curTime = vars.current_time ?? '';
  const createTime = vars.create_time ?? '';
  const pubDate = vars.date_published ?? '';
  const idx = vars.index !== undefined && vars.index !== null ? String(vars.index) : '';
  return {
    platform: vars.platform ?? '',
    user_name: vars.user_name ?? '',
    content: vars.content ?? '',
    aweme_id: linkId,
    link_id: linkId,
    create_time: createTime,
    current_time: curTime,
    date_published: pubDate,
    index: idx,
    quality: vars.quality ?? '',
    extension: ext,
    ext
  };
}

function fillVars(template: string, vars: NamingVars): string {
  const map = resolveVars(vars);
  return template.replace(/\{(\w+)\}/g, (_m, key: string) => {
    const v = map[key];
    if (v === undefined || v === null || v === '') return '';
    return v;
  });
}

/** 渲染模板 → 相对路径（含目录段与文件名）；渲染为空的段整体丢弃，每段清洗 */
export function renderRelativePath(template: string, vars: NamingVars): string {
  const filled = fillVars(template, vars);
  const segments = filled
    .split(/[\\/]/)
    .filter((seg) => seg.trim().length > 0)
    .map((seg) => sanitizeSegment(seg));
  const cleaned = segments.filter((s) => s.length > 0);
  if (cleaned.length === 0) cleaned.push('_');
  const last = cleaned[cleaned.length - 1];
  // 只有形如 ".mp4" 的结尾才算已有扩展名；标题截断后残留的 ".3 加入了…" 不算
  if (!/\.[A-Za-z0-9]{1,8}$/.test(last)) {
    cleaned[cleaned.length - 1] = `${last}.${sanitizeSegment(vars.ext || vars.extension || 'bin', 10)}`;
  }
  return cleaned.join(path.sep);
}

/** 在渲染后的相对路径中插入作品归档子文件夹：<platform>/<作品名>/<原路径>；模板不含平台段时自动补上平台目录 */
export function insertSubfolder(relPath: string, platform: string, subfolder: string): string {
  const sub = sanitizeSegment(subfolder, 60);
  const plat = platform || 'other';
  const parts = relPath.split(path.sep);
  const pIdx = parts.findIndex((part) => part.toLowerCase() === plat.toLowerCase());
  if (pIdx >= 0) {
    parts.splice(pIdx + 1, 0, sub);
  } else {
    parts.unshift(plat, sub);
  }
  return parts.join(path.sep);
}

/** 目标已存在（或 isTaken 判定被占用）时插入 -1/-2… 后缀（保留扩展名） */
export function dedupePath(absPath: string, isTaken?: (candidate: string) => boolean): string {
  const taken = (p: string): boolean => fs.existsSync(p) || (isTaken ? isTaken(p) : false);
  if (!taken(absPath)) return absPath;
  const dir = path.dirname(absPath);
  const ext = path.extname(absPath);
  const stem = path.basename(absPath, ext);
  for (let i = 1; i < 10000; i++) {
    const candidate = path.join(dir, `${stem}-${i}${ext}`);
    if (!taken(candidate)) return candidate;
  }
  return absPath;
}
