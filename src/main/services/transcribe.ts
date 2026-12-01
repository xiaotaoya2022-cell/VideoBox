/**
 * 语音转写（M6-2 双路线）：
 *  - local：faster-whisper（离线免费，独立 venv .venv-whisper）
 *  - cloud：OpenAI 兼容 /audio/transcriptions 端点（用户自配 baseUrl+key+model，费用用户承担）
 * 输出统一 TranscribeResult（segments + text）。
 * 临时 wav 使用固定文件名（转写串行执行）；显式 tempRoot 边界校验后读写。
 */
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import { buildEnvWithPaths, ffmpegToolDir } from '../util/proc';

export interface TranscribeSegment {
  start: number;
  end: number;
  text: string;
}

export interface TranscribeResult {
  text: string;
  segments: TranscribeSegment[];
  provider: 'local' | 'cloud';
  language?: string;
}

export class TranscribeError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** 本地 faster-whisper worker 路径 */
function whisperWorkerPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'whisper_bridge', 'whisper_worker.py')
    : path.join(app.getAppPath(), 'whisper_bridge', 'whisper_worker.py');
}

function whisperVenvDir(): string {
  return path.join(app.getAppPath(), '.venv-whisper', 'Scripts');
}

/** 音频提取为 16k wav（转写输入统一格式；复用 ffmpeg） */
async function extractAudioForTranscribe(input: string, outWav: string): Promise<void> {
  const dir = ffmpegToolDir();
  const env = buildEnvWithPaths({ pathPrepend: dir ? [dir] : [] });
  const args: string[] = ['-y', '-i', input, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', outWav];
  await new Promise<void>((resolve, reject) => {
    const child = spawn('ffmpeg', args, { windowsHide: true, shell: false, env });
    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (d: string) => {
      stderr = (stderr + d).slice(-2000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(outWav)) resolve();
      else reject(new Error('音频提取失败(code=' + code + '): ' + stderr.slice(-200)));
    });
  });
}

function tempWavPath(kind: 'local' | 'cloud'): string {
  const tempRoot = path.resolve(app.getPath('temp'));
  const name = kind === 'local' ? 'videobox-asr-local.wav' : 'videobox-asr-cloud.wav';
  const p = path.resolve(tempRoot, name);
  if (!p.startsWith(tempRoot + path.sep)) {
    throw new TranscribeError('path_out_of_temp', '临时路径越界');
  }
  return p;
}

/** 本地路线：faster-whisper */
export async function transcribeLocal(
  mediaPath: string,
  opts: { model?: string; language?: string } = {},
  onProgress?: (pct: number) => void
): Promise<TranscribeResult> {
  const venvDir = whisperVenvDir();
  const pythonExe = path.join(venvDir, 'python.exe');
  if (!fs.existsSync(pythonExe)) {
    throw new TranscribeError('whisper_missing', '本地转写引擎未安装：请运行 scripts/setup-whisper.sh');
  }
  const tmpWav = tempWavPath('local');
  await extractAudioForTranscribe(mediaPath, tmpWav);
  try {
    const argv: string[] = [];
    argv.push(whisperWorkerPath());
    argv.push('transcribe');
    argv.push(tmpWav);
    argv.push('--model');
    argv.push(opts.model ?? 'base');
    if (opts.language) {
      argv.push('--lang');
      argv.push(opts.language);
    }
    const env = buildEnvWithPaths({
      pathPrepend: [venvDir],
      extraEnv: { PYTHONIOENCODING: 'utf-8', HF_ENDPOINT: 'https://hf-mirror.com' }
    });
    const child = spawn('python', argv, { windowsHide: true, shell: false, env });
    let buf = '';
    let result: TranscribeResult | null = null;
    let errMsg = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      buf += chunk;
      for (;;) {
        const idx = buf.indexOf('\n');
        if (idx < 0) break;
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        try {
          const ev = JSON.parse(line) as {
            event: string;
            percent?: number;
            text?: string;
            segments?: TranscribeSegment[];
            language?: string;
            message?: string;
          };
          if (ev.event === 'progress' && onProgress) onProgress(ev.percent ?? 0);
          if (ev.event === 'done') {
            result = {
              text: String(ev.text ?? ''),
              segments: ev.segments ?? [],
              provider: 'local',
              language: ev.language
            };
          }
          if (ev.event === 'error') errMsg = ev.message ?? 'transcribe error';
        } catch {
          // 非法行忽略
        }
      }
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (d: string) => {
      errMsg = d.toString().slice(-300);
    });
    const code = await new Promise<number>((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve(-2);
      }, 1000 * 60 * 60);
      child.on('error', () => {
        clearTimeout(timer);
        resolve(-1);
      });
      child.on('close', (c) => {
        clearTimeout(timer);
        resolve(c ?? -1);
      });
    });
    if (!result) {
      throw new TranscribeError('transcribe_failed', '转写失败(code=' + code + '): ' + errMsg.slice(-200));
    }
    return result;
  } finally {
    try {
      fs.rmSync(tmpWav, { force: true });
    } catch {
      // ignore
    }
  }
}

/** 云路线：OpenAI 兼容 /audio/transcriptions（multipart，verbose_json） */
export async function transcribeCloud(
  mediaPath: string,
  opts: { baseUrl: string; apiKey: string; model: string; language?: string }
): Promise<TranscribeResult> {
  const tmpWav = tempWavPath('cloud');
  await extractAudioForTranscribe(mediaPath, tmpWav);
  try {
    const audioBuf = await fs.promises.readFile(tmpWav);
    const form = new FormData();
    const audio = new Blob([new Uint8Array(audioBuf)], { type: 'audio/wav' });
    form.append('file', audio, 'audio.wav');
    form.append('model', opts.model);
    form.append('response_format', 'verbose_json');
    if (opts.language) form.append('language', opts.language);
    const url = opts.baseUrl.replace(/\/+$/, '') + '/audio/transcriptions';
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + opts.apiKey },
      body: form
    });
    if (!res.ok) {
      const t = await res.text();
      throw new TranscribeError('cloud_bad_status', '转写接口 HTTP ' + res.status + ': ' + t.slice(0, 200));
    }
    const j = (await res.json()) as {
      text?: string;
      language?: string;
      segments?: Array<{ start: number; end: number; text: string }>;
    };
    return {
      text: String(j.text ?? ''),
      segments: (j.segments ?? []).map((s) => ({ start: s.start, end: s.end, text: s.text })),
      provider: 'cloud',
      language: j.language
    };
  } finally {
    try {
      fs.rmSync(tmpWav, { force: true });
    } catch {
      // ignore
    }
  }
}
