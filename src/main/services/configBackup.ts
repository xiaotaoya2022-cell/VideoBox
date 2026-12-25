/**
 * 配置备份 / 恢复：
 * - 备份内容：非敏感设置（下载目录/清晰度/代理/外观/Dock/服务商地址与模型）、自定义提示词、去广告列表开关/手动与拾取规则/站点白名单；
 * - 明确不导出：API Key、AccessKey、cookies、parseServiceToken 等凭证，导入时也不接受这些字段；
 * - 恢复时只合并非敏感配置，不覆盖本机已有密钥与登录态。
 */
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import {
  DEFAULT_SHORTCUTS,
  QUALITY_PREF_OPTIONS,
  SHORTCUT_DEFS,
  type AppSettings,
  type DockNavItemConfig,
  type PromptTemplateRow,
  type ProviderCredential,
  type ProvidersConfig,
  type ShortcutConfig
} from '../../shared/types';
import { getSettings, updateSettings, defaultProviders } from './settings';
import { listPromptTemplates, upsertPromptTemplate } from './db';
import { exportAdblockSnapshot, importAdblockSnapshot, type AdblockBackupSnapshot } from './browserAdblock';

export const CONFIG_BACKUP_FORMAT = 'videobox-config-backup';
export const CONFIG_BACKUP_VERSION = 1;

export interface ConfigBackupFile {
  format: typeof CONFIG_BACKUP_FORMAT;
  version: number;
  appVersion: string;
  exportedAt: string;
  settings: Partial<AppSettings>;
  prompts: PromptTemplateRow[];
  adblock?: AdblockBackupSnapshot;
}

export interface ConfigBackupApplyResult {
  settingsApplied: boolean;
  promptsRestored: number;
  adblockApplied: boolean;
}

const BACKUP_KEYS = [
  'downloadDir',
  'maxDownloadQueue',
  'chunkConcurrency',
  'defaultQuality',
  'namingTemplate',
  'proxyMode',
  'proxyUrl',
  'proxyDomestic',
  'proxyInternational',
  'parseServiceUrl',
  'uiLang',
  'uiTheme',
  'closeToTray',
  'whisperModel',
  'asrCloudBaseUrl',
  'asrCloudModel',
  'llmBaseUrl',
  'llmModel',
  'activeLlmProvider',
  'providers',
  'dockConfig',
  'shortcuts'
] as const;

function scrubProxyUrl(raw: string): string {
  if (!raw) return '';
  try {
    // 去掉代理地址中的用户名/密码，避免凭证泄漏到备份文件
    const m = raw.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)?([^@/]+)@(.+)$/);
    if (m) return `${m[1] || ''}${m[3]}`;
  } catch {
    // ignore
  }
  return raw;
}

function sanitizeProviders(p?: ProvidersConfig): Partial<ProvidersConfig> {
  const out: Partial<ProvidersConfig> = {};
  if (!p || typeof p !== 'object') return out;
  const keys = Object.keys(defaultProviders()) as Array<keyof ProvidersConfig>;
  for (const k of keys) {
    const src = p[k];
    if (!src || typeof src !== 'object') continue;
    const clean: Partial<ProviderCredential> = {};
    if (typeof src.enabled === 'boolean') clean.enabled = src.enabled;
    if (typeof src.baseUrl === 'string') clean.baseUrl = src.baseUrl.slice(0, 500);
    if (typeof src.model === 'string') clean.model = src.model.slice(0, 200);
    if (typeof src.region === 'string') clean.region = src.region.slice(0, 100);
    out[k] = clean as unknown as ProviderCredential;
  }
  return out;
}

function sanitizeDockConfig(raw: unknown): DockNavItemConfig[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: DockNavItemConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== 'string' || !rec.id.trim()) continue;
    const subItems: Record<string, boolean> = {};
    if (rec.subItems && typeof rec.subItems === 'object') {
      for (const [k, v] of Object.entries(rec.subItems as Record<string, unknown>)) {
        if (typeof v === 'boolean') subItems[k] = v;
      }
    }
    out.push({
      id: rec.id,
      visible: rec.visible !== false,
      order: typeof rec.order === 'number' ? rec.order : out.length,
      ...(Object.keys(subItems).length > 0 ? { subItems } : {})
    });
  }
  return out.length > 0 ? out : undefined;
}

