/**
 * aria2 引擎（M2-3）：外部 aria2c 进程 + JSON-RPC（HTTP）。
 * 用途：BT/磁力、大文件多线程下载。License：GPL-2.0，仅外部进程调用。
 * 进程隔离：每个下载任务一个 aria2c 实例，任务结束即 shutdown。
 */
import * as crypto from 'crypto';
import { spawn } from 'child_process';
import { aria2ToolDir, buildEnvWithPaths } from '../util/proc';

export interface Aria2Status {
  gid: string;
  status: string; // active|waiting|paused|error|complete|removed
  completedLength: number;
  totalLength: number;
  downloadSpeed: number;
  files: Array<{ path: string; length: number }>;
}

export class Aria2Error extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface LaunchOptions {
  dir: string;
  proxy?: string;
  userAgent?: string;
}

export class Aria2Rpc {
  private port: number;
  private secret: string;
  private child: ReturnType<typeof spawn> | null = null;

  private constructor(port: number, secret: string) {
    this.port = port;
    this.secret = secret;
  }

  /** 启动 aria2c 并等待 RPC 就绪（10s 超时） */
  static async launch(opts: LaunchOptions): Promise<Aria2Rpc> {
    const port = 16800 + Math.floor(Math.random() * 200);
    const secret = crypto.randomBytes(12).toString('hex');
    const rpc = new Aria2Rpc(port, secret);
    const args: string[] = [];
    args.push('--enable-rpc');
    args.push('--rpc-listen-all=false');
    args.push('--rpc-listen-port');
    args.push(String(port));
    args.push('--rpc-secret');
    args.push(secret);
    args.push('--dir');
    args.push(opts.dir);
    args.push('--continue=true');
    args.push('--auto-file-renaming=false');
    args.push('--allow-overwrite=true');
    args.push('--summary-interval=0');
    args.push('--quiet=true');
    if (opts.proxy) {
      args.push('--all-proxy');
      args.push(opts.proxy);
    }
    if (opts.userAgent) {
      args.push('--user-agent');
      args.push(opts.userAgent);
    }
    const ffDir = aria2ToolDir();
    const env = buildEnvWithPaths({ pathPrepend: ffDir ? [ffDir] : [] });
    // spawn 首参为字面量；aria2c 由 PATH 前置目录（vendor/resources）解析
    const { spawn } = await import('child_process');
    const child = spawn('aria2c', args, { windowsHide: true, shell: false, env });
    rpc.child = child;
    child.on('error', () => {
      rpc.child = null;
    });
    // 等待 RPC 就绪
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      try {
        await rpc.call('aria2.getVersion', []);
        return rpc;
      } catch {
        await sleep(300);
      }
    }
    await rpc.shutdown().catch(() => undefined);
    throw new Aria2Error('aria2_unavailable', 'aria2c RPC 未就绪（检查 vendor/aria2/aria2c.exe 是否存在）');
  }

  async call(method: string, params: unknown[]): Promise<unknown> {
    const body = {
      jsonrpc: '2.0',
      id: 'videobox',
      method,
      params: [`token:${this.secret}`, ...params]
    };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/jsonrpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal
      });
      if (!res.ok) {
        throw new Aria2Error('rpc_bad_status', `aria2 RPC HTTP ${res.status}`);
      }
      const j = (await res.json()) as {
        error?: { message: string };
        result?: unknown;
      };
      if (j.error) {
        throw new Aria2Error('rpc_error', j.error.message ?? 'aria2 RPC error');
      }
      return j.result;
    } finally {
      clearTimeout(timer);
    }
  }

  async addUri(url: string, options: Record<string, string>): Promise<string> {
    // URI 参数是数组；返回值是裸字符串 gid
    const r = await this.call('aria2.addUri', [[url], options]);
    return typeof r === 'string' ? r : String((r as Record<string, unknown>)?.gid ?? '');
  }

  async tellStatus(gid: string): Promise<Aria2Status | null> {
    try {
      const r = (await this.call('aria2.tellStatus', [gid])) as Record<string, unknown>;
      return {
        gid: String(r.gid ?? gid),
        status: String(r.status ?? 'unknown'),
        completedLength: Number(r.completedLength ?? 0),
        totalLength: Number(r.totalLength ?? 0),
        downloadSpeed: Number(r.downloadSpeed ?? 0),
        files: Array.isArray(r.files)
          ? (r.files as Array<Record<string, unknown>>).map((f) => ({
              path: String(f.path ?? ''),
              length: Number(f.length ?? 0)
            }))
          : []
      };
    } catch {
      return null; // 进程退出/任务已清
    }
  }

  async forcePause(gid: string): Promise<boolean> {
    try {
      await this.call('aria2.forcePause', [gid]);
      return true;
    } catch {
      return false;
    }
  }

  async unpause(gid: string): Promise<boolean> {
    try {
      await this.call('aria2.unpause', [gid]);
      return true;
    } catch {
      return false;
    }
  }

  async remove(gid: string): Promise<void> {
    try {
      await this.call('aria2.forceRemove', [gid]);
    } catch {
      // ignore
    }
  }

  async shutdown(): Promise<void> {
    try {
      await this.call('aria2.shutdown', []);
    } catch {
      // 进程可能已退出
    }
    this.child?.kill();
    this.child = null;
  }

  isRunning(): boolean {
    return this.child !== null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
