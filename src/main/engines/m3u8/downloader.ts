/**
 * m3u8 下载器（M2-1）：分片并发下载（重试/暂停跳过）→ ffmpeg concat 合并封装 mp4。
 * 每个分片请求走 requestValidated（SSRF 逐跳校验）；Referer/UA 防盗链头透传。
 */
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';
import { requestValidated, httpErrCode, httpErrMsg } from '../../net/http';
import { buildEnvWithPaths, ffmpegToolDir } from '../../util/proc';
import { isMasterPlaylist, parseMasterPlaylist, parseMediaPlaylist } from './playlist';

const SEGMENT_RETRY = 3;
const MAX_SEGMENTS = 20000; // 安全上限

export interface M3u8Progress {
  percent: number;
  downloadedSegments: number;
  totalSegments: number;
  speed: number;
  eta: number;
}

export interface M3u8Options {
  headers?: Record<string, string>;
  chunkConcurrency: number;
  onProgress: (p: M3u8Progress) => void;
  /** 暂停检查：true 时停止发起新分片（粗粒度；续传跳过已完成分片文件） */
  shouldStop: () => boolean;
}

/** master → 最高码率子列表 → media playlist */
async function resolvePlaylist(
  url: string,
  headers?: Record<string, string>
): Promise<{ playlistUrl: string; text: string; segments: string[]; initSegment?: string }> {
  let current = url;
  for (let depth = 0; depth < 3; depth++) {
    const res = await requestValidated(current, { headers, timeoutMs: 15000 });
    const text = await readBody(res.res, 4 * 1024 * 1024);
    if (!isMasterPlaylist(text)) {
      const parsed = parseMediaPlaylist(text, current);
      return { playlistUrl: current, text, segments: parsed.segments, initSegment: parsed.initSegment };
    }
    const variants = parseMasterPlaylist(text, current);
    if (variants.length === 0) {
      throw new Error('master playlist 无可用变体');
    }
    current = variants[0].uri;
  }
  throw new Error('master playlist 嵌套过深');
}

function readBody(res: import('http').IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    res.on('data', (c: Buffer) => {
      size += c.length;
      if (size > maxBytes) {
        res.destroy();
        reject(new Error('m3u8 清单过大'));
        return;
      }
      chunks.push(c);
    });
    res.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    res.on('error', reject);
  });
}

async function fetchSegmentToFile(
  segUrl: string,
  dest: string,
  headers?: Record<string, string>
): Promise<void> {
  const res = await requestValidated(segUrl, { headers, timeoutMs: 30000 });
  await new Promise<void>((resolve, reject) => {
    const out = fs.createWriteStream(dest);
    res.res.on('error', reject);
    out.on('error', reject);
    res.res.on('end', () => out.end(() => resolve()));
    res.res.pipe(out);
  });
}

export class M3u8Downloader {
  private stopped = false;

  constructor(
    private readonly url: string,
    private readonly opts: M3u8Options,
    private readonly tmpDir: string
  ) {}

  requestStop(): void {
    this.stopped = true;
  }

  isStopped(): boolean {
    return this.stopped;
  }

