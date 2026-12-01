/**
 * 媒体处理服务（M5）：ffmpeg/ffprobe 外部进程封装（License：仅外部进程调用）。
 * 统一作业队列 + 进度事件（stderr time= 解析）；输出默认落 downloads/media/。
 */
import { spawn, type ChildProcess } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { BrowserWindow } from 'electron';
import { buildEnvWithPaths, ffmpegToolDir } from '../util/proc';
import { getSettings } from './settings';
import { IPC } from '../../shared/types';

export type MediaOp =
  | 'convert'
  | 'trim'
  | 'concat'
  | 'crop'
  | 'watermark'
  | 'speed'
  | 'toGif'
  | 'flip'
  | 'mux'
  | 'extractAudio'
  | 'audioMix'
  | 'audioPitch'
  | 'audioEqualizer'
  | 'audioReverse'
  | 'denoise'
  | 'vocalRemoval'
  | 'addSubtitle'
  | 'image';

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

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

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

/** 运行 ffmpeg，返回 close 句柄（进度经 onTime 回调） */
function spawnFfmpeg(
  args: string[],
  onTime?: (timeSec: number) => void
): ChildProcess {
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

/** 取媒体时长（秒），失败返回 0 */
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

/** ffprobe 元信息（工作台展示用） */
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
    // 解析失败返回零值
  }
  return { durationSec, width, height, hasVideo, hasAudio };
}

/** 取视频分辨率宽（缩放用），失败返回 -1 */
async function probeWidth(file: string): Promise<number> {
  const r = await runFfprobe([
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width',
    '-of',
    'csv=p=0',
    file
  ]);
  const v = Number(r.stdout.trim().split('\n')[0]);
  return Number.isFinite(v) && v > 0 ? v : -1;
}

// ---------------------------------------------------------------------------
// 参数构造（纯函数，便于单测）
// ---------------------------------------------------------------------------

export interface MediaParams {
  format?: string; // convert 目标格式
  startSec?: number; // trim
  endSec?: number;
  width?: number; // crop
  height?: number;
  x?: number;
  y?: number;
  watermarkPath?: string;
  wmX?: number;
  wmY?: number;
  speedFactor?: number;
  flipDir?: 'h' | 'v';
  audio2?: string; // audioMix / mux
  pitch?: number; // audioPitch (0.5-2)
  bassDb?: number; // audioEqualizer
  trebleDb?: number;
  addNoise?: boolean; // denoise
  subtitlePath?: string;
  atSec?: number; // image
}

/** 由操作与参数构造完整 ffmpeg argv（纯函数，便于单测） */
export function buildFfmpegArgs(op: MediaOp, input: string, output: string, p: MediaParams): string[] {
  const args: string[] = ['-y'];

  // 多输入类
  if (op === 'mux' || op === 'audioMix') {
    args.push('-i', input, '-i', p.audio2 ?? '');
  } else if (op === 'watermark') {
    args.push('-i', input, '-i', p.watermarkPath ?? '');
  } else if (op === 'addSubtitle') {
    args.push('-i', input, '-i', p.subtitlePath ?? '');
  } else {
    args.push('-i', input);
  }

  const vf: string[] = [];
  const af: string[] = [];
  let maps: string[] = [];
  let codecs: string[] = [];

  switch (op) {
    case 'convert':
      // 依据目标扩展名重编码（mp4 默认 libx264/aac）
      codecs = ['-c:v', 'libx264', '-preset', 'medium', '-c:a', 'aac'];
      break;
    case 'trim': {
      if (p.startSec !== undefined && p.startSec > 0) args.unshift('-ss', String(p.startSec));
      if (p.endSec !== undefined && p.endSec > 0) args.push('-to', String(p.endSec));
      codecs = ['-c', 'copy'];
      break;
    }
    case 'concat':
      // input 为 concat 清单文件（调用方生成）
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
      codecs = ['-c', 'copy'];
      break;
    case 'extractAudio':
      codecs = ['-vn', '-c:a', 'aac'];
      break;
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
    case 'addSubtitle':
      vf.push(`subtitles=${p.subtitlePath ?? ''}`);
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

// ---------------------------------------------------------------------------
// 作业队列
// ---------------------------------------------------------------------------

function finishJob(id: string, status: MediaJob['status'], error?: string): void {
  const job = jobs.get(id);
  if (!job) return;
  job.status = status;
  job.progress = status === 'done' ? 100 : job.progress;
  job.error = error;
  broadcastJob(job);
}

/** 拼接/追加公共输出扩展名 */
function extFor(op: MediaOp, p: MediaParams): string {
  switch (op) {
    case 'toGif':
      return '.gif';
    case 'image':
      return '.jpg';
    case 'extractAudio':
    case 'audioMix':
    case 'audioPitch':
    case 'audioEqualizer':
    case 'audioReverse':
    case 'denoise':
    case 'vocalRemoval':
      return '.m4a';
    case 'mux':
      return '.mp4';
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
  const inputs: string[] = [input];
  if ((op === 'mux' || op === 'audioMix') && p.audio2) inputs.push(p.audio2);
  if (op === 'watermark' && p.watermarkPath) inputs.push(p.watermarkPath);
  const bad = validateInputsExist(inputs);
  if (bad) return { error: bad };
  if (op === 'concat') {
    // input 为清单路径（由调用方先写好），此处不校验目标文件存在
  }
  const output = outPathFor(input, op, extFor(op, p));
  const job: MediaJob = {
    id: crypto.randomUUID(),
    op,
    label: opLabel(op),
    inputs,
    output,
    status: 'pending',
    progress: 0,
    createdAt: Date.now()
  };
  jobs.set(job.id, job);
  broadcastJob(job);
  pendingQueue.push(job.id);
  pumpMediaQueue();
  return job;
}

export function opLabel(op: MediaOp): string {
  const m: Record<MediaOp, string> = {
    convert: '格式转换',
    trim: '剪切',
    concat: '合并',
    crop: '画面裁剪',
    watermark: '加水印',
    speed: '变速',
    toGif: '转 GIF',
    flip: '翻转',
    mux: '音视频封装',
    extractAudio: '提取音频',
    audioMix: '混音',
    audioPitch: '变调',
    audioEqualizer: '均衡器',
    audioReverse: '倒放',
    denoise: '降噪',
    vocalRemoval: '人声分离',
    addSubtitle: '加字幕',
    image: '封面提取'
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
    let args: string[];
    let duration = 0;
    const input = job.inputs[0];
    const params = job.params ?? {};
    if (job.op === 'concat') {
      // 由调用方写入清单文件（input 即清单路径）
      args = buildFfmpegArgs('concat', input, job.output, params);
    } else {
      if (job.op === 'trim' || job.op === 'toGif' || job.op === 'speed') {
        duration = await probeDuration(input);
      }
      args = buildFfmpegArgs(job.op, input, job.output, params);
    }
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

/** E2E 专用：生成内置测试样例视频（lavfi 合成，无外部输入） */
export function generateTestSample(dest: string): ChildProcess {
  const args: string[] = [];
  args.push('-y');
  args.push('-f');
  args.push('lavfi');
  args.push('-i');
  args.push('testsrc=duration=4:size=320x240:rate=15');
  args.push('-f');
  args.push('lavfi');
  args.push('-i');
  args.push('sine=frequency=440:duration=4');
  args.push('-c:v');
  args.push('libx264');
  args.push('-c:a');
  args.push('aac');
  args.push('-shortest');
  args.push(dest);
  return spawnFfmpeg(args);
}

