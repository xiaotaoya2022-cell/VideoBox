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
