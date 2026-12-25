/**
 * 内置浏览器广告拦截服务（Ghostery AdBlocker for Electron）：
 * - 使用高星开源项目 ghostery/adblocker（MPL-2.0）的 Electron 封装；
 * - 本地打包 EasyList / EasyPrivacy / uBlock Origin / EasyList China / AdGuard Chinese 等规则；
 * - 支持默认列表开关、手动过滤规则、元素拾取规则、全局开关（默认开启）；
 * - 规则保存在 userData/browser-adblock.json，过滤引擎序列化缓存到 userData/adblock-engine.bin；
 * - 变更后按队列重建引擎并重新注册到内置浏览器会话（persist:videobox-browser）。
 */
import { BrowserWindow, app, ipcMain, session, type Session } from 'electron';
import { ElectronBlocker } from '@ghostery/adblocker-electron';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  IPC,
  type AdblockListState,
  type AdblockRuleState,
  type AdblockUiState,
  type AdblockUpdateResponse,
  type AdblockUpdateResult
} from '../../shared/types';

export const CAPTURE_PARTITION = 'persist:videobox-browser';
const CACHE_VERSION = 'vb-adblock-v1';
const FILTER_CONFIG = {
  loadCosmeticFilters: true,
  loadNetworkFilters: true,
  loadCSPFilters: true,
  loadExtendedSelectors: true,
  enableMutationObserver: true,
  guessRequestTypeFromUrl: true
};

interface AdblockListDef {
  id: string;
  name: string;
  desc: string;
  group: AdblockListState['group'];
  files: string[];
}

const LIST_DEFS: AdblockListDef[] = [
  {
    id: 'easylist',
    name: 'EasyList',
    desc: '国际通用广告过滤主规则',
    group: 'core',
    files: ['easylist.txt']
  },
  {
    id: 'easyprivacy',
    name: 'EasyPrivacy',
    desc: '隐私追踪、统计与埋点脚本拦截',
    group: 'privacy',
    files: ['easyprivacy.txt']
  },
  {
    id: 'ublock',
    name: 'uBlock Origin Filters',
    desc: 'uBO 核心规则、快速修复与防破坏规则',
    group: 'core',
    files: [
      'ublock-filters.txt',
      'ublock-quick-fixes.txt',
      'ublock-unbreak.txt',
      'ublock-filters-2020.txt',
      'ublock-filters-2021.txt',
      'ublock-filters-2022.txt',
      'ublock-filters-2023.txt',
      'ublock-filters-2024.txt'
    ]
  },
  {
    id: 'ublock-badware',
    name: 'uBlock Badware & Privacy',
    desc: '恶意软件域名、资源滥用与隐私增强',
    group: 'privacy',
    files: ['ublock-badware.txt', 'ublock-resource-abuse.txt', 'ublock-privacy.txt', 'serverlist.txt']
  },
  {
    id: 'easylistchina',
    name: 'EasyList China',
    desc: '国内网站中文广告规则（百度/视频站等）',
    group: 'china',
    files: ['easylistchina.txt']
  },
  {
    id: 'adguard-china',
    name: 'AdGuard Chinese',
    desc: 'AdGuard 中文过滤器，增强国内站点拦截',
    group: 'china',
    files: ['adguard-china.txt']
  },
  {
    id: 'cookie',
    name: 'Cookie 弹窗清理',
    desc: 'Cookie 同意弹窗与隐私提示清理',
    group: 'annoyance',
    files: ['easylist-cookie.txt']
  },
  {
    id: 'annoyances',
    name: 'Annoyances 烦人元素',
    desc: '悬浮按钮、弹窗、社交插件等页面干扰',
    group: 'annoyance',
    files: ['ublock-annoyances-others.txt', 'ublock-annoyances-cookies.txt']
  }
];

interface AdblockConfigFile {
  enabled: boolean;
  lists: Record<string, boolean>;
  customRules: AdblockRuleState[];
  /** 站点白名单：命中的域名停用广告拦截 */
  whitelist: string[];
  /** 最近一次在线更新过滤列表的时间戳 */
  listsUpdatedAt?: number;
  /** 在线更新版本标记，参与过滤引擎缓存签名 */
  listsRevision?: string;
}

function defaultConfig(): AdblockConfigFile {
  return {
    enabled: true,
    lists: Object.fromEntries(LIST_DEFS.map((l) => [l.id, true])),
    customRules: [],
    whitelist: []
  };
}

