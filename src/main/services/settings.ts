/**
 * 设置服务：SQLite settings 表持久化，凭证支持 Electron safeStorage 本地加密。
 */
import * as os from 'os';
import * as path from 'path';
import { app, safeStorage } from 'electron';
import { getSetting, setSetting } from './db';
import type { AppSettings, DockNavItemConfig, ProvidersConfig } from '../../shared/types';
import { DEFAULT_NAMING_TEMPLATE, DEFAULT_SHORTCUTS } from '../../shared/types';

let cached: AppSettings | null = null;

export function defaultProviders(): ProvidersConfig {
  return {
    aliyun: {
      enabled: false,
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      apiKey: '',
      accessKeyId: '',
      accessKeySecret: '',
      region: 'cn-beijing',
      model: 'qwen-plus'
    },
    volcengine: {
      enabled: false,
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      apiKey: '',
      accessKeyId: '',
      accessKeySecret: '',
      region: 'cn-north-1',
      model: ''
    },
    openai: {
      enabled: false,
      baseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o-mini'
    },
    gemini: {
      enabled: false,
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: '',
      model: 'gemini-2.5-flash'
    },
    deepseek: {
      enabled: false,
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-chat'
    },
    claude: {
      enabled: false,
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: '',
      model: 'claude-3-5-sonnet-latest'
    },
    ollama: {
      enabled: false,
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: 'ollama',
      model: 'qwen2.5:7b'
    }
  };
}

export function defaultDockConfig(): DockNavItemConfig[] {
  return [
    { id: 'home', visible: true, order: 0 },
    { id: 'downloader', visible: true, order: 1 },
    { id: 'summary', visible: true, order: 2 },
    { id: 'subtitle', visible: true, order: 3 },
    { id: 'avtools', visible: true, order: 4 },
    { id: 'imagetools', visible: true, order: 5 },
    { id: 'copywriting', visible: true, order: 6 },
    { id: 'assets', visible: true, order: 7 },
    { id: 'settings', visible: true, order: 8 }
  ];
}

export function defaultSettings(): AppSettings {
  return {
    downloadDir: path.join(os.homedir(), 'Downloads', 'VideoBox'),
    tempDir: path.join(app.getPath('userData'), 'tmp'),
    maxDownloadQueue: 3,
    chunkConcurrency: 4,
    defaultQuality: 'best',
    namingTemplate: DEFAULT_NAMING_TEMPLATE,
    proxyMode: 'system',
    proxyUrl: '',
    proxyDomestic: true,
    proxyInternational: true,
    parseServiceUrl: 'http://127.0.0.1:8721',
    parseServiceToken: 'videobox-local',
    uiLang: 'zh-CN',
    uiTheme: 'light',
    closeToTray: true,
    cookies: {},
    whisperModel: 'base',
    asrCloudBaseUrl: '',
    asrCloudApiKey: '',
    asrCloudModel: '',
    llmBaseUrl: '',
    llmApiKey: '',
    llmModel: '',
    activeLlmProvider: 'custom',
    providers: defaultProviders(),
    dockConfig: defaultDockConfig(),
    shortcuts: { ...DEFAULT_SHORTCUTS },
    reduceMotion: 'system',
    updateChannel: 'stable',
    autoCheckUpdates: true,
    githubFeedbackToken: ''
  };
}

const ENC_PREFIX = 'enc:v1:';

function encryptSecret(val: string | undefined): string {
  if (!val) return '';
  if (val.startsWith(ENC_PREFIX)) return val;
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return ENC_PREFIX + safeStorage.encryptString(val).toString('base64');
    }
  } catch {
    // fallback plain in non-GUI headless test environment
  }
  return val;
}

function decryptSecret(val: string | undefined): string {
  if (!val) return '';
  if (!val.startsWith(ENC_PREFIX)) return val;
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(val.slice(ENC_PREFIX.length), 'base64'));
    }
  } catch {
    return '';
  }
  return '';
}