function buildSettingsBackup(settings: AppSettings): Partial<AppSettings> {
  const out: Record<string, unknown> = {
    downloadDir: settings.downloadDir,
    maxDownloadQueue: settings.maxDownloadQueue,
    chunkConcurrency: settings.chunkConcurrency,
    defaultQuality: settings.defaultQuality ?? 'best',
    namingTemplate: settings.namingTemplate,
    proxyMode: settings.proxyMode,
    proxyUrl: scrubProxyUrl(settings.proxyUrl || ''),
    proxyDomestic: settings.proxyDomestic,
    proxyInternational: settings.proxyInternational,
    parseServiceUrl: settings.parseServiceUrl,
    uiLang: settings.uiLang,
    uiTheme: settings.uiTheme,
    closeToTray: settings.closeToTray,
    whisperModel: settings.whisperModel,
    asrCloudBaseUrl: settings.asrCloudBaseUrl || '',
    asrCloudModel: settings.asrCloudModel || '',
    llmBaseUrl: settings.llmBaseUrl || '',
    llmModel: settings.llmModel || '',
    activeLlmProvider: settings.activeLlmProvider || 'custom',
    providers: sanitizeProviders(settings.providers),
    dockConfig: settings.dockConfig,
    shortcuts: { ...DEFAULT_SHORTCUTS, ...(settings.shortcuts || {}) }
  };
  // 只保留白名单字段
  const clean: Record<string, unknown> = {};
  for (const k of BACKUP_KEYS) {
    if (out[k] !== undefined) clean[k] = out[k];
  }
  return clean as unknown as Partial<AppSettings>;
}

export function buildConfigBackup(): ConfigBackupFile {
  const settings = getSettings();
  const prompts = listPromptTemplates().filter((p) => !p.isSystem);
  return {
    format: CONFIG_BACKUP_FORMAT,
    version: CONFIG_BACKUP_VERSION,
    appVersion: app.getVersion(),
    exportedAt: new Date().toISOString(),
    settings: buildSettingsBackup(settings),
    prompts: prompts.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      content: p.content,
      isSystem: false,
      isDefault: p.isDefault,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt
    })),
    adblock: exportAdblockSnapshot()
  };
}

export function writeConfigBackupFile(filePath: string): ConfigBackupFile {
  const backup = buildConfigBackup();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(backup, null, 2), 'utf-8');
  return backup;
}

function pickString(raw: unknown, max: number): string | undefined {
  return typeof raw === 'string' ? raw.slice(0, max) : undefined;
}

function pickBool(raw: unknown): boolean | undefined {
  return typeof raw === 'boolean' ? raw : undefined;
}

