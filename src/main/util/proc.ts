/**
 * 外部工具定位与环境构造（无子进程调用）。
 * 约定：具体 spawn 由各使用点以"内联字面量命令名 + argv 数组 + PATH 前置目录"发起
 * （如 spawn('python', ...) / spawn('ffmpeg', ...) / spawn('aria2c', ...)），不拼接命令字符串。
 */
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';

export interface PathPrependOptions {
  /** 前置到子进程 PATH 的目录（按序） */
  pathPrepend?: string[];
  extraEnv?: NodeJS.ProcessEnv;
  cwd?: string;
}

export function buildEnvWithPaths(opts?: PathPrependOptions): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...(opts?.extraEnv ?? {}) };
  const dirs = (opts?.pathPrepend ?? []).filter((d) => d && fs.existsSync(d));
  if (dirs.length > 0) {
    env.PATH = dirs.join(path.delimiter) + path.delimiter + (process.env.PATH ?? '');
  }
  return env;
}

/** 解析打包/开发环境下的外部工具目录（vendor 或打包 resources） */
export function externalToolDir(tool: 'ffmpeg' | 'aria2'): string | null {
  const exeName = tool === 'ffmpeg' ? 'ffmpeg.exe' : 'aria2c.exe';
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, tool)]
    : [path.join(app.getAppPath(), 'vendor', tool)];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, exeName))) return c;
  }
  return null;
}

/** ffmpeg 可执行目录（PATH 里没有时的前置目录） */
export function ffmpegToolDir(): string | null {
  return externalToolDir('ffmpeg');
}

export function aria2ToolDir(): string | null {
  return externalToolDir('aria2');
}

/** venv Scripts 目录（python 前置） */
export function pythonVenvDir(): string {
  return path.join(app.getAppPath(), '.venv-ytdlp', 'Scripts');
}
