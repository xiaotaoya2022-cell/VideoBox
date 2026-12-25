#!/usr/bin/env node
/**
 * 构建在线轻量安装器（Rust 原生 GUI，无 WebView2）：
 *   - 单 exe 仅含原生安装界面 + 内嵌下载清单（核心安装器地址 / 镜像 / SHA-256）；
 *   - 窗口创建前同步完成清单解析/状态读取/字体加载，首帧即完整安装界面，无空白首帧、无加载过渡层；
 *   - 安装时按清单从 GitHub Releases 下载核心 NSIS 安装器，先并发探测直连与镜像择优，失败自动切换与续传；
 *   - 下载完成做大小 + SHA-256 校验后再静默执行核心安装器。
 *
 * 输出：release/VideoBox-Setup-<version>-online.exe
 * 可复用：require('./build-online-installer.cjs').buildOnlineInstaller()
 */
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const version = pkg.version;
const NATIVE_DIR = path.join(root, 'installer', 'native');
const MIRROR_DEFAULTS = ['https://ghfast.top/', 'https://gh-proxy.com/', 'https://ghproxy.net/'];

function findCargo() {
  const exe = process.platform === 'win32' ? 'cargo.exe' : 'cargo';
  const candidates = [
    process.env.CARGO || '',
    path.join(os.homedir(), '.cargo', 'bin', exe),
    exe
  ].filter(Boolean);
  for (const p of candidates) {
    if (p === exe) {
      const r = spawnSync(exe, ['--version'], { stdio: 'ignore' });
      if (r.status === 0) return exe;
    } else if (fs.existsSync(p)) {
      return p;
    }
  }
  throw new Error('未找到 Rust/Cargo 工具链（请安装 rustup：https://rustup.rs）');
}

function repoSlug() {
  const raw = (pkg.repository && pkg.repository.url) || '';
  const m = raw.match(/github\.com[/:]([^/]+)\/([^/.]+)(?:\.git)?/);
  return m ? `${m[1]}/${m[2]}` : 'xiaotaoya2022-cell/VideoBox';
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function buildOnlineInstaller(opts = {}) {
  const cargo = findCargo();
  const outDir = path.join(root, 'release');
  fs.mkdirSync(outDir, { recursive: true });
  const buildDir = path.join(root, 'release-online-build');
  fs.rmSync(buildDir, { recursive: true, force: true });
  fs.mkdirSync(buildDir, { recursive: true });

  const coreAssetName = `VideoBox-${version}-win-x64-core.exe`;
  const corePath = opts.corePath || process.env.VB_CORE_PATH || path.join(outDir, coreAssetName);
  if (!fs.existsSync(corePath)) {
    throw new Error(`未找到核心安装器：${corePath}（请先运行核心构建或设置 VB_CORE_PATH）`);
  }
  const coreSize = fs.statSync(corePath).size;
  const coreSha = sha256(corePath);
  const coreUrl = opts.coreUrl || process.env.VB_CORE_URL || `https://github.com/${repoSlug()}/releases/download/v${version}/${coreAssetName}`;
  let mirrors;
  if (process.env.VB_NO_MIRRORS === '1') mirrors = [];
  else if (process.env.VB_MIRRORS) mirrors = process.env.VB_MIRRORS.split(',').map((s) => s.trim()).filter(Boolean);
  else mirrors = MIRROR_DEFAULTS.slice();
  const offlineAsset = `VideoBox-Setup-${version}-offline.exe`;
  const buildId = crypto.randomBytes(8).toString('hex');

  const manifest = {
    version,
    buildId,
    coreAsset: coreAssetName,
    sha256: coreSha,
    size: coreSize,
    coreUrl,
    mirrors,
    offlineAsset
  };
  const manifestPath = path.join(buildDir, 'online-manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`\n[online] manifest: core=${coreAssetName} (${coreSize} bytes, sha256=${coreSha.slice(0, 16)}…)`);
  console.log(`[online] coreUrl=${coreUrl}`);
  console.log(`[online] mirrors=${mirrors.length ? mirrors.join(', ') : '(none)'}`);

  const outExe = opts.outPath || process.env.VB_ONLINE_OUT || path.join(outDir, `VideoBox-Setup-${version}-online.exe`);
  const targetDir = path.join(NATIVE_DIR, 'target');
  console.log('[online] cargo build --release (Rust native host)…');
  const res = spawnSync(cargo, ['build', '--release'], {
    cwd: NATIVE_DIR,
    stdio: 'inherit',
    env: {
      ...process.env,
      VB_MANIFEST_PATH: manifestPath,
      VB_APP_VERSION: version,
      CARGO_TARGET_DIR: targetDir
    }
  });
  if (res.status !== 0) throw new Error(`在线安装器编译失败（cargo exit ${res.status}）`);
  const builtExe = path.join(targetDir, 'release', process.platform === 'win32' ? 'videobox-setup-online.exe' : 'videobox-setup-online');
  if (!fs.existsSync(builtExe)) throw new Error(`在线安装器未生成：${builtExe}`);
  const copyWithRetry = (src, dst) => {
    let lastErr;
    for (let i = 0; i < 6; i++) {
      try {
        fs.copyFileSync(src, dst);
        return dst;
      } catch (e) {
        lastErr = e;
        if (e && (e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES')) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
          continue;
        }
        break;
      }
    }
    // 目标文件正被运行中的旧安装器占用时，回退到带时间戳的新文件名，避免构建失败
    const alt = outExe.replace(/\.exe$/i, `-new${Date.now().toString().slice(-6)}.exe`);
    fs.copyFileSync(src, alt);
    console.warn(`[online] 目标文件被占用，已输出新文件：${alt}（${lastErr && lastErr.code}）`);
    return alt;
  };
  const finalExe = copyWithRetry(builtExe, outExe);
  const exeSize = fs.statSync(finalExe).size;
  console.log(`\n[online] ${finalExe} (${exeSize} bytes)`);
  fs.rmSync(buildDir, { recursive: true, force: true });
  return { onlineExe: finalExe, size: exeSize, manifest };
}

module.exports = { buildOnlineInstaller };

if (require.main === module) {
  try {
    buildOnlineInstaller();
  } catch (e) {
    console.error(`\n在线安装器构建失败：${e && e.message ? e.message : e}`);
    process.exit(1);
  }
}