function buildSettingsPatch(raw: unknown, current: AppSettings): Partial<AppSettings> {
  if (!raw || typeof raw !== 'object') return {};
  const rec = raw as Record<string, unknown>;
  const patch: Partial<AppSettings> = {};

  const downloadDir = pickString(rec.downloadDir, 1000);
  if (downloadDir) patch.downloadDir = downloadDir;
  if (typeof rec.maxDownloadQueue === 'number' && Number.isFinite(rec.maxDownloadQueue)) {
    patch.maxDownloadQueue = Math.min(10, Math.max(1, Math.round(rec.maxDownloadQueue)));
  }
  if (typeof rec.chunkConcurrency === 'number' && Number.isFinite(rec.chunkConcurrency)) {
    patch.chunkConcurrency = Math.min(16, Math.max(1, Math.round(rec.chunkConcurrency)));
  }
  if (typeof rec.defaultQuality === 'string' && QUALITY_PREF_OPTIONS.some((o) => o.value === rec.defaultQuality)) {
    patch.defaultQuality = rec.defaultQuality as AppSettings['defaultQuality'];
  }
  const namingTemplate = pickString(rec.namingTemplate, 500);
  if (namingTemplate) patch.namingTemplate = namingTemplate;
  if (['none', 'system', 'http', 'socks5', 'manual'].includes(String(rec.proxyMode))) {
    patch.proxyMode = rec.proxyMode as AppSettings['proxyMode'];
  }
  const proxyUrl = pickString(rec.proxyUrl, 500);
  if (proxyUrl !== undefined) patch.proxyUrl = scrubProxyUrl(proxyUrl);
  if (typeof rec.proxyDomestic === 'boolean') patch.proxyDomestic = rec.proxyDomestic;
  if (typeof rec.proxyInternational === 'boolean') patch.proxyInternational = rec.proxyInternational;
  const parseServiceUrl = pickString(rec.parseServiceUrl, 500);
  if (parseServiceUrl) patch.parseServiceUrl = parseServiceUrl;
  const uiLang = pickString(rec.uiLang, 16);
  if (uiLang) patch.uiLang = uiLang;
  if (rec.uiTheme === 'dark' || rec.uiTheme === 'light') patch.uiTheme = rec.uiTheme;
  const closeToTray = pickBool(rec.closeToTray);
  if (closeToTray !== undefined) patch.closeToTray = closeToTray;
  const whisperModel = pickString(rec.whisperModel, 100);
  if (whisperModel) patch.whisperModel = whisperModel;
  const asrCloudBaseUrl = pickString(rec.asrCloudBaseUrl, 500);
  if (asrCloudBaseUrl !== undefined) patch.asrCloudBaseUrl = asrCloudBaseUrl;
  const asrCloudModel = pickString(rec.asrCloudModel, 200);
  if (asrCloudModel !== undefined) patch.asrCloudModel = asrCloudModel;
  const llmBaseUrl = pickString(rec.llmBaseUrl, 500);
  if (llmBaseUrl !== undefined) patch.llmBaseUrl = llmBaseUrl;
  const llmModel = pickString(rec.llmModel, 200);
  if (llmModel !== undefined) patch.llmModel = llmModel;
  const activeLlmProvider = pickString(rec.activeLlmProvider, 50);
  if (activeLlmProvider) patch.activeLlmProvider = activeLlmProvider;

  // 服务商：只恢复地址/模型/启用状态，保留本机已有密钥
  if (rec.providers && typeof rec.providers === 'object') {
    const imported = sanitizeProviders(rec.providers as ProvidersConfig);
    const merged = { ...(current.providers || defaultProviders()) } as ProvidersConfig;
    const keys = Object.keys(defaultProviders()) as Array<keyof ProvidersConfig>;
    for (const k of keys) {
      const src = imported[k];
      if (!src) continue;
      merged[k] = { ...(merged[k] || {}), ...src } as unknown as ProviderCredential;
    }
    patch.providers = merged;
  }
  const dockConfig = sanitizeDockConfig(rec.dockConfig);
  if (dockConfig) patch.dockConfig = dockConfig;
  if (rec.shortcuts && typeof rec.shortcuts === 'object') {
    const rawShortcuts = rec.shortcuts as Record<string, unknown>;
    const imported: Partial<ShortcutConfig> = {};
    for (const def of SHORTCUT_DEFS) {
      const v = rawShortcuts[def.id];
      if (typeof v === 'string') imported[def.id] = v.slice(0, 64);
    }
    if (Object.keys(imported).length > 0) {
      patch.shortcuts = { ...(current.shortcuts || {}), ...imported };
    }
  }
  return patch;
}

export async function applyConfigBackup(raw: unknown): Promise<ConfigBackupApplyResult> {
  if (!raw || typeof raw !== 'object') throw new Error('备份文件格式不正确');
  const rec = raw as Record<string, unknown>;
  if (rec.format !== CONFIG_BACKUP_FORMAT) throw new Error('不是 VideoBox 配置文件备份');
  if (typeof rec.version !== 'number' || rec.version > CONFIG_BACKUP_VERSION) {
    throw new Error('备份文件版本高于当前软件支持的版本');
  }
  const current = getSettings();
  const settingsPatch = buildSettingsPatch(rec.settings, current);
  const settingsApplied = Object.keys(settingsPatch).length > 0;
  if (settingsApplied) updateSettings(settingsPatch);

  let promptsRestored = 0;
  if (Array.isArray(rec.prompts)) {
    for (const rawPrompt of rec.prompts) {
      if (!rawPrompt || typeof rawPrompt !== 'object') continue;
      const p = rawPrompt as Record<string, unknown>;
      const name = pickString(p.name, 120)?.trim();
      const content = pickString(p.content, 16000)?.trim();
      if (!name || !content) continue;
      const rawId = typeof p.id === 'string' ? p.id : '';
      const id = /^custom-[A-Za-z0-9_-]{1,40}$/.test(rawId) ? rawId : `custom-${Math.random().toString(36).slice(2, 10)}`;
      upsertPromptTemplate({
        id,
        name,
        description: pickString(p.description, 400) || '',
        content,
        isSystem: false,
        isDefault: p.isDefault === true
      });
      promptsRestored += 1;
    }
  }

  let adblockApplied = false;
  if (rec.adblock && typeof rec.adblock === 'object') {
    await importAdblockSnapshot(rec.adblock);
    adblockApplied = true;
  }
  return { settingsApplied, promptsRestored, adblockApplied };
}

export function readConfigBackupFile(filePath: string): unknown {
  const text = fs.readFileSync(filePath, 'utf-8');
  if (text.length > 5 * 1024 * 1024) throw new Error('备份文件过大');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('备份文件不是有效的 JSON');
  }
}