# VideoBox 决策记录

> 规则：歧义按《实施规范》§8 默认值清单决策；清单没有的，选工程上最稳妥方案并在此记录（含理由）。

| # | 日期 | 决策点 | 决策与理由 |
|---|---|---|---|
| 1 | 2026-12-02 | 本机无 MSVC 工具链，better-sqlite3 原生编译失败 | 放弃 npm 自动重编译。`npm install --ignore-scripts` 后由 `scripts/setup-native.sh` 手动拉取官方 **Electron-ABI 预编译**（better-sqlite3 v11.10.0 提供 electron-v130 win32-x64）。electron-builder.yml 设 `npmRebuild: false` + `asarUnpack: node_modules/better-sqlite3/**`。全程不依赖 VS Build Tools |
| 2 | 2026-12-02 | SSRF 校验器拦截 198.18.0.0/15（RFC2544 基准段）会破坏当前网络环境 | 实测本机 `www.youtube.com` 解析到 198.18.1.50（代理工具 TUN 模式的 Fake-IP DNS）。该段无真实可路由内网服务，放行不构成 SSRF 到内网的暴露面；**环回/私有(10/8,172.16/12,192.168/16)/链路本地/CGNAT/组播/文档段全部保留拦截**。单测已固化此边界 |
| 3 | 2026-12-02 | ytdlp 引擎下载 URL 选择 | 变体的 `url` 字段是解析时的格式直链（会过期/被格式匹配拒绝），**下载必须用 canonicalUrl（页面 URL）+ formatSelector 重新解析**。douyinApi/direct 变体的 url 才是真实下载直链 |
| 4 | 2026-12-02 | 子进程桥接终态事件 | Node 的 child `exit` 事件可能先于最后一段 stdout 数据送达，导致末尾 done/error 丢失。统一用 **`close`**（stdio 冲刷完毕）作为终态；并给 done/error 设置 settled 标志，防止 close 竞态把成功任务覆盖为失败 |
| 5 | 2026-12-02 | Python 解释器选择 | spawn 首参固定字面量 `'python'`，把 `.venv-ytdlp/Scripts` 前置到**子进程 PATH** 来选择项目 venv 解释器（无 venv 时回退系统 python）。避免拼接命令字符串 |
| 6 | 2026-12-02 | 手动代理（M1） | manual 代理只透传给 yt-dlp（`--proxy`）；自研 http 客户端（direct/douyinApi 变体下载）的代理支持（含 HTTPS CONNECT 隧道）推迟到 M2 与分流代理一起实现。默认跟随系统（Electron/yt-dlp 系统代理行为一致） |
| 7 | 2026-12-02 | E2E 结果文件路径 | e2e 结果固定写 `os.tmpdir()/videobox-e2e-result.json`（常量路径），不接受环境变量注入的路径（安全扫描路径穿越约束+无人值守确定性） |
| 8 | 2026-12-02 | 抖音解析服务鉴权 | 本地 Evil0ctal 服务按"受信通道"处理（《实施规范》§6）：client 只访问设置页可配的固定 baseURL（默认 127.0.0.1:8721）+ Bearer token，不过通用 SSRF 校验器；但其返回的**下载直链仍逐条过私有/保留 IP 检查**后才入库 |
| 9 | 2026-12-02 | 抖音解析服务实现形态变更 | 上游 Evil0ctal 仓库 v5 起重构为 uv+Docker 重型架构且 git 历史重写（requirements.txt/main:app 形态与旧 tag 全部消失），规格原定"克隆+uvicorn main:app"不可行。改为 **PyPI 同源引擎库 douyin-tiktok-scraper(Apache-2.0) + 本仓库自维护薄 FastAPI 包装**（services/parse-service/，MIT），客户端契约不变；抖音 Web API 需新鲜 Cookie，支持环境变量 VIDEOBOX_DOUYIN_COOKIE 注入用户自有 Cookie，未注入则如实失败并降级 yt-dlp（不做对抗） |
| 10 | 2026-12-02 | magnet: URI 的安全边界 | "所有程序发起的 URL 请求仅允许 http/https"针对 **HTTP 客户端**；magnet: 是交给 aria2 的 BT 协议 URI（不构成 SSRF 面），不走 validatePublicHttpUrl；aria2 仅绑定 127.0.0.1 RPC + 随机 secret |
| 11 | 2026-12-02 | 子进程启动模式统一 | 安全扫描要求 spawn 调用点命令名为内联字面量。统一约定：spawn('python'/'ffmpeg'/'aria2c', argv, {shell:false}) + 将工具目录前置到**子进程 PATH** 选择具体可执行文件（venv/vendor/resources），不拼接命令字符串 |
| 12 | 2026-12-02 | 手动代理的适用范围 | 仅支持 http 代理 + https 目标（自实现 CONNECT 隧道）；http:// 目标与 socks 代理暂不代理（影响面小，记录为后续增强）；手动代理只作用于程序内 http 客户端与 aria2(--all-proxy)，yt-dlp 用 --proxy |
| 13 | 2026-12-02 | E2E 代理覆盖钩子 | settings.getSettings() 支持 VIDEOBOX_E2E_PROXY 环境变量覆盖手动代理（仅自动化测试用，不写库），用于代理隧道的无头闭环验证 |
| 14 | 2026-12-02 | 转写"双路线"的云路线选型 | 听悟 CreateTask 需先把媒体传到用户 OSS（V4 签名上传）且无 Key 不可验证；改用 **OpenAI 兼容 /audio/transcriptions** 作为云路线（SiliconFlow/DashScope 兼容模式等均可接），用户填 baseUrl+Key+模型即用；听悟留待后续按需补 |
| 15 | 2026-12-02 | faster-whisper 依赖 pin | faster-whisper 1.2.1 与 av≥15 不兼容（av.open 移除 metadata_errors 参数）且 hf_hub 1.x 有 open() 兼容问题：setup-whisper.sh 固定 `huggingface_hub<1.0` + `av==14.2.0`(--only-binary)，模型下载走 hf-mirror.com |
| 16 | 2026-12-02 | E2E LLM mock 钩子 | VIDEOBOX_E2E_LLM=<baseUrl> 时 LLM 配置覆盖为本地 mock（scripts/llm-mock-for-e2e.js），验证 OpenAI 兼容全链路（真实云 Key 由用户配置后自然可用） |
| 17 | 2026-12-02 | M7 不在本轮实施 | M7 全部条目（百炼/火山图片工具、ICE/MediaKit 去水印、OSS/R2 同步）依赖用户云 Key 无法验证，录屏需真实屏幕交互验证；按"质量优先、不留半成品"原则延后，下轮补接口结构 |
