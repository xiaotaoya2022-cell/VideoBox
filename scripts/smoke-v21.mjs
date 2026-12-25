#!/usr/bin/env node
/** v2.1 真实运行冒烟：工作流侧栏 / 素材库 / 命令面板 / 隐私中心 / 减弱动效显式设置 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const packaged = process.argv.includes('--packaged');
const ELECTRON = packaged
  ? path.join(ROOT, 'release', 'win-unpacked', 'VideoBox.exe')
  : path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const PORT = packaged ? 9335 : 9333;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vb-smoke21-'));
const shots = path.join(ROOT, 'docs', 'v21-smoke');
fs.mkdirSync(shots, { recursive: true });

const env = { ...process.env, ELECTRON_DISABLE_SANDBOX: '1' };
delete env.CHROME_CRASHPAD_PIPE_NAME;
delete env.CHROME_DESKTOP;
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;

const logPath = path.join(profile, 'electron.log');
const out = fs.openSync(logPath, 'a');
const launchArgs = packaged
  ? [`--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`]
  : ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`];
const child = spawn(ELECTRON, launchArgs, {
  cwd: packaged ? path.dirname(ELECTRON) : ROOT,
  env,
  stdio: ['ignore', out, out]
});

const results = [];
const report = (id, ok, detail = '') => {
  results.push({ id, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${detail}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitCdp(timeout = 45000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return true;
    } catch {
      // retry
    }
    await sleep(500);
  }
  return false;
}

async function main() {
  if (!(await waitCdp())) throw new Error('CDP 启动超时');
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  let page = null;
  for (let i = 0; i < 80 && !page; i += 1) {
    for (const ctx of browser.contexts()) {
      for (const p of ctx.pages()) {
        if (p.url().includes('index.html')) page = p;
      }
    }
    if (!page) await sleep(500);
  }
  if (!page) throw new Error('未找到主界面页面');
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  await page.waitForSelector('.sg-shell', { timeout: 30000 });
  report('shell', true);
  await page.waitForSelector('.sg-workflow-rail', { timeout: 15000 });
  report('workflow-rail', (await page.locator('.sg-workflow-rail .sg-rail-phase').count()) === 3, 'phases=3');
  const dockIds = await page.locator('[data-testid^="dock-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  report('dock-9-spaces', dockIds.includes('dock-assets') && dockIds.length === 9, dockIds.join(','));

  // 素材资产库
  await page.click('[data-testid="dock-assets"]');
  await page.waitForSelector('.assets-space', { timeout: 20000 });
  report('assets-space', true);
  const assetsText = await page.locator('.assets-space').innerText();
  report('assets-empty-or-grid', /素材资产库/.test(assetsText), assetsText.split('\n').slice(0, 2).join(' | '));
  await page.screenshot({ path: path.join(shots, 'assets.png') });

  // 命令面板
  await page.keyboard.press('Control+K');
  await page.waitForSelector('.sg-cmd', { timeout: 10000 });
  await page.waitForFunction(() => document.activeElement?.classList.contains('ant-input'), null, { timeout: 5000 });
  await page.keyboard.type('隐私');
  await sleep(300);
  const firstCmd = await page.locator('.sg-cmd-item').first().innerText();
  report('palette-search', /隐私/.test(firstCmd), firstCmd.replace(/\n/g, ' ').slice(0, 50));
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid="settings-tab-privacy"].active', { timeout: 15000 });
  await page.waitForFunction(() => document.body.innerText.includes('本地数据清单'), null, { timeout: 15000 });
  report('privacy-center', true);
  await page.screenshot({ path: path.join(shots, 'privacy.png') });

  // 减弱动效显式设置
  await page.click('[data-testid="settings-tab-menu"]');
  await page.waitForSelector('[data-testid="reduce-motion-on"]', { timeout: 10000 });
  await page.click('[data-testid="reduce-motion-on"]');
  await page.waitForFunction(() => document.documentElement.dataset.vbReduceMotion === 'true', null, { timeout: 10000 });
  report('reduce-motion-on', true);
  await page.click('[data-testid="reduce-motion-system"]');
  await page.waitForFunction(() => document.documentElement.dataset.vbReduceMotion === 'false' || document.documentElement.dataset.vbReduceMotion === 'true', null, { timeout: 5000 });
  report('reduce-motion-system', true);

  // 关于与诊断
  await page.click('[data-testid="settings-tab-about"]');
  await page.waitForFunction(() => document.body.innerText.includes('生成脱敏诊断包'), null, { timeout: 10000 });
  const aboutText = await page.locator('.sg-panel').innerText();
  report('about-update-changelog', /更新日志/.test(aboutText) && /更新通道与自动检查/.test(aboutText));
  await page.screenshot({ path: path.join(shots, 'about.png') });

  // 生成诊断包
  const bundle = await page.evaluate(async () => window.videobox.createDiagnosticBundle({ page: 'smoke' }));
  report('diagnostic-bundle', Boolean(bundle && bundle.ok && bundle.path), bundle?.path || bundle?.error || '');
  const privacy = await page.evaluate(async () => window.videobox.privacyReport());
  report('privacy-report', Boolean(privacy && privacy.dataEntries && privacy.dataEntries.length >= 6), `entries=${privacy?.dataEntries?.length}`);
  const ws = await page.evaluate(async () => window.videobox.workerStatus());
  report('rust-worker-available', Boolean(ws && ws.available), `available=${ws?.available} path=${ws?.journalPath || ''}`);
  const ch = await page.evaluate(async () => window.videobox.appChangelog());
  report('changelog', Array.isArray(ch) && ch.length >= 1, `entries=${ch?.length}`);

  report('no-console-errors', errors.length === 0, errors.slice(0, 4).join(' || '));
  await browser.close();
}

main()
  .catch((e) => {
    report('fatal', false, e instanceof Error ? e.message : String(e));
  })
  .finally(async () => {
    try {
      child.kill();
    } catch {
      // ignore
    }
    await sleep(600);
    const failed = results.filter((r) => !r.ok);
    console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} passed`);
    setTimeout(() => process.exit(failed.length ? 1 : 0), 200);
  });