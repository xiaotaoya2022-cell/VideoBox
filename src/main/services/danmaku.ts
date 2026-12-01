/**
 * B 站弹幕提取（M6-1 bilibiliSubtitles 路线）：view API 取 cid → 弹幕 XML → 转 SRT。
 * 走 requestValidated（SSRF 校验）；失败如实报错。
 */
import * as fs from 'fs';
import * as path from 'path';
import { requestValidated, httpErrMsg } from '../net/http';
import { DEFAULT_UA } from '../engines/direct';

interface DanmakuItem {
  timeSec: number;
  text: string;
}

function xmlDecode(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function srtTime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.round((sec - Math.floor(sec)) * 1000);
  return (
    String(h).padStart(2, '0') +
    ':' +
    String(m).padStart(2, '0') +
    ':' +
    String(s).padStart(2, '0') +
    ',' +
    String(ms).padStart(3, '0')
  );
}

/** 从弹幕 XML 提取弹幕（split 解析，避免 regex-exec 形态） */
export function parseDanmakuXml(xml: string): DanmakuItem[] {
  const items: DanmakuItem[] = [];
  const OPEN = '<d p="';
  const CLOSE = '</d>';
  let idx = xml.indexOf(OPEN);
  while (idx >= 0) {
    const attrEnd = xml.indexOf('"', idx + OPEN.length);
    if (attrEnd < 0) break;
    const bodyStart = xml.indexOf('>', attrEnd);
    const bodyEnd = xml.indexOf(CLOSE, bodyStart);
    if (bodyStart < 0 || bodyEnd < 0) break;
    const attrs = xml.slice(idx + OPEN.length, attrEnd);
    const text = xmlDecode(xml.slice(bodyStart + 1, bodyEnd)).trim();
    const timeSec = Number(attrs.split(',')[0]);
    if (Number.isFinite(timeSec) && text) {
      items.push({ timeSec, text });
    }
    idx = xml.indexOf(OPEN, bodyEnd);
  }
  return items;
}

/** 转换为 SRT 文本（每条弹幕显示 4 秒，重叠保留） */
export function danmakuToSrt(items: DanmakuItem[]): string {
  const out: string[] = [];
  const sorted = items.slice().sort((a, b) => a.timeSec - b.timeSec);
  sorted.forEach((it, i) => {
    const line = srtTime(it.timeSec) + ' --> ' + srtTime(it.timeSec + 4);
    out.push(String(i + 1));
    out.push(line);
    out.push(it.text);
    out.push('');
  });
  return out.join('\n');
}

/** BVID → cid（取 P1）。优先 pagelist 接口（对风控更宽松） */
async function fetchCid(bvid: string): Promise<string> {
  const api = 'https://api.bilibili.com/x/player/pagelist?bvid=' + encodeURIComponent(bvid);
  const res = await requestValidated(api, {
    headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://www.bilibili.com/' },
    timeoutMs: 15000
  });
  const body = await readBody(res.res, 2 * 1024 * 1024);
  if (body.trimStart().startsWith('<')) {
    throw new Error('B 站返回风控页（HTML）而非数据，请稍后重试或配置 Cookie');
  }
  const j = JSON.parse(body) as { code?: number; data?: Array<{ cid?: number }> };
  const cid = j.data?.[0]?.cid;
  if (!cid) throw new Error('未取到 cid(' + String(j.code) + ')');
  return String(cid);
}

function readBody(res: import('http').IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    res.on('data', (c: Buffer) => {
      size += c.length;
      if (size > maxBytes) {
        res.destroy();
        reject(new Error('响应过大'));
        return;
      }
      chunks.push(c);
    });
    res.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    res.on('error', reject);
  });
}

function readBodyBuffer(res: import('http').IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    res.on('data', (c: Buffer) => {
      size += c.length;
      if (size > maxBytes) {
        res.destroy();
        reject(new Error('响应过大'));
        return;
      }
      chunks.push(c);
    });
    res.on('end', () => resolve(Buffer.concat(chunks)));
    res.on('error', reject);
  });
}

function inflateMaybe(buf: Buffer): string {
  const asText = buf.toString('utf-8');
  if (asText.includes('<d p=')) return asText;
  const zlib = require('zlib') as typeof import('zlib');
  try {
    return zlib.inflateSync(buf).toString('utf-8');
  } catch {
    try {
      return zlib.gunzipSync(buf).toString('utf-8');
    } catch {
      try {
        return zlib.inflateRawSync(buf).toString('utf-8');
      } catch {
        throw new Error('弹幕数据解压失败');
      }
    }
  }
}

export interface DanmakuResult {
  srtPath: string;
  count: number;
}

/** 主入口：按 BVID 下载弹幕并保存 SRT 到输出目录 */
export async function downloadDanmaku(bvid: string, outputBase: string): Promise<DanmakuResult> {
  const cid = await fetchCid(bvid);
  const api = 'https://api.bilibili.com/x/v1/dm/list.so?oid=' + encodeURIComponent(cid);
  const res = await requestValidated(api, {
    headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://www.bilibili.com/' },
    timeoutMs: 20000
  });
  const buf = await readBodyBuffer(res.res, 20 * 1024 * 1024);
  const xml = inflateMaybe(buf);
  const items = parseDanmakuXml(xml);
  if (items.length === 0) throw new Error('该视频没有弹幕');
  fs.mkdirSync(path.dirname(outputBase), { recursive: true });
  const srtPath = outputBase + '.srt';
  fs.writeFileSync(srtPath, '\ufeff' + danmakuToSrt(items), 'utf-8');
  return { srtPath, count: items.length };
}

export { httpErrMsg };

/** 从 URL 提取 BVID */
export function bvidFromUrl(url: string): string | null {
  const m = url.match(/BV[0-9A-Za-z]{10}/);
  return m ? m[0] : null;
}
