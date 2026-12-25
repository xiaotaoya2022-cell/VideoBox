# VideoBox

> **VideoBox V2.1.0** — 开源、无广告、本地优先的多平台视频下载、文案提取、AI 总结问答、字幕编辑与音视频处理桌面工作台。

基于 **Electron 33 + React 18 + Ant Design 5 + TypeScript + Vite + SQLite + Rust Worker + yt-dlp + faster-whisper + FFmpeg + Aria2** 构建，采用克制高对比度的 **Native Desktop Studio** 视觉体系（支持深石墨 Dark / 瓷白 Light 双主题与中英切换）。

## v2.1 新增（Workflow 2.1）

- **三阶段工作流 IA**：导航按「采集 → 处理 → 产出」组织，新增常驻工作流侧栏（阶段切换 + 最近进行任务 + 最近素材）；命令面板按同一分组展示。
- **素材资产库**：下载完成的产物自动沉淀为素材卡片（封面、来源平台、清晰度、大小、时长、标签、备注），支持搜索、类型/平台/标签筛选、批量导出索引、内嵌预览，并一键送入字幕、文案、AI 总结、音视频或图片工作台。
- **全局命令面板 Ctrl+K v2**：模糊搜索、按工作流分组、最近使用、快捷键提示、完整键盘导航（↑↓ / Tab / Enter / Esc），可直接执行切主题、生成脱敏诊断包、打开内置浏览器等动作。
- **Design Token 单一事实源**：`design/tokens.json` 经 `scripts/generate-tokens.cjs` 同时生成主应用 CSS 变量与 Rust 安装器常量，品牌色、圆角、动效曲线统一。
- **Rust Worker sidecar**：直链下载断点续传（Range + `.worker.part`）、SHA-256 / 长度校验、任务 journal 崩溃恢复、可选 FFmpeg 后处理；不可用时自动回退 Node 下载器。
- **隐私与安全透明中心**：本地数据清单与一键清理、外联端点与发送内容、密钥加密状态、浏览器隔离与 Rust Worker 状态。
- **减弱动态效果显式设置**：设置 → 菜单与外观 提供「跟随系统 / 始终开启 / 始终关闭」三态；开启后强制关闭界面过渡、弹性回弹、列表高亮滑动与解析冲击波。
- **统一四态与无障碍**：Empty / Loading（骨架屏）/ Error / Offline 组件与全局离线提示；列表支持 ↑↓ / Home / End 移动焦点、Enter / Space 激活，全键盘焦点环清晰可见。
- **开源运营能力**：一键脱敏诊断包 zip、预填 GitHub Issue 模板、内置更新日志、稳定版 / 抢先体验双更新通道与 Release 资产下载；GitHub Actions 可复现发布流水线（core / offline / online + SHA256SUMS + 可选代码签名）。
- **在线轻量安装器**：`VideoBox-Setup-2.1.0-online.exe` 仅含原生安装界面与下载清单，安装时按 IP 择优直连/镜像下载核心安装器并做 SHA-256 强校验；同时保留离线完整包。

## 核心功能（9 大工作空间）

1. **首页指挥台**：万能输入框（支持直接粘贴分享文案/链接/本地文件）、快捷站点入口、六大工作区直达与最近资产流转。
2. **社媒下载器**
   - **抖音免 Cookie 多清晰度无水印解析**：原生直析 `4K` / `2K` / `1080p` / `720p` / `540p` / `original`（原画，无任何付费锁）及图文笔记，自动并行探测各档文件大小；
   - **默认清晰度偏好**：设置中可选 4K / 2K / 1080p / 720p / 540p / 仅音频，单条解析自动预选对应档位，批量下载共用同一偏好；找不到目标档位时回退最高画质；
   - **5 种解析模式**：单视频、用户主页、关键词搜索、播放列表、资源嗅探；
   - **紧凑组合操作条**：`MP4(清晰度) ▾`（含单行复制直链）、`MP3 ▾`（无独立音轨时自动下载并用 FFmpeg 提取 192k MP3）、`封面图 ▾`、`TXT` 文案保存、B站弹幕 `SRT`；
   - **批量下载与资产库**：支持多行分享文案自动消化、下载中/已下载与 5 分面筛选、内置预览播放；
   - **内置持久化嗅探浏览器**：自绘标题栏与滚动条、Dock 式导航、自动拦截 `.m3u8`/`.mpd`/`.mp4` 流媒体，支持一键同步登录态 Cookie 与采集页面作品；
   - **内置浏览器去广告**：接入开源 Ghostery AdBlocker（`@ghostery/adblocker-electron`），内置 EasyList / EasyPrivacy / uBlock Origin / EasyList China / AdGuard Chinese / Cookie 清理 / Annoyances 共 8 组 20 个规则文件（约 21 万条规则）；标题栏提供去广告开关、元素拾取拦截与规则中心，支持在线更新规则（失败自动回退旧规则）、站点白名单、手动规则与拾取规则管理；
