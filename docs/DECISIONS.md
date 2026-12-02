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

---

# 第二轮（全自主设计·开发·走查冲刺，2026-12-03）

> 本轮授权：界面观感/交互/功能取舍全部自主决策。以下为**有意识做出的设计决策**及其理由；维度自评结论见 `docs/UI_WALKTHROUGH_REPORT.md`。

## 设计系统与信息架构

| # | 决策点 | 决策与理由 |
|---|---|---|
| 18 | 产品个性与主题系统 | **暗色为主的双主题系统**（dark 默认 + light）。理由：下载器类工具的用户常长时间挂机盯着进度，暗色更符合场景（对标 DataTool/Motrix 气质）；主题以 antd ConfigProvider 算法 + 设计令牌（`renderer/theme.ts`：色板/字阶/间距/圆角全部集中定义）实现，不做散落 inline 色值；用户切换持久化到 settings.uiTheme |
| 19 | 布局与栅格 | 左侧分组导航（下载/工作台/系统三族）+ 内容区统一 `PageContainer`（maxWidth 1120 + 8px 栅格内边距）。窗口 minSize 960×600，缩放全程 flex/grid 不破形 |
| 20 | 全局工具条 | 顶部常驻：页面标题、网络出口状态 pill（代理模式+解析服务状态）、打开下载目录、主题切换。**账户区不做**（红线：无会员/账户系统） |
| 21 | 排版/色彩/一致性 | 字阶 12/13/14/16/20（antd token fontSize），语义色只用 antd 语义（success/error/warning/processing）不自造；平台品牌色映射表统一放 theme.ts；所有状态一律 StatusTag 组件，杜绝每页自写 Tag color |
| 22 | 动效语言 | 只保留三类动效：页面切换淡入（120ms）、进度条 antd 默认、按钮/卡片 hover 反馈（antd 自带）。不做入场动画堆砌——工具类产品动效服务于"状态被看见"，炫技反噬效率 |
| 23 | 文案语言 | 全中文（uiLang 默认 zh-CN 不变），错误文案必须"说人话+给下一步"（如实报错红线），技术错误码放次级文本 |

## 功能取舍（清单 B 逐项决策）

