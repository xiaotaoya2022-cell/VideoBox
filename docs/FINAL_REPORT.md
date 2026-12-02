# VideoBox 终版报告（FINAL_REPORT）

> 任务：无人值守全自主开发，按《实施规范》M1→M6 顺序推进（M7 可选），最终产出 Windows NSIS 安装包。
> 本报告为终版；进度明细以 `docs/PROGRESS.md` 为准，决策以 `docs/DECISIONS.md`（第一轮 17 条 + 第二轮 D18-D43）为准。
> 第二轮（全自主设计·开发·走查冲刺）详见下方 §7。

## 1. 里程碑/条目状态总表

| 里程碑 | 状态 | 说明 |
|---|---|---|
| M1 核心下载 MVP | ✅ 全部 done | 脚手架/解析/画质选择/下载/进度/通知/持久化/暂停续传/SSRF 单测/冒烟全绿 |
| M2 引擎矩阵 | ✅ 全部 done（含如实注记） | m3u8/直链/aria2/Cookie/分流代理/抖音解析服务 |
| M3 批量 | ✅ 4/5（M3-2 blocked 依赖） | 多链接粘贴/主子任务/并发可配/解析缓存；抖音作者页与搜索批量因引擎库无接口+Web API 需签名 Cookie（红线不做对抗）→ blocked |
| M4 浏览器扩展 | ✅ 全部 done | 本地桥(8722+token+Origin) + MV3 扩展(Cookie 采集/媒体嗅探)，正/负路径验证通过 |
| M5 媒体处理 | ✅ 全部 done | ffmpeg 外部进程 18 项操作 + 工作台 UI，trim E2E 通过 |
| M6 字幕与 AI | ✅ 全部 done（含如实注记） | B 站弹幕 SRT ✓；双路线转写（本地 whisper E2E ✓ + 云端兼容接口，用户 Key）；LLM 总结/问答（mock 全链路 ✓，真实 Key 用户自配） |
| M7 云增强（可选） | ⏸ 本轮不实施 | 全部依赖用户云 Key（不可验证）/录屏需屏幕交互；记 DECISIONS#17 |
| 最终打包 | ✅ done | dist/VideoBox Setup 0.1.0.exe（见 §3） |

## 2. 验证结果（§10）

### 必过项（全绿）
- `npm run build`：零 error（TS 严格模式 ×2 套 tsconfig）
- `npx vitest run`：**69/69**（SSRF 47 例含 IPv4-mapped/保留段边界、命名 13、弹幕解析 4、Cookie 5）
- `bash scripts/smoke.sh`：SMOKE PASSED（install --ignore-scripts → install-native → build → vitest → 冒烟启动）
- `npx electron .`（VIDEOBOX_SMOKE=1）：exit 0，本地桥 8722 正常监听

### 真实链接/链路 E2E（全部 exit 0 / ok:true，需网络的均真实跑通）
| 场景 | 结果 |
|---|---|
| bilibili BV1GJ411x7h7 端到端 | ✓ 212.31s 产物，含音视频 ffmpeg 合并 |
| YouTube 4K（aqz-KE-bpKQ） | ✓ 全片 722MB / 634.59s（ffprobe 复核） |
| 直链（MinGit zip 35MB，多跳重定向） | ✓ 逐跳 SSRF 复检 |
| 直链经本地 CONNECT 代理 | ✓ 分流代理闭环（manual 模式） |
| m3u8（Apple bipbop HLS） | ✓ master→最高码率→分片并发→合并，产物 600s 可读 |
| aria2 HTTP | ✓ 38.8MB 全生命周期（RPC） |
| aria2 磁力 | ◑ addUri→downloading 管线 ✓；BT 完整下载受 swarm 健康度限制未验证 |
| 暂停/续传 | ✓ 1080p 4.1MB 处暂停→恢复→完成（yt-dlp .part 续传） |
| 媒体处理 | ✓ lavfi 自产样例 trim（无外部输入路径） |
| 本地转写 | ✓ PowerShell TTS 中文样例 → faster-whisper base，关键词全命中 |
| LLM 链路 | ✓ 本地 mock（OpenAI 兼容）全链路；真实云 Key 由用户配置 |
| 本地桥 | ✓ 正路径 200（pair/cookies/sniffed）；负路径 401/400（无/错 token、伪造 Origin、ftp URL 过滤） |
| 小红书 | ✗ 未验证：无可用公开测试链接（提取器可达但需 Cookie/有效笔记链接），不算失败如实标注 |
| 抖音（无 Cookie） | 降级链 ✓（douyinApi 不可用→ytdlp→如实报错需 Cookie）；注入用户 Cookie 后走解析服务 |
| 抖音解析服务 | ✓ 健康/鉴权/契约/B 站-through-service 全链路；抖音 Web API 需新鲜 Cookie（未注入则如实失败） |

### 未验证项与原因
- 云转写/LLM 真实云 Key：无用户 Key（结构按 OpenAI 兼容标准实现，配置即用）
- 扩展在真实 Chrome 的人工加载：桥接协议已全路径验证，扩展为标准 MV3 结构
- BT 完整下载：依赖外部 swarm 健康度
- YouTube 平台字幕：yt-dlp 上游 EJS/PO 机制变动阻断（红线不做对抗）；B 站以弹幕 SRT 落地

## 3. 打包产物