function transformSecrets(settings: AppSettings, mode: 'encrypt' | 'decrypt'): AppSettings {
  const fn = mode === 'encrypt' ? encryptSecret : decryptSecret;
  const copy: AppSettings = {
    ...settings,
    asrCloudApiKey: fn(settings.asrCloudApiKey),
    llmApiKey: fn(settings.llmApiKey),
    githubFeedbackToken: fn(settings.githubFeedbackToken)
  };
  if (settings.providers) {
    const p: ProvidersConfig = { ...defaultProviders(), ...settings.providers };
    const outP = { ...p };
    (Object.keys(outP) as Array<keyof ProvidersConfig>).forEach((k) => {
      outP[k] = {
        ...outP[k],
        apiKey: fn(outP[k].apiKey),
        accessKeyId: fn(outP[k].accessKeyId),
        accessKeySecret: fn(outP[k].accessKeySecret)
      };
    });
    copy.providers = outP;
  }
  return copy;
}

function mergeProviders(stored?: Partial<ProvidersConfig>): ProvidersConfig {
  const base = defaultProviders();
  if (!stored) return base;
  const out = { ...base };
  (Object.keys(base) as Array<keyof ProvidersConfig>).forEach((k) => {
    if (stored[k]) out[k] = { ...base[k], ...stored[k] };
  });
  return out;
}

const SETTINGS_SCHEMA_VERSION = 2;
const MIGRATION_KEY = '__settings_schema_version';

function migrateDockConfig(stored: DockNavItemConfig[]): DockNavItemConfig[] {
  const hasAssets = stored.some((i) => i.id === 'assets');
  if (hasAssets) return stored;
  return defaultDockConfig();
}

function parseOr(defaults: AppSettings): AppSettings {
  const out = { ...defaults };
  const raw = getSetting('app_settings');
  if (raw) {
    try {
      const stored = JSON.parse(raw) as Partial<AppSettings>;
      Object.assign(out, stored);
      out.providers = mergeProviders(stored.providers);
      if (!Array.isArray(stored.dockConfig) || stored.dockConfig.length === 0) {
        out.dockConfig = defaultDockConfig();
      } else {
        try {
          const ver = Number(getSetting(MIGRATION_KEY) || 0);
          if (ver < SETTINGS_SCHEMA_VERSION) {
            out.dockConfig = migrateDockConfig(stored.dockConfig);
            setSetting(MIGRATION_KEY, String(SETTINGS_SCHEMA_VERSION));
          }
        } catch {
          // ignore migration failure
        }
      }
    } catch {
      // ignore corrupted store
    }
  }
  if (out.reduceMotion !== 'system' && out.reduceMotion !== 'on' && out.reduceMotion !== 'off') {
    out.reduceMotion = 'system';
  }
  if (out.updateChannel !== 'stable' && out.updateChannel !== 'beta') out.updateChannel = 'stable';
  if (out.autoCheckUpdates === undefined) out.autoCheckUpdates = true;
  if (out.maxDownloadQueue < 1) out.maxDownloadQueue = 1;
  if (out.maxDownloadQueue > 10) out.maxDownloadQueue = 10;
  if (out.chunkConcurrency < 1) out.chunkConcurrency = 1;
  if (out.chunkConcurrency > 16) out.chunkConcurrency = 16;
  return transformSecrets(out, 'decrypt');
}

export function getSettings(): AppSettings {
  if (!cached) cached = parseOr(defaultSettings());
  const out = cached;
  const e2eProxy = process.env.VIDEOBOX_E2E_PROXY;
  if (e2eProxy) {
    return { ...out, proxyMode: 'http', proxyUrl: e2eProxy };
  }
  const e2eLlm = process.env.VIDEOBOX_E2E_LLM;
  if (e2eLlm) {
    return {
      ...out,
      llmBaseUrl: e2eLlm,
      llmApiKey: 'e2e-key',
      llmModel: 'mock-model',
      activeLlmProvider: 'custom'
    };
  }
  return out;
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const cur = getSettings();
  const next: AppSettings = {
    ...cur,
    ...patch,
    providers: patch.providers ? mergeProviders({ ...cur.providers, ...patch.providers }) : cur.providers ?? defaultProviders(),
    dockConfig: patch.dockConfig ?? cur.dockConfig ?? defaultDockConfig()
  };
  next.maxDownloadQueue = Math.min(10, Math.max(1, Math.floor(next.maxDownloadQueue)));
  next.chunkConcurrency = Math.min(16, Math.max(1, Math.floor(next.chunkConcurrency)));
  const encrypted = transformSecrets(next, 'encrypt');
  setSetting('app_settings', JSON.stringify(encrypted));
  cached = next;
  return next;
}

export function resetSettingsCache(): void {
  cached = null;
}
