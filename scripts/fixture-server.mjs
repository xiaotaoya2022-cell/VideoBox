#!/usr/bin/env node
/**
 * 本地 fixture 服务（DECISIONS D39）——仅绑定 127.0.0.1:8723，外网不可达。
 * 走查用素材：2 秒 testsrc mp4（Range 断点续传支持）+ 封面 jpg。
 * 用法：node scripts/fixture-server.mjs
 */
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 8723;
const HOST = '127.0.0.1';
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(ROOT, 'fixture-assets');
const FFMPEG = path.join(ROOT, '..', 'vendor', 'ffmpeg', 'ffmpeg.exe');

const VIDEO = path.join(ASSETS, 'sample.mp4');
const COVER = path.join(ASSETS, 'cover.jpg');

function ensureAssets() {
  fs.mkdirSync(ASSETS, { recursive: true });
  if (!fs.existsSync(VIDEO)) {
    // testsrc 2 秒 320x240，无声，~几十 KB
    const r = spawnSync(
      FFMPEG,
      [
        '-y',
        '-f', 'lavfi',
        '-i', 'testsrc=duration=2:size=320x240:rate=15',
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        VIDEO
      ],
      { stdio: 'pipe' }
    );
    if (r.status !== 0 || !fs.existsSync(VIDEO)) {
      console.error('[fixture] ffmpeg 生成 sample.mp4 失败:', r.stderr?.toString().slice(-400));
      process.exit(1);
    }
  }
  if (!fs.existsSync(COVER)) {
    const r = spawnSync(
      FFMPEG,
      ['-y', '-f', 'lavfi', '-i', 'color=c=steelblue:s=320x180', '-frames:v', '1', COVER],
      { stdio: 'pipe' }
    );
    if (r.status !== 0 || !fs.existsSync(COVER)) {
      console.error('[fixture] ffmpeg 生成 cover.jpg 失败:', r.stderr?.toString().slice(-400));
      process.exit(1);
    }
  }
}

function sendFile(req, res, file, type) {
  const size = fs.statSync(file).size;
  const range = req.headers.range;
  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes' };
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m) {
      res.writeHead(416).end();
      return;
    }
    let start = m[1] === '' ? 0 : Number(m[1]);
    let end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
    if (start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
      return;
    }
    res.writeHead(206, {
      ...base,
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Content-Length': end - start + 1
    });
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { ...base, 'Content-Length': size });
    fs.createReadStream(file).pipe(res);
  }
}

ensureAssets();

const server = http.createServer((req, res) => {
  const u = req.url || '';
  if (u === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'fixture' }));
    return;
  }
  if (u === '/video/sample.mp4') {
    sendFile(req, res, VIDEO, 'video/mp4');
    return;
  }
  if (u === '/cover/sample.jpg') {
    sendFile(req, res, COVER, 'image/jpeg');
    return;
  }
  if (u === '/meta/sample.json') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        title: '走查样例视频',
        uploader: 'fixture 作者',
        durationSec: 2,
        url: `${`http://${HOST}:${PORT}`}/video/sample.mp4`
      })
    );
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

server.listen(PORT, HOST, () => {
  console.log(`[fixture] http://${HOST}:${PORT}/video/sample.mp4 ready`);
});