  /** 下载全部分片到 tmpDir，返回分片文件名列表（合并用） */
  async downloadAll(): Promise<string[]> {
    const { segments, initSegment } = await resolvePlaylist(this.url, this.opts.headers);
    if (segments.length === 0) throw new Error('m3u8 无分片');
    if (segments.length > MAX_SEGMENTS) throw new Error(`分片数超上限(${segments.length})`);
    fs.mkdirSync(this.tmpDir, { recursive: true });
    const names: string[] = [];
    let idx = 0;
    if (initSegment) {
      const name = 'seg-init.ts';
      await fetchSegmentToFile(initSegment, path.join(this.tmpDir, name), this.opts.headers);
      names.push(name);
      idx++;
    }
    let nextIndex = 0; // 下一分片序号
    let completed = initSegment ? 1 : 0;
    const total = segments.length + (initSegment ? 1 : 0);
    const startAt = Date.now();
    const concurrency = Math.max(1, Math.min(16, this.opts.chunkConcurrency));
    const errors: string[] = [];

    async function worker(
      self: M3u8Downloader,
      list: string[],
      take: () => number | null,
      dir: string,
      onOne: () => void
    ): Promise<void> {
      for (;;) {
        if (self.opts.shouldStop()) return;
        const i = take();
        if (i === null) return;
        const dest = path.join(dir, `seg-${String(i + 1).padStart(5, '0')}.ts`);
        if (fs.existsSync(dest)) {
          onOne();
          continue;
        }
        let attempt = 0;
        for (;;) {
          try {
            await fetchSegmentToFile(list[i], dest, self.opts.headers);
            onOne();
            break;
          } catch (e) {
            attempt += 1;
            try {
              fs.rmSync(dest, { force: true });
            } catch {
              /* ignore */
            }
            if (attempt >= SEGMENT_RETRY || self.opts.shouldStop()) {
              errors.push(`seg#${i + 1}: ${httpErrMsg(e)}`);
              break;
            }
            await new Promise((r) => setTimeout(r, 800 * attempt));
          }
        }
      }
    }

    const takeNext = (): number | null => {
      if (nextIndex >= segments.length) return null;
      const v = nextIndex;
      nextIndex += 1;
      return v;
    };
    const onOne = (): void => {
      completed += 1;
      const now = Date.now();
      const elapsed = (now - startAt) / 1000;
      const rate = completed / Math.max(0.5, elapsed);
      const eta = rate > 0 ? Math.max(0, Math.round((total - completed) / rate)) : 0;
      this.opts.onProgress({
        percent: Math.min(99, (completed / total) * 99),
        downloadedSegments: completed,
        totalSegments: total,
        speed: Math.round((completed * 1024) / Math.max(0.5, elapsed)),
        eta
      });
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, segments.length) }, () =>
        worker(this, segments, takeNext, this.tmpDir, onOne)
      )
    );
    if (errors.length > 0) {
      throw new Error(`分片下载失败(${errors.length}个)：${errors[0]}`);
    }
    // 按 init + 顺序分片输出文件名
    const ordered: string[] = [];
    if (initSegment) ordered.push('seg-init.ts');
    for (let i = 0; i < segments.length; i++) {
      ordered.push(`seg-${String(i + 1).padStart(5, '0')}.ts`);
    }
    return ordered;
  }

  /** ffmpeg concat 合并封装 mp4（外部进程调用） */
  async merge(outputBase: string): Promise<string> {
    const listFile = path.join(this.tmpDir, 'concat.txt');
    const entries: string[] = [];
    for (const name of fs.readdirSync(this.tmpDir)) {
      if (/^seg-.*\.ts$/.test(name)) entries.push(`file '${name}'`);
    }
    if (entries.length === 0) throw new Error('无分片可合并');
    entries.sort();
    fs.writeFileSync(listFile, entries.join('\n'), 'utf-8');
    const outPath = outputBase.endsWith('.mp4') ? outputBase : outputBase + '.mp4';
    const ffDir = ffmpegToolDir();
    const args: string[] = [];
    args.push('-y');
    args.push('-f');
    args.push('concat');
    args.push('-safe');
    args.push('0');
    args.push('-i');
    args.push(listFile);
    args.push('-c');
    args.push('copy');
    args.push(outPath);
    const env = buildEnvWithPaths({ pathPrepend: ffDir ? [ffDir] : [] });
    const child = spawn('ffmpeg', args, { windowsHide: true, shell: false, env });
    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (d: string) => {
      stderr = (stderr + d).slice(-2000);
    });
    await new Promise<void>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0 && fs.existsSync(outPath)) resolve();
        else reject(new Error(`ffmpeg 合并失败(code=${code}): ${stderr.slice(-300)}`));
      });
    });
    return outPath;
  }
}

export { httpErrCode, httpErrMsg };
