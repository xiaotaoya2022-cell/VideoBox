// 临时最小复现：Electron 主进程 spawn python，验证 stdout 数据事件是否到达。
// 运行：npx electron scripts/spawn-probe.js
const { spawn } = require('child_process');
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const logFile = path.join(os.tmpdir(), 'videobox-spawn-probe.log');
function log(msg) {
  fs.appendFileSync(logFile, msg + '\n');
}

app.whenReady().then(() => {
  try {
    fs.rmSync(logFile, { force: true });
  } catch {}
  log('electron ready, spawning...');
  const venvDir = path.join(__dirname, '..', '..', '.venv-ytdlp', 'Scripts');
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PATH: venvDir + path.delimiter + (process.env.PATH || '') };
  const child = spawn('python', ['-c', 'print("HELLO_STDOUT_LINE_1"); print("HELLO_STDOUT_LINE_2")'], {
    windowsHide: true,
    shell: false,
    env
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => log('DATA: ' + String(d).trim()));
  child.stderr.on('data', (d) => log('ERR: ' + String(d).trim()));
  child.on('exit', (c, s) => log('EXIT ' + c + ' ' + s));
  child.on('close', (c, s) => {
    log('CLOSE ' + c + ' ' + s);
    console.log('[probe] done, see ' + logFile);
    setTimeout(() => app.exit(0), 300);
  });
  child.on('error', (e) => {
    log('SPAWN_ERROR ' + e.message);
    app.exit(1);
  });
});
