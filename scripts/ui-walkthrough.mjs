#!/usr/bin/env node
/**
 * 真实 UI 走查驱动（DECISIONS D38）——playwright-core CDP 附着应用内置 Chromium。
 * 用法：
 *   node scripts/ui-walkthrough.mjs a   # 阶段 A：SSRF 默认拒绝（无钩子环境）
 *   node scripts/ui-walkthrough.mjs b   # 阶段 B：全功能走查（钩子 + LLM mock）
 * 证据：docs/ui-walkthrough/*.png + 控制台 PASS/FAIL 清单。
 */
import { chromium } from 'playwright-core';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOT_DIR = path.join(ROOT, 'docs', 'ui-walkthrough');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const FIXTURE_VIDEO = path.join(ROOT, 'scripts', 'fixture-assets', 'sample.mp4');
const FIXTURE_URL = 'http://127.0.0.1:8723/video/sample.mp4';
const CDP = 'http://127.0.0.1:9222';
const phase = (process.argv[2] || 'b').toLowerCase();

fs.mkdirSync(SHOT_DIR, { recursive: true });
fs.mkdirSync(path.join(os.homedir(), 'Downloads', 'VideoBox'), { recursive: true });

const results = [];
function report(id, ok, detail) {
  results.push({ id, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${detail ?? ''}`);
}

const children = [];
/**
 * 环境卫生（踩坑记录）：宿主（Chromium 应用）会把 CHROME_CRASHPAD_PIPE_NAME 泄漏进本 shell，
 * 陈旧的 crashpad 管道会让新起的 Electron 启动即 exit(1)。同样清理 ELECTRON_RUN_AS_NODE / NODE_OPTIONS。
 */
function spawnEnv(extra) {
  const env = { ...process.env, ...extra };
  delete env.CHROME_CRASHPAD_PIPE_NAME;
  delete env.CHROME_DESKTOP;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  return env;
}
function spawnDetached(cmd, args, env, logFile) {
  // Electron 在 Windows 上 stdio 全 ignore 会因 crashpad 拿不到有效句柄而 exit(1)，
  // 必须给真实句柄（重定向到日志文件）；纯 node 子进程无此要求。
  let stdio = 'ignore';
  let extraFds = [];
  if (logFile) {
    extraFds = [
      fs.openSync(logFile, 'a'),
      fs.openSync(logFile, 'a')
    ];
    stdio = ['ignore', extraFds[0], extraFds[1]];
  }
  const p = spawn(cmd, args, { cwd: ROOT, env: spawnEnv(env), stdio });
  children.push(p);
  return p;
}

async function waitCdp(timeoutMs = 45000) {
  const t0 = Date.now();
  let lastErr = '';
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`${CDP}/json/version`);
      if (r.ok) {
        if (lastErr) console.log(`[waitCdp] ${Math.round((Date.now() - t0) / 1000)}s 后就绪`);
        return;
      }
      lastErr = `http ${r.status}`;
    } catch (e) {
      lastErr = String(e.cause?.code ?? e.message);
    }
    if (Date.now() - t0 > 10000 && lastErr) {
      console.log(`[waitCdp] 仍在等待: ${lastErr} (已 ${Math.round((Date.now() - t0) / 1000)}s)`);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`CDP endpoint 未就绪（最后错误: ${lastErr}）`);
}

async function killPort9222() {
  try {
    execSync('powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 9222 -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }"', { stdio: 'ignore', timeout: 15000 });
  } catch {
    /* 无监听时忽略 */
  }
}

/** 清掉占用指定端口的残留进程（如上一轮垂死的 mock） */
async function killPort(port) {
  try {
    execSync(`powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${port} -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }"`, { stdio: 'ignore', timeout: 15000 });
  } catch {
    /* 无监听时忽略 */
  }
}

/** 等待任意 HTTP 端口可连（404 也算端口已活） */
async function waitPortOpen(url, timeoutMs = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      await fetch(url);
      return true;
    } catch {
      /* retry */
    }
    await sleep(300);
  }
  return false;
}

