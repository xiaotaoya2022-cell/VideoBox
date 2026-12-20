/**
 * 媒体处理服务：ffmpeg/ffprobe 外部进程封装（仅外部进程调用）。
 * 支持 25 项单步处理 + 多步 Pipeline 串联 + 音频波形峰值提取 + 视频帧截取。
 */
import { spawn, type ChildProcess } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { BrowserWindow } from 'electron';
import { buildEnvWithPaths, ffmpegToolDir } from '../util/proc';
import { getSettings } from './settings';
import { IPC, type MediaOpName } from '../../shared/types';

export type MediaOp = MediaOpName;

export interface MediaJob {
  id: string;
  op: MediaOp;
  label: string;
  inputs: string[];
  output: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'canceled';
  progress: number;
  error?: string;
  createdAt: number;
  params?: MediaParams;
}

const jobs = new Map<string, MediaJob>();
const running = new Map<string, ChildProcess>();
const pendingQueue: string[] = [];
let activeCount = 0;
const MAX_ACTIVE = 2;

function broadcastJob(job: MediaJob): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(IPC.mediaUpdate, job);
  }
}

function mediaOutDir(): string {
  return path.join(getSettings().downloadDir, 'media');
}

function sanitizeMedia(s: string): string {
  return s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 80) || 'media';
}

function outPathFor(input: string, op: MediaOp, ext: string): string {
  const dir = mediaOutDir();
  fs.mkdirSync(dir, { recursive: true });
  const stem = path.basename(input).replace(/\.[^.]+$/, '');
  const name = sanitizeMedia(stem) + '-' + op + '-' + crypto.randomBytes(3).toString('hex') + ext;
  return path.join(dir, name);
}

function mediaEnv(): NodeJS.ProcessEnv {
  const dir = ffmpegToolDir();
  return buildEnvWithPaths({ pathPrepend: dir ? [dir] : [] });
}

interface ProcResult {
  code: number;
  stdout: string;
  stderr: string;
}

function spawnFfmpeg(args: string[], onTime?: (timeSec: number) => void): ChildProcess {
  const child = spawn('ffmpeg', args, { windowsHide: true, shell: false, env: mediaEnv() });
  child.stderr?.setEncoding('utf8');
  let tail = '';
  child.stderr?.on('data', (d: string) => {
    tail = (tail + d).slice(-8000);
    if (onTime) {
      const m = tail.match(/time=(\d+):(\d+):(\d+\.\d+)/g);
      const last = m ? m[m.length - 1] : null;
      if (last) {
        const p = last.match(/(\d+):(\d+):(\d+\.\d+)/);
        if (p) onTime(Number(p[1]) * 3600 + Number(p[2]) * 60 + Number(p[3]));
      }
    }
  });
  return child;
}

