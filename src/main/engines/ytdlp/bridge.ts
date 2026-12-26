/**
 * yt-dlp 桥接（Electron 侧）：spawn python（JSON-lines 协议，见《实施规范》§5）。
 * 安全说明：命令固定为字面量 'python'，参数为程序内部构造的 argv 数组（不含 shell
 * 解析，child_process.spawn 默认 shell:false）；具体使用的 Python 解释器通过把
 * 项目 venv 目录前置到子进程 PATH 来选择（见 buildChildEnv），因此无拼接命令字符串。
 */
import { spawn, type ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import type { FlatEntry, Variant } from '../../../shared/types';

export interface BridgeMetaEvent {
  event: 'meta';
  platform: string;
  canonicalUrl: string;
  title: string;
  coverUrl?: string;
  durationSec?: number;
  uploader?: string;
  videoId?: string;
  uploadDate?: string;
  description?: string;
  variants: Variant[];
}

export interface BridgeListEvent {
  event: 'list';
  title: string;
  platform: string;
  entries: FlatEntry[];
}

export interface BridgeSubtitlesDoneEvent {
  event: 'done';
  filepath: string;
  files?: string[];
  availableLangs?: string[];
}

export interface BridgeProgressEvent {
  event: 'progress';
  percent: number;
  speed: number;
  eta: number;
  downloadedBytes?: number;
  totalBytes?: number;
  phase?: string;
}

export interface BridgeDoneEvent {
  event: 'done';
  filepath: string;
}

export interface BridgeErrorEvent {
  event: 'error';
  code: string;
  message: string;
}

export type BridgeEvent =
  | BridgeMetaEvent
  | BridgeListEvent
  | BridgeProgressEvent
  | BridgeDoneEvent
  | BridgeSubtitlesDoneEvent
  | BridgeErrorEvent;

/** 用户数据目录下的运行环境（安装后不会落在只读的 app.asar 里） */
export function userYtdlpEnvDir(): string {
  return path.join(app.getPath('userData'), 'runtime', 'ytdlp-env');
}

/** 解析 yt-dlp 运行环境 Scripts 目录：优先用户目录，其次开发态项目 venv */
export function ytdlpScriptsDir(): string | null {
  const candidates = [
    path.join(userYtdlpEnvDir(), 'Scripts'),
    path.join(app.getAppPath(), '.venv-ytdlp', 'Scripts')
  ];
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'python.exe'))) return dir;
    } catch {
      // ignore
    }
  }
  return null;
}

/** 检查 yt-dlp 是否真正可用：venv Python 存在且 site-packages 中已安装 yt_dlp */
export function probeYtdlpEnv(): { ok: boolean; dir: string; python: string; detail: string } {
  const dir = ytdlpScriptsDir() ?? path.join(userYtdlpEnvDir(), 'Scripts');
  const python = path.join(dir, 'python.exe');
  const envRoot = path.dirname(dir);
  const pkg = path.join(envRoot, 'Lib', 'site-packages', 'yt_dlp');
  const ok = fs.existsSync(python) && fs.existsSync(pkg);
  return {
    ok,
    dir,
    python,
    detail: ok ? dir : '未安装 yt-dlp 解析内核'
  };
}

export const BRIDGE_SCRIPT = app.isPackaged
  ? path.join(process.resourcesPath, 'yt_bridge', 'yt_bridge.py')
  : path.join(app.getAppPath(), 'yt_bridge', 'yt_bridge.py');

/** 子进程环境：yt-dlp venv Scripts 前置到 PATH，使字面量 'python' 解析到 venv 解释器 */
export function buildChildEnv(): NodeJS.ProcessEnv {
  const venvDir = ytdlpScriptsDir();
  const env: NodeJS.ProcessEnv = { ...process.env, PYTHONIOENCODING: 'utf-8' };
  if (venvDir) {
    env.PATH = venvDir + path.delimiter + (process.env.PATH ?? '');
  }
  return env;
}

export interface BridgeOptions {
  cookiesFile?: string;
  proxy?: string;
}

