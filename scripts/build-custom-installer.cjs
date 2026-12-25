#!/usr/bin/env node
/**
 * 构建 VideoBox 安装程序：
 *   1. 用 electron-builder 生成官方 NSIS 核心安装器（静默执行实际安装逻辑）；
 *   2. 生成安装界面（Electron 应用，仅含界面与少量脚本，不含核心安装器）；
 *   3. 将界面资源打成独立 zip，并与核心安装器、轻量启动器拼成单文件安装包：
 *        [启动器 exe][界面 zip][核心安装器][48 字节尾部索引]
 *      打开安装包时启动器只解压很小的界面 zip 并立即显示界面（首次解压后会缓存复用），
 *      点击安装后再由界面主进程按尾部索引取出核心安装器执行，兼顾“打开快”和“体积小”。
 *   4. 用最终安装包覆盖 release/VideoBox Setup <version>.exe。
 *
 * 用法：先 npm run build 生成 dist/，再 npm run dist。
 */
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const version = pkg.version;
const cli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
const sevenZip = path.join(root, 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe');
const cscCandidates = [
  'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
  'C:\\Windows\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe'
];
const MAGIC = 'VBSUITE1';
const TRAILER_SIZE = 48;

function runBuilder(args, label) {
  console.log(`\n[${label}] electron-builder ${args.join(' ')}`);
  const res = spawnSync(process.execPath, [cli, ...args], { cwd: root, stdio: 'inherit' });
  if (res.status !== 0) {
    throw new Error(`${label} 构建失败（exit ${res.status}）`);
  }
}

function runTool(exe, args, opts, label) {
  console.log(`\n[${label}] ${path.basename(exe)} ${args.join(' ')}`);
  const res = spawnSync(exe, args, { stdio: 'inherit', ...opts });
  if (res.error) throw new Error(`${label} 执行失败：${res.error.message}`);
  if (res.status !== 0) throw new Error(`${label} 失败（exit ${res.status}）`);
}

function appendFile(src, dest) {
  const input = fs.openSync(src, 'r');
  const output = fs.openSync(dest, 'a');
  try {
    const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
    while (true) {
      const n = fs.readSync(input, buf, 0, buf.length, null);
      if (n <= 0) break;
      fs.writeSync(output, buf, 0, n);
    }
  } finally {
    fs.closeSync(input);
    fs.closeSync(output);
  }
}

function findCsc() {
  for (const p of cscCandidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('未找到 .NET Framework 4 C# 编译器（csc.exe），无法生成安装启动器');
}

function main() {
  if (!fs.existsSync(path.join(root, 'dist', 'main', 'index.js'))) {
    throw new Error('未找到 dist/，请先执行 npm run build');
  }
  if (!fs.existsSync(sevenZip)) throw new Error(`未找到 7za.exe：${sevenZip}`);
  const csc = findCsc();

  const coreExe = path.join(root, 'release', `VideoBox Setup ${version}.exe`);
  const payload = path.join(root, 'installer', 'payload', 'core-installer.exe');
  const installerOutDir = path.join(root, 'release-installer-build');
  const uiUnpacked = path.join(installerOutDir, 'win-unpacked');
  const uiExe = path.join(uiUnpacked, 'VideoBox Setup.exe');
  const uiZip = path.join(installerOutDir, 'ui.zip');
  const launcherExe = path.join(installerOutDir, 'launcher.exe');
  const finalTmp = path.join(installerOutDir, 'final-installer.exe');

  fs.rmSync(installerOutDir, { recursive: true, force: true });

  // 1. 核心 NSIS 安装器（同时更新 release/win-unpacked）
  runBuilder(['--win', 'nsis', '--config', 'electron-builder.yml'], 'core');
  if (!fs.existsSync(coreExe)) throw new Error(`核心安装器未生成：${coreExe}`);
  const coreSize = fs.statSync(coreExe).size;
  console.log(`[core] ${coreExe} (${coreSize} bytes)`);

  // 2. 保留一份核心安装器供开发态调试界面使用；同时输出 Release 资产名（供在线安装器从 GitHub 下载）
  fs.mkdirSync(path.dirname(payload), { recursive: true });
  fs.copyFileSync(coreExe, payload);
  const coreAssetName = `VideoBox-${version}-win-x64-core.exe`;
  const coreAssetPath = path.join(root, 'release', coreAssetName);
  fs.copyFileSync(coreExe, coreAssetPath);
  console.log(`[core-asset] ${coreAssetPath} (${fs.statSync(coreAssetPath).size} bytes)`);

  // 3. 生成安装界面（仅界面与脚本，不含核心安装器）
  runBuilder(['--dir', '--config', 'installer/electron-builder.yml'], 'installer-ui');
  if (!fs.existsSync(uiExe)) {
    const files = fs.existsSync(uiUnpacked) ? fs.readdirSync(uiUnpacked).join(', ') : '(目录不存在)';
    throw new Error(`安装界面未生成：${uiExe}；实际内容：${files}`);
  }

  // 4. 界面资源压缩为独立 zip（体积小，启动时只需解压这部分）
  fs.rmSync(uiZip, { force: true });
  runTool(sevenZip, ['a', '-tzip', '-mx=5', '-mmt=on', '-bd', uiZip, '.'], { cwd: uiUnpacked }, 'ui-zip');
  if (!fs.existsSync(uiZip)) throw new Error(`界面资源压缩失败：${uiZip}`);
  const uiSize = fs.statSync(uiZip).size;
  console.log(`[ui-zip] ${uiZip} (${uiSize} bytes)`);

  // 5. 编译轻量启动器
  const launcherSrc = path.join(root, 'installer', 'launcher', 'Program.cs');
  runTool(
    csc,
    [
      '/nologo',
      '/optimize+',
      '/target:winexe',
      `/win32icon:${path.join(root, 'build', 'icon.ico')}`,
      `/out:${launcherExe}`,
      `/resource:${sevenZip},7za.exe`,
      '/r:System.Windows.Forms.dll',
      '/r:System.Drawing.dll',
      launcherSrc
    ],
    { cwd: root },
    'launcher'
  );
  if (!fs.existsSync(launcherExe)) throw new Error(`启动器编译失败：${launcherExe}`);
  const launcherSize = fs.statSync(launcherExe).size;

  // 6. 拼接单文件安装包：[启动器][界面 zip][核心安装器][尾部索引]
  fs.writeFileSync(finalTmp, Buffer.alloc(0));
  appendFile(launcherExe, finalTmp);
  appendFile(uiZip, finalTmp);
  appendFile(coreExe, finalTmp);

  let buildId = crypto.randomBytes(8).readBigUInt64LE(0);
  if (buildId === 0n) buildId = 1n;
  const trailer = Buffer.alloc(TRAILER_SIZE);
  trailer.write(MAGIC, 0, 8, 'ascii');
  trailer.writeBigUInt64LE(buildId, 8);
  trailer.writeBigUInt64LE(BigInt(launcherSize), 16);
  trailer.writeBigUInt64LE(BigInt(uiSize), 24);
  trailer.writeBigUInt64LE(BigInt(launcherSize + uiSize), 32);
  trailer.writeBigUInt64LE(BigInt(coreSize), 40);
  fs.appendFileSync(finalTmp, trailer);

  const finalSize = fs.statSync(finalTmp).size;
  const expectedSize = launcherSize + uiSize + coreSize + TRAILER_SIZE;
  if (finalSize !== expectedSize) {
    throw new Error(`安装包体积异常：${finalSize} != ${expectedSize}`);
  }

  // 7. 写出离线整包（Release 资产 + 兼容旧命名），并构建轻量在线安装器
  const offlineExe = path.join(root, 'release', `VideoBox-Setup-${version}-offline.exe`);
  fs.copyFileSync(finalTmp, offlineExe);
  fs.copyFileSync(finalTmp, coreExe);
  console.log(
    `\n[offline] ${offlineExe} (${finalSize} bytes = launcher ${launcherSize} + ui ${uiSize} + core ${coreSize} + trailer ${TRAILER_SIZE})`
  );
  console.log(`[offline] ${coreExe} (compatibility copy)`);
  fs.rmSync(installerOutDir, { recursive: true, force: true });

  // 8. 构建轻量在线安装器（WebView2 宿主 + 同款安装界面 + GitHub Releases 核心下载）
  require('./build-online-installer.cjs').buildOnlineInstaller({ corePath: coreAssetPath });
}

try {
  main();
} catch (e) {
  console.error(`\n构建失败：${e && e.message ? e.message : e}`);
  process.exit(1);
}