function runFfprobe(args: string[]): Promise<ProcResult> {
  return new Promise((resolve) => {
    const child = spawn('ffprobe', args, { windowsHide: true, shell: false, env: mediaEnv() });
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      stdout += d;
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (d: string) => {
      stderr += d;
    });
    child.on('error', (e) => resolve({ code: -1, stdout, stderr: e.message }));
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

async function probeDuration(file: string): Promise<number> {
  const r = await runFfprobe([
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'csv=p=0',
    file
  ]);
  const v = Number(r.stdout.trim());
  return Number.isFinite(v) && v > 0 ? v : 0;
}

export interface MediaInfo {
  durationSec: number;
  width: number;
  height: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

export async function probeMedia(file: string): Promise<MediaInfo> {
  const r = await runFfprobe([
    '-v',
    'error',
    '-show_entries',
    'format=duration:stream=codec_type,width,height',
    '-of',
    'json',
    file
  ]);
  let durationSec = 0;
  let width = 0;
  let height = 0;
  let hasVideo = false;
  let hasAudio = false;
  try {
    const j = JSON.parse(r.stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
    };
    durationSec = Number(j.format?.duration ?? 0) || 0;
    for (const s of j.streams ?? []) {
      if (s.codec_type === 'video') {
        hasVideo = true;
        width = s.width ?? 0;
        height = s.height ?? 0;
      }
      if (s.codec_type === 'audio') hasAudio = true;
    }
  } catch {
    // ignore
  }
  return { durationSec, width, height, hasVideo, hasAudio };
}

/** 提取音轨归一化波形振幅数组（供字幕编辑器真实波形轴渲染） */
export async function extractWaveformPeaks(file: string, bars = 240): Promise<{ peaks: number[]; durationSec: number }> {
  const durationSec = await probeDuration(file);
  const count = Math.max(40, Math.min(600, Math.floor(bars)));
  return new Promise((resolve) => {
    const child = spawn(
      'ffmpeg',
      ['-v', 'error', '-i', file, '-ac', '1', '-ar', '4000', '-f', 's16le', '-'],
      { windowsHide: true, shell: false, env: mediaEnv() }
    );
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const MAX_BYTES = 16 * 1024 * 1024;
    child.stdout?.on('data', (chunk: Buffer) => {
      if (totalBytes < MAX_BYTES) {
        chunks.push(chunk);
        totalBytes += chunk.length;
      }
    });
    child.on('error', () => resolve({ peaks: Array(count).fill(0.15), durationSec }));
    child.on('close', () => {
      const buf = Buffer.concat(chunks);
      const samples = Math.floor(buf.length / 2);
      if (samples < count) {
        resolve({ peaks: Array(count).fill(0.18), durationSec });
        return;
      }
      const step = Math.floor(samples / count);
      const peaks: number[] = [];
      let maxVal = 1;
      for (let i = 0; i < count; i++) {
        let peak = 0;
        const base = i * step;
        const stride = Math.max(1, Math.floor(step / 64));
        for (let j = 0; j < step; j += stride) {
          const offset = (base + j) * 2;
          if (offset + 1 < buf.length) {
            const amp = Math.abs(buf.readInt16LE(offset));
            if (amp > peak) peak = amp;
          }
        }
        peaks.push(peak);
        if (peak > maxVal) maxVal = peak;
      }
      resolve({
        peaks: peaks.map((v) => Math.max(0.06, Math.round((v / maxVal) * 100) / 100)),
        durationSec
      });
    });
  });
}

/** 截取视频指定时刻的高清 JPEG 帧（供 AI 笔记插图 & 去水印拉框预览） */
export async function extractVideoFrame(
  file: string,
  atSec = 1
): Promise<{ ok: boolean; path?: string; error?: string }> {
  if (!fs.existsSync(file)) return { ok: false, error: '视频文件不存在' };
  const dir = path.join(getSettings().downloadDir, 'frames');
  fs.mkdirSync(dir, { recursive: true });
  const stem = sanitizeMedia(path.basename(file).replace(/\.[^.]+$/, ''));
  const out = path.join(dir, `${stem}-${Math.round(atSec * 10)}-${crypto.randomBytes(2).toString('hex')}.jpg`);
  const child = spawnFfmpeg([
    '-y',
    '-ss',
    String(Math.max(0, atSec)),
    '-i',
    file,
    '-frames:v',
    '1',
    '-q:v',
    '2',
    out
  ]);
  const code = await new Promise<number>((resolve) => {
    child.on('error', () => resolve(-1));
    child.on('close', (c) => resolve(c ?? -1));
  });
  if (code === 0 && fs.existsSync(out)) return { ok: true, path: out };
  return { ok: false, error: `截帧失败 (code=${code})` };
}

export interface MediaParams {
  format?: string;
  crf?: number;
  vcodec?: string; // libx264 | libx265 | libvpx-vp9
  resolution?: string; // source | 1080p | 720p | vertical_1080 | vertical_720
  audioFormat?: string; // mp3 | m4a | wav | flac
  startSec?: number;
  endSec?: number;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  watermarkPath?: string;
  wmX?: number;
  wmY?: number;
  speedFactor?: number;
  flipDir?: 'h' | 'v';
  audio2?: string;
  images?: string[];
  secPerImage?: number;
  pitch?: number;
  bassDb?: number;
  trebleDb?: number;
  addNoise?: boolean;
  subtitlePath?: string;
  atSec?: number;
}

function escapeSubFilterPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

/** 构造完整 ffmpeg argv（纯函数，便于单测） */
export function buildFfmpegArgs(op: MediaOp, input: string, output: string, p: MediaParams): string[] {
  const args: string[] = ['-y'];

  if (op === 'mux' || op === 'audioMix') {
    args.push('-i', input, '-i', p.audio2 ?? '');
  } else if (op === 'watermark') {
    args.push('-i', input, '-i', p.watermarkPath ?? '');
  } else if (op === 'softSub') {
    args.push('-i', input, '-i', p.subtitlePath ?? '');
  } else if (op === 'audioImageMux') {
    // input 为图片文件（或 concat 清单）；p.audio2 为音频轨
    const dur = Math.max(0.5, Number(p.secPerImage ?? 3));
    if (input.endsWith('.txt')) {
      args.push('-f', 'concat', '-safe', '0', '-i', input, '-i', p.audio2 ?? '');
    } else {
      args.push('-loop', '1', '-t', String(dur * 60), '-i', input, '-i', p.audio2 ?? '');
    }
  } else {
    args.push('-i', input);
  }

  const vf: string[] = [];
  const af: string[] = [];
  let maps: string[] = [];
  let codecs: string[] = [];

  switch (op) {
    case 'convert':
      codecs = ['-c:v', p.vcodec || 'libx264', '-preset', 'medium', '-c:a', 'aac'];
      break;
    case 'compress': {
      const crf = Math.max(14, Math.min(36, Math.floor(Number(p.crf ?? 24))));
      const vc = p.vcodec || 'libx264';
      if (p.resolution === '1080p') vf.push('scale=-2:1080');
      else if (p.resolution === '720p') vf.push('scale=-2:720');
      else if (p.resolution === 'vertical_1080') vf.push('scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2');
      codecs = ['-c:v', vc, '-crf', String(crf), '-preset', 'medium', '-c:a', 'aac', '-b:a', '128k'];
      break;
    }
    case 'reencode':
      codecs = ['-c:v', p.vcodec || 'libx265', '-crf', String(p.crf ?? 23), '-c:a', 'aac'];
      break;
    case 'separateAv':
      // 保留无声视频轨（executeJob 同时拆出独立音频轨）
      codecs = ['-an', '-c:v', 'copy'];
      break;
    case 'audioImageMux': {
      const res = p.resolution || '720p';
      let targetW = 1280;
      let targetH = 720;
      if (res === '1080p') {
        targetW = 1920;
        targetH = 1080;
      } else if (res === 'vertical_1080') {
        targetW = 1080;
        targetH = 1920;
      } else if (res === 'vertical_720') {
        targetW = 720;
        targetH = 1280;
      }
      vf.push(
        `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`
      );
      codecs = ['-c:v', 'libx264', '-tune', 'stillimage', '-c:a', 'aac', '-b:a', '192k', '-shortest'];
      break;
    }
    case 'delogo': {
      const x = Math.max(1, Math.floor(Number(p.x ?? 20)));
      const y = Math.max(1, Math.floor(Number(p.y ?? 20)));
      const w = Math.max(8, Math.floor(Number(p.w ?? 180)));
      const h = Math.max(8, Math.floor(Number(p.h ?? 60)));
      vf.push(`delogo=x=${x}:y=${y}:w=${w}:h=${h}:show=0`);
      codecs = ['-c:v', 'libx264', '-crf', '18', '-c:a', 'copy'];
      break;
    }
    case 'hardSub':
    case 'addSubtitle': {
      const subPath = escapeSubFilterPath(p.subtitlePath ?? '');
      vf.push(subPath.toLowerCase().endsWith('.ass') ? `ass='${subPath}'` : `subtitles='${subPath}'`);
      codecs = ['-c:v', 'libx264', '-crf', '19', '-c:a', 'copy'];
      break;
    }
    case 'softSub':
      maps = ['-map', '0', '-map', '1'];
      codecs = ['-c', 'copy', '-c:s', 'mov_text'];
      break;
    case 'trim': {
      if (p.startSec !== undefined && p.startSec > 0) args.unshift('-ss', String(p.startSec));
      if (p.endSec !== undefined && p.endSec > 0) args.push('-to', String(p.endSec));
      codecs = ['-c', 'copy'];
      break;
    }
    case 'concat':
      args.length = 0;
      args.push('-y', '-f', 'concat', '-safe', '0', '-i', input, '-c', 'copy');
      break;
    case 'crop':
      vf.push(
        `crop=${Math.max(2, Math.floor(p.width ?? 640))}:${Math.max(2, Math.floor(p.height ?? 360))}:${Math.max(0, Math.floor(p.x ?? 0))}:${Math.max(0, Math.floor(p.y ?? 0))}`
      );
      break;
    case 'watermark':
      vf.push(`overlay=${p.wmX ?? 10}:${p.wmY ?? 10}`);
      break;
    case 'speed': {
      const f = Math.max(0.25, Math.min(4, p.speedFactor ?? 1));
      vf.push(`setpts=PTS/${f}`);
      if (f >= 0.5 && f <= 2) {
        af.push(`atempo=${f}`);
      } else if (f > 2) {
        af.push(`atempo=2.0,atempo=${f / 2}`);
      } else {
        af.push(`atempo=0.5,atempo=${f / 0.5}`);
      }
      break;
    }
    case 'toGif':
      vf.push('fps=10,scale=480:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse');
      break;
    case 'flip':
      vf.push(p.flipDir === 'v' ? 'vflip' : 'hflip');
      break;
    case 'mux':
      maps = ['-map', '0:v:0', '-map', '1:a:0'];
      codecs = ['-c', 'copy', '-shortest'];
      break;
    case 'extractAudio': {
      const fmt = (p.audioFormat || p.format || 'mp3').toLowerCase();
      if (fmt === 'mp3') codecs = ['-vn', '-c:a', 'libmp3lame', '-b:a', '192k'];
      else if (fmt === 'wav') codecs = ['-vn', '-c:a', 'pcm_s16le'];
      else if (fmt === 'flac') codecs = ['-vn', '-c:a', 'flac'];
      else codecs = ['-vn', '-c:a', 'aac', '-b:a', '192k'];
      break;
    }
    case 'audioMix':
      af.push('amix=inputs=2:duration=longest');
      break;
    case 'audioPitch': {
      const k = Math.max(0.5, Math.min(2, p.pitch ?? 1));
      af.push(`asetrate=44100*${k}`, 'aresample=44100', `atempo=${1 / k}`);
      break;
    }
    case 'audioEqualizer': {
      if (p.bassDb) af.push(`bass=g=${p.bassDb}`);
      if (p.trebleDb) af.push(`treble=g=${p.trebleDb}`);
      if (af.length === 0) af.push('anull');
      break;
    }
    case 'audioReverse':
      af.push('areverse');
      break;
    case 'denoise':
      af.push('afftdn');
      break;
    case 'vocalRemoval':
      af.push('pan=stereo|c0=c0-c1|c1=c1-c0');
      break;
    case 'image':
      if (p.atSec !== undefined && p.atSec > 0) args.unshift('-ss', String(p.atSec));
      codecs = ['-frames:v', '1'];
      break;
  }

  if (vf.length > 0) args.push('-vf', vf.join(','));
  if (af.length > 0) args.push('-af', af.join(','));
  if (maps.length > 0) args.push(...maps);
  if (codecs.length > 0) args.push(...codecs);
  args.push(output);
  return args;
}

function finishJob(id: string, status: MediaJob['status'], error?: string): void {
  const job = jobs.get(id);
  if (!job) return;
  job.status = status;
  job.progress = status === 'done' ? 100 : job.progress;
  job.error = error;
  broadcastJob(job);
}

function extFor(op: MediaOp, p: MediaParams): string {
  switch (op) {
    case 'toGif':
      return '.gif';
    case 'image':
      return '.jpg';
    case 'extractAudio':
      return '.' + (p.audioFormat || p.format || 'mp3');
    case 'audioMix':
    case 'audioPitch':
    case 'audioEqualizer':
    case 'audioReverse':
    case 'denoise':
    case 'vocalRemoval':
      return '.m4a';
    case 'mux':
    case 'audioImageMux':
    case 'delogo':
    case 'hardSub':
    case 'softSub':
    case 'separateAv':
    case 'compress':
    case 'reencode':
      return '.' + (p.format || 'mp4');
    default:
      return '.' + (p.format ?? 'mp4');
  }
}

function validateInputsExist(inputs: string[]): string | null {
  for (const f of inputs) {
    if (!fs.existsSync(f)) return `输入不存在: ${f}`;
  }
  return null;
}

export function submitMediaJob(op: MediaOp, input: string, p: MediaParams): MediaJob | { error: string } {
  let effectiveInput = input;
  const inputs: string[] = [input];
  if ((op === 'mux' || op === 'audioMix' || op === 'audioImageMux') && p.audio2) inputs.push(p.audio2);
  if (op === 'watermark' && p.watermarkPath) inputs.push(p.watermarkPath);
  if ((op === 'hardSub' || op === 'softSub' || op === 'addSubtitle') && p.subtitlePath) inputs.push(p.subtitlePath);

  if (op === 'audioImageMux' && Array.isArray(p.images) && p.images.length > 1) {
    for (const img of p.images) {
      if (!fs.existsSync(img)) return { error: `图片不存在: ${img}` };
    }
    const dir = path.join(getSettings().tempDir, 'img-mux');
    fs.mkdirSync(dir, { recursive: true });
    const dur = Math.max(0.5, Number(p.secPerImage ?? 3));
    const listFile = path.join(dir, `images-${Date.now()}.txt`);
    const lines: string[] = [];
    for (const img of p.images) {
      lines.push(`file '${img.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
      lines.push(`duration ${dur}`);
    }
    const lastImg = p.images[p.images.length - 1];
    lines.push(`file '${lastImg.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
    fs.writeFileSync(listFile, lines.join('\n'), 'utf-8');
    effectiveInput = listFile;
    inputs[0] = listFile;
  }

  const bad = validateInputsExist(inputs);
  if (bad) return { error: bad };

  const output = outPathFor(effectiveInput, op, extFor(op, p));
  const job: MediaJob = {
    id: crypto.randomUUID(),
    op,
    label: opLabel(op),
    inputs,
    output,
    status: 'pending',
    progress: 0,
    createdAt: Date.now(),
    params: p
  };
  jobs.set(job.id, job);
  broadcastJob(job);
  pendingQueue.push(job.id);
  pumpMediaQueue();
  return job;
}

/** 多步骤串联 Pipeline（超越 DataTool 单步批处理） */
export async function runMediaPipeline(
  input: string,
  steps: Array<{ op: MediaOp; params?: MediaParams }>
): Promise<{ ok: boolean; outputs: string[]; finalOutput?: string; error?: string }> {
  if (!fs.existsSync(input)) return { ok: false, outputs: [], error: `输入文件不存在：${input}` };
  if (steps.length === 0) return { ok: false, outputs: [], error: '请至少添加 1 个处理步骤' };

  let current = input;
  const outputs: string[] = [];
  for (const step of steps) {
    const submitted = submitMediaJob(step.op, current, step.params ?? {});
    if ('error' in submitted) {
      return { ok: false, outputs, error: submitted.error };
    }
    // 轮询等待单步结束
    const t0 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 350));
      const row = jobs.get(submitted.id);
      if (!row) return { ok: false, outputs, error: '作业丢失' };
      if (row.status === 'done') {
        outputs.push(row.output);
        current = row.output;
        break;
      }
      if (row.status === 'failed' || row.status === 'canceled') {
        return { ok: false, outputs, error: row.error || `步骤 ${step.op} 失败` };
      }
      if (Date.now() - t0 > 600_000) {
        return { ok: false, outputs, error: `步骤 ${step.op} 执行超时` };
      }
    }
  }
  return { ok: true, outputs, finalOutput: current };
}

export function opLabel(op: MediaOp): string {
  const m: Record<MediaOp, string> = {
    convert: '格式转换',
    compress: '视频压缩',
    reencode: '编码转换',
    separateAv: '音视频分离',
    audioImageMux: '音频图片合并',
    delogo: '本地去水印/去文字',
    hardSub: '硬字幕压制',
    softSub: '软字幕封装',
    trim: '剪切片段',
    concat: '视频拼接',
    crop: '画面裁剪',
    watermark: '添加水印',
    speed: '倍速调整',
    toGif: '转 GIF 动图',
    flip: '画面翻转',
    mux: '音视频合并',
    extractAudio: '提取音频',
    audioMix: '双轨混音',
    audioPitch: '音频变调',
    audioEqualizer: '均衡器 EQ',
    audioReverse: '音频倒放',
    denoise: '音频降噪',
    vocalRemoval: '人声分离',
    addSubtitle: '烧录字幕',
    image: '截取封面帧'
  };
  return m[op] ?? op;
}

export function listMediaJobs(): MediaJob[] {
  return Array.from(jobs.values()).sort((a, b) => b.createdAt - a.createdAt);
}

export function cancelMediaJob(id: string): boolean {
  const child = running.get(id);
  if (child) {
    child.kill();
    running.delete(id);
    finishJob(id, 'canceled');
    return true;
  }
  const job = jobs.get(id);
  if (job && job.status === 'pending') {
    const idx = pendingQueue.indexOf(id);
    if (idx >= 0) pendingQueue.splice(idx, 1);
    finishJob(id, 'canceled');
    return true;
  }
  return false;
}

function pumpMediaQueue(): void {
  while (activeCount < MAX_ACTIVE && pendingQueue.length > 0) {
    const id = pendingQueue.shift()!;
    const job = jobs.get(id);
    if (!job || job.status !== 'pending') continue;
    void executeJob(job);
  }
}

async function executeJob(job: MediaJob): Promise<void> {
  activeCount += 1;
  job.status = 'running';
  broadcastJob(job);
  try {
    const input = job.inputs[0];
    const params = job.params ?? {};
    const duration = job.op === 'concat' ? 0 : await probeDuration(job.op === 'audioImageMux' && params.audio2 ? params.audio2 : input);
    const args = buildFfmpegArgs(job.op, input, job.output, params);
    const total = duration > 0 ? duration : 0;
    const child = spawnFfmpeg(args, (t) => {
      if (total > 0) {
        const jobNow = jobs.get(job.id);
        if (jobNow && jobNow.status === 'running') {
          jobNow.progress = Math.min(99, (t / total) * 100);
          broadcastJob(jobNow);
        }
      }
    });
    running.set(job.id, child);
    const code = await new Promise<number>((resolve) => {
      child.on('error', () => resolve(-1));
      child.on('close', (c) => resolve(c ?? -1));
    });
    running.delete(job.id);

    // 音视频分离：同时再导出独立音频文件
    if (job.op === 'separateAv' && code === 0 && fs.existsSync(job.output)) {
      const audioOut = job.output.replace(/\.[^.]+$/, '-audio.m4a');
      const aChild = spawnFfmpeg(['-y', '-i', input, '-vn', '-c:a', 'aac', '-b:a', '192k', audioOut]);
      await new Promise<void>((resolve) => aChild.on('close', () => resolve()));
    }

    if (fs.existsSync(job.output)) {
      finishJob(job.id, 'done');
    } else {
      finishJob(job.id, 'failed', `ffmpeg 退出码 ${code}`);
    }
  } catch (e) {
    finishJob(job.id, 'failed', e instanceof Error ? e.message : String(e));
  } finally {
    activeCount -= 1;
    pumpMediaQueue();
  }
}

export function generateTestSample(dest: string): ChildProcess {
  const args: string[] = [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc=duration=4:size=320x240:rate=15',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=4',
    '-c:v',
    'libx264',
    '-c:a',
    'aac',
    '-shortest',
    dest
  ];
  return spawnFfmpeg(args);
}
