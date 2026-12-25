/**
 * 安装器核心载荷管理：
 * - 最终安装包由 [启动器 exe][界面资源 zip][核心安装器][48 字节尾部索引] 组成；
 * - 启动阶段只解压较小的界面资源，核心安装器保持原始压缩形态不参与启动解压；
 * - 点击安装后才按偏移从安装包尾部流式取出核心安装器并执行。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const TRAILER_SIZE = 48;
const MAGIC = 'VBSUITE1';

function readTrailer(exePath) {
  const stat = fs.statSync(exePath);
  if (stat.size < TRAILER_SIZE) return null;
  const fd = fs.openSync(exePath, 'r');
  try {
    const buf = Buffer.alloc(TRAILER_SIZE);
    fs.readSync(fd, buf, 0, TRAILER_SIZE, stat.size - TRAILER_SIZE);
    if (buf.slice(0, 8).toString('ascii') !== MAGIC) return null;
    const buildId = buf.readBigUInt64LE(8);
    const uiOffset = buf.readBigUInt64LE(16);
    const uiSize = buf.readBigUInt64LE(24);
    const coreOffset = buf.readBigUInt64LE(32);
    const coreSize = buf.readBigUInt64LE(40);
    const end = BigInt(stat.size - TRAILER_SIZE);
    if (uiSize <= 0n || coreSize <= 0n) return null;
    if (uiOffset + uiSize > end || coreOffset + coreSize > end) return null;
    return { buildId, uiOffset, uiSize, coreOffset, coreSize };
  } finally {
    fs.closeSync(fd);
  }
}

function getPayloadContext({ isPackaged, dirname, resourcesPath, env = process.env }) {
  const payloadPath = env.VIDEOBOX_SETUP_PAYLOAD;
  const offsetNum = Number(env.VIDEOBOX_SETUP_CORE_OFFSET);
  const sizeNum = Number(env.VIDEOBOX_SETUP_CORE_SIZE);
  if (payloadPath && Number.isFinite(offsetNum) && Number.isFinite(sizeNum) && offsetNum > 0 && sizeNum > 0) {
    try {
      const st = fs.statSync(payloadPath);
      if (offsetNum + sizeNum <= st.size) {
        return {
          mode: 'embedded',
          sourcePath: payloadPath,
          offset: offsetNum,
          size: sizeNum,
          buildId: env.VIDEOBOX_SETUP_BUILD_ID || 'unknown'
        };
      }
    } catch {
      /* fall through */
    }
  }
  const resourceCore = resourcesPath ? path.join(resourcesPath, 'core-installer.exe') : '';
  if (isPackaged && resourceCore && fs.existsSync(resourceCore)) {
    return { mode: 'file', path: resourceCore };
  }
  const devCore = path.join(dirname, 'payload', 'core-installer.exe');
  if (fs.existsSync(devCore)) return { mode: 'file', path: devCore };
  return null;
}

function copyRange(sourcePath, offset, size, destPath, onProgress) {
  return new Promise((resolve, reject) => {
    const chunkSize = 4 * 1024 * 1024;
    let input;
    let output;
    try {
      input = fs.createReadStream(sourcePath, { start: offset, end: offset + size - 1, highWaterMark: chunkSize });
      output = fs.createWriteStream(destPath);
    } catch (e) {
      reject(e);
      return;
    }
    let copied = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { input.destroy(); } catch {}
      try { output.destroy(); } catch {}
      reject(err);
    };
    input.on('error', fail);
    output.on('error', fail);
    input.on('data', (chunk) => {
      copied += chunk.length;
      if (typeof onProgress === 'function') onProgress(copied / size);
    });
    output.on('finish', () => {
      if (settled) return;
      if (copied !== size) {
        fail(new Error(`核心组件大小不一致：期望 ${size}，实际 ${copied}`));
        return;
      }
      settled = true;
      resolve();
    });
    input.pipe(output);
  });
}

async function materializeCore(ctx, onProgress) {
  if (!ctx || ctx.mode !== 'embedded') {
    throw new Error('缺少可用的内嵌核心安装器');
  }
  const dir = path.join(os.tmpdir(), 'VideoBoxSetup');
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `core-${String(ctx.buildId).replace(/[^a-zA-Z0-9_-]/g, '')}-${ctx.size}.exe`);
  try {
    const st = fs.statSync(dest);
    if (st.size === ctx.size) {
      if (typeof onProgress === 'function') onProgress(1);
      return dest;
    }
    fs.unlinkSync(dest);
  } catch {
    /* 文件不存在或无法删除时直接重建 */
  }
  const tmp = `${dest}.part-${process.pid}`;
  let lastPercent = -1;
  const handler = (ratio) => {
    const p = Math.max(0, Math.min(1, Number(ratio) || 0));
    const step = Math.floor(p * 20) / 20;
    if (step !== lastPercent) {
      lastPercent = step;
      if (typeof onProgress === 'function') onProgress(step);
    }
  };
  await copyRange(ctx.sourcePath, ctx.offset, ctx.size, tmp, handler);
  try {
    fs.renameSync(tmp, dest);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
  if (typeof onProgress === 'function') onProgress(1);
  return dest;
}

function cleanupCoreFile(corePath, ctx) {
  if (!corePath || !ctx || ctx.mode !== 'embedded') return;
  setTimeout(() => {
    try { fs.unlinkSync(corePath); } catch {}
  }, 400);
}

module.exports = {
  TRAILER_SIZE,
  MAGIC,
  readTrailer,
  getPayloadContext,
  materializeCore,
  cleanupCoreFile
};