/** 在线更新来源（GitHub 开源过滤列表，与打包内置版本同源） */
const REMOTE_UPDATE_SOURCES: Array<{ name: string; urls: string[] }> = (() => {
  const RAW = 'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets';
  const RAW_EL = 'https://raw.githubusercontent.com/easylist/easylistchina/master';
  const RAW_AG = 'https://raw.githubusercontent.com/AdguardTeam/AdguardFilters/master/ChineseFilter/sections';
  const agParts = [
    'adservers.txt',
    'adservers_firstparty.txt',
    'general_url.txt',
    'general_elemhide.txt',
    'specific.txt',
    'antiadblock.txt',
    'general_extensions.txt'
  ];
  return [
    { name: 'easylist.txt', urls: [`${RAW}/easylist/easylist.txt`] },
    { name: 'easyprivacy.txt', urls: [`${RAW}/easylist/easyprivacy.txt`] },
    { name: 'easylist-cookie.txt', urls: [`${RAW}/easylist/easylist-cookie.txt`] },
    { name: 'ublock-filters.txt', urls: [`${RAW}/ublock-origin/filters.txt`] },
    { name: 'ublock-privacy.txt', urls: [`${RAW}/ublock-origin/privacy.txt`] },
    { name: 'ublock-badware.txt', urls: [`${RAW}/ublock-origin/badware.txt`] },
    { name: 'ublock-quick-fixes.txt', urls: [`${RAW}/ublock-origin/quick-fixes.txt`] },
    { name: 'ublock-resource-abuse.txt', urls: [`${RAW}/ublock-origin/resource-abuse.txt`] },
    { name: 'ublock-unbreak.txt', urls: [`${RAW}/ublock-origin/unbreak.txt`] },
    { name: 'ublock-filters-2020.txt', urls: [`${RAW}/ublock-origin/filters-2020.txt`] },
    { name: 'ublock-filters-2021.txt', urls: [`${RAW}/ublock-origin/filters-2021.txt`] },
    { name: 'ublock-filters-2022.txt', urls: [`${RAW}/ublock-origin/filters-2022.txt`] },
    { name: 'ublock-filters-2023.txt', urls: [`${RAW}/ublock-origin/filters-2023.txt`] },
    { name: 'ublock-filters-2024.txt', urls: [`${RAW}/ublock-origin/filters-2024.txt`] },
    { name: 'serverlist.txt', urls: [`${RAW}/peter-lowe/serverlist.txt`] },
    { name: 'ublock-annoyances-others.txt', urls: [`${RAW}/ublock-origin/annoyances-others.txt`] },
    { name: 'ublock-annoyances-cookies.txt', urls: [`${RAW}/ublock-origin/annoyances-cookies.txt`] },
    { name: 'resources.json', urls: [`${RAW}/ublock-origin/resources.json`] },
    { name: 'easylistchina.txt', urls: [`${RAW_EL}/easylistchina.txt`] },
    { name: 'adguard-china.txt', urls: agParts.map((p) => `${RAW_AG}/${p}`) }
  ];
})();

let config: AdblockConfigFile | null = null;
let blocker: ElectronBlocker | null = null;
let engineReady = false;
let initPromise: Promise<void> | null = null;
let opQueue: Promise<unknown> = Promise.resolve();
const listCountCache = new Map<string, number>();

function configFile(): string {
  return path.join(app.getPath('userData'), 'browser-adblock.json');
}
function cacheFile(): string {
  return path.join(app.getPath('userData'), 'adblock-engine.bin');
}
function cacheMetaFile(): string {
  return path.join(app.getPath('userData'), 'adblock-engine-meta.json');
}
function listsDir(): string {
  const candidates = [
    path.join(process.resourcesPath || '', 'adblock-lists'),
    path.join(app.getAppPath(), 'adblock-lists'),
    path.join(__dirname, '..', '..', '..', 'adblock-lists')
  ];
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(path.join(p, 'easylist.txt'))) return p;
    } catch {
      // ignore
    }
  }
  return candidates[1];
}

/** 在线更新后的过滤列表目录（优先于安装包内置列表读取） */
function updatedListsDir(): string {
  return path.join(app.getPath('userData'), 'adblock-lists');
}