| # | 决策点 | 决策与理由 |
|---|---|---|
| 24 | B1 输入容错 | 新增**分享口令整段消化**：粘贴任意文本自动抽取其中 http/https 链接（含抖音 v.douyin 短链），无链接时提示"未检测到有效链接"；多链接逐条解析并汇总成败 |
| 25 | B2 产物矩阵 | 解析结果卡增加：单档"复制直链"、"保存封面"（封面图入下载队列，direct 引擎）、"保存文案"（标题/作者/链接/简介写入 texts/*.txt）。描述字段打通：ParseResult 新增 description（yt-dlp meta 透传） |
| 26 | B3 解析透明度 | 解析中显示**实时计时骨架卡**；完成后显示"命中平台 + 耗时 + 引擎链"；失败卡保留完整错误 + 重试按钮。解析记录历史（parser:history 第一轮已有 IPC 但 UI 未用）在任务中心可见 |
| 27 | B4 站点矩阵 | 首页提供 8 平台快捷矩阵（点击经 app:openExternal 用系统浏览器打开，http/https 校验）。**内嵌浏览器延后**：Electron 内嵌 BrowserView 采集需与扩展桥重复建设 Cookie/嗅探链路，投入产出比低，M4 扩展已覆盖页面嗅探场景 |
| 28 | B5 批量生命周期 | 任务中心增加解析记录区（状态机：待处理/解析中/成功/失败 + 失败重试）；下载表增加"重新下载"（done 任务重建入队，按 parse 结果找回变体）；解析失败重试=原 URL 重新 parse |
| 29 | B6 资产库视角 | 任务中心顶部**类型分面统计条**（全部/视频/音频/图片/字幕 + 数量徽标），点击过滤；行内时间线元数据（创建/完成时刻）；快捷动作补齐：打开目录/复制链接/重新下载/删除 |
| 30 | B7 批处理工作台 | 媒体页重构为**素材→能力→参数与执行**三段式；非合并类操作支持多文件逐项批处理（逐项状态：排队/处理中/成功/失败 + 失败项重试）；操作预设保存/应用/删除（localStorage，跨会话本机持久） |
| 31 | B8 命名闭环 | 命名模板升级为完整闭环：变量 chips 一键插入 + 实时预览（naming:preview IPC，主进程 naming.ts 单一实现）+ 恢复默认 |
| 32 | B9 信息架构 | 设置页改**分域 Tabs**（下载/网络/平台服务/界面/AI 服务商/扩展桥接/诊断）；首页顶部增加能力目录卡（四大能力入口直达） |
| 33 | B10 文案转写族 | 视频→文字（已有）+ 转写结果一键存 TXT（asset:text）；B 站弹幕 SRT（已有）入口收编到解析卡；**博主主页批量转文字延后**（依赖抖音批量接口，M3-2 同因 blocked）；YouTube 字幕被上游阻断（第一轮已记录，不做对抗） |
| 34 | B11 AI 增值族 | 转写/AI 页增加"直接粘贴文本"入口（无需先转写即可总结/问答）；服务商凭证配置域集中在设置页 AI 服务商 Tab，页面内显示配置就绪状态而非裸 Key |
| 35 | B12/13 工具条与诊断 | 顶栏直达下载目录；设置页新增**诊断域**：sys:diagnostics IPC 自检 yt-dlp venv/ffmpeg/aria2/解析服务/本地桥/代理模式，一键刷新，问题项给出修复指引（出问题可自助） |
| 36 | B14 安全隐私 | SSRF 校验器保持第一轮全部拦截策略（含逐跳重定向复检）；新增测试唯一钩子 `VIDEOBOX_E2E_ALLOW_LOOPBACK=1`（仅自动化走查放行 127.0.0.1，默认关闭，单测固化默认拒绝）；API Key 在 UI 用密码框掩码显示 + "已配置"状态标识，明文仅存本机 SQLite（本地单用户应用，不上传；设置页导出功能不含 Key） |
| 37 | 媒体页路径输入 | 素材选择除文件对话框外新增**手动路径输入**（回车确认）：既服务高级用户，也让自动化走查可以不经原生对话框驱动完整流程 |

## 走查与验证

| # | 决策点 | 决策与理由 |
|---|---|---|
| 38 | 走查方法 | playwright-core `connectOverCDP` 附着 `npx electron . --remote-debugging-port=9222` 的内置 Chromium，像用户一样点击输入；证据 = 截图（docs/ui-walkthrough/）+ DOM 断言 + 文件证据（产物存在/ffprobe）；用例入册 docs/UI_CASES.md |
| 39 | 本地 fixture | 外网不稳时走本地 fixture：`scripts/fixture-server.mjs` 于 127.0.0.1:8723 托管 ffmpeg lavfi 生成样例 mp4/封面 jpg；配合 D36 钩子让解析/下载全链路可离线复现；负路径用例（钩子关闭时访问 127.0.0.1 被拒）同时入册验证安全验收 |
| 40 | 转写实测范围 | UI 走查覆盖转写页全部状态与粘贴文本→AI 总结链路（LLM 用本地 mock 钩子）；本地 whisper 真实转写第一轮已 E2E 验证（模型重下载耗时不稳定），本轮不重复实测，标记 covered-by-prior |
| 41 | B3 文件证据的防陈旧方法 | "下载目录 5 分钟内出现产物"会同时漏报（引擎链 ytdlp→direct 回退 >30s）与误报（上一轮运行 3 分钟内的旧产物）。改为**点击前快照下载目录文件集，断言"点击后新出现"的产物**，轮询窗 120s；DOM 行状态仅作截图佐证不作硬断言 |
| 42 | A 阶段与解析缓存的隔离 | 解析缓存（10min）会让"钩子开启运行刚成功解析过的 URL"在钩子关闭的 A 阶段命中缓存直接出成功卡，SSRF 门根本不触发（实测踩中）。A 阶段所有用例 URL **追加唯一 query**（`?_a=<ts>`）保证缓存必未命中、门必当场触发；fixture 对 query 不敏感，行为不受影响 |
| 43 | 设置 IPC schema 的完整性原则 | `settingsSet` 的 zod schema 必须与前端表单字段**逐字段对齐**：zod `parse()` 默认剥离未知键，漏一个字段=该字段静默丢存无任何报错（B6 根因）。已补齐 AI 相关 7 字段并以单测固化"未声明字段被剥离"这一行为本身作为警示 |
