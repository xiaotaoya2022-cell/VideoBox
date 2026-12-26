/**
 * 脱敏诊断包与开源反馈模板：一键收集环境、诊断、失败样本、脱敏日志并打包 zip；
 * 同时生成预填 GitHub Issue 的 URL，降低开源排障成本。
 */
import { app, shell } from 'electron';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type {
  ChangelogEntry,
  DiagnosticBundleResult,
  IssueSubmitResult,
  IssueTemplateResult
} from '../../shared/types';
import { listDownloadTasks } from './db';
import { getSettings } from './settings';
import { getPrivacyReport } from './privacy';
import { workerManager } from './worker';

const REPO = 'xiaotaoya2022-cell/VideoBox';

export function redactSecrets(input: string): string {
  let s = input;
  // 常见密钥形态
  s = s.replace(/sk-[A-Za-z0-9_-]{12,}/g, 'sk-***');
  s = s.replace(/(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1***');
  s = s.replace(/((?:api[_-]?key|access[_-]?key(?:[_-]?secret)?|token|password|secret|cookie)\s*[:=]\s*["']?)[^"'\s,;}&]+/gi, '$1***');
  // URL 查询参数中的签名 / 令牌
  s = s.replace(/([?&](?:token|sig|signature|key|auth|expires|policy|X-Amz-[^=]+|access_token)=)[^&\s"']+/gi, '$1***');
  // 用户主目录脱敏
  try {
    const home = os.homedir();
    if (home && home.length > 3) s = s.split(home).join('<HOME>').split(home.replace(/\\/g, '/')).join('<HOME>');
  } catch {
    // ignore
  }
  return s;
}

function sanitizeUrl(url: string | null | undefined): string {
  if (!url) return '';
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return redactSecrets(url).slice(0, 200);
  }
}

function readTail(file: string, maxBytes = 200 * 1024): string {
  try {
    const st = fs.statSync(file);
    const start = Math.max(0, st.size - maxBytes);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(Math.min(maxBytes, st.size - start));
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    return redactSecrets(buf.toString('utf8'));
  } catch {
    return '';
  }
}

function copyLogs(targetDir: string): string[] {
  const candidates: string[] = [];
  const logsDir = app.getPath('logs');
  try {
    if (fs.existsSync(logsDir)) {
      for (const f of fs.readdirSync(logsDir)) {
        const p = path.join(logsDir, f);
        try {
          if (fs.statSync(p).isFile()) candidates.push(p);
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
  for (const extra of [path.join(os.tmpdir(), 'videobox-bridge.log'), path.join(app.getPath('userData'), 'logs')]) {
    try {
      if (fs.existsSync(extra) && fs.statSync(extra).isFile()) candidates.push(extra);
    } catch {
      // ignore
    }
  }
  const written: string[] = [];
  let idx = 0;
  for (const src of candidates.slice(-8)) {
    idx += 1;
    const name = `${String(idx).padStart(2, '0')}-${path.basename(src).replace(/[^\w.-]+/g, '_')}`;
    const text = readTail(src);
    if (!text) continue;
    fs.writeFileSync(path.join(targetDir, 'logs', name), text, 'utf8');
    written.push(`logs/${name}`);
  }
  if (written.length === 0) {
    fs.writeFileSync(path.join(targetDir, 'logs', 'README.txt'), '未发现可收集的日志文件。', 'utf8');
    written.push('logs/README.txt');
  }
  return written;
}

export function createDiagnosticBundle(extra?: { error?: string; page?: string }): DiagnosticBundleResult {
  try {
    const s = getSettings();
    const baseDir = path.join(s.downloadDir, 'diagnostics');
    fs.mkdirSync(baseDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
    const folderName = `videobox-bundle-${stamp}`;
    const folder = path.join(baseDir, folderName);
    fs.mkdirSync(path.join(folder, 'logs'), { recursive: true });

    const privacy = getPrivacyReport();
    const privacySafe = JSON.parse(redactSecrets(JSON.stringify(privacy))) as unknown;

    const failed = listDownloadTasks()
      .filter((t) => t.status === 'failed' || t.status === 'canceled')
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 30)
      .map((t) => ({
        id: t.id,
        title: t.title,
        engine: t.engine,
        quality: t.variantQuality,
        fileType: t.fileType,
        status: t.status,
        error: redactSecrets(t.error || ''),
        sourceHost: sanitizeUrl(t.sourceUrl),
        createdAt: t.createdAt
      }));

    const summary = {
      schema: 'videobox.diagnostic-bundle/v1',
      generatedAt: new Date().toISOString(),
      note: '本诊断包已脱敏：不包含 API Key、Cookie、签名参数与用户主目录；分享前请再检查一次文本内容。',
      app: {
        name: app.getName(),
        version: app.getVersion(),
        packaged: app.isPackaged,
        locale: app.getLocale(),
        theme: s.uiTheme,
        language: s.uiLang,
        reduceMotion: s.reduceMotion ?? 'system',
        updateChannel: s.updateChannel ?? 'stable'
      },
      runtime: {
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        node: process.versions.node,
        v8: process.versions.v8,
        platform: process.platform,
        arch: process.arch,
        osRelease: os.release(),
        osVersion: typeof os.version === 'function' ? os.version() : '',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
      },
      config: {
        defaultQuality: s.defaultQuality,
        maxDownloadQueue: s.maxDownloadQueue,
        chunkConcurrency: s.chunkConcurrency,
        proxyMode: s.proxyMode,
        whisperModel: s.whisperModel,
        activeLlmProvider: s.activeLlmProvider,
        providersEnabled: Object.entries(s.providers || {})
          .filter(([, v]) => v?.enabled)
          .map(([k, v]) => ({ key: k, model: v?.model || '', baseHost: (() => { try { return new URL(v?.baseUrl || '').host; } catch { return ''; } })() })),
        shortcutsCustomized: Object.keys(s.shortcuts || {}).length
      },
      worker: (() => {
        try {
          return workerManager.status();
        } catch {
          return { available: false, running: false };
        }
      })(),
      context: {
        page: extra?.page || '',
        error: redactSecrets(extra?.error || '')
      }
    };
    const files: string[] = [];
    fs.writeFileSync(path.join(folder, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
    files.push('summary.json');
    fs.writeFileSync(path.join(folder, 'privacy-report.json'), JSON.stringify(privacySafe, null, 2), 'utf8');
    files.push('privacy-report.json');
    fs.writeFileSync(path.join(folder, 'download-failures.json'), JSON.stringify(failed, null, 2), 'utf8');
    files.push('download-failures.json');
    files.push(...copyLogs(folder));
    fs.writeFileSync(
      path.join(folder, 'README.txt'),
      [
        'VideoBox 脱敏诊断包',
        '',
        '包含：summary.json（环境与配置概览）、privacy-report.json（本地数据与外联清单）、download-failures.json（最近失败样本）、logs/（脱敏后的近期日志）。',
        '不包含：API Key、Cookie、账号凭证、签名查询参数、完整用户名路径。',
        '',
        '反馈问题时：把本包上传到 GitHub Issue 附件，并说明期望结果与实际结果。',
        `仓库：https://github.com/${REPO}/issues`
      ].join('\r\n'),
      'utf8'
    );
    files.push('README.txt');

    // 使用 Windows 内置 tar.exe 生成 zip（bsdtar 支持 -a 按扩展名创建 zip）
    const zipPath = path.join(baseDir, `${folderName}.zip`);
    let zipped = false;
    try {
      const tarExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
      if (fs.existsSync(tarExe)) {
        const r = spawnSync(tarExe, ['-a', '-cf', zipPath, '-C', baseDir, folderName], {
          windowsHide: true,
          timeout: 30000
        });
        zipped = r.status === 0 && fs.existsSync(zipPath);
      }
    } catch {
      zipped = false;
    }
    if (!zipped && typeof (app as unknown as { compress?: unknown }).compress !== 'function') {
      // 无法压缩时保留目录，返回 folder 路径
      return { ok: true, folder, files, path: folder };
    }
    return { ok: true, path: zipped ? zipPath : folder, folder, files };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function buildIssueTemplate(payload?: {
  title?: string;
  description?: string;
  page?: string;
  error?: string;
  parseUrl?: string;
}): IssueTemplateResult {
  try {
    const s = getSettings();
    const privacy = getPrivacyReport();
    const failed = listDownloadTasks()
      .filter((t) => t.status === 'failed')
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 3)
      .map((t) => `- [${t.engine}/${t.variantQuality}] ${redactSecrets(t.error || '无错误信息')} @ ${sanitizeUrl(t.sourceUrl)}`);
    const titlePrefix = payload?.title?.trim() || `[Bug] ${payload?.page || '问题反馈'} · ${app.getVersion()}`;
    const body = [
      '### 问题描述',
      payload?.description?.trim() || '（请描述期望结果与实际结果，以及复现步骤）',
      '',
      '### 运行环境',
      `- VideoBox: v${app.getVersion()}`,
      `- OS: ${process.platform} ${os.release()} (${process.arch})`,
      `- Electron: ${process.versions.electron} / Chrome: ${process.versions.chrome}`,
      `- 主题: ${s.uiTheme} · 动效: ${s.reduceMotion ?? 'system'} · 更新通道: ${s.updateChannel ?? 'stable'}`,
      payload?.page ? `- 页面: ${payload.page}` : '',
      payload?.error ? `- 报错: ${redactSecrets(payload.error).slice(0, 600)}` : '',
      payload?.parseUrl ? `- 链接: ${sanitizeUrl(payload.parseUrl)}` : '',
      '',
      '### 最近失败样本',
      failed.length ? failed.join('\n') : '- 无',
      '',
      '### 脱敏诊断包',
      '请在「设置 → 关于与诊断 → 生成脱敏诊断包」生成 zip 后拖入本 Issue（已自动去除 Key / Cookie / 签名参数）。',
      '',
      `本地数据目录条目：${privacy.dataEntries.length} 项；外联端点：${privacy.endpoints.length} 项；Rust Worker: ${privacy.worker.available ? '可用' : '不可用'}`,
      '',
      '### 补充材料',
      '（可选：截图、录屏或最小复现步骤）'
    ]
      .filter((l) => l !== '')
      .join('\n');
    const safeTitle = redactSecrets(titlePrefix).slice(0, 120);
    // GitHub 预填 URL 长度有限；正文只保留前 6000 字符，避免 shell/URL 过长导致系统打开失败
    const url = `https://github.com/${REPO}/issues/new?title=${encodeURIComponent(
      safeTitle
    )}&body=${encodeURIComponent(body.slice(0, 6000))}&labels=${encodeURIComponent('bug')}`;
    return { ok: true, url, title: safeTitle, body };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 用系统默认浏览器打开 GitHub 新建 Issue 预填页（不经过 2048 字符的通用外链校验） */
export async function openIssuePageOnGithub(payload?: {
  title?: string;
  body?: string;
  description?: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const title = redactSecrets(payload?.title?.trim() || `[Bug] 问题反馈 · ${app.getVersion()}`).slice(0, 120);
    const body = redactSecrets(payload?.body?.trim() || payload?.description?.trim() || '').slice(0, 6000);
    const url = `https://github.com/${REPO}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(
      body
    )}&labels=${encodeURIComponent('bug')}`;
    await shell.openExternal(url);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 直接通过 GitHub REST API 创建 Issue：
 * POST /repos/{owner}/{repo}/issues，Authorization: Bearer <Token>。
 * Token 由用户在设置中自愿提供（fine-grained PAT 需 Issues: Read and write，或 classic PAT 的 public_repo），本机加密保存。
 */
export async function submitIssueToGithub(payload: {
  title?: string;
  body?: string;
  description?: string;
}): Promise<IssueSubmitResult> {
  const token = (getSettings().githubFeedbackToken || '').trim();
  if (!token) {
    return { ok: false, error: '未配置 GitHub Feedback Token。可打开 GitHub 预填页提交，或在下方填写 Token 后直接提交。' };
  }
  const title = redactSecrets(payload.title?.trim() || `[Bug] 问题反馈 · ${app.getVersion()}`).slice(0, 200);
  const body = redactSecrets(payload.body?.trim() || payload.description?.trim() || '').slice(0, 60000);
  if (!title.trim()) return { ok: false, error: 'Issue 标题不能为空' };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    let res: Response;
    try {
      res = await fetch(`https://api.github.com/repos/${REPO}/issues`, {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
          'User-Agent': 'VideoBox-Feedback'
        },
        body: JSON.stringify({ title, body, labels: ['bug'] }),
        signal: ctrl.signal
      });
    } finally {
      clearTimeout(timer);
    }
    const data = (await res.json().catch(() => ({}))) as {
      html_url?: string;
      number?: number;
      message?: string;
      errors?: Array<{ message?: string; code?: string }>;
    };
    if (res.ok && data.html_url) {
      return { ok: true, url: data.html_url, number: data.number };
    }
    const detail =
      data.message +
      (Array.isArray(data.errors) && data.errors.length ? `：${data.errors.map((e) => e.message || e.code || '').join('; ')}` : '');
    if (res.status === 401) {
      return { ok: false, error: 'GitHub Token 无效或已过期（401），请重新生成并保存。' };
    }
    if (res.status === 403) {
      return { ok: false, error: `GitHub Token 权限不足（403）：${detail || '需要 public_repo 或 Issues: Read and write 权限'}` };
    }
    if (res.status === 422) {
      return { ok: false, error: `GitHub 拒绝了该 Issue（422）：${detail || '请检查标题与正文'}` };
    }
    return { ok: false, error: `提交失败（HTTP ${res.status}）：${detail || '请稍后重试'}` };
  } catch (e) {
    const aborted = e instanceof Error && e.name === 'AbortError';
    return { ok: false, error: aborted ? '提交超时，请检查网络或代理后重试。' : e instanceof Error ? e.message : String(e) };
  }
}

const FALLBACK_CHANGELOG: ChangelogEntry[] = [
  {
    version: '2.1.0',
    date: '2026-12-26',
    title: '工作流 2.1：素材资产库、命令面板、隐私透明中心与 Rust Worker',
    items: [
      '新增「素材资产库」空间：下载产物自动沉淀为素材卡片，支持缩略图、标签、平台/类型筛选与批量导出。',
      '导航升级为采集 / 处理 / 产出三阶段工作流，并加入常驻工作流侧栏与最近任务/素材。',
      '全局命令面板支持模糊搜索、分组、快捷键提示、最近使用与键盘导航。',
      '新增设计 Token 单一事实源，主应用与 Rust 安装器共享同一套品牌色彩、圆角与动效参数。',
      '新增 Rust Worker：直链下载断点续传、SHA-256 校验、任务 journal 恢复与 FFmpeg 后处理扩展点。',
      '新增隐私与安全透明中心：本地数据清单与清理、外联端点、密钥加密状态、浏览器隔离状态。',
      '新增显式“减弱动态效果”设置（跟随系统 / 始终开启 / 始终关闭），统一空态/加载/错误/离线组件与键盘焦点。',
      '新增一键脱敏诊断包与预填 GitHub Issue 反馈模板、内置更新日志。',
      '更新通道支持稳定版 / 抢先体验版双通道，并可指定 Release 资产下载。',
      '新增 GitHub Actions 可复现发布流水线（在线/离线/核心安装包 + SHA256SUMS + 可选代码签名）。'
    ]
  },
  {
    version: '2.0.0',
    date: '2026-12-25',
    title: 'VideoBox 2.0 Native Desktop Studio',
    items: [
      '全新 Spatial Glass 空间界面与 MEMORA 风格设计系统。',
      '抖音全内容形态解析与下载：视频 / 图文 / 长文章 / 2K · 4K 档位。',
      '内置浏览器广告拦截、元素拾取与规则管理中心。',
      'AI 总结、字幕工作台、音视频批处理与图片工具。',
      '自绘标题栏、系统托盘、全局快捷键与可拖动滑块。'
    ]
  }
];

export function getChangelog(): ChangelogEntry[] {
  try {
    const candidates = [
      path.join(app.getAppPath(), 'CHANGELOG.md'),
      path.resolve(app.getAppPath(), '..', 'CHANGELOG.md'),
      path.resolve(process.cwd(), 'CHANGELOG.md')
    ];
    const file = candidates.find((p) => fs.existsSync(p));
    if (!file) return FALLBACK_CHANGELOG;
    const md = fs.readFileSync(file, 'utf8');
    const entries: ChangelogEntry[] = [];
    let cur: ChangelogEntry | null = null;
    for (const raw of md.split(/\r?\n/)) {
      const line = raw.trim();
      const h = /^##\s+\[?v?(\d+\.\d+\.\d+[^\]]*)\]?\s*(?:[-—]\s*(\d{4}-\d{2}-\d{2}))?\s*(.*)$/.exec(line);
      if (h) {
        if (cur) entries.push(cur);
        cur = { version: h[1], date: h[2] || '', title: h[3] || '', items: [] };
        continue;
      }
      if (cur && /^[-*]\s+/.test(line)) cur.items.push(line.replace(/^[-*]\s+/, ''));
    }
    if (cur) entries.push(cur);
    return entries.length ? entries : FALLBACK_CHANGELOG;
  } catch {
    return FALLBACK_CHANGELOG;
  }
}

export async function openExternalSafe(url: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !/github\.com$/i.test(u.hostname)) {
      return { ok: false, error: '仅允许打开 GitHub 链接' };
    }
    await shell.openExternal(url);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}