function normalizeRuleState(raw: unknown): AdblockRuleState | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.rule !== 'string' || !rec.rule.trim()) return null;
  const source = rec.source === 'picked' ? 'picked' : 'manual';
  return {
    id: typeof rec.id === 'string' && rec.id ? rec.id : crypto.randomUUID(),
    rule: rec.rule.trim().slice(0, 2000),
    enabled: rec.enabled !== false,
    source,
    domain: typeof rec.domain === 'string' ? rec.domain : undefined,
    selector: typeof rec.selector === 'string' ? rec.selector : undefined,
    createdAt: typeof rec.createdAt === 'number' ? rec.createdAt : Date.now()
  };
}

function loadConfig(): AdblockConfigFile {
  const base = defaultConfig();
  try {
    if (!fs.existsSync(configFile())) return base;
    const raw = JSON.parse(fs.readFileSync(configFile(), 'utf-8')) as Record<string, unknown>;
    const enabled = raw.enabled !== false;
    const lists = { ...base.lists };
    if (raw.lists && typeof raw.lists === 'object') {
      for (const def of LIST_DEFS) {
        const v = (raw.lists as Record<string, unknown>)[def.id];
        if (typeof v === 'boolean') lists[def.id] = v;
      }
    }
    const rulesRaw = Array.isArray(raw.customRules) ? raw.customRules : [];
    const customRules: AdblockRuleState[] = [];
    for (const r of rulesRaw) {
      const norm = normalizeRuleState(r);
      if (norm && !customRules.some((x) => x.rule === norm.rule)) customRules.push(norm);
    }
    const whitelist: string[] = [];
    if (Array.isArray(raw.whitelist)) {
      for (const d of raw.whitelist) {
        const norm = normalizeDomain(d);
        if (norm && !whitelist.includes(norm)) whitelist.push(norm);
      }
    }
    const listsUpdatedAt =
      typeof raw.listsUpdatedAt === 'number' && Number.isFinite(raw.listsUpdatedAt) ? raw.listsUpdatedAt : undefined;
    const listsRevision = typeof raw.listsRevision === 'string' && raw.listsRevision ? raw.listsRevision : undefined;
    return { enabled, lists, customRules, whitelist, listsUpdatedAt, listsRevision };
  } catch {
    return base;
  }
}

function getConfig(): AdblockConfigFile {
  if (!config) config = loadConfig();
  return config;
}

function persistConfig(): void {
  try {
    const file = configFile();
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(getConfig(), null, 2), 'utf-8');
    fs.renameSync(tmp, file);
  } catch {
    // 写盘失败不阻断拦截功能
  }
}

function readListFile(name: string): string {
  // 1) 优先读取在线更新目录；单文件缺失时回退到安装包内置版本
  try {
    const updated = path.join(updatedListsDir(), name);
    if (fs.existsSync(updated)) return fs.readFileSync(updated, 'utf-8');
  } catch {
    // ignore
  }
  try {
    return fs.readFileSync(path.join(listsDir(), name), 'utf-8');
  } catch {
    return '';
  }
}

function listRuleCount(def: AdblockListDef): number {
  const cached = listCountCache.get(def.id);
  if (cached !== undefined) return cached;
  let count = 0;
  for (const file of def.files) {
    const text = readListFile(file);
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('!') || t.startsWith('[')) continue;
      count += 1;
    }
  }
  listCountCache.set(def.id, count);
  return count;
}

function filterSignature(): string {
  const cfg = getConfig();
  const listPart = LIST_DEFS.filter((l) => cfg.lists[l.id] !== false)
    .map((l) => l.id)
    .join(',');
  const rulePart = cfg.customRules
    .filter((r) => r.enabled)
    .map((r) => r.rule)
    .join('\n');
  const whitelistPart = (cfg.whitelist || []).join(',');
  return crypto
    .createHash('sha256')
    .update(`${CACHE_VERSION}|${listPart}|${rulePart}|${whitelistPart}|${cfg.listsRevision || 'bundled'}`)
    .digest('hex')
    .slice(0, 24);
}

