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
  primary: '#0A84FF',
  primaryLight: '#0071E3',
  ai: '#0A84FF',
  teal: '#9CA3AF',
  success: '#30D158',
  warning: '#D97706',
  error: '#DC2626',
  radius: 8
} as const;

export const DEFAULT_DOCK_CONFIG: DockNavItemConfig[] = [
  { id: 'home', visible: true, order: 0 },
  { id: 'downloader', visible: true, order: 1 },
  { id: 'copywriting', visible: true, order: 2 },
  { id: 'summary', visible: true, order: 3 },
  { id: 'subtitle', visible: true, order: 4 },
  { id: 'avtools', visible: true, order: 5 },
  { id: 'imagetools', visible: true, order: 6 },
  { id: 'settings', visible: true, order: 7 }
];

export function vbMediaUrl(localPath?: string | null): string {
  if (!localPath) return '';
  if (/^(https?:|data:|blob:|vbmedia:)/i.test(localPath)) return localPath;
  return `vbmedia://local/?path=${encodeURIComponent(localPath)}`;
}

export function themeConfig(mode: UiTheme): ThemeConfig {
  const dark = mode === 'dark';
  return {
    algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: {
      colorPrimary: dark ? BRAND.primary : BRAND.primaryLight,
      colorInfo: dark ? BRAND.primary : BRAND.primaryLight,
      colorSuccess: dark ? '#30D158' : '#16A34A',
      colorWarning: dark ? '#FFD60A' : '#D97706',
      colorError: dark ? '#FF453A' : '#DC2626',
      borderRadius: BRAND.radius,
      fontSize: 13.5,
      fontFamily:
        "'Inter', 'MiSans', 'HarmonyOS Sans SC', 'PingFang SC', 'Microsoft YaHei UI', 'Segoe UI', -apple-system, sans-serif",
      ...(dark
        ? {
            colorBgBase: '#0e0f12',
            colorBgContainer: '#15171c',
            colorBgElevated: '#1b1e25',
            colorBgLayout: '#0e0f12',
            colorBorder: 'rgba(255,255,255,0.08)',
            colorBorderSecondary: 'rgba(255,255,255,0.05)',
            colorText: '#f3f4f6',
            colorTextSecondary: '#9ca3af',
            colorTextTertiary: '#6b7280'
          }
        : {
            colorBgBase: '#ffffff',
            colorBgContainer: '#ffffff',
            colorBgElevated: '#ffffff',
            colorBgLayout: '#f5f6f8',
            colorBorder: '#e5e7eb',
            colorBorderSecondary: '#eef0f3',
            colorText: '#111318',
            colorTextSecondary: '#525866',
            colorTextTertiary: '#858c99'
          })
    },
    components: {
      Button: { borderRadius: 8 },
      Input: { borderRadius: 8 },
      Select: { borderRadius: 8 },
      Table: { headerBg: 'transparent', borderColor: 'transparent' },
      Tabs: { inkBarColor: dark ? BRAND.primary : BRAND.primaryLight }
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
  refreshDiag: () => void;
  dockConfig: DockNavItemConfig[];
}

const AppCtx = createContext<AppCtxValue>({
  mode: 'dark',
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
  refreshDiag: () => undefined,
  dockConfig: DEFAULT_DOCK_CONFIG
});

export function useAppStore(): AppCtxValue {
  return useContext(AppCtx);
}

export function useTheme() {
  const { mode, setMode } = useAppStore();
  return { mode, setMode };
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<UiTheme>('dark');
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
      setSettings(s);
      setModeState(s.uiTheme === 'light' ? 'light' : 'dark');
      setLangState(s.uiLang === 'en-US' ? 'en-US' : 'zh-CN');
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

  const refreshDiag = useCallback(() => {
    window.videobox
      .diagnostics()
      .then(setDiag)
      .catch(() => setDiag(null));
  }, []);

  useEffect(() => {
    void refreshSettings();
    void refreshDownloads();
    void refreshMediaJobs();
    refreshDiag();
    const timer = setInterval(refreshDiag, 30000);
    const offTask = window.videobox.onTaskUpdate((row) => {
      setDownloads((prev) => {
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
      clearInterval(timer);
      offTask();
      offMedia();
    };
  }, [refreshSettings, refreshDownloads, refreshMediaJobs, refreshDiag]);

  useEffect(() => {
    document.documentElement.dataset.vbTheme = mode;
    document.documentElement.style.colorScheme = mode;
  }, [mode]);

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
