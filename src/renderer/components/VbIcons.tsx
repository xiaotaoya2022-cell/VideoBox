/**
 * VideoBox 自绘动态图标系统（VB Icon System）
 * 设计参考 Magpie / WinUI Fluent 的图标交互：所有图标为手绘 24px 网格 SVG，
 * 结构拆分为可独立运动的分组（a/b/group），由 CSS 在 hover / focus-visible 时做语义化微动效：
 * 下载箭头下落、设置齿轮旋转、文件夹掀盖、剪刀开合、太阳光芒旋转、窗口按钮收束/展开等。
 */
import type { CSSProperties, ReactNode } from 'react';

export type VbIconName =
  | 'home'
  | 'download'
  | 'upload'
  | 'document'
  | 'sparkle'
  | 'captions'
  | 'scissors'
  | 'image'
  | 'folder'
  | 'folderOpen'
  | 'settings'
  | 'compass'
  | 'search'
  | 'globe'
  | 'sunmoon'
  | 'minimize'
  | 'maximize'
  | 'restore'
  | 'lite'
  | 'close'
  | 'chevronDown'
  | 'chevronRight'
  | 'chevronLeft'
  | 'check'
  | 'pause'
  | 'play'
  | 'clock'
  | 'info'
  | 'sliders'
  | 'wrench'
  | 'shield'
  | 'bug'
  | 'copy'
  | 'trash'
  | 'refresh'
  | 'cloudDownload'
  | 'link';

