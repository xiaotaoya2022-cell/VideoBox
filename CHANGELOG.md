# Changelog

## [2.1.2] - 2026-12-26
- 修复安装后首次启动无窗口且手动再次打开报 `Error: db not initialized`：发布流水线未为 Electron 33 重建 `better-sqlite3` 原生模块（ABI 115 vs 130），导致 `initDb()` 抛错后主进程无窗口残留并占用单实例锁；`npm ci` 后新增 `electron-builder install-app-deps` 重建原生依赖，并开启 `npmRebuild: true` / `postinstall`。
- 主进程启动增加兜底：启动阶段异常时弹出明确错误提示并退出，不再留下占用单实例锁的僵尸进程；`second-instance` 在初始化完成前排队，避免 `initDb` 之前调用 `getSettings()` 触发 `db not initialized`。
- 修复安装器完成页勾选“立即运行”后软件未拉起（根因同上：应用启动即崩溃且残留进程）。

## [2.1.1] - 2026-12-26
- 修复抖音「原画（original）」档位体积显示为几十 B 的假数据：封面/清晰度体积探测由 HEAD 改为 Range GET（`bytes=0-0`）读取 `Content-Range` 总长度，只信任 200/206 媒体响应，忽略 403/错误页的 `Content-Length`；直链引擎同步改用同一探测逻辑。
- 修复抖音原画解析体积显示异常后，下载管理任务总大小随之错误的问题。

## [2.1.0] - 2026-12-26
Workflow 2.1：素材资产库、命令面板、隐私透明中心、Rust Worker 与开源发布流水线

- 新增「素材资产库」空间：下载产物自动沉淀为素材卡片，支持缩略图、标签、平台/类型筛选、批量导出与下游交接。
- 导航升级为采集 / 处理 / 产出三阶段工作流，新增常驻工作流侧栏与最近任务/素材。
- 全局命令面板支持模糊搜索、分组、快捷键提示、最近使用与完整键盘导航。
- 设计 Token 单一事实源（design/tokens.json）：主应用 CSS 与 Rust 原生安装器共享品牌色、圆角与动效参数。
- Rust Worker sidecar：直链下载断点续传、SHA-256 校验、任务 journal 重启恢复与 FFmpeg 后处理扩展点。
- 隐私与安全透明中心：本地数据清单与一键清理、外联域名用途、密钥加密状态、浏览器权限与隔离状态。
- 新增显式“减弱动态效果”设置（跟随系统 / 始终开启 / 始终关闭），统一空态/加载/错误/离线组件与键盘焦点环。
- 新增一键脱敏诊断包、预填 GitHub Issue 反馈模板与内置更新日志。
- 更新通道支持稳定版 / 抢先体验版双通道，并在设置中展示可下载的 Release 资产。
- 新增 GitHub Actions 可复现构建流水线：core / offline / online 安装包、SHA256SUMS 与可选 Windows 代码签名。

## [2.0.0] - 2026-12-25
VideoBox 2.0 Native Desktop Studio

- 全新 Spatial Glass 空间界面与 MEMORA 风格设计系统（Porcelain Daylight / Studio Graphite 双主题）。
- 抖音全内容形态解析与下载：视频 / 图文 / 长文章，支持 2K / 4K 清晰度档位。
- 内置浏览器广告拦截、元素拾取、规则管理与白名单。
- AI 总结问答、字幕工作台、音视频批处理与图片工具。
- 自绘标题栏、系统托盘、全局快捷键配置、可拖动滑块与自绘安装器。