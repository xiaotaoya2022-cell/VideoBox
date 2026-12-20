# VideoBox

> **VideoBox V2.0.0** — 开源、无广告、本地优先的多平台视频下载、文案提取、AI 总结问答、字幕编辑与音视频处理桌面工作台。

基于 **Electron 33 + React 18 + Ant Design 5 + TypeScript + Vite + SQLite + yt-dlp + faster-whisper + FFmpeg + Aria2** 构建，采用克制高对比度的 **Native Desktop Studio** 视觉体系（支持深石墨 Dark / 瓷白 Light 双主题与中英切换）。

## 核心功能（8 大工作空间）

1. **首页指挥台**：万能输入框（支持直接粘贴分享文案/链接/本地文件）、快捷站点入口、六大工作区直达与最近资产流转。
2. **社媒下载器**
   - **抖音免 Cookie 多清晰度无水印解析**：原生直析 `1080p` / `720p` / `540p` / `original`（原画，无任何付费锁）及图文笔记，自动并行探测各档文件大小；
   - **5 种解析模式**：单视频、用户主页、关键词搜索、播放列表、资源嗅探；
   - **紧凑组合操作条**：`MP4(清晰度) ▾`（含单行复制直链）、`MP3 ▾`（无独立音轨时自动下载并用 FFmpeg 提取 192k MP3）、`封面图 ▾`、`TXT` 文案保存、B站弹幕 `SRT`；
   - **批量下载与资产库**：支持多行分享文案自动消化、下载中/已下载与 5 分面筛选、内置预览播放；
   - **内置持久化嗅探浏览器**：自动拦截 `.m3u8`/`.mpd`/`.mp4` 流媒体，支持一键同步登录态 Cookie 与采集页面作品。
3. **视频提取文案**：官方字幕直提（YouTube / B站）、本地 Faster-Whisper 转写、博主链接批量任务队列。
4. **AI 总结问答**：7 套系统提示词模板 + 自定义增删改、播放器与时间戳逐字稿联动、一键截帧插图笔记、多轮对话与 Markdown 导出。
5. **字幕 NLE 编辑器**：音频波形打轴、双语字幕轨道编辑、SRT/VTT/ASS/TXT/MD/JSON 多格式导出、AI 批量双语翻译与 FFmpeg 硬/软字幕压制。
6. **音视频工具箱**：25 项 FFmpeg 单步处理 + 多步 Pipeline 串联 + 音频波形与音视频/图文合成 + 本地 `delogo` 固定区域去水印。
7. **图片工具**：本地高速批量压缩/格式转换，并预留阿里云画笔擦除、超清修复、图片翻译、转动漫接口。
8. **设置中心**：8 变量自定义命名模板与实时预览、4 种代理模式 + 分流 + 6 站测速、多服务商密钥（Electron `safeStorage` 本地加密存储）、Cookie 同步/导入导出、底部悬浮 Dock 自定义与环境健康自检。

## 能力边界说明（诚实对照）

| 模块 | 开箱即用（纯本地 / 零付费） | 需自带 API Key（BYOK） |
| --- | --- | --- |
| 社媒下载器 | 抖音免 Cookie 多清晰度无水印、yt-dlp 千站解析、B站弹幕 SRT、批量下载、导出 TXT/封面、内置嗅探浏览器 & Cookie 同步 | 无 |
| 视频提取文案 | 官方字幕直提（YouTube / B站）、本地 Faster-Whisper 转写、博主批量任务队列 | 云端 ASR（OpenAI 兼容接口） |
| AI 总结问答 | 7 套提示词管理、视频播放器与时间戳逐字稿联动、截帧插图、Markdown 导出 | 大模型总结与对话（OpenAI / Gemini / DeepSeek / Claude / 本地 Ollama） |
| 字幕编辑器 | 波形打轴、双语编辑、6 格式导出、FFmpeg 硬/软字幕压制 | AI 批量双语翻译 |
| 音视频工具箱 | 25 项 FFmpeg 操作 + Pipeline + 自动提取 MP3 + 本地 `delogo` 去水印 | 火山引擎云端 AI 视频去文字/擦除 |
| 图片工具 | 本地高速批压/格式转换 | 阿里云图片翻译、画笔擦除、超清修复、转动漫 |

## 下载与安装

前往 [Releases](https://github.com/xiaotaoya2022-cell/VideoBox/releases) 下载最新 Windows x64 安装包（`VideoBox Setup 2.0.0.exe`）。

## 本地开发与构建

```bash
# 安装依赖
npm install

# 类型检查、构建与单元测试
npm run typecheck
npm run build
npm test

# 启动开发版客户端
npm run dev

# 构建 Windows x64 NSIS 安装包（输出至 release/）
npm run dist
```

> 说明：本仓库不包含第三方二进制工具与 Python 虚拟环境（`vendor/`、`.venv-ytdlp/`、`.venv-whisper/`）。打包完整安装包前请先按需运行 `scripts/setup-*.sh` 准备好 `vendor/ffmpeg` 与 `vendor/aria2`。

## 许可证

[MIT](https://github.com/xiaotaoya2022-cell/VideoBox/blob/main/package.json)