3. **视频提取文案**：官方字幕直提（YouTube / B站）、本地 Faster-Whisper 转写、博主链接批量任务队列。
4. **AI 总结问答**：7 套系统提示词模板 + 自定义增删改、播放器与时间戳逐字稿联动、一键截帧插图笔记、多轮对话与 Markdown 导出；总结创建、切换提示词重生成与溯源问答均支持 SSE 流式输出，并可随时停止生成（已生成的部分内容会保留入库）。
5. **字幕 NLE 编辑器**：音频波形打轴、双语字幕轨道编辑、SRT/VTT/ASS/TXT/MD/JSON 多格式导出、AI 批量双语翻译与 FFmpeg 硬/软字幕压制。
6. **音视频工具箱**：25 项 FFmpeg 单步处理 + 多步 Pipeline 串联 + 音频波形与音视频/图文合成 + 本地 `delogo` 固定区域去水印。
7. **图片工具**：本地高速批量压缩/格式转换，并预留阿里云画笔擦除、超清修复、图片翻译、转动漫接口。
8. **素材资产库**：见上方 v2.1 新增；下载完成后自动入库，支持标签、备注、筛选、导出索引与跨工作台交接。
9. **设置中心**：下载目录与默认清晰度偏好、8 变量自定义命名模板与实时预览、4 种代理模式 + 分流 + 6 站测速、多服务商密钥（Electron `safeStorage` 本地加密存储）、Cookie 同步/导入导出、全局快捷键配置（点击后直接按键录入、冲突检测、清除与恢复默认）、底部悬浮 Dock 自定义、**隐私与安全透明中心**、**减弱动态效果三态设置**、配置备份/恢复（含快捷键，不含 API Key 等凭证）、打开数据目录、双通道更新与 Release 资产下载、脱敏诊断包 / 预填 GitHub Issue / 更新日志与环境健康自检。
9. **桌面体验**：主窗口与内置浏览器均为自绘标题栏；完全退出后冷启动时显示仅含 Logo 的启动窗口，随后毛玻璃遮罩从 Logo 周围向四周平滑扩充到主窗口实际大小，扩充本身作为真实加载进度（遮罩达到最大尺寸即加载完成），再与 Logo 同步淡出切入主窗口；主窗口会记住上次关闭时的大小与位置，从托盘唤出不会重复播放；系统托盘支持显示/隐藏、空间快捷入口、暂停/继续全部下载与退出；Windows 任务栏实时显示下载总进度；顶部运行胶囊展开/收起与 Toast 自动避让；Dock 导航支持真滑块点击与按住拖动；列表行滑动高亮光标（rAF 实时对齐、弹窗/浮层遮挡自动隐藏）与自绘滚动条；全局快捷键（默认 `Ctrl+K` 命令面板、`Ctrl+L` 聚焦解析、`Ctrl+J` 下载管理、`Ctrl+B` 内置浏览器、`Ctrl+Shift+D` 切换主题、`Ctrl+,` 设置中心，可自定义）；浅色/深色双主题与窗口最大化响应式布局。
10. **动效体系（Motion Recipe）**：参考「先蓄力再出发、轻元素轻弹 / 重面板稳住、相邻元素错峰 36ms、拖动 1:1 跟手、按下即时反馈、回弹约 10%」六原则：页面卡片与区块错峰入场；分段标签滑块、开关、进度滑块与按钮按压缩放；解析封面轻弹落位；主题切换背景 320ms 跟随；支持 `prefers-reduced-motion` 自动降级（底部 Dock 滑块保持原有交互与曲线）。
11. **安装程序**：独立 Electron 无边框安装界面（`installer/`），采用深海军蓝品牌侧栏 + 浅色内容区；支持修改/键入安装目录、磁盘根目录自动补全为 `<盘符>:\VideoBox`（如 `E:` → `E:\VideoBox`）、已有安装自动识别为覆盖升级、实时阶段与写入进度、失败重试、完成后可选立即启动；底层复用官方 NSIS 静默核心安装器，升级安装保留用户配置与下载记录。