function buildFilterText(): string {
  const cfg = getConfig();
  const chunks: string[] = [];
  for (const def of LIST_DEFS) {
    if (cfg.lists[def.id] === false) continue;
    for (const file of def.files) {
      const text = readListFile(file);
      if (text) chunks.push(`! ===== ${def.name}: ${file} =====\n${text}`);
    }
  }
  const customEnabled = cfg.customRules.filter((r) => r.enabled && r.rule.trim());
  if (customEnabled.length > 0) {
    chunks.push(`! ===== VideoBox custom rules =====\n${customEnabled.map((r) => r.rule.trim()).join('\n')}`);
  }
  const whitelist = cfg.whitelist || [];
  if (whitelist.length > 0) {
    const exceptions = whitelist.flatMap((domain) => [`@@||${domain}^$document`, `@@||${domain}^$elemhide`]);
    chunks.push(`! ===== VideoBox site whitelist =====\n${exceptions.join('\n')}`);
  }
  return chunks.join('\n\n');
}

async function buildEngine(): Promise<ElectronBlocker> {
  const sig = filterSignature();
  // 1) 命中缓存直接反序列化（约 10ms）
  try {
    if (fs.existsSync(cacheFile()) && fs.existsSync(cacheMetaFile())) {
      const meta = JSON.parse(fs.readFileSync(cacheMetaFile(), 'utf-8')) as { sig?: string };
      if (meta.sig === sig) {
        const buf = fs.readFileSync(cacheFile());
        const restored = ElectronBlocker.deserialize(new Uint8Array(buf));
        if (restored) return restored;
      }
    }
  } catch {
    // 缓存损坏则重新解析
  }

  // 2) 从本地过滤列表解析重建
  const filters = buildFilterText();
  const engine = ElectronBlocker.parse(filters, FILTER_CONFIG);
  const resText = readListFile('resources.json');
  if (resText) {
    try {
      engine.updateResources(resText, `vb-res-${CACHE_VERSION}`);
    } catch {
      // ignore resource parse errors
    }
  }
  try {
    const serialized = engine.serialize();
    const tmp = `${cacheFile()}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(serialized));
    fs.renameSync(tmp, cacheFile());
    fs.writeFileSync(cacheMetaFile(), JSON.stringify({ sig, builtAt: Date.now(), bytes: serialized.length }), 'utf-8');
  } catch {
    // 缓存写失败忽略
  }
  return engine;
}

function captureSession(): Session {
  return session.fromPartition(CAPTURE_PARTITION);
}

const preloadCompatSessions = new WeakSet<Session>();

/**
 * Electron 33 没有 session.registerPreloadScript / unregisterPreloadScript（Electron 35+ 才提供），
 * 这里用 getPreloads/setPreloads 做兼容层，让 Ghostery AdBlocker 的 cosmetic 预加载脚本正常工作。
 */
function ensurePreloadCompat(ses: Session): void {
  if (preloadCompatSessions.has(ses)) return;
  preloadCompatSessions.add(ses);
  const anySes = ses as unknown as {
    registerPreloadScript?: (script: { id?: string; type?: string; filePath: string }) => string;
    unregisterPreloadScript?: (id: string) => void;
  };
  if (typeof anySes.registerPreloadScript === 'function' && typeof anySes.unregisterPreloadScript === 'function') {
    return;
  }
  const managed = new Map<string, string>();
  let seq = 0;
  try {
    anySes.registerPreloadScript = (script) => {
      const id = script.id || `vb-preload-${Date.now()}-${seq++}`;
      managed.set(id, script.filePath);
      try {
        const current = ses.getPreloads();
        if (!current.includes(script.filePath)) ses.setPreloads([...current, script.filePath]);
      } catch {
        // ignore
      }
      return id;
    };
    anySes.unregisterPreloadScript = (id) => {
      const filePath = managed.get(id);
      if (!filePath) return;
      managed.delete(id);
      try {
        const current = ses.getPreloads();
        ses.setPreloads(current.filter((p) => p !== filePath));
      } catch {
        // ignore
      }
    };
  } catch (e) {
    console.error('[adblock] preload compat shim failed:', e);
  }
}

function disableInSession(): void {
  const ses = captureSession();
  ensurePreloadCompat(ses);
  try {
    if (blocker && blocker.isBlockingEnabled(ses)) {
      blocker.disableBlockingInSession(ses);
    }
  } catch {
    // ignore
  }
}

async function rebuildAndApply(): Promise<void> {
  const cfg = getConfig();
  const ses = captureSession();
  ensurePreloadCompat(ses);
  if (!cfg.enabled) {
    disableInSession();
    return;
  }
  let next: ElectronBlocker;
  try {
    next = await buildEngine();
  } catch (e) {
    console.error('[adblock] buildEngine failed:', e);
    throw e;
  }
  try {
    if (blocker && blocker !== next && blocker.isBlockingEnabled(ses)) {
      blocker.disableBlockingInSession(ses);
    }
    blocker = next;
    engineReady = true;
    if (!blocker.isBlockingEnabled(ses)) {
      blocker.enableBlockingInSession(ses);
    }
  } catch (e) {
    console.error('[adblock] apply to session failed:', e);
    throw e;
  }
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = opQueue.then(task, task);
  opQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/** 启动预热：读取配置并应用规则（未启用则仅加载配置） */
export function ensureBrowserAdblockReady(): Promise<void> {
  if (!initPromise) {
    initPromise = enqueue(async () => {
      const cfg = getConfig();
      if (cfg.enabled) {
        await rebuildAndApply();
      } else {
        engineReady = true;
        disableInSession();
      }
    }).catch((e) => {
      console.error('[adblock] init failed:', e);
      engineReady = true;
    });
  }
  return initPromise;
}

/** 供主进程预热调用（不阻塞启动） */
export function warmUpBrowserAdblock(): void {
  void ensureBrowserAdblockReady();
}

export function getAdblockState(): AdblockUiState {
  const cfg = getConfig();
  const lists: AdblockListState[] = LIST_DEFS.map((def) => ({
    id: def.id,
    name: def.name,
    desc: def.desc,
    group: def.group,
    enabled: cfg.lists[def.id] !== false,
    ruleCount: listRuleCount(def)
  }));
  const customRules = cfg.customRules.map((r) => ({ ...r }));
  return {
    enabled: cfg.enabled,
    lists,
    customRules,
    counts: {
      manual: customRules.filter((r) => r.source === 'manual').length,
      picked: customRules.filter((r) => r.source === 'picked').length,
      total: customRules.length
    },
    whitelist: [...(cfg.whitelist || [])],
    listsUpdatedAt: cfg.listsUpdatedAt,
    engineReady
  };
}

function broadcastState(): void {
  const state = getAdblockState();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      try {
        win.webContents.send(IPC.captureAdblockState, state);
      } catch {
        // ignore
      }
    }
  }
}

export function setAdblockEnabled(enabled: boolean): Promise<AdblockUiState> {
  return enqueue(async () => {
    const cfg = getConfig();
    cfg.enabled = Boolean(enabled);
    persistConfig();
    if (cfg.enabled) {
      await rebuildAndApply();
    } else {
      disableInSession();
    }
    broadcastState();
    return getAdblockState();
  });
}

export function setAdblockList(id: string, enabled: boolean): Promise<AdblockUiState> {
  return enqueue(async () => {
    if (!LIST_DEFS.some((l) => l.id === id)) return getAdblockState();
    const cfg = getConfig();
    cfg.lists[id] = Boolean(enabled);
    persistConfig();
    if (cfg.enabled) await rebuildAndApply();
    broadcastState();
    return getAdblockState();
  });
}

function normalizeDomain(raw: unknown): string {
  const s = String(raw ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].split(':')[0];
  const cleaned = s.replace(/^www\./, '').replace(/[^a-z0-9.-]/g, '');
  return cleaned.includes('.') ? cleaned : '';
}

export interface AddAdblockRuleInput {
  source?: 'manual' | 'picked';
  rule?: string;
  domain?: string;
  selector?: string;
}

export function addAdblockRule(input: AddAdblockRuleInput): Promise<AdblockUiState> {
  return enqueue(async () => {
    const cfg = getConfig();
    const source = input.source === 'picked' ? 'picked' : 'manual';
    let rule = '';
    let domain: string | undefined;
    let selector: string | undefined;
    if (source === 'manual') {
      rule = String(input.rule ?? '').trim().replace(/[\r\n]+/g, ' ').slice(0, 2000);
      if (!rule) return getAdblockState();
    } else {
      domain = normalizeDomain(input.domain);
      selector = String(input.selector ?? '').trim().replace(/[\r\n]+/g, ' ').slice(0, 500);
      if (!domain || !selector) return getAdblockState();
      rule = `${domain}##${selector}`;
    }
    if (cfg.customRules.some((r) => r.rule.toLowerCase() === rule.toLowerCase())) {
      return getAdblockState();
    }
    cfg.customRules.push({
      id: crypto.randomUUID(),
      rule,
      enabled: true,
      source,
      domain,
      selector,
      createdAt: Date.now()
    });
    persistConfig();
    if (cfg.enabled) await rebuildAndApply();
    broadcastState();
    return getAdblockState();
  });
}