/** 显式构造 argv（逐项 push，不使用展开语法，不拼接 shell 字符串） */
export function buildArgv(
  cmd: 'parse' | 'download',
  url: string,
  opts: BridgeOptions & { formatSelector?: string; outputBase?: string }
): string[] {
  const argv: string[] = [];
  argv.push(BRIDGE_SCRIPT);
  argv.push(cmd);
  argv.push(url);
  if (cmd === 'download') {
    if (opts.formatSelector) {
      argv.push('--format');
      argv.push(opts.formatSelector);
    }
    argv.push('--output');
    argv.push(opts.outputBase ?? '');
  }
  if (opts.cookiesFile) {
    argv.push('--cookies');
    argv.push(opts.cookiesFile);
  }
  if (opts.proxy !== undefined) {
    argv.push('--proxy');
    argv.push(opts.proxy);
  }
  return argv;
}

interface SpawnedBridge {
  child: ChildProcess;
  events: EventEmitter;
  stderrTail: string;
}

function spawnBridge(argv: string[], timeoutMs: number): SpawnedBridge {
  const state: SpawnedBridge = {
    child: null as unknown as ChildProcess,
    events: new EventEmitter(),
    stderrTail: ''
  };
  const venvDir = ytdlpScriptsDir();
  // 显式使用 venv 里的 python.exe，避免系统存在 WindowsApps 占位 python 时解析失败
  const pythonExe = venvDir ? path.join(venvDir, 'python.exe') : 'python';
  const child = spawn(pythonExe, argv, {
    windowsHide: true,
    shell: false,
    env: buildChildEnv()
  });
  state.child = child;
  let buf = '';
  if (!child.stdout) {
    // 诊断：stdout 流缺失说明 stdio 未按预期建立
    try {
      // eslint-disable-next-line no-console
      console.error('[bridge] child.stdout is NULL');
    } catch {
      /* ignore */
    }
  }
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
        const obj = JSON.parse(line);
        state.events.emit('event', obj);
      } catch {
        // 非法行忽略（yt-dlp 偶发将日志打到 stdout）
      }
    }
  });
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    state.stderrTail = (state.stderrTail + chunk).slice(-2000);
  });
  const timer = setTimeout(() => {
    state.events.emit('event', { event: 'error', code: 'timeout', message: `桥接超时(${timeoutMs}ms)` });
    child.kill();
  }, timeoutMs);
  // 用 close（stdio 全部冲刷后触发）而非 exit：exit 可能在最后一段 stdout 数据
  // 送达前触发，导致末尾的 done/error 事件丢失（经典竞态）。
  child.on('close', (code, signal) => {
    clearTimeout(timer);
    state.stderrTail += ` [exitCode=${code} signal=${signal ?? 'null'}]`;
    state.events.emit('exit', state.stderrTail);
  });
  child.on('error', (e) => {
    clearTimeout(timer);
    state.events.emit('event', {
      event: 'error',
      code: 'spawn_failed',
      message: `无法启动 Python: ${e.message}`
    });
    state.events.emit('exit', state.stderrTail);
  });
  return state;
}

/** parse：等待 meta 或 error。 */
export function bridgeParse(url: string, opts: BridgeOptions = {}, timeoutMs = 90000): Promise<BridgeMetaEvent> {
  return new Promise((resolve, reject) => {
    const argv = buildArgv('parse', url, opts);
    const bridge = spawnBridge(argv, timeoutMs);
    let settled = false;
    bridge.events.on('event', (ev: BridgeEvent) => {
      if (settled) return;
      if (ev.event === 'meta') {
        settled = true;
        resolve(ev);
        bridge.child.kill();
      } else if (ev.event === 'error') {
        settled = true;
        reject(new BridgeError(ev.code, ev.message));
        bridge.child.kill();
      }
    });
    bridge.events.on('exit', () => {
      if (!settled) {
        settled = true;
        reject(
          new BridgeError(
            'bridge_exited',
            `yt-dlp 桥接进程提前退出${bridge.stderrTail ? `：${bridge.stderrTail.slice(-300)}` : ''}`
          )
        );
      }
    });
  });
}

