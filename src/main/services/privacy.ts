/**
 * 隐私与安全透明中心：本地数据清单与清理、外联域名清单、密钥存储状态、浏览器隔离状态。
 */
import { app, safeStorage, session } from 'electron';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type {
  PrivacyClearResult,
  PrivacyClearTarget,
  PrivacyDataEntry,
  PrivacyExternalEndpoint,
  PrivacyReport
} from '../../shared/types';
import { getSetting, clearFinishedTasks } from './db';
import { getSettings } from './settings';
import { getAdblockState, CAPTURE_PARTITION } from './browserAdblock';
import { workerManager } from './worker';

function walkStats(dir: string): { size: number; files: number } {
  let size = 0;
  let files = 0;
  let visited = 0;
  const stack = [dir];
  while (stack.length && visited < 20000) {
    const cur = stack.pop()!;
    visited += 1;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(cur, e.name);
      try {
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) stack.push(p);
        else if (e.isFile()) {
          files += 1;
          size += fs.statSync(p).size;
        }
      } catch {
        // ignore
      }
    }
  }
  return { size, files };
}

function entry(
  key: string,
  label: string,
  p: string,
  clearable: boolean,
  note: string
): PrivacyDataEntry {
  let exists = false;
  let sizeBytes = 0;
  let files = 0;
  try {
    exists = fs.existsSync(p);
    if (exists) {
      const st = fs.statSync(p);
      if (st.isDirectory()) {
        const r = walkStats(p);
        sizeBytes = r.size;
        files = r.files;
      } else {
        sizeBytes = st.size;
        files = 1;
      }
    }
  } catch {
    // ignore
  }
  return { key, label, path: p, exists, sizeBytes, files, clearable, note };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.replace(/^https?:\/\//i, '').split('/')[0] || '';
  }
}

function collectEndpoints(): PrivacyExternalEndpoint[] {
  const out: PrivacyExternalEndpoint[] = [];
  const s = getSettings();
  const seen = new Set<string>();
  const push = (ep: PrivacyExternalEndpoint): void => {
    const k = `${ep.category}|${ep.host}|${ep.purpose}`;
    if (!ep.host || seen.has(k)) return;
    seen.add(k);
    out.push(ep);
  };
  push({
    host: 'api.github.com',
    purpose: '检查更新（读取 Release 元数据）',
    dataSent: '仅版本号 UA 与通道参数，不上传本地数据',
    category: 'update',
    enabled: true
  });
  push({
    host: 'github.com',
    purpose: '打开发布页 / 下载更新安装包',
    dataSent: '浏览器式下载请求，不上传本地数据',
    category: 'update',
    enabled: true
  });
  push({
    host: 'raw.githubusercontent.com / cdn.jsdelivr.net',
    purpose: '更新内置浏览器去广告过滤规则',
    dataSent: '仅规则列表 GET 请求，不上传本地数据',
    category: 'adblock',
    enabled: true
  });
  if (s.parseServiceUrl) {
    push({
      host: hostOf(s.parseServiceUrl),
      purpose: '本地解析桥接服务（yt-dlp / 抖音解析）',
      dataSent: '仅提交待解析的分享链接；默认仅监听本机',
      category: 'parse',
      enabled: true
    });
  }
  const providers = s.providers;
  if (providers) {
    const labels: Record<string, string> = {
      aliyun: '阿里云百炼',
      volcengine: '火山方舟',
      openai: 'OpenAI',
      gemini: 'Google Gemini',
      deepseek: 'DeepSeek',
      claude: 'Anthropic Claude',
      ollama: '本地 Ollama'
    };
    for (const [key, cred] of Object.entries(providers)) {
      if (!cred || !cred.enabled || !cred.baseUrl) continue;
      const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)/i.test(cred.baseUrl);
      push({
        host: hostOf(cred.baseUrl),
        purpose: `AI 能力 · ${labels[key] ?? key}（总结 / 翻译 / 问答 / 识图）`,
        dataSent: isLocal ? '仅发送至本机模型服务' : '发送请求所选中的字幕/文案文本与提示词',
        category: 'ai',
        enabled: true
      });
    }
  }
  if (s.llmBaseUrl && s.llmApiKey) {
    const h = hostOf(s.llmBaseUrl);
    if (!out.some((x) => x.category === 'ai' && x.host === h)) {
      push({
        host: h,
        purpose: 'AI 能力 · 自定义大模型接口',
        dataSent: '发送请求所选中的字幕/文案文本与提示词',
        category: 'ai',
        enabled: true
      });
    }
  }
  return out;
}

