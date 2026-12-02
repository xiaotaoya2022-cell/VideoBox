# VideoBox UI 走查报告（第二轮 · 全自主设计冲刺）

> 日期：2026-12-03 · 执行：无人值守全自主
> 方法：`npx electron . --remote-debugging-port=9222` 启动真实应用，playwright-core `chromium.connectOverCDP('http://127.0.0.1:9222')` 附着内置 Chromium 像用户一样点击/输入；证据 = 截图（`docs/ui-walkthrough/`）+ DOM 断言 + 文件证据。外网不稳全部走本地 fixture（127.0.0.1:8723）。
> 用例册：`docs/UI_CASES.md` · 决策记录：`docs/DECISIONS.md`（第二轮 D18-D40）
> 运行方式：`node scripts/ui-walkthrough.mjs a|b`（a=SSRF 负路径，b=全功能走查）

## 1. 结论速览

- **阶段 A（SSRF 默认拒绝）**：2/2 ✅
- **阶段 B（全功能真实 UI 走查）**：12/12 ✅（B0-B10，B3 含文件证据）
- **阶段 C（工程验收）**：`npm run build` 零 error / vitest 全绿（79）/ smoke 通过 / NSIS 重打通过（见 §4）
- 走查过程中发现并修复 **3 个真实产品缺陷**（见 §5），全部修复后复跑全绿。

## 2. 清单 A：14 个界面专业度维度——设计决策 + 自评

> 每项：决策编号对应 `docs/DECISIONS.md` 第二轮表；自评级：好 / 达标 / 不足（附后续）。

| # | 维度 | 设计决策（编号） | 自评 | 依据与说明 |
|---|------|----------------|------|-----------|
| 1 | 视觉层级 | D18/D19：暗色主基调 + 分组导航三族 + 每页单一主任务区（首页=解析卡，任务中心=表+分面） | **好** | 每页只有一个视觉重心；解析中/结果/下载三类信息以卡片顺序自然引导视线 |
| 2 | 信息密度与留白节奏 | D19：PageContainer 统一 maxWidth 1120 + 8px 栅格；表格密集区（任务中心）用紧凑密度，浏览区（首页/媒体）宽松 | **好** | 浏览场景与管理场景密度分化明确；1120 上限避免超宽屏行长失控 |
| 3 | 排版系统 | D21：字阶 12/13/14/16/20 全部走 antd token，页标题 20 / 正文 14 / 次级 12 | **好** | 无散落字号；全部经 theme.ts 令牌下发，改一处全局生效 |
| 4 | 色彩系统 | D21：语义色只用 antd 语义 token（success/error/warning/processing），平台品牌色映射表集中 theme.ts；不自造红绿 | **好** | 状态色语义统一（StatusTag 单点实现），品牌色仅出现在平台标识，克制 |
| 5 | 布局与栅格 | D19：左侧 220px 分组导航 + 顶栏 56px + 内容区；minSize 960×600 | **好** | 三层结构稳定；走查覆盖窗口默认尺寸无破形 |
| 6 | 一致性 | D21：StatusTag/StatusBadge/PageContainer 三个共享组件收编所有重复形态；操作按钮统一 size/type 序列 | **好** | 五页同类元素同语言；走查 DOM 断言全部基于共享组件稳定结构 |
| 7 | 可供性 | 变体表"下载"为主按钮、"复制直链"次级链接；命名变量 chips 明确"点击插入"；非交互信息一律文本/徽标不做成按钮形态 | **好** | B2/B4 走查中所有可点元素均可预期命中 |
| 8 | 反馈完备性 | 每操作必有 message/toast（已入队/已保存/已重下）+ 按钮 loading 态；解析中骨架卡计时（D26） | **好** | B3/B6/B9 走查全部以 toast 文本作为断言点，反馈链路被实证 |
| 9 | 状态覆盖 | 解析：等待/解析中/成功/失败四态卡；任务：排队/下载中/成功/失败行内状态；空态：首页空态含站点矩阵、AI 页空态引导 | **好** | A1/A2 负路径 + B9 失败态 + B2 成功态 + B0 空态全覆盖走查 |
| 10 | 动效语言 | D22：仅页面淡入（120ms）+ antd 进度条 + hover 反馈，无入场动画堆砌 | **达标** | 克制但略平淡；后续可为任务完成加一次性轻量庆祝反馈 |
| 11 | 主题系统 | D18：dark 默认 + light 双主题，antd algorithm + 令牌系统实现，持久化 settings.uiTheme | **好** | B5 走查 dark→light→dark 全程配色翻转且有截图证据 |
| 12 | 可访问性 | 暗色文本对比度按 antd dark 算法基线；全部交互元素 antd 原生键盘可达 + focus ring；错误文案"说人话+给下一步"（D23） | **达标** | 依赖 antd 基线，未做专项对比度审计；后续可补 axe 扫描 |
| 13 | 尺度适应 | D19：minSize 960×600，全 flex/grid，PageContainer 居中缩放 | **达标** | 默认窗口走查稳定；未做极端尺寸（如 4K 半屏）系统化走查，记后续 |
| 14 | 产品个性 | D18/D22/D23："安静的工程工具"——暗色、克制动效、状态优先、中文直白文案；五页共享同一导航/顶栏/令牌 | **好** | 五页同世界观（同导航骨架+同状态语言+同密度节奏），非拼盘 |

