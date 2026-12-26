/**
 * 素材资产库服务：把下载完成的产物沉淀为可检索、可打标、可复用的 Asset，
 * 并自动保留来源平台/作者/分辨率/时长等元数据。
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { spawn } from 'child_process';
import { app } from 'electron';
import type {
  AssetListResult,
  AssetRow,
  DownloadTaskRow,
  ParseResult
} from '../../shared/types';
import {
  deleteAssetRow,
  findAssetByLocalPath,
  getAssetRow,
  getParseTask,
  listAssetRows,
  listDownloadTasks,
  upsertAssetRow
} from './db';
import { getSettings } from './settings';
import { classifyAssetMediaKind } from '../../shared/assetKind';
import { normalizeCoverUrl } from '../../shared/mediaUrl';
import { buildEnvWithPaths, ffmpegToolDir } from '../util/proc';

function extOf(p: string): string {
  const e = path.extname(p || '').replace(/^\./, '').toLowerCase();
  return e || '';
}

/** 素材类型判定统一走 shared/assetKind（扩展名优先，fileType 兜底） */
function mediaKindOf(fileType: string, ext: string): AssetRow['mediaKind'] {
  return classifyAssetMediaKind(fileType, ext);
}

function parseMeta(row: DownloadTaskRow): {
  uploader: string | null;
  coverUrl: string | null;
  platform: string | null;
  title: string;
  durationSec: number | null;
  width: number | null;
  height: number | null;
} {
  let uploader: string | null = null;
  let coverUrl: string | null = normalizeCoverUrl(row.coverUrl);
  let platform: string | null = null;
  let title = row.title || path.basename(row.savePath || '未命名素材');
  let durationSec: number | null = null;
  let width: number | null = null;
  let height: number | null = null;
  try {
    if (row.parseTaskId) {
      const task = getParseTask(row.parseTaskId);
      if (task?.resultJson) {
        const pr = JSON.parse(task.resultJson) as ParseResult;
        uploader = pr.uploader ?? null;
        coverUrl = normalizeCoverUrl(coverUrl || pr.coverUrl || null);
        platform = pr.platform || task.platform || null;
        if (!row.title && pr.title) title = pr.title;
        durationSec = typeof pr.durationSec === 'number' ? pr.durationSec : null;
        const v = (pr.variants || []).find(
          (x) => x.quality === row.variantQuality || x.url === row.variantUrl
        );
        if (v) {
          width = typeof v.width === 'number' ? v.width : null;
          height = typeof v.height === 'number' ? v.height : null;
        }
      } else if (task?.platform) {
        platform = task.platform;
      }
    }
  } catch {
    // 元数据缺失不阻塞入库
  }
  if (!platform && row.sourceUrl) {
    try {
      const host = new URL(row.sourceUrl).hostname.replace(/^www\./, '');
      platform = host.split('.')[0] || null;
    } catch {
      // ignore
    }
  }
  return { uploader, coverUrl, platform, title, durationSec, width, height };
}

/** 下载完成时调用：幂等写入/更新资产记录 */
export function registerAssetFromDownload(row: DownloadTaskRow): AssetRow | null {
  if (row.status !== 'done') return null;
  const savePath = path.resolve(row.savePath);
  if (!fs.existsSync(savePath)) return null;
  let sizeBytes = row.totalBytes || 0;
  try {
    const st = fs.statSync(savePath);
    if (st.isFile()) sizeBytes = st.size;
  } catch {
    // keep totalBytes
  }
  const existing = findAssetByLocalPath(savePath);
  const meta = parseMeta(row);
  const ext = extOf(savePath);
  return upsertAssetRow({
    id: existing?.id ?? `ast_${row.id}`,
    downloadTaskId: row.id,
    title: meta.title,
    platform: meta.platform,
    uploader: meta.uploader,
    sourceUrl: row.sourceUrl ?? null,
    coverUrl: meta.coverUrl,
    mediaKind: mediaKindOf(row.fileType, ext),
    fileType: row.fileType || 'video',
    localPath: savePath,
    ext: ext || null,
    sizeBytes,
    width: meta.width,
    height: meta.height,
    durationSec: meta.durationSec,
    quality: row.variantQuality || null
  });
}

