/**
 * 运行环境一键修复：
 * 安装态下项目 `.venv-ytdlp` 位于只读 app.asar，无法按开发脚本安装；
 * 改为在 `userData/runtime/ytdlp-env` 创建独立 venv 并安装 yt-dlp，安装完成立即生效（无需重启）。
 */
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { app } from 'electron';
import type { EnvRepairResult } from '../../shared/types';
import { probeYtdlpEnv, userYtdlpEnvDir } from '../engines/ytdlp/bridge';

type RepairProgress = (p: { key: string; phase: string; detail?: string }) => void;

interface CmdResult {
  ok: boolean;
  code: number | null;
  output: string;
}

function runCommand(cmd: string, args: string[], timeoutMs: number, env?: NodeJS.ProcessEnv): Promise<CmdResult> {
  return new Promise((resolve) => {
    let output = '';
    let done = false;
    const finish = (r: CmdResult): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(r);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(cmd, args, {
        windowsHide: true,
        shell: false,
        env: env ?? { ...process.env, PYTHONIOENCODING: 'utf-8', PIP_DISABLE_PIP_VERSION_CHECK: '1' }
      });
    } catch (e) {
      resolve({ ok: false, code: null, output: e instanceof Error ? e.message : String(e) });
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      finish({ ok: false, code: null, output: `${output}\n[timeout ${timeoutMs}ms]` });
    }, timeoutMs);
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (c: string) => {
      output = (output + c).slice(-8000);
    });
    child.stderr?.on('data', (c: string) => {
      output = (output + c).slice(-8000);
    });
    child.on('error', (e) => finish({ ok: false, code: null, output: `${output}\n${e.message}` }));
    child.on('close', (code) => finish({ ok: code === 0, code, output: output.trim() }));
  });
}

/** 找到可用于创建 venv 的系统 Python 3（兼容 Windows python / py -3 / 常见安装目录） */
async function findSystemPython(): Promise<{ cmd: string; prefix: string[] } | null> {
  const candidates: Array<{ cmd: string; prefix: string[] }> = [
    { cmd: 'python', prefix: [] },
    { cmd: 'py', prefix: ['-3'] },
    { cmd: 'python3', prefix: [] }
  ];
  try {
    const pyRoot = path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Python');
    if (fs.existsSync(pyRoot)) {
      const dirs = fs
        .readdirSync(pyRoot)
        .filter((d) => /^Python3/i.test(d))
        .sort()
        .reverse();
      for (const d of dirs) {
        const exe = path.join(pyRoot, d, 'python.exe');
        if (fs.existsSync(exe)) candidates.push({ cmd: exe, prefix: [] });
      }
    }
  } catch {
    // ignore
  }
  for (const c of candidates) {
    const r = await runCommand(c.cmd, [...c.prefix, '--version'], 8000);
    if (r.code === 0 && /Python\s+3\.\d+/i.test(r.output)) {
      return c;
    }
  }
  return null;
}

async function installYtdlp(progress: RepairProgress): Promise<EnvRepairResult> {
  progress({ key: 'venv', phase: 'detect', detail: '正在检测系统 Python 3…' });
  const py = await findSystemPython();
  if (!py) {
    return {
      ok: false,
      error: '未检测到 Python 3。请先安装 Python 3.10 或更高版本（安装时勾选 Add python.exe to PATH），然后重试。'
    };
  }
  const envDir = userYtdlpEnvDir();
  const scriptsDir = path.join(envDir, 'Scripts');
  const venvPython = path.join(scriptsDir, 'python.exe');
  const log: string[] = [];
  try {
    fs.mkdirSync(path.dirname(envDir), { recursive: true });
  } catch (e) {
    return { ok: false, error: `无法创建运行环境目录：${e instanceof Error ? e.message : String(e)}` };
  }

  if (!fs.existsSync(venvPython)) {
    progress({ key: 'venv', phase: 'venv', detail: '正在创建隔离的 yt-dlp 运行环境…' });
    const args = [...py.prefix, '-m', 'venv'];
    if (fs.existsSync(envDir)) args.push('--clear');
    args.push(envDir);
    const r = await runCommand(py.cmd, args, 120000);
    log.push(`[venv] exit=${r.code}\n${r.output}`);
    if (!fs.existsSync(venvPython)) {
      return { ok: false, error: '创建 Python 虚拟环境失败，请检查 Python 安装是否完整。', log: log.join('\n') };
    }
  }

  progress({ key: 'venv', phase: 'pip', detail: '正在下载并安装 yt-dlp（约 15–30 秒）…' });
  let pipRes = await runCommand(
    venvPython,
    ['-m', 'pip', 'install', '--upgrade', 'yt-dlp', '--disable-pip-version-check', '--no-input'],
    240000
  );
  log.push(`[pip] exit=${pipRes.code}\n${pipRes.output}`);
  if (!pipRes.ok) {
    progress({ key: 'venv', phase: 'pip-mirror', detail: '官方源连接失败，切换镜像源重试…' });
    pipRes = await runCommand(
      venvPython,
      [
        '-m',
        'pip',
        'install',
        '--upgrade',
        'yt-dlp',
        '--disable-pip-version-check',
        '--no-input',
        '-i',
        'https://pypi.tuna.tsinghua.edu.cn/simple',
        '--trusted-host',
        'pypi.tuna.tsinghua.edu.cn'
      ],
      240000
    );
    log.push(`[pip-mirror] exit=${pipRes.code}\n${pipRes.output}`);
  }

  progress({ key: 'venv', phase: 'verify', detail: '正在验证 yt-dlp 解析内核…' });
  const ver = await runCommand(venvPython, ['-c', 'import yt_dlp; print(yt_dlp.version.__version__)'], 15000);
  log.push(`[verify] exit=${ver.code}\n${ver.output}`);
  const probe = probeYtdlpEnv();
  if (!probe.ok || ver.code !== 0) {
    return {
      ok: false,
      error: 'yt-dlp 安装未完成，请检查网络连接后重试。',
      log: log.join('\n')
    };
  }
  const version = ver.output.split(/\r?\n/).filter(Boolean).pop() || '';
  return {
    ok: true,
    message: version ? `yt-dlp ${version} 已安装并就绪` : 'yt-dlp 已安装并就绪',
    log: log.join('\n')
  };
}

export async function repairEnvironment(key: string, progress?: RepairProgress): Promise<EnvRepairResult> {
  const emit: RepairProgress = (p) => {
    try {
      progress?.(p);
    } catch {
      // ignore
    }
  };
  try {
    if (key === 'venv') return await installYtdlp(emit);
    return { ok: false, error: '该环境项不需要自动安装' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function ytdlpRuntimeHint(): string {
  return path.join(app.getPath('userData'), 'runtime', 'ytdlp-env');
}