function collectSecrets(): PrivacyReport['secrets'] {
  const s = getSettings();
  let raw = '';
  try {
    raw = getSetting('app_settings') || '';
  } catch {
    raw = '';
  }
  let encryptedStored = false;
  let plaintextLegacyCount = 0;
  try {
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const check = (v: unknown): void => {
      if (typeof v !== 'string' || !v) return;
      if (v.startsWith('enc:v1:')) encryptedStored = true;
      else if (v.length >= 8) plaintextLegacyCount += 1;
    };
    check(parsed.llmApiKey);
    check(parsed.asrCloudApiKey);
    const prov = parsed.providers as Record<string, Record<string, unknown>> | undefined;
    if (prov) {
      for (const cred of Object.values(prov)) {
        check(cred?.apiKey);
        check(cred?.accessKeyId);
        check(cred?.accessKeySecret);
      }
    }
  } catch {
    // ignore
  }
  const labels: Array<{ key: string; label: string }> = [
    { key: 'aliyun', label: '阿里云百炼' },
    { key: 'volcengine', label: '火山方舟' },
    { key: 'openai', label: 'OpenAI' },
    { key: 'gemini', label: 'Gemini' },
    { key: 'deepseek', label: 'DeepSeek' },
    { key: 'claude', label: 'Claude' },
    { key: 'ollama', label: 'Ollama' }
  ];
  const providers = labels.map(({ key, label }) => {
    const cred = s.providers?.[key as keyof NonNullable<typeof s.providers>];
    return {
      key,
      label,
      enabled: Boolean(cred?.enabled),
      hasKey: Boolean(cred?.apiKey || cred?.accessKeyId || cred?.accessKeySecret),
      model: cred?.model || ''
    };
  });
  return {
    safeStorageAvailable: (() => {
      try {
        return safeStorage.isEncryptionAvailable();
      } catch {
        return false;
      }
    })(),
    encryptedStored,
    plaintextLegacyCount,
    configuredProviders: providers,
    cookiesStored: Object.values(s.cookies || {}).filter((v) => Boolean(v)).length,
    parseServiceTokenStored: Boolean(s.parseServiceToken)
  };
}

function collectBrowser(): PrivacyReport['browser'] {
  let adblockEnabled = true;
  let customRules = 0;
  let whitelist = 0;
  try {
    const st = getAdblockState();
    adblockEnabled = st.enabled;
    customRules = st.counts.total;
    whitelist = st.whitelist.length;
  } catch {
    // ignore
  }
  return {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: false,
    webSecurity: true,
    adblockEnabled,
    adblockCustomRules: customRules,
    adblockWhitelist: whitelist,
    sessionPartition: CAPTURE_PARTITION
  };
}

export function getPrivacyReport(): PrivacyReport {
  const s = getSettings();
  const userData = app.getPath('userData');
  const downloadDir = s.downloadDir;
  const dataEntries: PrivacyDataEntry[] = [
    entry('userData', '应用数据目录（SQLite 数据库 / 配置 / 密钥密文）', userData, false, '包含设置与任务记录，删除会重置全部配置'),
    entry('temp', '临时文件与转码缓存', s.tempDir, true, '可安全清理，不影响已下载文件与配置'),
    entry('logs', '运行日志', app.getPath('logs'), true, '可安全清理，仅用于问题排查'),
    entry('diagnostics', '诊断包与反馈文件', path.join(downloadDir, 'diagnostics'), true, '可安全清理'),
    entry('downloads', '下载目录', downloadDir, false, '你的媒体文件，本工具不会自动删除'),
    entry('browser', '内置浏览器会话与去广告缓存', path.join(userData, 'Partitions', 'videobox-browser'), true, '可在下方单独清除浏览器缓存与登录态')
  ];
  let worker = { available: false, running: false, journalPath: '', pendingJobs: 0 };
  try {
    const ws = workerManager.status();
    worker = { available: ws.available, running: ws.running, journalPath: ws.journalPath, pendingJobs: ws.pendingJobs };
  } catch {
    // ignore
  }
  return {
    generatedAt: Date.now(),
    appVersion: app.getVersion(),
    dataEntries,
    endpoints: collectEndpoints(),
    secrets: collectSecrets(),
    browser: collectBrowser(),
    worker
  };
}

function safeRemoveDirContents(dir: string): { freed: number; ok: boolean } {
  let freed = 0;
  try {
    const resolved = path.resolve(dir);
    const forbidden = new Set([path.parse(resolved).root.toLowerCase(), os.homedir().toLowerCase(), app.getPath('userData').toLowerCase()]);
    if (forbidden.has(resolved.toLowerCase())) return { freed: 0, ok: false };
    if (!fs.existsSync(resolved)) return { freed: 0, ok: true };
    freed = walkStats(resolved).size;
    for (const name of fs.readdirSync(resolved)) {
      try {
        fs.rmSync(path.join(resolved, name), { recursive: true, force: true });
      } catch {
        // ignore locked files
      }
    }
    return { freed, ok: true };
  } catch {
    return { freed, ok: false };
  }
}

export async function clearPrivacyTarget(target: PrivacyClearTarget): Promise<PrivacyClearResult> {
  const s = getSettings();
  try {
    if (target === 'temp') {
      const r = safeRemoveDirContents(s.tempDir);
      return { ok: r.ok, freedBytes: r.freed, message: r.ok ? '临时文件与转码缓存已清理' : '无法清理临时目录' };
    }
    if (target === 'logs') {
      const r = safeRemoveDirContents(app.getPath('logs'));
      return { ok: r.ok, freedBytes: r.freed, message: r.ok ? '运行日志已清理' : '无法清理日志目录' };
    }
    if (target === 'diagnostics') {
      const r = safeRemoveDirContents(path.join(s.downloadDir, 'diagnostics'));
      return { ok: r.ok, freedBytes: r.freed, message: r.ok ? '诊断包与反馈文件已清理' : '无法清理诊断目录' };
    }
    if (target === 'browser') {
      const ses = session.fromPartition(CAPTURE_PARTITION);
      await ses.clearCache();
      await ses.clearStorageData();
      await ses.clearAuthCache();
      return { ok: true, freedBytes: 0, message: '内置浏览器缓存与登录态已清除' };
    }
    if (target === 'finishedDownloads') {
      const n = clearFinishedTasks();
      return { ok: true, freedBytes: 0, message: `已清理 ${n} 条已结束下载记录（不会删除磁盘文件）` };
    }
    return { ok: false, freedBytes: 0, message: '未知清理目标' };
  } catch (e) {
    return { ok: false, freedBytes: 0, message: e instanceof Error ? e.message : String(e) };
  }
}