export function removeAdblockRule(id: string): Promise<AdblockUiState> {
  return enqueue(async () => {
    const cfg = getConfig();
    const before = cfg.customRules.length;
    cfg.customRules = cfg.customRules.filter((r) => r.id !== id);
    if (cfg.customRules.length === before) return getAdblockState();
    persistConfig();
    if (cfg.enabled) await rebuildAndApply();
    broadcastState();
    return getAdblockState();
  });
}

export function toggleAdblockRule(id: string, enabled: boolean): Promise<AdblockUiState> {
  return enqueue(async () => {
    const cfg = getConfig();
    const target = cfg.customRules.find((r) => r.id === id);
    if (!target) return getAdblockState();
    target.enabled = Boolean(enabled);
    persistConfig();
    if (cfg.enabled) await rebuildAndApply();
    broadcastState();
    return getAdblockState();
  });
}

/** 设置/取消某站点的白名单（白名单站点停用广告拦截） */
export function setSiteWhitelist(domainRaw: string, whitelisted: boolean): Promise<AdblockUiState> {
  return enqueue(async () => {
    const domain = normalizeDomain(domainRaw);
    if (!domain) return getAdblockState();
    const cfg = getConfig();
    if (!Array.isArray(cfg.whitelist)) cfg.whitelist = [];
    const has = cfg.whitelist.includes(domain);
    if (whitelisted && !has) cfg.whitelist.push(domain);
    if (!whitelisted && has) cfg.whitelist = cfg.whitelist.filter((d) => d !== domain);
    if ((whitelisted && !has) || (!whitelisted && has)) {
      persistConfig();
      if (cfg.enabled) await rebuildAndApply();
      broadcastState();
    }
    return getAdblockState();
  });
}

