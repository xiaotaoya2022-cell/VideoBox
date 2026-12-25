/**
 * Rust sidecar worker 管理：下载续传 / SHA-256 / FFmpeg 后处理 / 任务 journal。
 * 采用 stdin/stdout JSON-lines 协议；worker 不可用时调用方回退 Node DirectRunner。
 */
import { app } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type { WorkerStatus } from '../../shared/types';

export interface WorkerJob {
  id: string;
  url: string;
  dest: string;
  headers?: Record<string, string>;
  totalBytes?: number;
  sha256?: string;
  proxy?: string;
  postProcess?: { program: string; args: string[]; output: string };
}

export interface WorkerEvent {
  event: string;
  id?: string;
  downloaded?: number;
  total?: number;
  speed?: number;
  eta?: number;
  path?: string;
  bytes?: number;
  code?: string;
  message?: string;
  version?: string;
  journal?: string;
}

export function workerBinaryPath(): string | null {
  const candidates: string[] = [];
  if (process.env.VIDEOBOX_WORKER_PATH) candidates.push(process.env.VIDEOBOX_WORKER_PATH);
  if (app.isPackaged) {
    candidates.push(path.join(process.resourcesPath, 'worker', 'videobox-worker.exe'));
  }
  const appPath = app.getAppPath();
  candidates.push(path.join(appPath, 'worker', 'target', 'release', 'videobox-worker.exe'));
  candidates.push(path.resolve(appPath, '..', 'worker', 'target', 'release', 'videobox-worker.exe'));
  for (const c of candidates) {
    try {
      if (c && fs.existsSync(c)) return c;
    } catch {
      // ignore
    }
  }
  return null;
}

class WorkerManager {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private listeners = new Set<(ev: WorkerEvent) => void>();
  private buf = '';
  private version = '';
  private active = new Set<string>();
  readonly journalPath = path.join(app.getPath('userData'), 'worker-journal.json');

  isAvailable(): boolean {
    return workerBinaryPath() !== null;
  }

  onEvent(listener: (ev: WorkerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private dispatch(ev: WorkerEvent): void {
    if (ev.event === 'ready') this.version = ev.version ?? '';
    if (ev.event === 'done' || ev.event === 'error' || ev.event === 'canceled' || ev.event === 'paused') {
      if (ev.id) this.active.delete(ev.id);
    }
    for (const l of [...this.listeners]) {
      try {
        l(ev);
      } catch {
        // ignore listener exceptions
      }
    }
  }

  ensureStarted(): boolean {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) return true;
    const bin = workerBinaryPath();
    if (!bin) return false;
    try {
      fs.mkdirSync(path.dirname(this.journalPath), { recursive: true });
      const proc = spawn(bin, ['--journal', this.journalPath], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
      this.proc = proc;
      this.buf = '';
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk: string) => {
        this.buf += chunk;
        let idx: number;
        while ((idx = this.buf.indexOf('\n')) >= 0) {
          const line = this.buf.slice(0, idx).trim();
          this.buf = this.buf.slice(idx + 1);
          if (!line) continue;
          try {
            this.dispatch(JSON.parse(line) as WorkerEvent);
          } catch {
            // 忽略非法行
          }
        }
      });
      proc.stderr.setEncoding('utf8');
      proc.stderr.on('data', () => undefined);
      proc.on('exit', () => {
        if (this.proc === proc) this.proc = null;
        this.active.clear();
      });
      proc.on('error', () => {
        if (this.proc === proc) this.proc = null;
      });
      return true;
    } catch {
      this.proc = null;
      return false;
    }
  }

  private send(payload: Record<string, unknown>): boolean {
    if (!this.ensureStarted() || !this.proc || !this.proc.stdin.writable) return false;
    try {
      this.proc.stdin.write(JSON.stringify(payload) + '\n');
      return true;
    } catch {
      return false;
    }
  }

  submit(job: WorkerJob): boolean {
    this.active.add(job.id);
    return this.send({ cmd: 'submit', ...job });
  }

  pause(id: string): void {
    this.send({ cmd: 'pause', id });
  }

  resume(id: string): void {
    this.send({ cmd: 'resume', id });
  }

  cancel(id: string): void {
    this.active.delete(id);
    this.send({ cmd: 'cancel', id });
  }

  status(): WorkerStatus {
    const bin = workerBinaryPath();
    return {
      available: bin !== null,
      running: !!(this.proc && this.proc.exitCode === null),
      pid: this.proc?.pid,
      journalPath: this.journalPath,
      pendingJobs: this.active.size,
      version: this.version || undefined
    };
  }

  shutdown(): void {
    try {
      if (this.proc && this.proc.exitCode === null) {
        this.proc.stdin.write(JSON.stringify({ cmd: 'shutdown' }) + '\n');
        this.proc.kill();
      }
    } catch {
      // ignore
    }
    this.proc = null;
  }
}

export const workerManager = new WorkerManager();