## 能力边界说明（诚实对照）

| 模块 | 开箱即用（纯本地 / 零付费） | 需自带 API Key（BYOK） |
| --- | --- | --- |
| 社媒下载器 | 抖音免 Cookie 多清晰度无水印（含 4K/2K）、yt-dlp 千站解析、B站弹幕 SRT、批量下载、导出 TXT/封面、内置嗅探浏览器（去广告 + 元素拾取 + 站点白名单）& Cookie 同步 | 无 |
| 视频提取文案 | 官方字幕直提（YouTube / B站）、本地 Faster-Whisper 转写、博主批量任务队列 | 云端 ASR（OpenAI 兼容接口） |
| AI 总结问答 | 7 套提示词管理、视频播放器与时间戳逐字稿联动、截帧插图、Markdown 导出、流式输出与停止生成 | 大模型总结与对话（OpenAI / Gemini / DeepSeek / Claude / 本地 Ollama） |
| 字幕编辑器 | 波形打轴、双语编辑、6 格式导出、FFmpeg 硬/软字幕压制 | AI 批量双语翻译 |
| 音视频工具箱 | 25 项 FFmpeg 操作 + Pipeline + 自动提取 MP3 + 本地 `delogo` 去水印 | 火山引擎云端 AI 视频去文字/擦除 |
| 图片工具 | 本地高速批压/格式转换 | 阿里云图片翻译、画笔擦除、超清修复、转动漫 |

## 下载与安装

前往 [Releases](https://github.com/xiaotaoya2022-cell/VideoBox/releases) 下载最新 Windows x64 安装包：

- `VideoBox-Setup-<version>-online.exe`：在线轻量安装器（推荐，体积最小，安装时自动择优直连 / 镜像下载核心安装器并校验 SHA-256）。
- `VideoBox-Setup-<version>-offline.exe`：离线完整包，不含联网下载步骤。
- `SHA256SUMS.txt`：发布资产校验值。

设置 → 关于与诊断 支持「稳定版 / 抢先体验」双通道检查更新、查看更新日志、生成脱敏诊断包与预填 GitHub Issue。

> **关于代码签名**：仓库默认不附带 Windows 代码签名证书。若配置 `WIN_CERT_BASE64` / `WIN_CERT_PASSWORD` Secrets，`.github/workflows/release.yml` 会在发布前用 `signtool` 对安装包签名；未配置时产物为未签名版本，Windows SmartScreen 可能提示“未知发布者”。

## 本地开发与构建

```bash
# 安装依赖 & 生成设计 Token
npm install
npm run tokens

# 拉取内置去广告过滤列表（干净克隆需要；已有 adblock-lists/ 会跳过）
node scripts/fetch-adblock-lists.cjs

# 构建 Rust Worker 与安装器（需 Rust 工具链）
cargo build --release --manifest-path worker/Cargo.toml
cargo build --release --manifest-path installer/native/Cargo.toml

# 类型检查、构建与测试
npm run typecheck
npm run build
npm test
node scripts/smoke-v21.mjs   # 真实 Electron 冒烟（素材库 / 命令面板 / 隐私中心 / 减弱动效 / 诊断包）

# 启动开发版客户端
npm run dev

# 构建 Windows x64 安装包（core / offline / online，输出至 release/）
npm run dist
```

> 安装器源码位于 `installer/`（Rust 原生在线安装器 + Electron 无边框离线安装界面），构建脚本为 `scripts/build-custom-installer.cjs` 与 `scripts/build-online-installer.cjs`。核心安装器通过 `nsis.include`（`build/installer.nsh`）读取环境变量 `VB_INSTALL_DIR` 作为自定义安装目录，支持空格与中文路径。
>
> 说明：本仓库不包含第三方二进制工具与 Python 虚拟环境（`vendor/`、`.venv-ytdlp/`、`.venv-whisper/`）。打包完整安装包前请准备好 `vendor/ffmpeg`、`vendor/aria2` 与 `adblock-lists/`；CI 工作流 `.github/workflows/release.yml` 会自动完成这些步骤并运行全量校验。

## 许可证

[MIT](./LICENSE)
