/**
 * Spatial Glass 主题与全局状态中枢：
 * - Dark（深空极光）与 Light（冰雾玻璃）双主题 AntD 5 令牌
 * - 中英双语切换（zh-CN / en-US）
 * - 全局空间导航 & 跨模块流水线交接（handoff：从下载直接送入 AI 总结 / 字幕编辑器 / 批处理工作台）
 * - 实时下载任务、媒体作业、诊断与 Dock 自定义排序同步
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react';
import { App as AntApp, ConfigProvider, theme as antdTheme, type ThemeConfig } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import enUS from 'antd/locale/en_US';
import type {
  AppSettings,
  DiagnosticsReport,
  DockNavItemConfig,
  DownloadTaskRow,
  MediaJobView
} from '../shared/types';

export type UiTheme = 'dark' | 'light';
export type UiLang = 'zh-CN' | 'en-US';
export type SpaceId =
  | 'home'
  | 'downloader'
  | 'copywriting'
  | 'summary'
  | 'subtitle'
  | 'avtools'
  | 'imagetools'
  | 'assets'
  | 'settings';

export interface CrossModuleHandoff {
  target: SpaceId;
  subTab?: string;
  url?: string;
  filePath?: string;
  title?: string;
  summaryId?: string;
  ts: number;
}

export const BRAND = {
  primary: '#2563EB',
  primaryLight: '#2563EB',
  primaryDeep: '#1D4ED8',
  ai: '#7C3AED',
  teal: '#64748B',
  success: '#10B981',
  warning: '#F59E0B',
  error: '#EF4444',
  radius: 10
} as const;

export const DEFAULT_DOCK_CONFIG: DockNavItemConfig[] = [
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

export function vbMediaUrl(localPath?: string | null): string {
  if (!localPath) return '';
  if (/^(https?:|data:|blob:|vbmedia:)/i.test(localPath)) return localPath;
  return `vbmedia://local/?path=${encodeURIComponent(localPath)}`;
}

export function themeConfig(mode: UiTheme): ThemeConfig {
  const dark = mode === 'dark';
  const fontFamily =
    "'Segoe UI Variable Text', 'Segoe UI Variable', 'Noto Sans SC', 'Microsoft YaHei UI', 'Segoe UI', system-ui, sans-serif";
  return {
    algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: {
      colorPrimary: BRAND.primary,
      colorInfo: BRAND.primary,
      colorLink: BRAND.primary,
      colorSuccess: BRAND.success,
      colorWarning: BRAND.warning,
      colorError: BRAND.error,
      borderRadius: BRAND.radius,
      borderRadiusLG: 14,
      borderRadiusSM: 8,
      fontSize: 13,
      fontFamily,
      controlHeight: 34,
      // 全局悬停提示底色与深海军蓝顶栏 / 自绘窗口气泡保持一致
      colorBgSpotlight: '#0f172a',
      ...(dark
        ? {
            colorBgBase: '#0e0f12',
            colorBgContainer: '#15171c',
            colorBgElevated: '#1b1e25',
            colorBgLayout: '#0e0f12',
            colorBorder: 'rgba(255,255,255,0.09)',
            colorBorderSecondary: 'rgba(255,255,255,0.06)',
            colorText: '#f3f4f6',
            colorTextSecondary: '#9ca3af',
            colorTextTertiary: '#6b7280'
          }
        : {
            colorBgBase: '#f1f5f9',
            colorBgContainer: '#ffffff',
            colorBgElevated: '#ffffff',
            colorBgLayout: '#f1f5f9',
            colorBorder: '#e2e8f0',
            colorBorderSecondary: '#eef2f7',
            colorText: '#0f172a',
            colorTextSecondary: '#475569',
            colorTextTertiary: '#64748b'
          })
    },
    components: {
      Button: {
        borderRadius: 10,
        fontWeight: 600,
        primaryShadow: '0 2px 6px rgba(37, 99, 235, 0.22)',
        defaultShadow: 'none'
      },
      Input: {
        borderRadius: 10,
        activeShadow: '0 0 0 3px rgba(37, 99, 235, 0.12)',
        hoverBorderColor: dark ? 'rgba(255,255,255,0.22)' : '#cbd5e1',
        activeBorderColor: BRAND.primary
      },
      InputNumber: { borderRadius: 10 },
      Select: { borderRadius: 10 },
      Card: { borderRadiusLG: 14 },
      Modal: { borderRadiusLG: 16 },
      Table: { headerBg: 'transparent', borderColor: 'transparent', borderRadius: 10 },
      Tabs: { inkBarColor: BRAND.primary }
    }
  };
}

interface AppCtxValue {
  mode: UiTheme;
  setMode: (m: UiTheme) => void;
  lang: UiLang;
  setLang: (l: UiLang) => void;
  t: (zh: string, en: string) => string;
  space: SpaceId;
  subTab: string;
  navigate: (space: SpaceId, subTab?: string) => void;
  handoff: CrossModuleHandoff | null;
  dispatchHandoff: (h: Omit<CrossModuleHandoff, 'ts'>) => void;
  clearHandoff: () => void;
  settings: AppSettings | null;
  refreshSettings: () => Promise<void>;
  downloads: DownloadTaskRow[];
  refreshDownloads: () => Promise<void>;
  mediaJobs: MediaJobView[];
  refreshMediaJobs: () => Promise<void>;
  diag: DiagnosticsReport | null;
  refreshDiag: () => Promise<void>;
  dockConfig: DockNavItemConfig[];
}

const AppCtx = createContext<AppCtxValue>({
  mode: 'light',
  setMode: () => undefined,
  lang: 'zh-CN',
  setLang: () => undefined,
  t: (zh) => zh,
  space: 'home',
  subTab: '',
  navigate: () => undefined,
  handoff: null,
  dispatchHandoff: () => undefined,
  clearHandoff: () => undefined,
  settings: null,
  refreshSettings: async () => undefined,
  downloads: [],
  refreshDownloads: async () => undefined,
  mediaJobs: [],
  refreshMediaJobs: async () => undefined,
  diag: null,
  refreshDiag: async () => undefined,
  dockConfig: DEFAULT_DOCK_CONFIG
});

export function useAppStore(): AppCtxValue {
  return useContext(AppCtx);
}

export function useTheme() {
  const { mode, setMode } = useAppStore();
  return { mode, setMode };
}

const DAYLIGHT_MIGRATION_KEY = 'vb-porcelain-daylight-v1';

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<UiTheme>('light');
  const [lang, setLangState] = useState<UiLang>('zh-CN');
  const [space, setSpace] = useState<SpaceId>('home');
  const [subTab, setSubTab] = useState<string>('');
  const [handoff, setHandoff] = useState<CrossModuleHandoff | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [downloads, setDownloads] = useState<DownloadTaskRow[]>([]);
  const [mediaJobs, setMediaJobs] = useState<MediaJobView[]>([]);
  const [diag, setDiag] = useState<DiagnosticsReport | null>(null);

  const refreshSettings = useCallback(async () => {
    try {
      const s = await window.videobox.getSettings();
      let nextMode: UiTheme = s.uiTheme === 'dark' ? 'dark' : 'light';
      // 2.0 Porcelain Daylight 改版：老用户一次性迁移到浅色白瓷默认主题，之后仍可自由切回深色。
      let migrated = false;
      try {
        if (!window.localStorage.getItem(DAYLIGHT_MIGRATION_KEY)) {
          window.localStorage.setItem(DAYLIGHT_MIGRATION_KEY, '1');
          if (nextMode !== 'light') {
            nextMode = 'light';
            migrated = true;
          }
        }
      } catch {
        // localStorage 不可用时忽略迁移
      }
      setSettings(migrated ? { ...s, uiTheme: 'light' } : s);
      setModeState(nextMode);
      setLangState(s.uiLang === 'en-US' ? 'en-US' : 'zh-CN');
      if (migrated) void window.videobox.setSettings({ uiTheme: 'light' }).catch(() => undefined);
    } catch {
      // ignore
    }
  }, []);

  const refreshDownloads = useCallback(async () => {
    try {
      const list = await window.videobox.listDownloads();
      setDownloads(list);
    } catch {
      // ignore
    }
  }, []);

  const refreshMediaJobs = useCallback(async () => {
    try {
      const list = await window.videobox.mediaList();
      setMediaJobs(list);
    } catch {
      // ignore
    }
  }, []);

  const refreshDiag = useCallback(async () => {
    try {
      const r = await window.videobox.diagnostics();
      setDiag(r);
    } catch {
      setDiag(null);
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    const boot = async (): Promise<void> => {
      try {
        window.videobox.reportBootProgress?.(42, '读取配置');
      } catch {
        /* ignore */
      }
      await Promise.allSettled([refreshSettings(), refreshDownloads(), refreshMediaJobs()]);
      if (disposed) return;
      try {
        window.videobox.reportBootProgress?.(78, '加载本地数据');
      } catch {
        /* ignore */
      }
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = (): void => {
          if (settled) return;
          settled = true;
          resolve();
        };
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => requestAnimationFrame(finish));
        }
        // 主窗口在启动画面阶段处于隐藏状态，rAF 可能被系统节流约 1 秒；
        // 兜底 60ms 直接进入就绪，避免拖慢启动动画与首屏呈现。
        setTimeout(finish, 60);
      });
      if (disposed) return;
      try {
        window.videobox.reportBootProgress?.(100, '准备就绪');
      } catch {
        /* ignore */
      }
    };
    void boot();

    refreshDiag();
    const timer = setInterval(refreshDiag, 30000);
    const offTask = window.videobox.onTaskUpdate((row) => {
      const removed = Boolean((row as DownloadTaskRow & { removed?: boolean }).removed);
      setDownloads((prev) => {
        if (removed) {
          return prev.filter((r) => r.id !== row.id);
        }
        const idx = prev.findIndex((r) => r.id === row.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = row;
          return next;
        }
        return [row, ...prev];
      });
    });
    const offMedia = window.videobox.onMediaUpdate((job) => {
      setMediaJobs((prev) => {
        const idx = prev.findIndex((j) => j.id === job.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = job;
          return next;
        }
        return [job, ...prev];
      });
    });
    return () => {
      disposed = true;
      clearInterval(timer);
      offTask();
      offMedia();
    };
  }, [refreshSettings, refreshDownloads, refreshMediaJobs, refreshDiag]);

  useEffect(() => {
    document.documentElement.dataset.vbTheme = mode;
    document.documentElement.style.colorScheme = mode;
  }, [mode]);

  // 减弱动态效果：跟随系统 / 始终开启 / 始终关闭（显式设置优先）
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const apply = (): void => {
      const pref = settings?.reduceMotion ?? 'system';
      const active = pref === 'on' || (pref === 'system' && Boolean(mq?.matches));
      document.documentElement.dataset.vbReduceMotion = active ? 'true' : 'false';
      try {
        window.dispatchEvent(new CustomEvent('vb:reduce-motion', { detail: active }));
      } catch {
        // ignore
      }
    };
    apply();
    if (!mq) return undefined;
    mq.addEventListener?.('change', apply);
    return () => mq.removeEventListener?.('change', apply);
  }, [settings?.reduceMotion]);

  const setMode = useCallback((m: UiTheme) => {
    setModeState(m);
    void window.videobox.setSettings({ uiTheme: m }).then(setSettings).catch(() => undefined);
  }, []);

  const setLang = useCallback((l: UiLang) => {
    setLangState(l);
    void window.videobox.setSettings({ uiLang: l }).then(setSettings).catch(() => undefined);
  }, []);

  const t = useCallback((zh: string, en: string) => (lang === 'en-US' ? en : zh), [lang]);

  const navigate = useCallback((nextSpace: SpaceId, nextSubTab = '') => {
    setSpace(nextSpace);
    setSubTab(nextSubTab);
  }, []);

  const dispatchHandoff = useCallback((h: Omit<CrossModuleHandoff, 'ts'>) => {
    setHandoff({ ...h, ts: Date.now() });
    setSpace(h.target);
    setSubTab(h.subTab ?? '');
  }, []);

  const clearHandoff = useCallback(() => setHandoff(null), []);

  const dockConfig = useMemo(() => {
    const raw = settings?.dockConfig;
    if (!raw || raw.length === 0) return DEFAULT_DOCK_CONFIG;
    return [...raw].sort((a, b) => a.order - b.order);
  }, [settings]);

  const value = useMemo<AppCtxValue>(
    () => ({
      mode,
      setMode,
      lang,
      setLang,
      t,
      space,
      subTab,
      navigate,
      handoff,
      dispatchHandoff,
      clearHandoff,
      settings,
      refreshSettings,
      downloads,
      refreshDownloads,
      mediaJobs,
      refreshMediaJobs,
      diag,
      refreshDiag,
      dockConfig
    }),
    [
      mode,
      setMode,
      lang,
      setLang,
      t,
      space,
      subTab,
      navigate,
      handoff,
      dispatchHandoff,
      clearHandoff,
      settings,
      refreshSettings,
      downloads,
      refreshDownloads,
      mediaJobs,
      refreshMediaJobs,
      diag,
      refreshDiag,
      dockConfig
    ]
  );

  return (
    <AppCtx.Provider value={value}>
      <ConfigProvider locale={lang === 'en-US' ? enUS : zhCN} theme={themeConfig(mode)}>
        <AntApp message={{ top: 68, maxCount: 3 }}>{children}</AntApp>
      </ConfigProvider>
    </AppCtx.Provider>
  );
}
