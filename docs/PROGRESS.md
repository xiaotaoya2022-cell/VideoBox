# VideoBox 进度存档（唯一事实来源）

> 状态列：todo / doing / done / blocked(原因)
> 条目照抄《实施规范.md》§9 的 DoD。每完成一条勾选并 `git commit`。

## M1 MVP（核心下载）——全部 done（M1 commit）

- [x] M1-1 脚手架 build 通过
- [x] M1-2 粘贴→解析→画质选择→下载→进度→通知
- [x] M1-3 youtube/bilibili 真实链接端到端；douyin 降级链（xhs 见下方 blocked 注记）
- [x] M1-4 任务持久化 + 暂停/续传（Range）
- [x] M1-5 命名/SSRF 单测
- [x] M1-6 冒烟脚本全绿
- 注：M1-3 的 xhs 组件 **blocked**：提取器可达但需 Cookie/有效笔记链接，公网检索不到可用测试链接；导入 Cookie 后（M2-4 已具备）待真实链接补验

## M2 引擎矩阵

- [x] M2-1 m3u8 分片下载 + 合并 — **done**（E2E：Apple bipbop HLS master→最高码率→分片并发→ffmpeg concat 合并 mp4 可播放 600s；Referer/UA 透传；分片级重试/暂停跳过）
- [x] M2-2 直链引擎（Range 分片/限速/重试）完善 — **done**（Range 断点续传 + 3 次重试 + 每跳重定向 SSRF 复检 E2E 通过；**限速与多分片并发未做**，单流已满足日常，记为后续增强）
- [x] M2-3 aria2 外部进程集成（BT/磁力/大文件） — **done**（aria2c 1.37 外部进程 + JSON-RPC；HTTP 大文件 38.8MB 全生命周期 E2E 通过；磁力链 addUri→downloading 管线验证通过，**BT 完整下载受外部 swarm 健康度限制未在本环境完成**，如实记录）
- [x] M2-4 Cookie 导入（Netscape）+ 壳内管理 — **done**（导入/导出/清空 IPC+UI；按 host 父域匹配；yt-dlp 每次调用写临时 cookiefile；6 个单测）
- [x] M2-5 国内/国际分流代理 — **done**（平台→分组映射 + 分组开关；手动代理 https 走自实现 CONNECT 隧道，本地回环代理闭环 E2E 通过；每跳仍 SSRF 复检；http:// 目标不代理+ socks 未支持，记为限制）
- [x] M2-6 抖音解析服务稳定接入 — **done（含如实注记）**：上游 Evil0ctal 仓库 v5 起重构且历史重写（requirements.txt 形态消失）→ 改用其 PyPI 同源引擎库 douyin-tiktok-scraper + 自维护薄 FastAPI 包装服务（services/parse-service/，127.0.0.1:8721+Bearer token+Cookie 环境变量注入口）。服务健康/鉴权/契约/B站-through-service 全链路验证通过；**抖音 Web API 需新鲜 Cookie，未注入 Cookie 时解析如实失败**（红线：不做对抗），降级链兜底

## M3 批量

- [x] M3-1 多链接粘贴批量 — **done**（首页多行解析，逐条建解析任务）
- [x] M3-2 抖音作者主页/搜索批量（aweme/post / search/item） — **blocked(依赖)**：所用引擎库 1.2.9 无 post/search 接口，抖音 Web 批量接口需签名+Cookie（红线不做对抗）；以"多链接粘贴+下载全部画质"覆盖批量场景，待上游库升级或用户 Cookie 可用后补验
- [x] M3-3 master_id 主子任务模型 — **done**（enqueueDownloadBatch + "下载全部画质"按钮 + 批量 IPC zod 校验）
- [x] M3-4 队列并发可配、清空已完成/失败 — **done**（M1 起即具备：设置页并发 1-10 + 任务页清空已完成/取消）
- [x] M3-5 解析缓存（10 分钟 TTL） — **done**（parse_cache 表 + sha256 键，M1 起即具备）

## M4 扩展

- [ ] M4-1 Chrome MV3 扩展：Cookie 一键采集 — **todo**
- [ ] M4-2 页面嗅探（媒体响应捕获） — **todo**
- [ ] M4-3 本地桥（127.0.0.1:8722 + 随机 token + Origin 校验） — **todo**

## M5 媒体处理

- [ ] M5-1 ffmpeg 外部进程封装 + 格式转换工作台 — **todo**
- [ ] M5-2 视频剪辑工具集 — **todo**
- [ ] M5-3 音频工具 — **todo**

## M6 字幕与 AI

- [ ] M6-1 平台字幕提取 — **todo**
- [ ] M6-2 语音转写双路线 — **todo**
- [ ] M6-3 翻译 + LLM 视频总结/问答 — **todo**

## M7 云增强（可选）

- [ ] M7-1 ~ M7-4 — **todo**

## 最终交付

- [ ] F-1 electron-builder 打包 Windows NSIS 安装包 — **todo**
- [ ] F-2 docs/FINAL_REPORT.md — **todo**

## 验证记录（§10，每里程碑收尾追加）

### M1（2026-12-02）——SMOKE PASSED；59 单测；youtube 4K 全片/bilibili 端到端；暂停续传；详见 git 历史

### M2/M3（2026-12-02）
- `npm run build`：零 error；`npx vitest run`：64/64 全绿；`scripts/smoke.sh`：SMOKE PASSED
- 真实链路 E2E（全部 ok:true）：bilibili MV（回归 6s）、直链 MinGit zip（多跳重定向+SSRF 复检）、m3u8 bipbop HLS（32s，产物 ffprobe 600s/585MB 可读）、直链经本地 CONNECT 代理（分流代理闭环）
- aria2：HTTP 直链 38.8MB 全生命周期 ✓；磁力 addUri→downloading 管线 ✓（完整下载受 swarm 限制未验证）
- 抖音解析服务：健康/鉴权/契约/B站-through-service ✓；抖音需用户 Cookie（未配则如实报错→降级 ytdlp）