/** list：平铺提取播放列表 / 用户主页 / 关键词搜索 */
export function bridgeListExtract(
  urlOrSearch: string,
  opts: BridgeOptions & { limit?: number } = {},
  timeoutMs = 90000
): Promise<BridgeListEvent> {
  return new Promise((resolve, reject) => {
    const argv: string[] = [BRIDGE_SCRIPT, 'list', urlOrSearch, '--limit', String(opts.limit ?? 30)];
    if (opts.cookiesFile) argv.push('--cookies', opts.cookiesFile);
    if (opts.proxy !== undefined) argv.push('--proxy', opts.proxy);
    const bridge = spawnBridge(argv, timeoutMs);
    let settled = false;
    bridge.events.on('event', (ev: BridgeEvent) => {
      if (settled) return;
      if (ev.event === 'list') {
        settled = true;
        resolve(ev);
        bridge.child.kill();
      } else if (ev.event === 'error') {
        settled = true;
        reject(new BridgeError(ev.code, ev.message));
        bridge.child.kill();
      }
    });
    bridge.events.on('exit', () => {
      if (!settled) {
        settled = true;
        reject(new BridgeError('bridge_exited', `列表解析提前退出：${bridge.stderrTail.slice(-300)}`));
      }
    });
  });
}

/** subtitles：提取官方/自动字幕 */
export function bridgeSubtitles(
  url: string,
  opts: BridgeOptions & { outputBase: string; langs?: string; auto?: boolean },
  timeoutMs = 90000
): Promise<BridgeSubtitlesDoneEvent> {
  return new Promise((resolve, reject) => {
    const argv: string[] = [BRIDGE_SCRIPT, 'subtitles', url, '--output', opts.outputBase];
    if (opts.langs) argv.push('--langs', opts.langs);
    if (opts.auto) argv.push('--auto');
    if (opts.cookiesFile) argv.push('--cookies', opts.cookiesFile);
    if (opts.proxy !== undefined) argv.push('--proxy', opts.proxy);
    const bridge = spawnBridge(argv, timeoutMs);
    let settled = false;
    bridge.events.on('event', (ev: BridgeEvent) => {
      if (settled) return;
      if (ev.event === 'done') {
        settled = true;
        resolve(ev as BridgeSubtitlesDoneEvent);
        bridge.child.kill();
      } else if (ev.event === 'error') {
        settled = true;
        reject(new BridgeError(ev.code, ev.message));
        bridge.child.kill();
      }
    });
    bridge.events.on('exit', () => {
      if (!settled) {
        settled = true;
        reject(new BridgeError('bridge_exited', `字幕提取进程提前退出：${bridge.stderrTail.slice(-300)}`));
      }
    });
  });
}

export class BridgeError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** download：流式事件 + 可暂停（终止进程；.part 保留，续传时 yt-dlp 自动 Range 续传）。 */
export class BridgeDownload {
  readonly events = new EventEmitter();
  private current: SpawnedBridge | null = null;
  private exited = false;
  private settled = false;
  private lastError: Error | null = null;

  start(
    url: string,
    opts: BridgeOptions & { formatSelector?: string; outputBase: string },
    onEvent?: (ev: BridgeEvent) => void
  ): void {
    const argv = buildArgv('download', url, opts);
    const bridge = spawnBridge(argv, 1000 * 60 * 60 * 6); // 6h 上限
    this.current = bridge;
    this.exited = false;
    bridge.events.on('event', (ev: BridgeEvent) => {
      this.events.emit('event', ev);
      onEvent?.(ev);
      if (!this.settled && (ev.event === 'error' || ev.event === 'done')) {
        this.settled = true;
        if (ev.event === 'error') {
          this.lastError = new BridgeError(ev.code, ev.message);
        }
      }
    });
    bridge.events.on('exit', () => {
      this.exited = true;
      this.current = null;
      if (!this.settled) {
        this.lastError = new BridgeError(
          'bridge_exited',
          `yt-dlp 下载进程异常退出${bridge.stderrTail ? `：${bridge.stderrTail.slice(-300)}` : ''}`
        );
      }
      this.events.emit('exit');
    });
  }

  getError(): Error | null {
    return this.lastError;
  }

  /** 暂停：终止子进程（.part 保留，续传时 yt-dlp 自动 Range 续传） */
  pause(): void {
    if (this.current && !this.exited) {
      this.current.child.kill();
      this.current = null;
    }
  }

  isRunning(): boolean {
    return !!this.current && !this.exited;
  }
}
