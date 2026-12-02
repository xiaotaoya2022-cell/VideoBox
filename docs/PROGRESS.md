# VideoBox 进度存档（唯一事实来源）

> 状态列：todo / doing / done / blocked(原因)
> 条目照抄《实施规范.md》§9 的 DoD。每完成一条勾选并 `git commit`。

## M1 MVP（核心下载）——全部 done

- [x] M1-1 脚手架 build 通过；M1-2 解析→下载→进度→通知；M1-3 youtube/bilibili 真实链接端到端 + douyin 降级链；M1-4 持久化+暂停续传；M1-5 命名/SSRF 单测；M1-6 冒烟全绿

## M2 引擎矩阵——全部 done

- [x] M2-1 m3u8 分片下载+合并（Apple HLS E2E，产物 ffprobe 复核）
- [x] M2-2 直链引擎（Range 断点续传/3 次重试/逐跳 SSRF 复检；**限速与多分片并发未做**，记为增强项）
- [x] M2-3 aria2（HTTP 全生命周期 E2E 38.8MB；磁力管线验证，BT 完整下载受 swarm 健康度限制未验证）
- [x] M2-4 Cookie 管理（Netscape 导入/导出/清空、父域匹配、yt-dlp 临时 cookiefile）
- [x] M2-5 分流代理（分组开关+自实现 CONNECT 隧道，本地回环代理闭环 E2E；http 目标/socks 不代理，记为限制）
- [x] M2-6 抖音解析服务（PyPI 引擎库+自维护薄 FastAPI 包装；**抖音 Web API 需新鲜 Cookie，未注入则如实失败并降级 ytdlp**）

## M3 批量——4/5 done

- [x] M3-1 多链接粘贴批量；M3-3 master_id 主子任务（下载全部画质）；M3-4 并发可配+清空；M3-5 解析缓存(10min)
- [x] M3-2 **blocked(依赖)**：引擎库无 post/search 接口，抖音批量接口需签名+Cookie（红线不做对抗）；多链接粘贴已覆盖批量场景

## M4 扩展——全部 done

- [x] M4-1/2/3：本地桥（8722+token+Origin 校验，正/负路径验证）+ MV3 扩展（Cookie 采集/媒体嗅探/选项页）
- 注：扩展在真实 Chrome 的人工加载未自动化验证（桥接协议已全路径验证）

## M5 媒体处理——全部 done

- [x] ffmpeg 外部进程 + 18 项操作 + 工作台 UI；lavfi 自产样例 trim E2E 通过

## M6 字幕与 AI——全部 done（含如实注记）

- [x] M6-1 B 站弹幕 SRT（真实网络测试 ✓）；yt-dlp 字幕命令保留（**YouTube 字幕被上游 EJS 机制阻断，如实记录**）
- [x] M6-2 双路线：本地 faster-whisper（TTS 中文样例 E2E 关键词命中 ✓，pin av==14.2.0/hf_hub<1.0）+ 云端 OpenAI 兼容转写（用户 Key，代码完成未验证）
- [x] M6-3 LLM 总结/翻译/问答（OpenAI 兼容，mock E2E 全链路 ✓；真实云 Key 未验证）

## M7 云增强（可选）——未实施

- [ ] M7-1~M7-4 **blocked(可选+依赖)**：图片工具/视频去水印全部依赖百炼/火山/ICE/MediaKit **用户云 Key**（无法验证）；录屏依赖真实屏幕交互验证；按"质量优先、不留半成品"原则本轮不实施，接口结构可在下轮补齐

## 最终交付

- [x] F-1 electron-builder 打包 Windows NSIS 安装包 — **done**（dist/VideoBox Setup 0.1.0.exe，205.8MB + blockmap；win-unpacked 冒烟 exit 0、桥 8722 监听、VersionInfo ProductName=VideoBox/0.1.0；期间修复 files 递归打包致体积膨胀与 publish 配置崩溃两处）
- [x] F-2 docs/FINAL_REPORT.md — **done**

## 验证记录（§10，最终态）

- `npm install --ignore-scripts && npm run install-native` ✓；`npm run build` 零 error ✓
- `npx vitest run`：**69/69** 全绿 ✓
- `bash scripts/smoke.sh`：SMOKE PASSED ✓（install+native+build+vitest+启动）
- 真实链路 E2E（全部 exit 0 / ok:true）：
  - bilibili MV 端到端（212s，含 ffmpeg 合并）；youtube 4K 全片 722MB（ffprobe 634.59s）
  - 直链 MinGit zip（多跳重定向+SSRF 复检）；同链路经本地 CONNECT 代理（分流代理闭环）
  - m3u8：Apple bipbop HLS（分片并发+ffmpeg 合并，产物 600s 可读）
  - aria2：HTTP 38.8MB 全生命周期；磁力 addUri→downloading（BT 完成受 swarm 限制）
  - 暂停/续传：1080p 4.1MB 处暂停→恢复→完成
  - 媒体：lavfi 样例 trim E2E；转写：TTS 中文样例 faster-whisper 关键词命中；LLM：本地 mock OpenAI 兼容链路
  - 本地桥：正路径 200（pair/cookies/sniffed）+ 负路径 401/400（无 token/错 token/伪造 Origin/ftp URL）

## 第二轮：全自主设计·开发·走查冲刺（2026-12-03）

> 授权与范围见 `specs/第二轮-UI走查冲刺.md`；决策 D18-D43 见 `docs/DECISIONS.md`；走查详情见 `docs/UI_WALKTHROUGH_REPORT.md`。

- [x] R-1 设计系统与五页 IA 重做：双主题令牌系统（dark 默认）、分组导航 + PageContainer（1120 栅格）、全局工具条（网络胶囊/目录/主题）、StatusTag 等共享组件
- [x] R-2 清单 B 能力版图逐项决策与落地：输入容错整段消化 / 产物矩阵（复制直链·封面·文案）/ 解析透明度卡 / 任务双状态机+重下 / 类型分面+解析记录 / 媒体三段式工作台+操作预设 / 命名闭环（chips+预览+恢复默认）/ 设置分域+诊断面板 / 粘贴文本 AI 入口 / SSRF 保持+测试钩子（D24-D37）
- [x] R-3 走查基建：fixture-server（127.0.0.1:8723 lavfi 样例+Range）、UI_CASES.md 用例册（A2+B12+工程验收 C4）、ui-walkthrough.mjs（playwright-core CDP 附着真实应用）
- [x] R-4 真实 UI 走查执行：**阶段 A 2/2（blocked_ip/blocked_hostname）+ 阶段 B 12/12（含 B3 新产物文件证据、B6 真实设置页 LLM mock 全链路）**；发现并修复 5 个问题（P1 settingsSchema 静默剥离 AI 字段 / P2 表单定位错位 / P3 B3 陈旧行与 30s 轮询窗 / P4 命名模板跨运行残留 / P5 waitForFunction 参数误用），修复后复跑全绿
- [x] R-5 走查期间踩坑固化为决策：D41 文件快照防陈旧证据法 / D42 A 阶段唯一 query 隔离解析缓存 / D43 设置 schema 与表单字段对齐原则
- [x] R-6 收尾：build 零 error / vitest 全绿 / smoke 通过 / NSIS 重打 / UI_WALKTHROUGH_REPORT.md 产出 / 截图证据入库