const UPDATE_SLEEP = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function mirrorUrlFor(url: string): string | null {
  // GitHub raw 在部分网络下不可达，优先走 jsDelivr CDN 镜像，失败再回退原始地址
  const m = url.match(/^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/);
  if (!m) return null;
  return `https://cdn.jsdelivr.net/gh/${m[1]}/${m[2]}@${m[3]}/${m[4]}`;
}

async function fetchRemoteText(url: string, tries = 2): Promise<string> {
  const mirror = mirrorUrlFor(url);
  const candidates = mirror ? [mirror, url] : [url];
  let lastErr: unknown;
  for (const candidate of candidates) {
    for (let i = 0; i < tries; i += 1) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        try {
          const res = await fetch(candidate, {
            signal: ctrl.signal,
            headers: { 'User-Agent': 'VideoBox-adblock-updater' }
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const text = await res.text();
          if (!text || text.length < 20) throw new Error('内容为空');
          return text;
        } finally {
          clearTimeout(timer);
        }
      } catch (e) {
        lastErr = e;
        if (i < tries - 1) await UPDATE_SLEEP(500 * (i + 1));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function runPool<T>(items: T[], worker: (item: T) => Promise<void>, concurrency = 4): Promise<void> {
  let idx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const current = items[idx];
      idx += 1;
      await worker(current);
    }
  });
  await Promise.all(runners);
}

function updateFailure(updatedFiles: number, failedFiles: string[], message: string): AdblockUpdateResponse {
  return {
    state: getAdblockState(),
    result: { ok: false, updatedFiles, failedFiles, message }
  };
}

/** 在线更新全部默认过滤列表：全部下载成功后原子替换并重建引擎，失败时保留旧规则 */
export function updateAdblockListsOnline(): Promise<AdblockUpdateResponse> {
  return enqueue(async () => {
    const cfg = getConfig();
    const dest = updatedListsDir();
    const backup = `${dest}.bak`;
    const tmpDir = path.join(app.getPath('userData'), `adblock-lists-tmp-${Date.now()}`);
    const failed: string[] = [];
    let updatedFiles = 0;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      fs.mkdirSync(tmpDir, { recursive: true });
      await runPool(
        REMOTE_UPDATE_SOURCES,
        async (src) => {
          try {
            const texts: string[] = [];
            for (const url of src.urls) texts.push(await fetchRemoteText(url));
            let text: string;
            if (src.urls.length > 1) {
              const parts = texts.map((t, i) => {
                const label = src.urls[i].split('/').pop() || `part-${i + 1}`;
                return `! === ${label} ===\n${t}`;
              });
              text = `[Adblock Plus 2.0]\n! Title: AdGuard Chinese Filter (online update)\n${parts.join('\n\n')}\n`;
            } else {
              text = texts[0];
            }
            if (!text || text.length < 20) throw new Error('内容过短');
            fs.writeFileSync(path.join(tmpDir, src.name), text, 'utf-8');
            updatedFiles += 1;
          } catch {
            failed.push(src.name);
          }
        },
        4
      );
    } catch (e) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      return updateFailure(updatedFiles, failed, `准备更新目录失败：${e instanceof Error ? e.message : String(e)}`);
    }

    if (failed.length > 0) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      failed.sort();
      return updateFailure(updatedFiles, failed, `有 ${failed.length} 个规则文件下载失败，已保留原规则（${failed.slice(0, 3).join('、')}${failed.length > 3 ? ' 等' : ''}）`);
    }

    let backupReady = false;
    try {
      fs.rmSync(backup, { recursive: true, force: true });
      if (fs.existsSync(dest)) {
        fs.renameSync(dest, backup);
        backupReady = true;
      }
      fs.renameSync(tmpDir, dest);
    } catch {
      // 目录重命名被占用时退回逐文件覆盖
      try {
        fs.rmSync(dest, { recursive: true, force: true });
        fs.mkdirSync(dest, { recursive: true });
        for (const src of REMOTE_UPDATE_SOURCES) {
          fs.copyFileSync(path.join(tmpDir, src.name), path.join(dest, src.name));
        }
        fs.rmSync(backup, { recursive: true, force: true });
        fs.rmSync(tmpDir, { recursive: true, force: true });
        backupReady = false;
      } catch (e2) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        return updateFailure(updatedFiles, ['write'], `写入更新规则失败：${e2 instanceof Error ? e2.message : String(e2)}`);
      }
    }

    const prevUpdatedAt = cfg.listsUpdatedAt;
    const prevRevision = cfg.listsRevision;
    const now = Date.now();
    cfg.listsUpdatedAt = now;
    cfg.listsRevision = crypto.randomUUID();
    persistConfig();
    listCountCache.clear();

    try {
      if (cfg.enabled) await rebuildAndApply();
    } catch (e) {
      cfg.listsUpdatedAt = prevUpdatedAt;
      cfg.listsRevision = prevRevision;
      persistConfig();
      listCountCache.clear();
      try {
        if (backupReady) {
          fs.rmSync(dest, { recursive: true, force: true });
          fs.renameSync(backup, dest);
        } else if (fs.existsSync(dest) && !prevRevision) {
          // 之前没有在线更新版本，删除新目录以回退到安装包内置列表
          fs.rmSync(dest, { recursive: true, force: true });
        }
      } catch {
        // 回滚文件失败不阻断进程
      }
      try {
        if (cfg.enabled) await rebuildAndApply();
      } catch {
        // ignore
      }
      broadcastState();
      return updateFailure(
        updatedFiles,
        ['engine'],
        `新规则解析失败，已自动回滚到原规则：${e instanceof Error ? e.message : String(e)}`
      );
    }

    if (backupReady) {
      try {
        fs.rmSync(backup, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
    broadcastState();
    const result: AdblockUpdateResult = {
      ok: true,
      updatedFiles,
      failedFiles: [],
      message: `已更新 ${updatedFiles} 个规则文件并重建过滤引擎`,
      updatedAt: now
    };
    return { state: getAdblockState(), result };
  });
}