/** 启动时回填历史已完成下载（幂等） */
export function backfillAssets(): number {
  let count = 0;
  try {
    const rows = listDownloadTasks();
    for (const row of rows) {
      if (row.status !== 'done') continue;
      const existing = findAssetByLocalPath(path.resolve(row.savePath));
      if (existing) continue;
      if (registerAssetFromDownload(row)) count += 1;
    }
  } catch {
    // 忽略回填异常
  }
  return count;
}

export function listAssets(): AssetListResult {
  const rows = listAssetRows(800).map((r) => {
    let exists = false;
    try {
      exists = fs.existsSync(r.localPath);
    } catch {
      exists = false;
    }
    const ext = extOf(r.localPath) || r.ext || '';
    const mediaKind = mediaKindOf(r.fileType, ext);
    return {
      ...r,
      ext: ext || null,
      mediaKind,
      // 历史数据里的 http 封面统一升级 https（CSP 仅允许 https 图片）
      coverUrl: normalizeCoverUrl(r.coverUrl),
      // 非音视频素材不继承解析记录里的视频时长（如 zip 文件被错误带上视频时长）
      durationSec: mediaKind === 'video' || mediaKind === 'audio' ? r.durationSec : null,
      exists
    };
  });
  const byPlatform = new Map<string, number>();
  const byTag = new Map<string, number>();
  const stats: AssetListResult['stats'] = {
    total: rows.length,
    video: 0,
    audio: 0,
    image: 0,
    text: 0,
    other: 0,
    totalBytes: 0,
    platforms: [],
    tags: []
  };
  for (const r of rows) {
    if (r.mediaKind === 'video') stats.video += 1;
    else if (r.mediaKind === 'audio') stats.audio += 1;
    else if (r.mediaKind === 'image') stats.image += 1;
    else if (r.mediaKind === 'text' || r.mediaKind === 'subtitle') stats.text += 1;
    else stats.other += 1;
    stats.totalBytes += r.sizeBytes || 0;
    if (r.platform) byPlatform.set(r.platform, (byPlatform.get(r.platform) ?? 0) + 1);
    for (const tag of r.tags) byTag.set(tag, (byTag.get(tag) ?? 0) + 1);
  }
  stats.platforms = [...byPlatform.entries()]
    .map(([platform, count]) => ({ platform, count }))
    .sort((a, b) => b.count - a.count);
  stats.tags = [...byTag.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count);
  return { items: rows, stats };
}

export function updateAsset(
  id: string,
  patch: { title?: string; tags?: string[]; note?: string }
): AssetRow | null {
  const cur = getAssetRow(id);
  if (!cur) return null;
  const tags = patch.tags
    ? Array.from(
        new Set(
          patch.tags
            .map((t) => t.trim())
            .filter((t) => t.length > 0 && t.length <= 32)
        )
      ).slice(0, 24)
    : cur.tags;
  const title = patch.title !== undefined ? patch.title.trim().slice(0, 240) || cur.title : cur.title;
  const note = patch.note !== undefined ? patch.note.slice(0, 2000) : cur.note;
  return upsertAssetRow({
    id: cur.id,
    localPath: cur.localPath,
    title,
    tags,
    note
  });
}

export function deleteAsset(id: string): boolean {
  return deleteAssetRow(id);
}

// ---------------------------------------------------------------------------
// 本地视频缩略图兜底：远端封面缺失/失效/绕过防盗链失败时，用 FFmpeg 从本地文件截帧并缓存
// ---------------------------------------------------------------------------
let thumbChain: Promise<unknown> = Promise.resolve();

