/**
 * 设计令牌与主题系统（DECISIONS D18/D21/D22）：
 * - 暗色为默认（下载工具长时间驻留场景），亮色完整支持；
 * - 全部颜色经 antd 语义令牌，不出现裸色值于页面代码；
 * - 三种动效语言：淡入（页面/区块出现）、上浮（卡片入场）、脉冲（进行中）。
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { App as AntApp, ConfigProvider, theme as antdTheme, type ThemeConfig } from 'antd';
import zhCN from 'antd/locale/zh_CN';

export type UiTheme = 'dark' | 'light';

/** 品牌令牌：唯一直接色值出处 */
export const BRAND = {
  primary: '#6C7BFF',
  primarySoft: '#8A96FF',
  success: '#3FBF7F',
  warning: '#E8A33D',
  error: '#F05B5B',
  radius: 8
} as const;

export function themeConfig(mode: UiTheme): ThemeConfig {
  const dark = mode === 'dark';
  return {
    algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: {
      colorPrimary: BRAND.primary,
      colorInfo: BRAND.primary,
      colorSuccess: BRAND.success,
      colorWarning: BRAND.warning,
      colorError: BRAND.error,
      borderRadius: BRAND.radius,
      fontSize: 14,
      fontFamily:
        "'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Helvetica Neue', Arial, sans-serif",
      ...(dark
        ? {
            colorBgBase: '#141722',
            colorBgContainer: '#1B1F2E',
            colorBgElevated: '#222741',
            colorBgLayout: '#141722',
            colorBorder: '#31385A',
            colorBorderSecondary: '#272E4B',
            colorText: '#E7EAF6',
            colorTextSecondary: '#A7AECA',
            colorTextTertiary: '#7C84A6'
          }
        : {
            colorBgBase: '#F4F5F9',
            colorBgLayout: '#F4F5F9',
            colorText: '#23273A'
          })
    },
    components: {
      Layout: { headerBg: 'transparent', siderBg: 'transparent', bodyBg: 'transparent' },
      Menu: {
        itemBg: 'transparent',
        subMenuItemBg: 'transparent',
        groupTitleFontSize: 11,
        itemMarginInline: 10
      },
      Card: { paddingLG: 20 },
      Table: { headerBg: 'transparent' }
    }
  };
}

interface ThemeCtxValue {
  mode: UiTheme;
  setMode: (m: UiTheme) => void;
}

const ThemeCtx = createContext<ThemeCtxValue>({ mode: 'dark', setMode: () => undefined });

export function useTheme(): ThemeCtxValue {
  return useContext(ThemeCtx);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<UiTheme>('dark');

  // 启动时读持久化偏好
  useEffect(() => {
    window.videobox
      .getSettings()
      .then((s) => setModeState(s.uiTheme === 'light' ? 'light' : 'dark'))
      .catch(() => undefined);
  }, []);

  // 同步到 <html data-vb-theme>，驱动 CSS 变量
  useEffect(() => {
    document.documentElement.dataset.vbTheme = mode;
    document.documentElement.style.colorScheme = mode;
  }, [mode]);

  const setMode = (m: UiTheme) => {
    setModeState(m);
    void window.videobox.setSettings({ uiTheme: m }).catch(() => undefined);
  };

  return (
    <ThemeCtx.Provider value={{ mode, setMode }}>
      <ConfigProvider locale={zhCN} theme={themeConfig(mode)}>
        <AntApp>{children}</AntApp>
      </ConfigProvider>
    </ThemeCtx.Provider>
  );
}