export interface AdblockBackupSnapshot {
  lists: Record<string, boolean>;
  customRules: AdblockRuleState[];
  whitelist: string[];
}

export function exportAdblockSnapshot(): AdblockBackupSnapshot {
  const cfg = getConfig();
  return {
    lists: { ...cfg.lists },
    customRules: cfg.customRules.map((r) => ({ ...r })),
    whitelist: [...(cfg.whitelist || [])]
  };
}

/** 恢复配置备份中的去广告规则（系统默认开关与密钥类配置不参与） */
export function importAdblockSnapshot(raw: unknown): Promise<AdblockUiState> {
  return enqueue(async () => {
    if (!raw || typeof raw !== 'object') return getAdblockState();
    const rec = raw as Record<string, unknown>;
    const cfg = getConfig();
    if (rec.lists && typeof rec.lists === 'object') {
      for (const def of LIST_DEFS) {
        const v = (rec.lists as Record<string, unknown>)[def.id];
        if (typeof v === 'boolean') cfg.lists[def.id] = v;
      }
    }
    if (Array.isArray(rec.customRules)) {
      for (const r of rec.customRules) {
        const norm = normalizeRuleState(r);
        if (norm && !cfg.customRules.some((x) => x.rule.toLowerCase() === norm.rule.toLowerCase())) {
          cfg.customRules.push(norm);
        }
      }
    }
    if (Array.isArray(rec.whitelist)) {
      const merged = new Set(cfg.whitelist || []);
      for (const d of rec.whitelist) {
        const norm = normalizeDomain(d);
        if (norm) merged.add(norm);
      }
      cfg.whitelist = [...merged];
    }
    persistConfig();
    if (cfg.enabled) await rebuildAndApply();
    broadcastState();
    return getAdblockState();
  });
}

