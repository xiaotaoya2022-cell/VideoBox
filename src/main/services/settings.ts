/**
 * 设置服务：《实施规范》§8 默认值清单落地。SQLite settings 表持久化，读取时合并默认值。
 */
import * as os from 'os';
import * as path from 'path';
import { app } from 'electron';
import { getSetting, setSetting } from './db';
import type { AppSettings } from '../../shared/types';
import { DEFAULT_NAMING_TEMPLATE } from '../../shared/types';

let cached: AppSettings | null = null;

export function defaultSettings(): AppSettings {
  return {
    downloadDir: path.join(os.homedir(), 'Downloads', 'VideoBox'),
    tempDir: path.join(app.getPath('userData'), 'tmp'),
    maxDownloadQueue: 3,
    chunkConcurrency: 4,
    namingTemplate: DEFAULT_NAMING_TEMPLATE,
    proxyMode: 'system',
    proxyUrl: '',
    proxyDomestic: true,
    proxyInternational: true,
    parseServiceUrl: 'http://127.0.0.1:8721',
    parseServiceToken: 'videobox-local',
    uiLang: 'zh-CN',
    uiTheme: 'dark',
    cookies: {},
    whisperModel: 'base',
    asrCloudBaseUrl: '',
    asrCloudApiKey: '',
    asrCloudModel: '',
    llmBaseUrl: '',
    llmApiKey: '',
    llmModel: ''
  };
}

function parseOr(defaults: AppSettings): AppSettings {
  const out = { ...defaults };
  const raw = getSetting('app_settings');
  if (raw) {
    try {
      const stored = JSON.parse(raw) as Partial<AppSettings>;
      Object.assign(out, stored);
    } catch {
      // 存量损坏时回退默认值
    }
  }
  if (out.maxDownloadQueue < 1) out.maxDownloadQueue = 1;
  if (out.maxDownloadQueue > 10) out.maxDownloadQueue = 10;
  if (out.chunkConcurrency < 1) out.chunkConcurrency = 1;
  if (out.chunkConcurrency > 16) out.chunkConcurrency = 16;
  return out;
}

export function getSettings(): AppSettings {
  if (!cached) cached = parseOr(defaultSettings());
  const out = cached;
  // E2E 专用钩子：自动化测试用环境变量覆盖手动代理（不写入数据库）
  const e2eProxy = process.env.VIDEOBOX_E2E_PROXY;
  if (e2eProxy) {
    return { ...out, proxyMode: 'manual' as const, proxyUrl: e2eProxy };
  }
  // E2E 专用钩子：LLM 指向本地 mock（验证 OpenAI 兼容全链路）
  const e2eLlm = process.env.VIDEOBOX_E2E_LLM;
  if (e2eLlm) {
    return {
      ...out,
      llmBaseUrl: e2eLlm,
      llmApiKey: 'e2e-key',
      llmModel: 'mock-model'
    };
  }
  return out;
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const cur = getSettings();
  const next: AppSettings = { ...cur, ...patch };
  next.maxDownloadQueue = Math.min(10, Math.max(1, Math.floor(next.maxDownloadQueue)));
  next.chunkConcurrency = Math.min(16, Math.max(1, Math.floor(next.chunkConcurrency)));
  setSetting('app_settings', JSON.stringify(next));
  cached = next;
  return next;
}

export function resetSettingsCache(): void {
  cached = null;
}
