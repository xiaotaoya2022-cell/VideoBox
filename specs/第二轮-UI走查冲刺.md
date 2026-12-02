# VideoBox · 第二轮：UI 真实走查冲刺（规格）

> 背景：第一轮（见 docs/FINAL_REPORT.md）以程序化 E2E 钩子验证了引擎管线并产出 0.1.0 安装包，但 **UI 从未真实走查**——这是"引擎全绿但软件不可用"的根源。本轮目标：像真实用户一样把软件每个操作流程走查一遍，发现问题当场修复，交付一个"能用、好用"的 0.2.0。

---

## 1. 走查方法（必须遵守）

- 启动真实应用：`npx electron . --remote-debugging-port=9222`（dev 构建）。**禁止**用外部浏览器开 vite 页面替代（无 preload/IPC，测不了真流程）；**禁止**绕过 UI 直接调引擎 API。
- 走查代理：Playwright（`playwright-core`，`chromium.connectOverCDP('http://127.0.0.1:9222')`）附着应用内置 Chromium，像用户一样点击/输入/等待。
- 每个用例必须留下 UI 层证据：截图存 `docs/ui-walkthrough/<用例ID>.png` + DOM 断言（元素可见/文本正确）+ 必要时的文件系统证据（产物存在、ffprobe 可读）。
- 网络波动兜底：外网链接走查失败时，用 `scripts/` 自建本地 fixture（`python -m http.server` 托管样例 mp4 / 自写 m3u8）继续走查 UI 流程，不因外网卡死。
- 发现即修：每个 fail 当场定位（UI bug / IPC bug / 引擎 bug）→ 修复 → 该用例回归通过 → git commit（`fix(ui): ...`）。

## 2. 走查用例清单（全都要过）

### Home（解析与下载）
| ID | 用例 |
|---|---|
| W-01 | 粘贴 B站链接 → 点解析 → 卡片出现（标题/封面/画质列表）→ 选画质 → 下载 → 进度条实时 → 完成通知 → 文件落盘且 ffprobe 可读 |
| W-02 | YouTube 链接同流程（外网失败则降级 fixture） |
| W-03 | 直链下载（zip）→ 进度 → 落盘 |
| W-04 | m3u8 链接 → 分片下载 → 合并产物可播放（ffprobe） |
| W-05 | 下载中点暂停 → 状态变 paused → 恢复 → 完成（.part 续传） |
| W-06 | 批量粘贴 3 条混合链接 → 队列并发（默认并发 3）→ 全部终态 |
| W-07 | 无效链接/不支持站点 → 可读错误提示（不白屏、不卡死、不静默） |
| W-08 | 重复解析同一链接 → 命中解析缓存（10 分钟内不重复请求） |

### Tasks（任务队列）
| ID | 用例 |
|---|---|
| W-09 | 列表状态流转正确（pending/parsing/downloading/paused/done/failed 与图标/文案一致） |
| W-10 | 重试失败任务 → 成功或给出可读原因 |
| W-11 | 清空已完成 → 列表刷新正确 |
| W-12 | 重启应用 → 任务列表仍在（持久化），下载中的任务恢复为可续传状态 |

### Settings（设置）
| ID | 用例 |
|---|---|
| W-13 | 改下载目录 → 新任务产物落在新目录 |
| W-14 | 改命名规则模板（如 `{platform}/{create_time}-{content}`）→ 下个任务文件名符合模板 |
| W-15 | Cookie 导入（Netscape 文件）→ 设置页显示已存 → B站高画质（1080p+）可解析 |
| W-16 | 并发数改为 1 → 批量任务实际串行 |
| W-17 | 语言/主题等外观设置即时生效，无布局错乱 |

### Media（媒体工作台）
| ID | 用例 |
|---|---|
| W-18 | 选本地 mp4 → trim 0~3s → 产物 3s 且可播放（走查全程 UI 操作） |
| W-19 | 格式转换 mp4→webm（或 mp3 提取）→ 产物 ffprobe 验证 |
| W-20 | 处理过程有进度反馈，失败有可读错误 |

### Ai（AI 面板）
| ID | 用例 |
|---|---|
| W-21 | 配置 mock LLM 端点（scripts/llm-mock-for-e2e.js）→ 对已下载视频跑总结 → 页面渲染 markdown 结果，无卡死 |
| W-22 | 无 Key/连接失败 → 可读提示 + 引导去设置页 |

### 全局体验
| ID | 用例 |
|---|---|
| W-23 | 每个页面切换无白屏/无报错堆栈泄露；console 无未捕获异常 |
| W-24 | 长任务期间窗口响应正常（无冻结）；关闭窗口托盘/退出行为符合预期 |
| W-25 | 全中文文案一致性检查（无中英混杂占位符、无 undefined/NaN 上屏） |

## 3. 已知问题顺带修复（来自第一轮 §5，本轮按余力做）

1. 直链引擎分片并发 + 限速（接口已预留 chunkConcurrency）
2. ffmpeg 换 essentials 版减包体（205MB → 约 70~100MB 预期）
3. xhs 真实链接补验（需 Cookie，若无 Cookie 标注 blocked）
4. 抖音批量（M3-2）若解析服务接口支持则补上，不支持维持 blocked

## 4. DoD（本轮完成标准）

- [ ] W-01 ~ W-25 全部 pass（无法外网验证的用 fixture 替代；实在不可行的标注 blocked+原因）
- [ ] 每个 fail 都有对应 fix commit，回归通过
- [ ] `npm run build` 零 error、`vitest run` 全绿、`smoke.sh` 通过
- [ ] 重新打包 NSIS（0.2.0），`win-unpacked/VideoBox.exe` 冒烟通过
- [ ] 产出 `docs/UI_WALKTHROUGH_REPORT.md`（用例结果表 + 截图索引 + 问题/修复清单）+ 更新 `docs/PROGRESS.md`、`docs/FINAL_REPORT.md`

## 5. 铁律（沿用第一轮 + 本轮新增）

- 绝不提问不等待；歧义按《实施规范》§8 默认值决策并记 DECISIONS.md；单步失败重试 3 次标 blocked 跳过
- 红线不变（无会员系统、无付费内容绕过、无反爬对抗）
- **新增**：走查证据必须来自真实 UI 操作（截图+DOM 断言），禁止用引擎级调用冒充走查结果
- 安全验收不变（http/https-only + host 校验拒绝内网/环回 + 重定向逐跳复检）