let ipcRegistered = false;

export function registerAdblockIpc(): void {
  if (ipcRegistered) return;
  ipcRegistered = true;
  ipcMain.handle(IPC.adblockGetState, async () => {
    await ensureBrowserAdblockReady();
    return getAdblockState();
  });
  ipcMain.handle(IPC.adblockSetEnabled, async (_e, payload: unknown) => {
    await ensureBrowserAdblockReady();
    const enabled = Boolean((payload as { enabled?: unknown })?.enabled);
    return setAdblockEnabled(enabled);
  });
  ipcMain.handle(IPC.adblockSetList, async (_e, payload: unknown) => {
    await ensureBrowserAdblockReady();
    const rec = (payload ?? {}) as Record<string, unknown>;
    return setAdblockList(String(rec.id ?? ''), Boolean(rec.enabled));
  });
  ipcMain.handle(IPC.adblockAddRule, async (e, payload: unknown) => {
    await ensureBrowserAdblockReady();
    const rec = (payload ?? {}) as Record<string, unknown>;
    const next = await addAdblockRule({
      source: rec.source === 'picked' ? 'picked' : 'manual',
      rule: typeof rec.rule === 'string' ? rec.rule : undefined,
      domain: typeof rec.domain === 'string' ? rec.domain : undefined,
      selector: typeof rec.selector === 'string' ? rec.selector : undefined
    });
    // 拾取规则立即在当前页面隐藏目标元素，无需等待整页刷新
    if (rec.source === 'picked' && typeof rec.selector === 'string') {
      const selector = rec.selector.trim().replace(/[\r\n]+/g, ' ').slice(0, 500);
      if (selector) {
        try {
          if (!e.sender.isDestroyed()) {
            await e.sender.insertCSS(`${selector} { display: none !important; }`);
          }
        } catch {
          // 页面切换或选择器不被支持时忽略，刷新后由过滤引擎接管
        }
      }
    }
    return next;
  });
  ipcMain.handle(IPC.adblockRemoveRule, async (_e, payload: unknown) => {
    await ensureBrowserAdblockReady();
    const rec = (payload ?? {}) as Record<string, unknown>;
    return removeAdblockRule(String(rec.id ?? ''));
  });
  ipcMain.handle(IPC.adblockToggleRule, async (_e, payload: unknown) => {
    await ensureBrowserAdblockReady();
    const rec = (payload ?? {}) as Record<string, unknown>;
    return toggleAdblockRule(String(rec.id ?? ''), Boolean(rec.enabled));
  });
  ipcMain.handle(IPC.adblockUpdateLists, async () => {
    await ensureBrowserAdblockReady();
    return updateAdblockListsOnline();
  });
  ipcMain.handle(IPC.adblockSetSiteWhitelist, async (_e, payload: unknown) => {
    await ensureBrowserAdblockReady();
    const rec = (payload ?? {}) as Record<string, unknown>;
    return setSiteWhitelist(String(rec.domain ?? ''), Boolean(rec.whitelisted));
  });
  ipcMain.on(IPC.captureReload, (e) => {
    try {
      if (!e.sender.isDestroyed()) e.sender.reload();
    } catch {
      // ignore
    }
  });
}