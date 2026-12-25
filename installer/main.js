/**
 * VideoBox 安装器主进程
 * - 无边框透明窗口，界面由 installer/ui 提供；
 * - 调用内嵌的官方 NSIS 核心安装器（静默模式）完成实际文件安装；
 * - 通过环境变量 VB_INSTALL_DIR 传递自定义安装目录（支持空格与中文路径）。
 */
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn, execFileSync } = require('child_process');
const { getPayloadContext, materializeCore, cleanupCoreFile } = require('./payload');

const APP_GUID = '4e6c9a81-3752-5a0d-98fa-adc85cde2f77';
const INSTALL_KEY = `HKCU\\Software\\${APP_GUID}`;
const UNINSTALL_KEY = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${APP_GUID}`;

let win = null;
let installing = false;
let child = null;

function regQuery(key, valueName) {
  try {
    const { execFileSync } = require('child_process');
    const out = execFileSync('reg', ['query', key, '/v', valueName], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 4000
    });
    for (const line of out.split(/\r?\n/)) {
      const m = line.match(new RegExp(`^\\s*${valueName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+REG_\\w+\\s+(.*)$`));
      if (m && m[1].trim()) return m[1].trim();
    }
  } catch {
    /* 未安装或读取失败 */
  }
  return '';
}

/**
 * 注册表安装信息被清理/丢失时，从桌面或开始菜单快捷方式反查已有安装目录，
 * 避免把原本装在 E:\VideoBox 的老版本误判为“未安装”而默认装到 C 盘。
 */
function getShortcutInstallDir() {
  try {
    const ps = [
      '$sh = New-Object -ComObject WScript.Shell;',
      '$paths = @(',
      "  (Join-Path $env:USERPROFILE 'Desktop\\VideoBox.lnk'),",
      "  (Join-Path $env:PUBLIC 'Desktop\\VideoBox.lnk'),",
      "  (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\VideoBox.lnk'),",
      "  (Join-Path $env:ProgramData 'Microsoft\\Windows\\Start Menu\\Programs\\VideoBox.lnk')",
      ');',
      'foreach ($p in $paths) { if (Test-Path -LiteralPath $p) { $t = $sh.CreateShortcut($p).TargetPath; if ($t) { Write-Output $t; break } } }'
    ].join(' ');
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 6000
    });
    const target = String(out || '').trim();
    if (!target) return '';
    const dir = path.dirname(target);
    if (fs.existsSync(path.join(dir, 'VideoBox.exe'))) return dir;
  } catch {
    /* ignore */
  }
  return '';
}

function getDefaultDir() {
  const installed = regQuery(INSTALL_KEY, 'InstallLocation') || regQuery(UNINSTALL_KEY, 'InstallLocation');
  if (installed) return path.normalize(installed);
  const viaShortcut = getShortcutInstallDir();
  if (viaShortcut) return path.normalize(viaShortcut);
  return path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'Programs', 'videobox');
}

function getExistingInfo() {
  const dir = regQuery(INSTALL_KEY, 'InstallLocation') || regQuery(UNINSTALL_KEY, 'InstallLocation');
  const version = regQuery(UNINSTALL_KEY, 'DisplayVersion') || regQuery(INSTALL_KEY, 'Version');
  if (dir || version) {
    return { version: version || '2.0.0', dir: path.normalize(dir || getDefaultDir()) };
  }
  const viaShortcut = getShortcutInstallDir();
  if (viaShortcut) {
    return { version: '', dir: path.normalize(viaShortcut) };
  }
  const fallback = path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'Programs', 'videobox');
  if (fs.existsSync(path.join(fallback, 'VideoBox.exe'))) {
    return { version: '', dir: fallback };
  }
  return null;
}

function getCoreContext() {
  return getPayloadContext({
    isPackaged: app.isPackaged,
    dirname: __dirname,
    resourcesPath: process.resourcesPath,
    env: process.env
  });
}

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
  } catch {
    /* ignore */
  }
}

/**
 * 升级前彻底结束正在运行的 VideoBox：
 * 应用默认「关闭到托盘」，普通关闭不会退出进程，会阻塞覆盖安装与旧版本清理。
 * 返回 true 表示已确认没有 VideoBox.exe 在运行。
 */
function stopRunningVideoBox() {
  try {
    execFileSync('taskkill', ['/IM', 'VideoBox.exe', '/F', '/T'], {
      windowsHide: true,
      timeout: 8000,
      stdio: 'ignore'
    });
  } catch {
    /* 没有运行中的进程时 taskkill 也会返回非零，忽略 */
  }
  let cleared = false;
  const waitUntil = Date.now() + 4000;
  while (Date.now() < waitUntil) {
    try {
      const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq VideoBox.exe', '/NH'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 2000
      });
      if (!/VideoBox\.exe/i.test(out)) {
        cleared = true;
        break;
      }
    } catch {
      cleared = true;
      break;
    }
    // 可能仍有进程刚被结束，稍等再查一次；若还残留再补一次强杀
    try {
      execFileSync('taskkill', ['/IM', 'VideoBox.exe', '/F', '/T'], {
        windowsHide: true,
        timeout: 5000,
        stdio: 'ignore'
      });
    } catch {
      /* ignore */
    }
    sleepSync(200);
  }
  // 进程刚结束的瞬间，Windows 仍在释放文件句柄与卸载动态库；
  // 立即启动核心安装器去覆盖文件可能触发其访问冲突（0xC0000005），这里给系统留出收尾时间
  if (cleared) sleepSync(700);
  return cleared;
}

/**
 * 清理旧版本遗留的安装注册信息：
 * 旧版安装在非系统盘（如 E:\VideoBox）时，旧卸载器的跨盘重命名会失败并阻止覆盖升级；
 * 清掉旧注册信息后核心安装器直接覆盖写入新文件，并由新版安装器重新登记安装信息。
 */
function clearLegacyUninstallRegistry() {
  const keys = [
    `HKCU\\Software\\${APP_GUID}`,
    `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${APP_GUID}`
  ];
  for (const key of keys) {
    try {
      execFileSync('reg', ['delete', key, '/f'], {
        windowsHide: true,
        timeout: 4000,
        stdio: 'ignore'
      });
    } catch {
      /* 键不存在时忽略 */
    }
  }
}

/**
 * 规范化安装目录：
 * - 兼容全角冒号与正/反斜杠；
 * - 选择磁盘根目录（如 E: / E:\ / E:/ / E：）时自动补全为 E:\VideoBox。
 */
function normalizeInstallDir(input) {
  if (typeof input !== 'string') return { dir: '', autoCompleted: false };
  let s = input.trim().replace(/：/g, ':');
  s = s.replace(/^([a-z]):/, (_m, d) => `${d.toUpperCase()}:`);
  if (/^[A-Za-z]:[\\/]*$/.test(s)) {
    return { dir: `${s[0].toUpperCase()}:\\VideoBox`, autoCompleted: true };
  }
  return { dir: s, autoCompleted: false };
}

/**
 * 校验安装目录：
 * - 磁盘根目录会自动补全为 <盘符>:\VideoBox；
 * - 已有目录必须是空目录，或包含 VideoBox.exe / Uninstall VideoBox.exe 的已有安装目录；
 * - 不存在时检查最近的已存在父目录是否可写。
 */
function validateDir(input, { create = false } = {}) {
  const normalized = normalizeInstallDir(input);
  if (!normalized.dir) return { ok: false, error: '请选择安装位置', autoCompleted: false };
  let dir;
  try {
    dir = path.resolve(normalized.dir);
  } catch {
    return { ok: false, error: '安装位置格式无效', autoCompleted: false };
  }
  if (!path.isAbsolute(dir)) return { ok: false, error: '请选择绝对路径', autoCompleted: false };
  if (dir.length > 180) return { ok: false, error: '路径过长，请选择更短的安装位置', autoCompleted: false };

  let exists = false;
  try {
    exists = fs.existsSync(dir);
  } catch {
    exists = false;
  }
  if (exists) {
    let st;
    try {
      st = fs.statSync(dir);
    } catch {
      return { ok: false, error: '无法访问所选目录，请重新选择' };
    }
    if (!st.isDirectory()) return { ok: false, error: '所选位置不是文件夹' };
    let entries = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      return { ok: false, error: '无法读取所选目录，请检查权限' };
    }
    if (entries.length > 0) {
      const isVideoBoxDir = entries.includes('VideoBox.exe') || entries.includes('Uninstall VideoBox.exe');
      if (!isVideoBoxDir) {
        return { ok: false, error: '该文件夹不是空目录，也不是已有的 VideoBox 安装目录，请重新选择' };
      }
    }
    try {
      fs.accessSync(dir, fs.constants.W_OK);
    } catch {
      return { ok: false, error: '没有写入该目录的权限，请重新选择' };
    }
  } else {
    let anc = dir;
    while (anc && !fs.existsSync(anc)) {
      const parent = path.dirname(anc);
      if (parent === anc) break;
      anc = parent;
    }
    if (!anc || !fs.existsSync(anc)) return { ok: false, error: '找不到可用的父目录，请重新选择' };
    try {
      fs.accessSync(anc, fs.constants.W_OK);
    } catch {
      return { ok: false, error: '没有写入该位置的权限，请重新选择' };
    }
  }
  if (create && !exists) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      return { ok: false, error: `无法创建安装目录：${e && e.message ? e.message : '未知错误'}` };
    }
  }
  return { ok: true, dir, autoCompleted: normalized.autoCompleted };
}

function getDirStats(dir) {
  let files = 0;
  let bytes = 0;
  const walk = (p) => {
    let entries;
    try {
      entries = fs.readdirSync(p, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(p, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        files += 1;
        try {
          bytes += fs.statSync(full).size;
        } catch {
          /* 文件可能正被写入 */
        }
      }
    }
  };
  walk(dir);
  return { files, bytes };
}

function createWindow() {
  win = new BrowserWindow({
    width: 844,
    height: 580,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    show: false,
    title: '安装 VideoBox',
    icon: path.join(__dirname, 'ui', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.once('ready-to-show', () => {
    if (win) {
      win.show();
      win.focus();
    }
  });
  win.on('close', (e) => {
    if (installing) {
      e.preventDefault();
      if (win && !win.isDestroyed()) win.webContents.send('installer:close-blocked');
    }
  });
  win.on('closed', () => {
    win = null;
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.videobox.setup');
    createWindow();

    ipcMain.handle('installer:get-state', () => {
      const existing = getExistingInfo();
      return {
        version: app.getVersion(),
        defaultDir: existing && existing.dir ? existing.dir : getDefaultDir(),
        existing,
        coreReady: Boolean(getCoreContext()),
        packaged: app.isPackaged
      };
    });

    ipcMain.handle('installer:normalize-dir', (_e, input) => {
      const normalized = normalizeInstallDir(input);
      if (!normalized.dir) return normalized;
      try {
        let resolved = path.resolve(normalized.dir);
        return { dir: resolved, autoCompleted: normalized.autoCompleted };
      } catch {
        return normalized;
      }
    });

    ipcMain.handle('installer:choose-dir', async (_e, currentDir) => {
      if (installing) return { canceled: true };
      const checked = validateDir(currentDir || '', { create: false });
      const defaultPath = checked.ok ? checked.dir : getDefaultDir();
      const res = await dialog.showOpenDialog(win, {
        title: '选择 VideoBox 安装位置',
        buttonLabel: '选择此文件夹',
        defaultPath,
        properties: ['openDirectory', 'createDirectory']
      });
      if (res.canceled || !res.filePaths || res.filePaths.length === 0) return { canceled: true };
      const picked = res.filePaths[0];
      const normalized = normalizeInstallDir(picked);
      const check = validateDir(picked, { create: false });
      if (!check.ok) {
        return { canceled: false, path: check.dir || normalized.dir, error: check.error, autoCompleted: normalized.autoCompleted };
      }
      return { canceled: false, path: check.dir, autoCompleted: check.autoCompleted || normalized.autoCompleted };
    });

    ipcMain.handle('installer:install', async (_e, payload) => {
      if (installing) return { ok: false, error: '安装正在进行中，请稍候' };
      const dirInput = payload && payload.dir;
      const check = validateDir(dirInput, { create: true });
      if (!check.ok) return { ok: false, error: check.error };
      const dir = check.dir;
      const coreContext = getCoreContext();
      if (!coreContext) {
        return { ok: false, error: '安装包缺少核心组件，请重新下载 VideoBox 安装包后再试' };
      }

      installing = true;
      const startedAt = Date.now();
      const initialStats = getDirStats(dir);
      let latestStats = initialStats;
      let embeddedCorePath = '';

      return await new Promise((resolve) => {
        let settled = false;
        let timer = null;
        const finish = (result) => {
          if (settled) return;
          settled = true;
          installing = false;
          child = null;
          if (timer) clearInterval(timer);
          if (embeddedCorePath) cleanupCoreFile(embeddedCorePath, coreContext);
          resolve(result);
        };

        const emit = (phase, percent) => {
          if (!win || win.isDestroyed()) return;
          win.webContents.send('installer:progress', {
            phase,
            percent,
            dir,
            elapsedMs: Date.now() - startedAt,
            bytes: Math.max(0, latestStats.bytes - initialStats.bytes),
            totalBytes: latestStats.bytes,
            files: latestStats.files
          });
        };

        emit('正在准备安装环境', 4);

        const run = async () => {
          // 先结束正在运行的 VideoBox 并清理旧版安装登记，避免旧卸载器阻塞覆盖升级
          const stopped = stopRunningVideoBox();
          emit('正在准备安装环境', 6);
          if (!stopped) {
            finish({ ok: false, error: '检测到正在运行的 VideoBox 无法自动关闭（可能以管理员身份运行），请手动退出后重试' });
            return;
          }
          clearLegacyUninstallRegistry();

          let corePath = '';
          if (coreContext.mode === 'file') {
            corePath = coreContext.path;
          } else {
            try {
              corePath = await materializeCore(coreContext, (ratio) => {
                emit('正在准备安装环境', 6 + Math.min(6, ratio * 6));
              });
              embeddedCorePath = corePath;
            } catch (e) {
              finish({ ok: false, error: `安装包核心组件解压失败：${e && e.message ? e.message : '未知错误'}` });
              return;
            }
          }
          if (!fs.existsSync(corePath)) {
            finish({ ok: false, error: '安装包缺少核心组件，请重新下载 VideoBox 安装包后再试' });
            return;
          }
          if (settled) return;

          const MAX_ATTEMPTS = 3;
          let attempt = 0;

          const launchCore = () => {
            if (settled) return;
            attempt += 1;
            try {
              child = spawn(corePath, ['/S'], {
                env: { ...process.env, VB_INSTALL_DIR: dir },
                windowsHide: true,
                stdio: 'ignore'
              });
            } catch (e) {
              finish({ ok: false, error: `无法启动核心安装程序：${e && e.message ? e.message : '未知错误'}` });
              return;
            }

            if (!timer) {
              timer = setInterval(() => {
                latestStats = getDirStats(dir);
                const elapsed = Date.now() - startedAt;
                const percent = Math.min(93, 14 + 79 * (1 - Math.exp(-elapsed / 13000)));
                const wrote = latestStats.files > initialStats.files || latestStats.bytes !== initialStats.bytes;
                const phase = elapsed < 450 ? '准备安装环境' : wrote ? '正在写入程序文件' : '正在关闭运行中的 VideoBox';
                emit(phase, Math.round(percent * 10) / 10);
              }, 350);
            }

            child.on('error', (err) => {
              finish({ ok: false, error: `无法启动核心安装程序：${err && err.message ? err.message : '未知错误'}` });
            });

            child.on('exit', (code) => {
              latestStats = getDirStats(dir);
              const okExe = fs.existsSync(path.join(dir, 'VideoBox.exe'));
              if (code === 0 && okExe) {
                emit('安装完成', 100);
                finish({ ok: true, dir });
                return;
              }
              if (code === 0) {
                finish({ ok: false, error: '安装程序已结束，但未找到 VideoBox.exe，请重试或更换安装位置' });
                return;
              }
              // 核心安装器非零退出：最常见是刚结束运行中的 VideoBox 后系统尚未完全释放文件/句柄导致的
              // 访问冲突（0xC0000005）等瞬时问题；自动等待后重试，无需用户手动关闭或重试
              if (attempt < MAX_ATTEMPTS && !settled) {
                emit('正在重试安装', Math.min(93, 22 + attempt * 6));
                setTimeout(() => {
                  if (settled) return;
                  stopRunningVideoBox();
                  clearLegacyUninstallRegistry();
                  launchCore();
                }, 1100 * attempt);
                return;
              }
              finish({
                ok: false,
                error:
                  code === 3221225477 || code === -1073741819
                    ? `核心安装程序异常退出（访问冲突 0xC0000005），已自动重试 ${attempt} 次仍未成功；请重启电脑后再试`
                    : `核心安装程序异常退出（代码 ${code === null ? '未知' : code}），已自动重试 ${attempt} 次仍未成功，请稍后重试`
              });
            });
          };

          launchCore();
        };

        void run();
      });
    });

    ipcMain.handle('installer:launch', async (_e, dirInput) => {
      const check = validateDir(dirInput, { create: false });
      if (!check.ok) return { ok: false, error: check.error };
      const exe = path.join(check.dir, 'VideoBox.exe');
      if (!fs.existsSync(exe)) return { ok: false, error: '未找到 VideoBox.exe，请重新安装' };
      try {
        const p = spawn(exe, [], { detached: true, stdio: 'ignore', cwd: check.dir });
        p.unref();
        return { ok: true };
      } catch (e) {
        return { ok: false, error: `无法启动 VideoBox：${e && e.message ? e.message : '未知错误'}` };
      }
    });

    ipcMain.handle('installer:close', () => {
      if (installing) return { ok: false, error: '正在安装中，请等待安装完成' };
      if (win && !win.isDestroyed()) win.close();
      return { ok: true };
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}