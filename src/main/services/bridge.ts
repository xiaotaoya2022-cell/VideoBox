/**
 * 本地桥（M4-3）：127.0.0.1:8722 + 随机 token + Origin 校验。
 * 供 Chrome MV3 扩展推送 Cookie 与嗅探到的媒体响应。
 */
import * as http from 'http';
import * as crypto from 'crypto';
import { BrowserWindow } from 'electron';
import { getSettings, updateSettings } from './settings';
import { parseNetscape, aggregateByDomain } from './cookies';
import { IPC } from '../../shared/types';

export interface SniffedMedia {
  url: string;
  contentType?: string;
  contentLength?: number;
  referer?: string;
  host: string;
  ts: number;
}

const sniffed: SniffedMedia[] = [];
const MAX_SNIFFED = 200;

export function recentSniffed(): SniffedMedia[] {
  return sniffed.slice(-50);
}

/** 供内置嗅探浏览器直接写入嗅探队列并广播到渲染进程 */
export function recordSniffedExternal(entry: {
  url: string;
  contentType?: string;
  contentLength?: number;
  referer?: string;
}): void {
  if (!safeUrlForDisplay(entry.url)) return;
  let host = '';
  try {
    host = new URL(entry.url).hostname;
  } catch {
    return;
  }
  const existing = sniffed.findIndex((s) => s.url === entry.url);
  if (existing >= 0) sniffed.splice(existing, 1);
  sniffed.push({
    url: entry.url.slice(0, 2048),
    contentType: entry.contentType ? entry.contentType.slice(0, 120) : undefined,
    contentLength: entry.contentLength,
    referer: entry.referer ? entry.referer.slice(0, 2048) : undefined,
    host: host.slice(0, 200),
    ts: Date.now()
  });
  if (sniffed.length > MAX_SNIFFED) sniffed.splice(0, sniffed.length - MAX_SNIFFED);
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(IPC.sniffedUpdate, recentSniffed());
  }
}

let server: http.Server | null = null;
let token = '';

export function bridgeToken(): string {
  return token;
}

function tokenOk(req: http.IncomingMessage): boolean {
  const h = req.headers['x-videobox-token'];
  return typeof h === 'string' && h.length > 0 && h === token;
}

function originOk(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // 无 Origin 的调用必须持 token
  return origin.startsWith('chrome-extension://');
}

function sendJson(res: http.ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readBody(req: http.IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > maxBytes) {
        req.destroy();
        reject(new Error('body too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf-8'));
    });
    req.on('error', reject);
  });
}

/** 校验单个 URL 只允许 http/https 且 host 非空（嗅探 URL 展示前过滤） */
function safeUrlForDisplay(u: string): boolean {
  try {
    const url = new URL(u);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function startBridge(): Promise<number> {
  return new Promise((resolve, reject) => {
    token = crypto.randomBytes(16).toString('hex');
    server = http.createServer((req, res) => {
      if (!originOk(req) || !tokenOk(req)) {
        sendJson(res, 401, { error: 'unauthorized' });
        return;
      }
      const url = req.url ?? '';
      if (req.method === 'GET' && url === '/pair') {
        sendJson(res, 200, { ok: true, service: 'videobox-bridge' });
        return;
      }
      if (req.method === 'POST' && url === '/cookies') {
        void readBody(req, 512 * 1024)
          .then(async (body) => {
            const j = JSON.parse(body) as { cookie?: string };
            const text = String(j.cookie ?? '').slice(0, 512 * 1024);
            if (!text) {
              sendJson(res, 400, { error: 'cookie required' });
              return;
            }
            const agg = aggregateByDomain(parseNetscape(text));
            const cur = getSettings();
            updateSettings({ cookies: { ...cur.cookies, ...agg } });
            sendJson(res, 200, { ok: true, importedDomains: Object.keys(agg).length });
          })
          .catch(() => sendJson(res, 400, { error: 'bad request' }));
        return;
      }
      if (req.method === 'POST' && url === '/sniffed') {
        void readBody(req, 64 * 1024)
          .then((body) => {
            const j = JSON.parse(body) as Partial<SniffedMedia>;
            if (!safeUrlForDisplay(String(j.url ?? ''))) {
              sendJson(res, 400, { error: 'bad url' });
              return;
            }
            sniffed.push({
              url: String(j.url).slice(0, 2048),
              contentType: j.contentType ? String(j.contentType).slice(0, 120) : undefined,
              contentLength: Number(j.contentLength ?? 0) || undefined,
              referer: j.referer ? String(j.referer).slice(0, 2048) : undefined,
              host: String(j.host ?? '').slice(0, 200),
              ts: Date.now()
            });
            if (sniffed.length > MAX_SNIFFED) sniffed.splice(0, sniffed.length - MAX_SNIFFED);
            for (const w of BrowserWindow.getAllWindows()) {
              if (!w.isDestroyed()) w.webContents.send(IPC.sniffedUpdate, recentSniffed());
            }
            sendJson(res, 200, { ok: true });
          })
          .catch(() => sendJson(res, 400, { error: 'bad request' }));
        return;
      }
      sendJson(res, 404, { error: 'not found' });
    });
    server.on('error', (e) => reject(e));
    server.listen(8722, '127.0.0.1', () => resolve(8722));
  });
}

export function stopBridge(): void {
  if (server) {
    server.close();
    server = null;
  }
}