/** 等待 9222 真正释放，避免新实例与垂死旧实例抢端口 */
async function waitPortFree(timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`${CDP}/json/version`);
      if (!r.ok) return;
    } catch {
      return; // 连不上 = 端口已释放
    }
    await new Promise((r) => setTimeout(r, 300));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let appProc = null;

async function startApp(env) {
  await killPort9222();
  await waitPortFree();
  appProc = spawnDetached(ELECTRON, ['.', '--remote-debugging-port=9222'], env, path.join(SHOT_DIR, 'electron-run.log'));
  await waitCdp();
  await sleep(1200); // 等首帧渲染
  const browser = await chromium.connectOverCDP(CDP);
  const ctx = browser.contexts()[0];
  let page = ctx.pages()[0];
  if (!page) page = await ctx.newPage();
  await page.waitForLoadState('domcontentloaded');
  // 渲染层异常捕获：未处理 rejection / console error 直接吐到走查日志
  page.on('pageerror', (err) => console.log('[pageerror]', String(err).slice(0, 220)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log('[console.error]', msg.text().slice(0, 220));
  });
  return { browser, page };
}

async function stopApp(browser) {
  try {
    if (browser) await browser.close();
  } catch {
    /* app 退出时连接断开属预期 */
  }
  // connectOverCDP 的 close() 只断开连接，必须显式结束 Electron 进程
  if (appProc && appProc.exitCode === null) {
    try {
      appProc.kill();
    } catch {
      /* ignore */
    }
  }
  await killPort9222();
  await waitPortFree();
}

const tid = (page, id) => page.locator(`[data-testid="${id}"]`);

async function clickMenu(page, name) {
  await page.locator('.vb-sider .ant-menu-item', { hasText: name }).first().click();
  await sleep(400);
}

/* ---------------- 阶段 A：SSRF 默认拒绝 ---------------- */
async function phaseA() {
  const { browser, page } = await startApp({});
  try {
    // 注意：解析缓存（10min）可能含此前钩子开启运行对同一 URL 的成功结果，
    // 故 A 阶段一律追加唯一 query，保证缓存必然未命中、SSRF 门必然当场触发。
    const unique = () => `?_a=${Date.now()}`;
    // A1 环回 IP 默认拦截
    await tid(page, 'parse-input').fill(FIXTURE_URL + unique());
    await tid(page, 'parse-btn').click();
    await tid(page, 'parse-failed').waitFor({ timeout: 30000 });
    const t1 = await tid(page, 'parse-failed').innerText();
    await page.screenshot({ path: path.join(SHOT_DIR, 'a1-ssrf-blocked.png') });
    report('A1', t1.includes('blocked_ip'), `parse-failed 文案: ${t1.slice(0, 80)}`);

    // A2 localhost 主机名拦截（钩子不开也不开；即使开了也不拦 hostname）
    await tid(page, 'parse-input').fill('http://localhost:8723/video/sample.mp4' + unique());
    await tid(page, 'parse-btn').click();
    await tid(page, 'parse-failed').waitFor({ timeout: 30000 });
    const t2 = await tid(page, 'parse-failed').innerText();
    await page.screenshot({ path: path.join(SHOT_DIR, 'a2-localhost-blocked.png') });
    report('A2', /校验未通过/.test(t2), `parse-failed 文案: ${t2.slice(0, 80)}`);
  } catch (e) {
    report('A*', false, `阶段 A 异常: ${String(e).slice(0, 200)}`);
    await page?.screenshot({ path: path.join(SHOT_DIR, 'a-error.png') }).catch(() => {});
  } finally {
    await stopApp(browser);
  }
}

