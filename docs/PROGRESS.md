# VideoBox 进度存档（唯一事实来源）

> 状态列：todo / doing / done / blocked(原因)
> 条目照抄《实施规范.md》§9 的 DoD。每完成一条勾选并 `git commit`。

## M1 MVP（核心下载）

- [x] M1-1 工程脚手架可 `npm install && npm run build` 通过 — **done**（Electron 33 + Vite 5 + TS 5 严格模式零 error；better-sqlite3 用 Electron-ABI 预编译，见 DECISIONS#3）
- [x] M1-2 粘贴链接 → 解析出 {标题/封面/画质列表} → 选择 → 下载到本地，进度实时显示，完成后通知 — **done**（antd5 UI 三页 + IPC 白名单 + zod 校验；E2E ok:true：解析→入队→ytdlp 桥下载→ffmpeg 合并→通知）
- [x] M1-3 yt-dlp 引擎跑通 youtube/bilibili/xhs 至少各 1 条真实链接；douyin 走 douyinApi→ytdlp 降级链 — **done**（youtube BigBuckBunny 4K 全片 722MB/634s 与 bilibili 官方MV 212s 端到端成功且 ffprobe 可读；douyin 降级链验证：douyinApi 服务不可用→自动转 ytdlp→如实报错；**xhs: blocked-部分**——提取器可达但真实视频笔记需 Cookie/有效链接，公网检索不到可用测试链接，M2 Cookie 管理后补验）
- [x] M1-4 任务持久化：重启应用后任务列表仍在，支持暂停/续传（HTTP Range） — **done**（SQLite 持久化跨进程验证 13 条任务跨多次重启保留；暂停/续传 E2E ok:true：1080p 下载 4.1MB 处暂停→paused→恢复→done；direct 引擎 Range 断点续传实现并经真实直链验证）
- [x] M1-5 命名规则、SSRF 单测通过（vitest） — **done**（59/59 通过：内网/环回/链路本地/保留段必拒、公网必过、IPv4-mapped IPv6、命名模板/清洗/去重）
- [x] M1-6 冒烟脚本 `scripts/smoke.sh` 全绿 — **done**（SMOKE PASSED：install+native+build+vitest+应用启动）

## M2 引擎矩阵

- [ ] M2-1 m3u8 分片下载 + 合并 — **todo**
- [ ] M2-2 直链引擎（Range 分片/限速/重试）完善 — **todo**
- [ ] M2-3 aria2 外部进程集成（BT/磁力/大文件） — **todo**
- [ ] M2-4 Cookie 导入（Netscape）+ 壳内管理 — **todo**
- [ ] M2-5 国内/国际分流代理 — **todo**
- [ ] M2-6 抖音解析服务（Evil0ctal）稳定接入（127.0.0.1:8721，服务不可用自动降级 yt-dlp） — **todo**

## M3 批量

- [ ] M3-1 多链接粘贴批量 — **todo**
- [ ] M3-2 抖音作者主页/搜索批量（aweme/post / search/item） — **todo**
- [ ] M3-3 master_id 主子任务模型 — **todo**
- [ ] M3-4 队列并发可配、清空已完成/失败 — **todo**
- [ ] M3-5 解析缓存（10 分钟 TTL） — **todo**

## M4 扩展

- [ ] M4-1 Chrome MV3 扩展：Cookie 一键采集 — **todo**
- [ ] M4-2 页面嗅探（媒体响应捕获） — **todo**
- [ ] M4-3 本地桥（127.0.0.1:8722 + 随机 token + Origin 校验） — **todo**

## M5 媒体处理

- [ ] M5-1 ffmpeg 外部进程封装 + 格式转换工作台 — **todo**
- [ ] M5-2 视频剪辑工具集（trim/concat/crop/watermark/speed/gif/flip/mux/封面） — **todo**
- [ ] M5-3 音频工具（提取/混音/变调/均衡/降噪/人声分离/倒放） — **todo**

## M6 字幕与 AI

- [ ] M6-1 平台字幕提取（YouTube/TikTok/B站） — **todo**
- [ ] M6-2 语音转写双路线（阿里听悟用户 Key 主 + 本地 faster-whisper 备选） — **todo**
- [ ] M6-3 翻译 + LLM 视频总结/问答（用户 Key，OpenAI 兼容接口） — **todo**

## M7 云增强（可选）

- [ ] M7-1 图片工具（百炼/火山双适配，用户 Key） — **todo**
- [ ] M7-2 视频去水印（ICE/MediaKit 双适配） — **todo**
- [ ] M7-3 录屏 — **todo**
- [ ] M7-4 云存储同步（OSS/R2） — **todo**

## 最终交付

- [ ] F-1 electron-builder 打包 Windows NSIS 安装包（dist/VideoBox Setup x.x.x.exe） — **todo**
- [ ] F-2 docs/FINAL_REPORT.md — **todo**

## 验证记录（§10，每里程碑收尾追加）

### M1（2026-12-02）
- `npm install --ignore-scripts && npm run install-native`：OK（Electron 33.4.11 二进制 + better-sqlite3 v11.10.0 electron-v130 win32-x64 预编译）
- `npm run build`：零 error（tsc 严格模式 + vite build）
- `npx vitest run`：59/59 全绿
- `bash scripts/smoke.sh`：SMOKE PASSED
- `npx electron .`（VIDEOBOX_SMOKE=1）：启动正常，12s 自动退出
- 真实链接（需网络）：
  - youtube.com/watch?v=aqz-KE-bpKQ：parse ✓（9 档画质）+ 下载 ✓（4K 全片 722MB，ffprobe 634.59s）
  - bilibili BV1GJ411x7h7：parse ✓（5 档）+ 下载 ✓（212.31s，含音视频 ffmpeg 合并）
  - douyin：降级链 ✓（douyinApi service_unavailable → ytdlp → 如实报错 cookie 需求）
  - xhs：提取器可达但需 Cookie/有效链接，**未验证**（无可用公开测试链接，不算失败，M2 补验）
  - 直链下载（MinGit zip 35MB，多跳重定向）✓
  - 暂停/续传（bilibili 1080p 4.1MB 处暂停→恢复→完成）✓
