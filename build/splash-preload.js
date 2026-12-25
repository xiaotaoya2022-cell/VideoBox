// 启动动画 overlay 窗口的轻量预加载：把 Logo 停留阶段的按下动作（pointerdown / Enter / Space）通知主进程
// 触发后主进程立即进入“Logo 收束 + 冲击波 + 主界面展开”阶段
const { ipcRenderer } = require('electron');

let fired = false;
function trigger() {
  if (fired) return;
  fired = true;
  try {
    ipcRenderer.send('vb:splash-trigger');
  } catch {
    /* ignore */
  }
}

window.addEventListener(
  'pointerdown',
  function (e) {
    if (e.button === 0) trigger();
  },
  true
);
window.addEventListener('mousedown', function (e) { if (e.button === 0) trigger(); }, true);
window.addEventListener(
  'keydown',
  function (e) {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') trigger();
  },
  true
);