function runFfmpegThumb(file: string, out: string, seekSec: number): Promise<boolean> {
  return new Promise((resolve) => {
    const dir = ffmpegToolDir();
    const env = buildEnvWithPaths({ pathPrepend: dir ? [dir] : [] });
    let done = false;
    const finish = (ok: boolean): void => {
      if (done) return;
      done = true;
      resolve(ok);
    };
    try {
      const child = spawn(
        'ffmpeg',
        ['-y', '-ss', String(seekSec), '-i', file, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', out],
        { windowsHide: true, shell: false, env }
      );
      child.on('error', () => finish(false));
      child.on('close', (code) => finish(code === 0));
    } catch {
      finish(false);
    }
  });
}

export function ensureAssetThumbnail(
  localPath: string,
  atSec?: number
): Promise<{ ok: boolean; path?: string; error?: string }> {
  return (async () => {
    try {
      const abs = path.resolve(localPath || '');
      if (!abs || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        return { ok: false, error: '素材文件不存在' };
      }
      const ext = extOf(abs);
      const kind = classifyAssetMediaKind('', ext);
      if (kind === 'image') return { ok: true, path: abs };
      if (kind !== 'video') return { ok: false, error: '该素材类型无视频缩略图' };
      const st = fs.statSync(abs);
      const dir = path.join(app.getPath('userData'), 'asset-thumbs');
      fs.mkdirSync(dir, { recursive: true });
      const key = crypto
        .createHash('sha1')
        .update(`${abs}|${st.size}|${Math.floor(st.mtimeMs)}`)
        .digest('hex')
        .slice(0, 24);
      const out = path.join(dir, `${key}.jpg`);
      if (fs.existsSync(out) && fs.statSync(out).size > 100) {
        return { ok: true, path: out };
      }
      const job = thumbChain.then(async () => {
        if (fs.existsSync(out) && fs.statSync(out).size > 100) return { ok: true, path: out };
        const seek = typeof atSec === 'number' && atSec > 0 ? Math.min(1.5, Math.max(0.3, atSec * 0.1)) : 1;
        let ok = await runFfmpegThumb(abs, out, seek);
        if (!ok || !fs.existsSync(out) || fs.statSync(out).size <= 100) {
          ok = await runFfmpegThumb(abs, out, 0);
        }
        if (ok && fs.existsSync(out) && fs.statSync(out).size > 100) return { ok: true, path: out };
        return { ok: false, error: '本地视频截帧失败（可能缺少 FFmpeg 或视频编码不支持）' };
      });
      thumbChain = job.catch(() => undefined);
      return job;
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  })();
}

export function exportAssets(ids?: string[]): { ok: boolean; path?: string; count: number; error?: string } {
  try {
    const all = listAssetRows(5000);
    const wanted = ids && ids.length ? new Set(ids) : null;
    const items = all.filter((r) => !wanted || wanted.has(r.id));
    const dir = path.join(getSettings().downloadDir, 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
    const outFile = path.join(dir, `videobox-assets-${stamp}.json`);
    const payload = {
      schema: 'videobox.asset-bundle/v1',
      exportedAt: new Date().toISOString(),
      count: items.length,
      items: items.map((r) => {
        const ext = extOf(r.localPath) || r.ext || '';
        return {
          id: r.id,
          title: r.title,
          platform: r.platform,
          uploader: r.uploader,
          sourceUrl: r.sourceUrl,
          mediaKind: classifyAssetMediaKind(r.fileType, ext),
          localPath: r.localPath,
          ext: ext || null,
          sizeBytes: r.sizeBytes,
          width: r.width,
          height: r.height,
          durationSec: r.durationSec,
          quality: r.quality,
          tags: r.tags,
          note: r.note,
          createdAt: r.createdAt
        };
      })
    };
    fs.writeFileSync(outFile, JSON.stringify(payload, null, 2), 'utf-8');
    return { ok: true, path: outFile, count: items.length };
  } catch (e) {
    return { ok: false, count: 0, error: e instanceof Error ? e.message : String(e) };
  }
}