- **`dist/VideoBox Setup 0.1.0.exe`**（NSIS，**205.8MB** + blockmap；VersionInfo: ProductName=VideoBox, Version=0.1.0）
- 内容：Electron 33.4.11 + asar 应用 + resources/{ffmpeg 9.0 全量双 exe, aria2, yt_bridge}（外部进程随包分发）+ better-sqlite3（Electron-ABI 预编译，asarUnpack）
- 验证：`win-unpacked/VideoBox.exe` 冒烟 exit 0，桥 8722 监听正常；构建日志无报错（签名跳过为无证书时的预期行为）
- 排障记录：①初版 `files: dist/**` 误把上一轮安装包打进 asar 致体积逐轮膨胀（587→881MB），已改为 dist/{main,preload,renderer,shared}；②update-info 步骤因无发布仓库崩溃（electron-builder v25 已知行为），按官方方式在配置级 `publish: null` 禁用（v0.1 不含 electron-updater）

## 4. 关键决策摘要（详见 DECISIONS.md，共 17 条）

1. 无 MSVC 环境 → better-sqlite3 走官方 Electron-ABI 预编译（`npm install --ignore-scripts` + `setup-native.sh`）
2. SSRF 校验器保留全部高危段拦截；仅放行 198.18/15（TUN Fake-IP 环境必需，无内网暴露面）
3. ytdlp 引擎下载用页面 URL+formatSelector（变体直链会过期）
4. 子进程终态用 `close`（stdio 冲刷）而非 `exit`（竞态丢尾事件）+ settled 标志防覆盖
5. spawn 统一"字面量命令名 + argv 数组 + 工具目录前置 PATH"模式（venv/vendor/resources）
6. 上游 Evil0ctal 仓库 v5 重构致原方案不可行 → PyPI 同源引擎库 + 自维护薄 FastAPI 包装（契约不变）
7. magnet: 交给 aria2（BT 协议，非 HTTP 请求，不适用 SSRF 校验器；RPC 仅绑 127.0.0.1+随机 secret）
8. 转写云路线改为 OpenAI 兼容 /audio/transcriptions（听悟需 OSS V4 上传链且无 Key 不可验证）
9. faster-whisper pin：huggingface_hub<1.0 + av==14.2.0（av19 移除 metadata_errors）
10. M7 延后（依赖用户云 Key 不可验证；质量优先不留半成品）

## 5. 已知问题与接续说明

### 已知问题（不阻塞交付）
1. 直链引擎未做分片并发与限速（单流+断点续传已满足日常；接口已预留 chunkConcurrency）
2. 安装包 205.8MB（主因全量 ffmpeg ≈444MB 原始体积，换 essentials 版可再减约 130MB）
3. http:// 目标的手动代理与 socks 代理未支持（https CONNECT 隧道已实现）
4. B 站部分 API 对当前代理出口 IP 间歇性风控（已做可读报错；pagelist 等宽松接口优先）
5. xhs 真实链接验证与抖音批量（M3-2）依赖 Cookie/上游库能力，待补验
6. 自动更新元数据（latest.yml）未生成：v0.1 不含 electron-updater，已在打包配置禁用发布步骤

### 接续说明（给下一轮任务）
- 续跑入口：读 `docs/PROGRESS.md` 从第一个非 done 条目继续（当前全部可达条目 done，仅 M3-2/M7 blocked 与若干"未验证"注记）
- 环境：`npm install --ignore-scripts && npm run install-native`；yt-dlp/whisper/解析服务分别 `scripts/setup-ytdlp.sh` / `setup-whisper.sh` / `setup-parse-service.sh`；外部工具 `setup-external-tools.sh`
- E2E 钩子：`VIDEOBOX_E2E(_MODE/_URL/_PROXY/_LLM/_MEDIA/_ASR/_BRIDGE_HOLD)`（见代码与 DECISIONS#13/16）
- 短平快补强清单：①直链分片并发+限速 ②essentials ffmpeg 减包体 ③xhs Cookie 补验 ④听悟客户端 ⑤M7 结构化客户端

## 6. 提交清单（git log）

- M1 核心下载 MVP → M2+M3 引擎矩阵与批量 → M4 扩展+本地桥 → M5 媒体处理 → M6 字幕/转写/LLM → 文档收尾+打包配置 →（第二轮）设计系统+五页重做+走查基建+真实 UI 走查全绿+报告文档
- 每条目一 commit；`specs/` 与 `docs/` 存档文档从未改动删减

## 7. 第二轮：全自主设计·开发·走查冲刺（2026-12-03）

> 交付细节以 `docs/UI_WALKTHROUGH_REPORT.md` 为准；决策 D18-D43 见 `docs/DECISIONS.md`。

**做了什么**：五页 UI 全面重做（双主题令牌系统 / 分组导航+栅格 / 全局工具条 / StatusTag 共享组件）；清单 B 14 个能力维度逐项"评估→决策→落地/延后"（输入容错、产物矩阵、解析透明度、双状态机、类型分面、三段式工作台+预设、命名闭环、设置分域+诊断、粘贴文本 AI、SSRF 测试钩子）；本地 fixture + playwright-core CDP 走查基建。

**走查结果**：阶段 A（SSRF 负路径）2/2 ✅；阶段 B（全功能真实 UI）12/12 ✅——含 B3 下载文件证据（点击前后目录快照 diff）、B6 真实设置页配置 LLM mock 总结全链路、B9 失败重下闭环。走查中发现并修复 3 个真实产品缺陷（设置 schema 静默剥离 AI 字段、表单定位错位、陈旧行/轮询窗导致的证据失真），详见报告 §5。

**验证**：`npm run build` 零 error；vitest 全绿（79，较第一轮 +10：SSRF 钩子边界等）；smoke 通过；NSIS 安装包按第二轮源码重打。

**如实未验证**：云转写/LLM 真实云 Key（用户自配即用）；抖音批量（依赖 blocked）；YouTube 平台字幕（上游阻断不做对抗）；真实站点端到端沿用第一轮 E2E 结论未重复。