/* ---------------- 阶段 B：全功能走查 ---------------- */
async function phaseB() {
  // LLM mock + 应用（仅开 SSRF 钩子；LLM 配置走真实设置页——
  // 注意 VIDEOBOX_E2E_LLM 是第一轮无头 E2E 触发器，设了会 probe 完即退出应用，不能用于 UI 走查）
  await killPort(18099);
  await sleep(500);
  let mockUp = false;
  for (let i = 0; i < 3 && !mockUp; i++) {
    spawnDetached('node', ['scripts/llm-mock-for-e2e.js', '18099'], {}, path.join(SHOT_DIR, 'llm-mock.log'));
    mockUp = await waitPortOpen('http://127.0.0.1:18099/ping', 8000);
  }
  if (!mockUp) throw new Error('LLM mock 18099 未就绪（见 docs/ui-walkthrough/llm-mock.log）');
  console.log('[llm-mock] 18099 就绪');
  const { browser, page } = await startApp({
    VIDEOBOX_E2E_ALLOW_LOOPBACK: '1'
  });
  try {
    // B0 冷启动布局
    await tid(page, 'net-pill').waitFor({ timeout: 15000 });
    const siderText = await page.locator('.vb-sider').innerText();
    await page.screenshot({ path: path.join(SHOT_DIR, 'b0-home-dark.png') });
    report(
      'B0',
      siderText.includes('解析下载') && siderText.includes('任务中心') && siderText.includes('媒体处理') && siderText.includes('设置'),
      '分组导航齐全'
    );

    // B1 诊断面板
    await clickMenu(page, '设置');
    await page.getByRole('tab', { name: '诊断' }).click();
    await tid(page, 'diag-panel').waitFor({ timeout: 15000 });
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="diag-panel"] .vb-dot').length >= 5,
      null,
      { timeout: 15000 }
    );
    const okCount = await page.locator('[data-testid="diag-panel"] .vb-dot.ok').count();
    await page.screenshot({ path: path.join(SHOT_DIR, 'b1-diagnostics.png') });
    report('B1', okCount >= 3, `诊断项 ≥5，其中正常 ${okCount} 项`);

    // B2 直链解析（fixture）
    await clickMenu(page, '解析下载');
    await tid(page, 'parse-input').fill(FIXTURE_URL);
    const cnt = await tid(page, 'detect-count').innerText();
    report('B2-pre', cnt.includes('识别到 1'), cnt);
    await tid(page, 'parse-btn').click();
    await tid(page, 'result-card').waitFor({ timeout: 60000 });
    const cardText = await tid(page, 'result-card').innerText();
    await page.screenshot({ path: path.join(SHOT_DIR, 'b2-parse-result.png') });
    report('B2', /下载全部画质|画质/.test(cardText), '解析结果卡片出现');

    // B3 直链下载到完成：点击前快照下载目录，之后只认“新出现”的产物文件
    const dlDir = path.join(os.homedir(), 'Downloads', 'VideoBox');
    const beforeFiles = new Set(listSampleFiles(dlDir, '.mp4'));
    await tid(page, 'variant-download-v0').click();
    const enqMsg = await page
      .locator('.ant-message')
      .innerText()
      .catch(() => '');
    await sleep(800);
    await clickMenu(page, '任务中心');
    // 等待任一 sample 行出现（截图记录），文件证据才是硬断言
    await page
      .locator('.ant-table-row', { hasText: 'sample' })
      .first()
      .waitFor({ timeout: 20000 });
    // 引擎链 ytdlp→direct 回退可能耗时 >30s，给足 120s
    let found = null;
    const t0 = Date.now();
    while (!found && Date.now() - t0 < 120000) {
      found = listSampleFiles(dlDir, '.mp4').find((p) => !beforeFiles.has(p)) ?? null;
      if (!found) await sleep(1500);
    }
    await page.screenshot({ path: path.join(SHOT_DIR, 'b3-task-done.png') });
    if (!found) {
      // 诊断：吐出任务中心末行与下载目录近况
      const lastRows = await page.locator('.ant-table-row').last().innerText().catch(() => '?');
      console.log(`[B3-diag] 入列提示=${enqMsg.trim().slice(0, 60) || '(无)'} | 末行=${lastRows.replace(/\s+/g, ' ').slice(0, 120)}`);
      console.log(`[B3-diag] 24h 内产物=${findRecent(dlDir, '.mp4', 24 * 60 * 60 * 1000) ?? '(无)'}`);
      await page.screenshot({ path: path.join(SHOT_DIR, 'b3-fail.png') }).catch(() => {});
    }
    report('B3', !!found, found ? `文件证据: ${found}` : '下载目录未见产物');

    // B8（提前，趁数据新鲜）：分面 + 解析记录
    const facets = await tid(page, 'facet-bar').innerText();
    await tid(page, 'parse-history').getByRole('button', { name: /展开/ }).click();
    await sleep(600);
    const histText = await tid(page, 'parse-history').innerText();
    await page.screenshot({ path: path.join(SHOT_DIR, 'b8-tasks-facets.png') });
    report(
      'B8',
      /视频 \/ 音频\s*[1-9]/.test(facets) && histText.includes('sample.mp4'),
      `分面: ${facets.replace(/\s+/g, ' ').slice(0, 50)}`
    );

    // B9 失败重下：回首页重新解析一次（页面切走后 entries 会被卸载），
    // 拿到结果卡片后停在当前页 → 停 fixture → 再点下载 → 失败 → 重下
    await clickMenu(page, '解析下载');
    await tid(page, 'parse-input').fill(FIXTURE_URL);
    await tid(page, 'parse-btn').click();
    await tid(page, 'result-card').waitFor({ timeout: 60000 });
    stopFixture();
    await tid(page, 'variant-download-v0').click();
    await sleep(500);
    await clickMenu(page, '任务中心');
    await page.waitForFunction(
      () => [...document.querySelectorAll('.ant-table-row')].some((r) => r.innerText.includes('失败')),
      null,
      { timeout: 30000 }
    );
    const redoBtn = page.locator('.ant-table-row', { hasText: '失败' }).first().locator('[data-testid="redo-btn"]');
    await redoBtn.click();
    await page
      .locator('.ant-message', { hasText: '已重新加入下载队列' })
      .waitFor({ timeout: 8000 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'b9-redo.png') });
    report('B9', true, '失败行重下提示出现');
    startFixture(); // 恢复 fixture 供后续用例
    await sleep(600);

    // B4 命名闭环
    await clickMenu(page, '设置');
    await page.getByRole('tab', { name: '命名' }).click();
    await tid(page, 'naming-preview').waitFor({ timeout: 10000 });
    await tid(page, 'naming-reset').click();
    let namingOk = false;
    {
      const t0 = Date.now();
      while (Date.now() - t0 < 15000) {
        const pv = await tid(page, 'naming-preview').innerText().catch(() => '');
        if (pv.replace(/\\/g, '/').includes('抖音/示例作者')) {
          namingOk = true;
          break;
        }
        await sleep(500);
      }
    }
    if (!namingOk) {
      const pv = await tid(page, 'naming-preview').innerText().catch(() => '(无 preview)');
      console.log(`[B4-diag] naming-preview=${pv.replace(/\\/g, '/').replace(/\s+/g, ' ').slice(0, 200)}`);
    }
    const before = await page.locator('[data-testid="naming-template"]').inputValue();
    await tid(page, 'naming-chips').getByText('{platform}').click();
    await sleep(500);
    const after = await page.locator('[data-testid="naming-template"]').inputValue();
    await page.screenshot({ path: path.join(SHOT_DIR, 'b4-naming.png') });
    report('B4', namingOk && before.includes('{platform}/{user_name}') && after.startsWith(before), namingOk ? 'chip 追加变量' : '预览未出现默认模板结果');

    // B5 主题切换
    await tid(page, 'theme-toggle').click();
    await sleep(500);
    const theme1 = await page.evaluate(() => document.documentElement.dataset.vbTheme);
    await page.screenshot({ path: path.join(SHOT_DIR, 'b5-theme-light.png') });
    await tid(page, 'theme-toggle').click();
    await sleep(400);
    const theme2 = await page.evaluate(() => document.documentElement.dataset.vbTheme);
    report('B5', theme1 === 'light' && theme2 === 'dark', `dark→${theme1}→${theme2}`);

    // B6 AI 粘贴文本 + 总结（先经设置页把 LLM 指向本地 mock——真实用户路径）
    await clickMenu(page, '设置');
    await page.getByRole('tab', { name: 'AI' }).click();
    await tid(page, 'llm-base-input').waitFor({ timeout: 8000 });
    await tid(page, 'llm-base-input').fill('http://127.0.0.1:18099/v1');
    await tid(page, 'llm-key-input').fill('e2e-key');
    await tid(page, 'llm-model-input').fill('mock-model');
    await tid(page, 'settings-save').click();
    await page.locator('.ant-message', { hasText: '设置已保存' }).waitFor({ timeout: 8000 });

    await clickMenu(page, '转写');
    await tid(page, 'ai-source').getByText('粘贴文本').click();
    await tid(page, 'ai-paste-area').fill('VideoBox 是一款本地视频下载与处理工具，支持解析、下载、转码、转写与 AI 问答。');
    await tid(page, 'ai-paste-load').click();
    await tid(page, 'ai-transcript').waitFor({ timeout: 8000 });
    await tid(page, 'ai-summarize-btn').click();
    let summaryOk = false;
    const seenMsgs = new Set();
    {
      const t0 = Date.now();
      while (Date.now() - t0 < 30000) {
        if (await page.evaluate(() => document.body.innerText.includes('MOCK_SUMMARY'))) {
          summaryOk = true;
          break;
        }
        // antd message 约 3 秒即消失，轮询期间随手记录出现的提示
        const m = await page.locator('.ant-message').innerText().catch(() => '');
        if (m.trim()) seenMsgs.add(m.trim().slice(0, 160));
        await sleep(400);
      }
    }
    const aiPanel = await tid(page, 'ai-understand').innerText().catch(() => '(无 ai-understand)');
    if (!summaryOk) {
      // 失败诊断：把 AI 面板与 message 区文本吐到日志，便于定位（llm_not_configured？网络拒绝？）
      const msgs = await page.locator('.ant-message').innerText().catch(() => '');
      const btnCls = await tid(page, 'ai-summarize-btn').evaluate((el) => el.className).catch(() => '?');
      console.log(`[B6-diag] ai-understand=${aiPanel.replace(/\s+/g, ' ').slice(0, 160)} | messages=${[...seenMsgs].join(' || ').slice(0, 240) || msgs.slice(0, 160)} | summarize-btn=${btnCls.includes('ant-btn-loading') ? 'loading中(请求未返回)' : 'idle(未进入请求)'}`);
      await page.screenshot({ path: path.join(SHOT_DIR, 'b6-ai-fail.png') }).catch(() => {});
    }
    await page.screenshot({ path: path.join(SHOT_DIR, 'b6-ai-summary.png') });
    report('B6', summaryOk && aiPanel.includes('AI 服务已配置'), summaryOk ? 'LLM mock 全链路（真实设置页路径）' : `未出现 MOCK_SUMMARY，ai 面板: ${aiPanel.slice(0, 100)}`);

    // B7 媒体手动路径 + 探针
    await clickMenu(page, '媒体处理');
    await tid(page, 'media-manual-path').fill(FIXTURE_VIDEO);
    await tid(page, 'media-add-btn').click();
    await page.waitForFunction(
      () => document.body.innerText.includes('探针：时长'),
      null,
      { timeout: 20000 }
    );
    const probe = (await page.getByText(/探针：时长/).innerText()).replace(/\s+/g, ' ');
    await page.screenshot({ path: path.join(SHOT_DIR, 'b7-media-probe.png') });
    report('B7', probe.includes('320x240'), probe.slice(0, 80));

    // B10 openExternal SSRF 边界（负路径，无浏览器副作用）
    const ext = await page.evaluate(() => window.videobox.openExternal('file:///C:/Windows/notepad.exe'));
    report('B10', ext.ok === false && /校验未通过/.test(ext.error ?? ''), JSON.stringify(ext));

    // 收尾清理：恢复默认命名模板 + 清空走查写入的 mock LLM 配置，恢复用户真实设置
    await clickMenu(page, '设置');
    await page.getByRole('tab', { name: '命名' }).click();
    await tid(page, 'naming-reset').waitFor({ timeout: 8000 });
    await tid(page, 'naming-reset').click();
    await page.getByRole('tab', { name: 'AI' }).click();
    await tid(page, 'llm-base-input').waitFor({ timeout: 8000 });
    await tid(page, 'llm-base-input').fill('');
    await tid(page, 'llm-key-input').fill('');
    await tid(page, 'llm-model-input').fill('');
    await tid(page, 'settings-save').click();
    await page.locator('.ant-message', { hasText: '设置已保存' }).waitFor({ timeout: 8000 });
  } catch (e) {
    const stackTop = (e instanceof Error ? e.stack : String(e))?.split('\n').filter((l) => l.includes('ui-walkthrough')).slice(0, 2).join(' | ');
    report('B*', false, `阶段 B 异常: ${String(e).slice(0, 240)} @ ${stackTop ?? '?'}`);
    await page?.screenshot({ path: path.join(SHOT_DIR, 'b-error.png') }).catch(() => {});
  } finally {
    await stopApp(browser);
    stopFixture();
    for (const c of children.splice(0)) {
      try {
        c.kill();
      } catch {
        /* ignore */
      }
    }
  }
}

