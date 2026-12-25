/**
 * WebView2 安装器宿主桥接：把 window.installer 的 Electron preload 接口映射到 C# 宿主 RPC。
 * - Electron 安装器里 window.installer 已由 preload 注入，本文件自动跳过；
 * - WebView2 在线安装器里通过 chrome.webview.postMessage 与宿主通信。
 */
(() => {
  if (window.installer) return;
  const wv = window.chrome && window.chrome.webview;
  if (!wv || typeof wv.postMessage !== 'function') return;

  let seq = 1;
  const pending = new Map();
  const listeners = { progress: null };
  const closeBlockedCbs = [];

  wv.addEventListener('message', (ev) => {
    const msg = ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'rpc-reply') {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(String(msg.error)));
      else p.resolve(msg.result);
      return;
    }
    if (msg.type === 'event') {
      if (msg.name === 'progress') {
        const cb = listeners.progress;
        if (cb) {
          try {
            cb(msg.payload);
          } catch {
            /* ignore */
          }
        }
      } else if (msg.name === 'close-blocked') {
        for (const cb of closeBlockedCbs.slice()) {
          try {
            cb();
          } catch {
            /* ignore */
          }
        }
      }
    }
  });

  function call(method, args) {
    return new Promise((resolve, reject) => {
      const id = seq++;
      pending.set(id, { resolve, reject });
      try {
        wv.postMessage(JSON.stringify({ type: 'rpc', id, method, args: args || [] }));
      } catch (e) {
        pending.delete(id);
        reject(e);
      }
    });
  }

  window.installer = {
    getState: () => call('getState', []),
    normalizeDir: (dir) => call('normalizeDir', [dir]),
    chooseDir: (dir) => call('chooseDir', [dir]),
    install: (payload) => call('install', [payload]),
    launchApp: (dir) => call('launchApp', [dir]),
    close: () => call('close', []),
    onProgress: (cb) => {
      listeners.progress = cb;
      return () => {
        if (listeners.progress === cb) listeners.progress = null;
      };
    },
    onCloseBlocked: (cb) => {
      closeBlockedCbs.push(cb);
    }
  };

  // 页面 load 且完成两帧绘制后通知宿主：内容已就绪，宿主再撤掉加载衬底，避免白屏
  window.addEventListener('load', () => {
    const notify = () => {
      try {
        wv.postMessage(JSON.stringify({ type: 'ready' }));
      } catch {
        /* ignore */
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(notify));
    } else {
      setTimeout(notify, 50);
    }
  });

  // 无边框窗口：按住标题栏拖动（避开按钮/输入框）调用宿主执行系统窗口拖动
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0) return;
      const t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('button, input, .tb-close, .change-btn')) return;
      if (t.closest('.titlebar')) call('dragWindow', []).catch(() => undefined);
    },
    true
  );
})();