## 3. 用例表（docs/UI_CASES.md 全量结果）

### 阶段 A —— SSRF 默认拒绝（验收条件②）

| # | 用例 | 结果 | 证据 |
|---|------|------|------|
| A1 | 环回地址默认拦截（钩子关闭） | ✅ `blocked_ip` 出现于失败卡，无任何可下载结果 | `a1-ssrf-blocked.png` + DOM 断言 |
| A2 | localhost 主机名拦截 | ✅ `blocked_hostname`（hostname 通道不走钩子恒拦） | `a2-localhost-blocked.png` + DOM 断言 |

### 阶段 B —— 全功能走查（钩子开启 + LLM mock）

| # | 用例 | 结果 | 关键断言 | 证据 |
|---|------|------|---------|------|
| B0 | 冷启动布局（D19/D20） | ✅ | 左侧分组导航 4 组齐全；顶栏网络胶囊/下载目录/主题按钮在场 | `b0-home-dark.png` |
| B1 | 诊断面板（D35） | ✅ | diag-panel ≥5 项检测且 5 项"正常"；重新检测刷新 | `b1-diagnostics.png` |
| B2-pre | 输入容错（D24） | ✅ | 整段文本识别到 1 条链接 + 预判平台"直链" | 同 `b2-parse-result.png` |
| B2 | fixture 直链解析 | ✅ | result-card 出现（标题/画质表/操作） | `b2-parse-result.png` |
| B3 | 直链下载到完成 | ✅ | **文件证据**：点击后新产物 `direct\unknown-sample-4.mp4`（点击前快照对比，非陈旧文件）；任务行状态可见 | `b3-task-done.png` + 文件 |
| B4 | 命名闭环（D31） | ✅ | 预览 `抖音/示例作者-示例视频标题.mp4`；点 `{platform}` chip 模板追加且预览联动 | `b4-naming.png` |
| B5 | 主题切换（D18） | ✅ | `html[data-vb-theme]` dark→light→dark 全程翻转 | `b5-theme-light.png` |
| B6 | AI 粘贴文本+总结（D34） | ✅ | 真实设置页路径配置 LLM mock → 保存 → 粘贴载入 → 总结返回 `MOCK_SUMMARY` + 页头"AI 服务已配置" | `b6-ai-summary.png` |
| B7 | 媒体手动路径+探测（D37） | ✅ | 手输 fixture mp4 路径 → 探针 2.0s · 320x240 | `b7-media-probe.png` |
| B8 | 任务分面+解析记录（D26/D28/D29） | ✅ | 分面计数（全部/视频/音频）与解析记录表可见 | `b8-tasks-facets.png` |
| B9 | 失败重下闭环（D28） | ✅ | 杀 fixture 制造失败行 → 重下 → toast"已重新加入下载队列" → fixture 恢复 | `b9-redo.png` + DOM 断言 |
| B10 | 外链 SSRF 边界（D36/D27） | ✅ | `openExternal('file:///...')` 返回 `scheme_not_allowed` | DOM 断言 |

### 阶段 C —— 工程验收

