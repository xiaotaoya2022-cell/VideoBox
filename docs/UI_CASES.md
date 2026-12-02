# UI 走查用例册（第二轮 · 自主设计）

> 用例设计原则：走真实 UI（playwright-core CDP 附着 `npx electron . --remote-debugging-port=9222`），
> 证据 = 截图（docs/ui-walkthrough/）+ DOM 断言 + 文件证据；外网不稳一律走本地 fixture（127.0.0.1:8723）。
> 状态标记：✅ 通过 / ⛔ blocked（附原因）/ 🔧 修复后通过。
> **2026-12-03 全量结果：A 2/2 + B 12/12 全部 ✅（B3/B6 为 🔧 修复后通过，见走查报告 §5）；运行 `node scripts/ui-walkthrough.mjs a|b` 可复现。**

## 阶段 A —— SSRF 默认拒绝（验收条件②，钩子关闭）

| # | 用例 | 步骤 | 断言 | 证据 | 结果 |
|---|------|------|------|------|------|
| A1 | 环回地址默认拦截 | 钩子未开启环境启动应用；首页粘贴 `http://127.0.0.1:8723/video/sample.mp4?_a=<ts>`（唯一 query 防解析缓存命中，D42），点开始解析 | 出现 parse-failed 区块，错误文案含 `blocked_ip`；不出任何可下载结果 | `a1-ssrf-blocked.png` + DOM 断言 | ✅ |
| A2 | localhost 主机名拦截 | 首页粘贴 `http://localhost:8723/video/sample.mp4?_a=<ts>`，点开始解析 | 同 A1（hostname 通道不走钩子，无论环境如何都拦） | `a2-localhost-blocked.png` + DOM 断言 | ✅ |

## 阶段 B —— 全功能走查（钩子开启 + E2E LLM mock）

| # | 用例 | 步骤 | 断言 | 证据 | 结果 |
|---|------|------|------|------|------|
| B0 | 应用冷启动布局 | 钩子环境启动；观察首页 | 左侧分组导航 4 组、顶栏网络胶囊/目录/主题按钮齐全、页面 max-width 1120 居中 | `b0-home-dark.png` | ✅ |
| B1 | 诊断面板（D35） | 设置 → 诊断域 | diag-panel 出现 ≥5 项检测（venv/ffmpeg/aria2/解析服务/桥/代理），ffmpeg 与代理为"正常"；点重新检测刷新时间戳 | `b1-diagnostics.png` | ✅ |
| B2 | 直链解析（fixture） | 首页粘贴 fixture URL；观察识别计数；点开始解析 | detect-count 显示"识别到 1 条链接"（B2-pre 输入容错）；result-card 出现，含标题/画质表/操作按钮 | `b2-parse-result.png` | ✅ |
| B3 | 直链下载到完成 | B2 结果表点第一行"下载"；切任务中心等完成 | 点击前快照下载目录，断言**新出现** sample mp4 产物（引擎链含 ytdlp→direct 回退，轮询 120s；D41） | `b3-task-done.png` + 文件证据 | 🔧 |
| B4 | 命名闭环（D31） | 设置 → 命名域；点"恢复默认"；观察实时预览 | naming-preview 显示 `抖音/示例作者-示例视频标题.mp4`；点变量 chip 模板追加 `{platform}` 且预览联动 | `b4-naming.png` | ✅ |
| B5 | 主题切换（D18） | 顶栏点主题切换按钮 | `html[data-vb-theme]` 从 dark 翻转为 light，整页配色变化；再切回 dark | `b5-theme-light.png` | ✅ |
| B6 | AI 粘贴文本 + 总结（D34） | **真实设置页路径**配置 LLM mock（接口地址/Key/模型三 testid 输入框）→ 保存；AI 页切"粘贴文本"；填入文本 → 载入；点 AI 总结 | 总结区出现 `MOCK_SUMMARY` 内容；页头显示"AI 服务已配置" | `b6-ai-summary.png` | 🔧 |
| B7 | 媒体手动路径 + 探测（D37） | 媒体处理页在手动路径输入 fixture mp4 绝对路径 → 使用 | 探测行出现时长/分辨率（320x240, 2s） | `b7-media-probe.png` | ✅ |
| B8 | 任务中心分面 + 解析记录（D26/D28/D29） | 任务中心：观察分面计数；展开解析记录 | 分面"视频/音频 ≥1"；解析记录表出现 fixture URL 一行 | `b8-tasks-facets.png` | ✅ |
| B9 | 失败重下按钮（D28） | 杀 fixture 后从已解析卡下载构造失败行；任务中心失败行出现"重下"；点重下；恢复 fixture | message 提示"已重新加入下载队列" | `b9-redo.png` + DOM 断言 | ✅ |
| B10 | 外链 SSRF 边界（D27/D36） | evaluate 调 `app:openExternal('file:///C:/Windows/notepad.exe')` | 返回 `{ok:false, error:...scheme_not_allowed}`（非 http/https 一律拒绝） | DOM 断言 | ✅ |

## 阶段 C —— 冒烟与打包（非 UI）

| # | 用例 | 断言 |
|---|------|------|
| C1 | `npm run build` | 零 error |
| C2 | `npx vitest run` | 全绿 |
| C3 | `bash scripts/smoke.sh` | 安装→原生→构建→测试→启动自退全部通过 |
| C4 | `npx electron-builder --win nsis` | 安装包生成且冒烟通过 |

## fixture 说明

- `scripts/fixture-server.mjs`：仅绑 127.0.0.1:8723；`/video/sample.mp4`（2s testsrc，支持 Range）、`/cover/sample.jpg`、`/meta/sample.json`、`/health`。
- SSRF 钩子 `VIDEOBOX_E2E_ALLOW_LOOPBACK=1` 只放行环回 IP 字面量（`localhost` 主机名恒拦），见 src/main/net/ssrf.ts 与其单测。
- LLM mock：`node scripts/llm-mock-for-e2e.js 18099` + `VIDEOBOX_E2E_LLM=http://127.0.0.1:18099/v1`。
