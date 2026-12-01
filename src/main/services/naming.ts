/**
 * 命名规则引擎：《实施规范》§8 默认模板 {platform}/{user_name}-{content}.{ext}。
 * Windows 保留字符清洗 + 每段 120 字符截断 + 保留名保护 + 去重后缀。
 * 纯净模块：不得 import electron。
 */
import * as fs from 'fs';
import * as path from 'path';

export interface NamingVars {
  platform: string;
  user_name: string;
  content: string;
  create_time?: string;
  aweme_id?: string;
  quality?: string;
  extension: string;
}

const ILLEGAL_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
const RESERVED_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'
]);

/** 单段清洗：控制字符去除，非法字符→_，去首尾空白与点，保留名加前缀，超长截断 */
export function sanitizeSegment(seg: string, maxLen = 120): string {
  let s = seg.replace(/[\u0000-\u001f]/g, '').replace(ILLEGAL_CHARS, '_').trim();
  s = s.replace(/[\s.]+$/g, ''); // Windows 不允许段尾点/空格
  if (!s) s = '_';
  const stem = s.slice(0, maxLen);
  const stemNoExt = stem.replace(/\.[^.]*$/, '');
  if (RESERVED_NAMES.has(stemNoExt.toUpperCase())) s = `_${stem}`;
  else s = stem;
  return s.replace(/[\s.]+$/g, '') || '_';
}

function fillVars(template: string, vars: NamingVars): string {
  return template.replace(/\{(\w+)\}/g, (_m, key: string) => {
    const v = (vars as unknown as Record<string, unknown>)[key];
    if (v === undefined || v === null || String(v) === '') return '';
    return String(v);
  });
}

/** 渲染模板 → 相对路径（含目录段与文件名）；渲染为空的段整体丢弃，每段清洗 */
export function renderRelativePath(template: string, vars: NamingVars): string {
  const filled = fillVars(template, vars);
  const segments = filled
    .split(/[\\/]/)
    .filter((seg) => seg.trim().length > 0) // 变量渲染为空的段直接丢弃
    .map((seg) => sanitizeSegment(seg));
  const cleaned = segments.filter((s) => s.length > 0);
  if (cleaned.length === 0) cleaned.push('_');
  const last = cleaned[cleaned.length - 1];
  // 确保文件名带扩展名
  if (!path.extname(last)) {
    cleaned[cleaned.length - 1] = `${last}.${sanitizeSegment(vars.extension || 'bin', 10)}`;
  }
  return cleaned.join(path.sep);
}

/** 目标已存在时插入 -1/-2… 后缀（保留扩展名） */
export function dedupePath(absPath: string): string {
  if (!fs.existsSync(absPath)) return absPath;
  const dir = path.dirname(absPath);
  const ext = path.extname(absPath);
  const stem = path.basename(absPath, ext);
  for (let i = 1; i < 10000; i++) {
    const candidate = path.join(dir, `${stem}-${i}${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return absPath;
}