/* ---------------- fixture 进程管理 ---------------- */
let fixtureProc = null;
function startFixture() {
  if (fixtureProc && fixtureProc.exitCode === null) return;
  fixtureProc = spawnDetached('node', ['scripts/fixture-server.mjs']);
  return new Promise((resolve) => {
    const t0 = Date.now();
    const poll = async () => {
      while (Date.now() - t0 < 15000) {
        try {
          const r = await fetch('http://127.0.0.1:8723/health');
          if (r.ok) return resolve();
        } catch {
          /* retry */
        }
        await sleep(300);
      }
      resolve();
    };
    void poll();
  });
}
function stopFixture() {
  if (fixtureProc && fixtureProc.exitCode === null) {
    try {
      fixtureProc.kill();
    } catch {
      /* ignore */
    }
  }
}

function findRecent(dir, ext, maxAgeMs) {
  const out = [];
  const walk = (d, depth) => {
    if (depth > 6) return;
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.name.endsWith(ext) && /sample/i.test(e.name)) {
        try {
          if (Date.now() - fs.statSync(p).mtimeMs < maxAgeMs) out.push(p);
        } catch {
          /* ignore */
        }
      }
    }
  };
  walk(dir, 0);
  return out[0] ?? null;
}

/** 全量列出（不分时间）——用于点击前快照，之后只认“新出现”的产物 */
function listSampleFiles(dir, ext) {
  const out = [];
  const walk = (d, depth) => {
    if (depth > 6) return;
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.name.endsWith(ext) && /sample/i.test(e.name)) out.push(p);
    }
  };
  walk(dir, 0);
  return out;
}

/* ---------------- 入口 ---------------- */
async function main() {
  await startFixture();
  if (phase === 'a') await phaseA();
  else await phaseB();
  console.log('\n==== 汇总 ====');
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.id} ${r.detail ?? ''}`);
  const fails = results.filter((r) => !r.ok);
  process.exit(fails.length ? 1 : 0);
}
main().catch((e) => {
  console.error('[walkthrough] 致命错误:', e);
  process.exit(1);
});