const PATHS: Record<VbIconName, ReactNode> = {
  home: (
    <>
      <path className="vb-ic-roof" d="M3.2 10.8 12 3.8l8.8 7" />
      <path className="vb-ic-body" d="M5.5 9.7v9.1a1.4 1.4 0 0 0 1.4 1.4h10.2a1.4 1.4 0 0 0 1.4-1.4V9.7" />
      <path className="vb-ic-door" d="M9.8 20.2v-5.4a1 1 0 0 1 1-1h2.4a1 1 0 0 1 1 1v5.4" />
    </>
  ),
  download: (
    <>
      <path className="vb-ic-tray" d="M4 15.5v3.1a1.9 1.9 0 0 0 1.9 1.9h12.2a1.9 1.9 0 0 0 1.9-1.9v-3.1" />
      <g className="vb-ic-arrow">
        <path d="M12 3.8v11" />
        <path d="m7.8 10.9 4.2 4.2 4.2-4.2" />
      </g>
    </>
  ),
  upload: (
    <>
      <path className="vb-ic-tray" d="M4 15.5v3.1a1.9 1.9 0 0 0 1.9 1.9h12.2a1.9 1.9 0 0 0 1.9-1.9v-3.1" />
      <g className="vb-ic-arrow">
        <path d="M12 15V4" />
        <path d="m7.8 8.2 4.2-4.2 4.2 4.2" />
      </g>
    </>
  ),
  document: (
    <>
      <g className="vb-ic-frame">
        <path d="M6.3 3.5h7.2l4.2 4.2v11.4a1.4 1.4 0 0 1-1.4 1.4H6.3a1.4 1.4 0 0 1-1.4-1.4V4.9a1.4 1.4 0 0 1 1.4-1.4z" />
        <path d="M13.5 3.5v4.2h4.2" />
      </g>
      <g className="vb-ic-lines">
        <path d="M8 12h7" />
        <path d="M8 15.5h5.4" />
      </g>
    </>
  ),
  sparkle: (
    <>
      <g className="vb-ic-star">
        <path d="M11 3.8c.4 3.7 2.1 5.4 5.8 5.8-3.7.4-5.4 2.1-5.8 5.8-.4-3.7-2.1-5.4-5.8-5.8 3.7-.4 5.4-2.1 5.8-5.8Z" />
      </g>
      <g className="vb-ic-star2">
        <path d="M17.6 14.2c.2 1.8 1 2.6 2.8 2.8-1.8.2-2.6 1-2.8 2.8-.2-1.8-1-2.6-2.8-2.8 1.8-.2 2.6-1 2.8-2.8Z" />
      </g>
    </>
  ),
  captions: (
    <>
      <rect className="vb-ic-frame" x="3" y="5" width="18" height="14" rx="3" />
      <g className="vb-ic-bar1">
        <path d="M7 11.5h4.2" />
      </g>
      <g className="vb-ic-bar2">
        <path d="M13.5 11.5H17" />
        <path d="M7 15h10" />
      </g>
    </>
  ),
  scissors: (
    <>
      <g className="vb-ic-circles">
        <circle cx="6.2" cy="7.2" r="2.6" />
        <circle cx="6.2" cy="16.8" r="2.6" />
      </g>
      <g className="vb-ic-blade1">
        <path d="M8.3 8.7 19.5 15.6" />
      </g>
      <g className="vb-ic-blade2">
        <path d="M8.3 15.3 19.5 8.4" />
      </g>
    </>
  ),
  image: (
    <>
      <rect className="vb-ic-frame" x="3.2" y="4.6" width="17.6" height="14.8" rx="3" />
      <circle className="vb-ic-sun" cx="8.4" cy="9.3" r="1.7" />
      <path className="vb-ic-mountain" d="m5.2 17 4.4-4.5 3.3 3.1 2.4-2.2 3.5 3.6" />
    </>
  ),
  folder: (
    <>
      <path
        className="vb-ic-folder"
        d="M3.4 7.4v10.2a1.8 1.8 0 0 0 1.8 1.8h13.6a1.8 1.8 0 0 0 1.8-1.8V9.2a1.8 1.8 0 0 0-1.8-1.8h-6.1l-1.8-2.4H5.2a1.8 1.8 0 0 0-1.8 2.4Z"
      />
      <g className="vb-ic-lid">
        <path d="M3.8 9.4h16.4" />
      </g>
    </>
  ),
  folderOpen: (
    <>
      <path d="M3.2 8V6a1.6 1.6 0 0 1 1.6-1.6h4.5l1.8 2.2h6.1A1.6 1.6 0 0 1 18.8 8v1.4" />
      <g className="vb-ic-lid">
        <path d="M4 8.8h16.7a1.1 1.1 0 0 1 1.07 1.36l-1.7 7.4A1.8 1.8 0 0 1 18.3 19H4.9a1.7 1.7 0 0 1-1.7-1.7V8.8Z" />
      </g>
      <g className="vb-ic-arrow">
        <path d="M10 13h4" />
        <path d="m12.4 11.1 1.9 1.9-1.9 1.9" />
      </g>
    </>
  ),
  settings: (
    <g className="vb-ic-gear">
      <path d="M12 2.9l1.2 1.7 2.1-.2.8 2 2 .8-.2 2.1L19.6 12l-1.7 1.2.2 2.1-2 .8-.8 2-2.1-.2L12 21.1l-1.2-1.7-2.1.2-.8-2-2-.8.2-2.1L4.4 12l1.7-1.2-.2-2.1 2-.8.8-2 2.1.2L12 2.9z" />
      <circle className="vb-ic-gear-core" cx="12" cy="12" r="2.7" />
    </g>
  ),
  compass: (
    <>
      <circle className="vb-ic-ring" cx="12" cy="12" r="8.8" />
      <g className="vb-ic-needle">
        <path d="m15.5 8.5-1.9 5.1-5.1 1.9 1.9-5.1 5.1-1.9Z" />
      </g>
    </>
  ),
  search: (
    <g className="vb-ic-lens">
      <circle cx="10.8" cy="10.8" r="6.6" />
      <path d="m15.7 15.7 4.4 4.4" />
    </g>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.8" />
      <g className="vb-ic-meridians">
        <path d="M3.4 12h17.2" />
        <path d="M12 3.2c2.6 2.6 3.9 5.6 3.9 8.8s-1.3 6.2-3.9 8.8c-2.6-2.6-3.9-5.6-3.9-8.8S9.4 5.8 12 3.2Z" />
      </g>
    </>
  ),
  sunmoon: (
    <>
      <g className="vb-ic-core">
        <circle cx="12" cy="12" r="3.6" />
      </g>
      <g className="vb-ic-rays">
        <path d="M12 2.8v2.2M12 19v2.2M2.8 12H5M19 12h2.2M5.5 5.5l1.6 1.6M16.9 16.9l1.6 1.6M18.5 5.5l-1.6 1.6M7.1 16.9l-1.6 1.6" />
      </g>
    </>
  ),
  minimize: (
    <g className="vb-ic-line">
      <path d="M5.5 12h13" />
    </g>
  ),
  maximize: (
    <g className="vb-ic-frame">
      <rect x="5" y="5" width="14" height="14" rx="2.4" />
    </g>
  ),
  restore: (
    <>
      <g className="vb-ic-back">
        <path d="M8.5 8.5V6.8A1.8 1.8 0 0 1 10.3 5h7A1.8 1.8 0 0 1 19 6.8v7a1.8 1.8 0 0 1-1.7 1.8h-1.8" />
      </g>
      <g className="vb-ic-front">
        <rect x="5" y="8.5" width="10.5" height="10.5" rx="2.2" />
      </g>
    </>
  ),
  lite: (
    <>
      <rect x="3.2" y="4.8" width="17.6" height="14.4" rx="3" />
      <g className="vb-ic-bar">
        <path d="M9.4 5.2v13.6" />
      </g>
      <g className="vb-ic-arrow">
        <path d="M12.8 12h4" />
        <path d="m15 10 2 2-2 2" />
      </g>
    </>
  ),
  close: (
    <g className="vb-ic-x">
      <path d="M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5" />
    </g>
  ),
  chevronDown: (
    <g className="vb-ic-chev">
      <path d="m6.5 9.2 5.5 5.6 5.5-5.6" />
    </g>
  ),
  chevronRight: (
    <g className="vb-ic-chev">
      <path d="m9.2 6.5 5.6 5.5-5.6 5.5" />
    </g>
  ),
  chevronLeft: (
    <g className="vb-ic-chev">
      <path d="m14.8 6.5-5.6 5.5 5.6 5.5" />
    </g>
  ),
  check: (
    <g className="vb-ic-tick">
      <path d="m5.2 12.6 4.3 4.3 9.3-9.8" />
    </g>
  ),
  pause: (
    <>
      <g className="vb-ic-bar1">
        <path d="M9 5.5v13" />
      </g>
      <g className="vb-ic-bar2">
        <path d="M15 5.5v13" />
      </g>
    </>
  ),
  play: (
    <g className="vb-ic-tri">
      <path d="M8.2 5.4 18.3 12 8.2 18.6V5.4Z" />
    </g>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.7" />
      <g className="vb-ic-hands">
        <path d="M12 7.2V12l3.3 2" />
      </g>
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.8" />
      <g className="vb-ic-mark">
        <path d="M12 10.7v5.5" />
        <path d="M12 7.5h.01" />
      </g>
    </>
  ),
  sliders: (
    <>
      <path d="M4 7h6M14 7h6M4 12h10M18 12h2M4 17h3M11 17h9" />
      <g className="vb-ic-knob1">
        <circle cx="12" cy="7" r="2" />
      </g>
      <g className="vb-ic-knob2">
        <circle cx="16" cy="12" r="2" />
      </g>
      <g className="vb-ic-knob3">
        <circle cx="9" cy="17" r="2" />
      </g>
    </>
  ),
  wrench: (
    <g className="vb-ic-tool">
      <path d="M14.8 6.2a4.4 4.4 0 0 0-5.6 5.6L4.3 16.7a2 2 0 0 0 2.8 2.8l4.9-4.9a4.4 4.4 0 0 0 5.6-5.6l-2.6 2.6-2.3-.6-.6-2.3 2.7-2.5Z" />
    </g>
  ),
  shield: (
    <>
      <path d="M12 3.3 5 6v5.4c0 4.2 2.8 7.3 7 9.2 4.2-1.9 7-5 7-9.2V6l-7-2.7Z" />
      <g className="vb-ic-tick">
        <path d="m9 12.1 2.1 2.1 4-4.2" />
      </g>
    </>
  ),
  bug: (
    <g className="vb-ic-bug">
      <path d="M8.5 8.5a3.5 3.5 0 0 1 7 0v5.2a3.5 3.5 0 0 1-7 0V8.5Z" />
      <path d="M9.2 6.2 7.8 4.6M14.8 6.2l1.4-1.6M8.5 10.5H5.3M15.5 10.5h3.2M8.5 14.3H5.6M15.5 14.3h2.9M9.4 17.1l-1.5 1.6M14.6 17.1l1.5 1.6" />
    </g>
  ),
  copy: (
    <>
      <g className="vb-ic-back">
        <rect x="9" y="4" width="10.5" height="12" rx="2.4" />
      </g>
      <g className="vb-ic-front">
        <rect x="4.5" y="8.5" width="10.5" height="11.5" rx="2.4" />
      </g>
    </>
  ),
  trash: (
    <>
      <g className="vb-ic-lid">
        <path d="M4.5 7h15M9.3 7V5.3a1.3 1.3 0 0 1 1.3-1.3h2.8a1.3 1.3 0 0 1 1.3 1.3V7" />
      </g>
      <g className="vb-ic-body">
        <path d="M6.5 7l.8 11.2A1.9 1.9 0 0 0 9.2 20h5.6a1.9 1.9 0 0 0 1.9-1.8L17.5 7M10 11v5M14 11v5" />
      </g>
    </>
  ),
  refresh: (
    <g className="vb-ic-arc">
      <path d="M19.2 12a7.2 7.2 0 1 1-2.2-5.2" />
      <path d="M19.5 4.8v4.1h-4.1" />
    </g>
  ),
  cloudDownload: (
    <>
      <g className="vb-ic-cloud">
        <path d="M7.2 17.3h9.4a3.5 3.5 0 0 0 .7-6.9 5.2 5.2 0 0 0-10-1.5 4.2 4.2 0 0 0-.1 8.4Z" />
      </g>
      <g className="vb-ic-arrow">
        <path d="M12 11v5.2M9.8 14l2.2 2.2 2.2-2.2" />
      </g>
    </>
  ),
  link: (
    <>
      <g className="vb-ic-link1">
        <path d="M10.2 13.8a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 0 0-5.7-5.7l-1.5 1.5" />
      </g>
      <g className="vb-ic-link2">
        <path d="M13.8 10.2a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 0 0 5.7 5.7l1.5-1.5" />
      </g>
    </>
  )
};

export interface VbIconProps {
  name: VbIconName;
  size?: number;
  className?: string;
  title?: string;
  style?: CSSProperties;
}

export function VbIcon({ name, size = 16, className, title, style }: VbIconProps): JSX.Element {
  return (
    <span
      className={`vb-ic vb-ic-${name}${className ? ` ${className}` : ''}`}
      style={{ ...(style ?? {}), ['--vb-ic-size' as string]: `${size}px` }}
      aria-hidden={title ? undefined : true}
      title={title}
      data-vb-icon={name}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        focusable="false"
      >
        {PATHS[name]}
      </svg>
    </span>
  );
}