| # | 用例 | 结果 |
|---|------|------|
| C1 | `npm run build` | ✅ 零 error |
| C2 | `npx vitest run` | ✅ 79/79 全绿 |
| C3 | `bash scripts/smoke.sh` | ✅ SMOKE PASSED |
| C4 | `npx electron-builder --win nsis` | ✅ 安装包重打成功（见 FINAL_REPORT §打包） |

## 4. 截图索引（docs/ui-walkthrough/）

| 文件 | 内容 |
|------|------|
| `a1-ssrf-blocked.png` | 钩子关闭时 127.0.0.1 解析被拒（失败卡 blocked_ip） |
| `a2-localhost-blocked.png` | localhost 主机名被拒（blocked_hostname） |
| `b0-home-dark.png` | 首页暗色默认态：分组导航/顶栏/解析卡/能力目录 |
| `b1-diagnostics.png` | 设置-诊断域：5+ 检测项全"正常" |
| `b2-parse-result.png` | fixture 解析结果卡（画质矩阵+操作按钮） |
| `b3-task-done.png` | 任务中心：新任务行 + 文件证据确认时刻 |
| `b4-naming.png` | 命名闭环：模板+chips+实时预览联动 |
| `b5-theme-light.png` | light 主题整页形态 |
| `b6-ai-summary.png` | AI 页：粘贴文本→MOCK_SUMMARY 总结卡 |
| `b7-media-probe.png` | 媒体页：手动路径+探针结果行 |
| `b8-tasks-facets.png` | 任务中心：类型分面条+解析记录表 |
| `b9-redo.png` | 失败行"重下"点击后 toast |

## 5. 走查发现的问题与修复（全部修复后复跑全绿）

| # | 问题 | 根因 | 修复 | 验证 |
|---|------|------|------|------|
| P1 | 设置页保存后 AI 三项配置"静默丢失"（B6 首跑 `llm_not_configured`） | `settingsSet` 的 zod schema 未收录 llmBaseUrl/llmApiKey/llmModel 等 7 个字段，`parse()` 默认剥离未知键 | `src/main/ipc/index.ts` schema 补齐字段（+单测覆盖"未知键剥离"这一行为本身） | B6 全链路 PASS |
| P2 | 表单填充命中错误输入框 | whisperModel 是 antd Select，其隐藏 search input 使"按 tabpane 内 input 序号定位"整体错位 | `Settings.tsx` 为 LLM 三项加稳定 `data-testid`（llm-base/llm-key/llm-model-input），脚本按 testid 定位 | B6 PASS 且稳定性复跑通过 |
| P3 | B3 首跑"下载目录未见产物" | DOM 等待命中的是**历史运行的陈旧"已完成"行**，而本次引擎链（ytdlp generic 解析失败→direct 引擎回退）耗时 >30s，30s 文件轮询窗恰在其完成前截止 | 证据方法加固：点击前**快照下载目录文件集**，断言"点击后新出现"的产物；轮询窗放宽至 120s；失败时打印任务末行+目录近况（`[B3-diag]`） | 复跑 PASS，证据为真实新文件 |
| P4 | 走查写脏的命名模板跨运行残留 | 收尾清理整表保存，会把 B4 chip 追加过的模板一并写入 | 收尾清理新增"命名域→恢复默认→再保存"步骤 | 复跑后目录产物命名回归 `direct/unknown-sample` 形态 |
| P5 | 脚本侧 `waitForFunction` 超时参数静默失效 | playwright-core 第三参才是 options（第二参是 arg），传错则吃 30s 默认 | 全部 5 处调用改为 `(fn, arg, {timeout})` 形态 | 各等待按预期时限生效 |

## 6. 覆盖度说明（如实注记）

- **未走 UI 的既有能力**（第一轮已 E2E，本轮不重复）：bilibili/YouTube 真实站点端到端、m3u8 分片、aria2、暂停续传、分流代理 CONNECT、本地 whisper 转写、Cookie 管理、扩展桥（协议级验证）。
- **诚实未验证**：云转写/LLM 真实云 Key（用户自配即用，mock 全链路已证协议通畅）；抖音批量（M3-2 依赖 blocked）；YouTube 平台字幕（上游阻断，红线不做对抗）。
- 走查期间任务中心累计 50+ 历史任务行（跨运行持久化），B8 分面计数随之增长属预期行为。
