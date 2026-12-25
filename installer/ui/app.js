(() => {
  const api = window.installer;
  const $ = (id) => document.getElementById(id);

  const state = {
    version: '2.0.0',
    dir: '',
    existing: null,
    installing: false
  };

  const windowCard = $('windowCard');
  const steps = {
    welcome: $('stepWelcome'),
    installing: $('stepInstalling'),
    done: $('stepDone'),
    error: $('stepError')
  };

  function showStep(name) {
    for (const [key, el] of Object.entries(steps)) {
      el.classList.toggle('active', key === name);
    }
  }

  function formatBytes(n) {
    if (!n || n < 1024) return `${Math.max(0, Math.round(n || 0))} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
  }

  function formatTime(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, '0')}`;
  }

  function setDir(dir) {
    state.dir = dir || '';
    const pathEl = $('dirPath');
    pathEl.value = state.dir;
    pathEl.title = state.dir || '';
    $('instDirPath').textContent = state.dir || '';
  }

  function clearDirError() {
    const el = $('dirError');
    el.textContent = '';
    el.classList.remove('show');
    $('pathCard').classList.remove('error');
  }

  function showDirError(message) {
    const el = $('dirError');
    el.textContent = message || '安装位置无效，请重新选择';
    el.classList.add('show');
    $('pathCard').classList.add('error');
  }

  function clearDirTip() {
    const el = $('dirTip');
    el.textContent = '';
    el.hidden = true;
  }

  function showDirTip(message) {
    const el = $('dirTip');
    el.textContent = message;
    el.hidden = false;
  }

  async function completeDirForDisplay() {
    if (!state.dir) return;
    try {
      const res = await api.normalizeDir(state.dir);
      if (res && res.dir) {
        if (res.dir !== state.dir) setDir(res.dir);
        if (res.autoCompleted) showDirTip(`已自动补全为 ${res.dir}`);
      }
    } catch {
      /* 规范化失败交给安装校验报错 */
    }
  }

  function setCloseEnabled(enabled) {
    const btn = $('titleCloseBtn');
    btn.disabled = !enabled;
    btn.title = enabled ? '关闭' : '安装进行中，暂时无法关闭';
  }

  // ---------- 初始化 ----------
  async function init() {
    try {
      const info = await api.getState();
      state.version = info.version || '2.0.0';
      state.existing = info.existing || null;
      $('brandVersion').textContent = `v${state.version} · Windows x64`;
      $('welcomeVersion').textContent = `VideoBox ${state.version} · 适用于 Windows 10 / 11 x64`;
      setDir(info.defaultDir || '');

      if (state.existing) {
        const note = $('existingNote');
        const text = $('existingText');
        const ver = state.existing.version ? `v${state.existing.version}` : '旧版本';
        note.hidden = false;
        text.textContent = `检测到已安装 ${ver}，将直接覆盖升级，并保留你的配置、下载记录与登录状态。`;
        $('installBtn').textContent = '升级 VideoBox';
      }
    } catch (e) {
      showDirError('读取安装环境失败，请关闭后重新打开安装程序');
    }
  }

  // ---------- 欢迎页 ----------
  $('dirPath').addEventListener('input', (e) => {
    if (state.installing) return;
    state.dir = (e.target.value || '').trim();
    $('instDirPath').textContent = state.dir;
    clearDirError();
    clearDirTip();
  });

  $('dirPath').addEventListener('blur', () => {
    if (state.installing) return;
    void completeDirForDisplay();
  });

  $('changeDirBtn').addEventListener('click', async () => {
    if (state.installing) return;
    clearDirError();
    clearDirTip();
    const btn = $('changeDirBtn');
    btn.disabled = true;
    try {
      const res = await api.chooseDir(state.dir);
      if (res && !res.canceled) {
        if (res.path) setDir(res.path);
        if (res.autoCompleted && res.path) {
          showDirTip(`已自动补全为 ${res.path}`);
        }
        if (res.error) {
          showDirError(res.error);
        }
      }
    } catch (e) {
      showDirError('无法打开文件夹选择窗口，请重试');
    } finally {
      btn.disabled = false;
    }
  });

  $('cancelBtn').addEventListener('click', () => {
    api.close();
  });

  $('installBtn').addEventListener('click', () => {
    startInstall();
  });

  // ---------- 安装流程 ----------
  let unsubscribeProgress = null;

  async function startInstall() {
    if (state.installing) return;
    clearDirError();
    if (!state.dir) {
      showDirError('请选择安装位置');
      return;
    }
    // 磁盘根目录自动补全为 <盘符>:\VideoBox（如 E: → E:\VideoBox）
    try {
      const norm = await api.normalizeDir(state.dir);
      if (norm && norm.dir) {
        setDir(norm.dir);
        if (norm.autoCompleted) showDirTip(`已自动补全为 ${norm.dir}`);
      }
    } catch {
      /* 主进程校验仍会兜底 */
    }
    state.installing = true;
    setCloseEnabled(false);
    windowCard.classList.add('installing');
    $('instDirPath').textContent = state.dir;
    $('progressFill').style.width = '0%';
    $('progressPct').textContent = '0';
    $('stageText').textContent = '正在准备安装环境…';
    $('progressTrack').setAttribute('aria-valuenow', '0');
    showStep('installing');

    const installStartedAt = Date.now();
    let latestBytes = 0;
    let latestTotal = 0;
    let latestPhase = '';
    const renderElapsed = () => {
      let extra = '';
      if (latestBytes > 0) {
        const isDownloadStage = /下载|连接|校验|获取安装包/.test(latestPhase);
        if (isDownloadStage) {
          extra = ` · 已下载 ${formatBytes(latestBytes)}${latestTotal > 0 ? ` / ${formatBytes(latestTotal)}` : ''}`;
        } else {
          extra = ` · 已写入 ${formatBytes(latestBytes)}`;
        }
      }
      $('progressMeta').textContent = `已用时 ${formatTime(Date.now() - installStartedAt)}${extra}`;
    };
    renderElapsed();
    const elapsedTimer = setInterval(renderElapsed, 200);

    if (unsubscribeProgress) {
      try {
        unsubscribeProgress();
      } catch {
        /* ignore */
      }
    }
    unsubscribeProgress = api.onProgress((p) => {
      if (!p) return;
      const pct = Math.max(0, Math.min(100, Number(p.percent) || 0));
      $('progressFill').style.width = `${pct}%`;
      $('progressPct').textContent = String(Math.floor(pct));
      $('stageText').textContent = p.phase || '正在安装…';
      $('progressTrack').setAttribute('aria-valuenow', String(Math.round(pct)));
      latestPhase = p.phase || '';
      latestBytes = Math.max(0, Number(p.bytes) || 0);
      latestTotal = Math.max(0, Number(p.totalBytes) || 0);
      renderElapsed();
    });

    let result;
    try {
      result = await api.install({ dir: state.dir });
    } catch (e) {
      result = { ok: false, error: e && e.message ? e.message : '安装过程中出现未知异常' };
    }
    clearInterval(elapsedTimer);
    renderElapsed();

    if (unsubscribeProgress) {
      try {
        unsubscribeProgress();
      } catch {
        /* ignore */
      }
      unsubscribeProgress = null;
    }

    state.installing = false;
    windowCard.classList.remove('installing');
    setCloseEnabled(true);

    if (result && result.ok) {
      $('donePath').textContent = result.dir || state.dir;
      $('doneAutoRun').checked = $('autoRun').checked;
      $('doneError').classList.remove('show');
      $('doneError').textContent = '';
      showStep('done');
    } else {
      $('errorText').textContent = (result && result.error) || '安装未完成，请重试。';
      showStep('error');
    }
  }

  // ---------- 完成 ----------
  $('doneBtn').addEventListener('click', async () => {
    const launch = $('doneAutoRun').checked;
    const btn = $('doneBtn');
    btn.disabled = true;
    $('doneError').classList.remove('show');
    try {
      if (launch) {
        const res = await api.launchApp(state.dir);
        if (!res || !res.ok) {
          $('doneError').textContent = (res && res.error) || '无法启动 VideoBox';
          $('doneError').classList.add('show');
          btn.disabled = false;
          return;
        }
      }
      await api.close();
    } catch (e) {
      $('doneError').textContent = '无法启动 VideoBox，请手动从桌面快捷方式打开';
      $('doneError').classList.add('show');
      btn.disabled = false;
    }
  });

  // ---------- 失败重试 ----------
  $('retryBtn').addEventListener('click', () => {
    showStep('welcome');
  });

  $('errorCloseBtn').addEventListener('click', () => {
    api.close();
  });

  // ---------- 标题栏 ----------
  $('titleCloseBtn').addEventListener('click', async () => {
    if (state.installing) return;
    api.close();
  });

  api.onCloseBlocked(() => {
    const card = windowCard;
    card.classList.remove('installing');
    // 强制重启动画
    void card.offsetWidth;
    card.classList.add('installing');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !state.installing) {
      api.close();
    }
  });

  void init();
})();