/**
 * better-sqlite3 封装 + DDL 迁移（《实施规范》§3）。直接 SQL，不用 TypeORM。
 * 所有 SQL 均为编译期常量，禁止任何用户输入拼接。
 */
import Database from 'better-sqlite3';
import * as path from 'path';
import { app } from 'electron';
import type {
  DownloadTaskRow,
  ParseTaskRow
} from '../../shared/types';

let db: Database.Database | null = null;

/** 每条为单语句 DDL，逐条 prepare().run() 执行 */
const DDL_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
)`,
  `CREATE TABLE IF NOT EXISTS parse_cache (
  url_hash TEXT PRIMARY KEY,
  result_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS parse_task (
  id TEXT PRIMARY KEY,
  batch_id TEXT,
  source_url TEXT NOT NULL,
  platform TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  result_json TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS download_task (
  id TEXT PRIMARY KEY,
  master_id TEXT,
  parse_task_id TEXT,
  engine TEXT NOT NULL,
  variant_quality TEXT NOT NULL,
  variant_url TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  save_path TEXT NOT NULL,
  file_type TEXT NOT NULL DEFAULT 'video',
  status TEXT NOT NULL DEFAULT 'pending',
  progress REAL NOT NULL DEFAULT 0,
  downloaded_bytes INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  speed REAL NOT NULL DEFAULT 0,
  eta INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS idx_download_status ON download_task(status)`,
  `CREATE INDEX IF NOT EXISTS idx_parse_batch ON parse_task(batch_id)`
];

export function initDb(): void {
  const dir = app.getPath('userData');
  db = new Database(path.join(dir, 'videobox.db'));
  db.prepare('PRAGMA journal_mode = WAL').run();
  for (const stmt of DDL_STATEMENTS) {
    db.prepare(stmt).run();
  }
}

export function getDb(): Database.Database {
  if (!db) throw new Error('db not initialized');
  return db;
}

export function closeDb(): void {
  db?.close();
  db = null;
}

// ---------- settings ----------
export function getSetting(key: string): string | null {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setSetting(key: string, value: string): void {
  getDb()
    .prepare(
      'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    )
    .run(key, value);
}

// ---------- parse_cache ----------
export function getParseCache(urlHash: string): string | null {
  const row = getDb()
    .prepare('SELECT result_json FROM parse_cache WHERE url_hash = ? AND expires_at > ?')
    .get(urlHash, Date.now()) as { result_json: string } | undefined;
  return row ? row.result_json : null;
}

export function setParseCache(urlHash: string, resultJson: string, ttlMs: number): void {
  getDb()
    .prepare(
      'INSERT INTO parse_cache(url_hash, result_json, expires_at) VALUES(?, ?, ?) ON CONFLICT(url_hash) DO UPDATE SET result_json = excluded.result_json, expires_at = excluded.expires_at'
    )
    .run(urlHash, resultJson, Date.now() + ttlMs);
}

// ---------- parse_task ----------
function mapParseRow(r: Record<string, unknown>): ParseTaskRow {
  return {
    id: String(r.id),
    batchId: (r.batch_id as string | null) ?? null,
    sourceUrl: String(r.source_url ?? ''),
    platform: (r.platform as string | null) ?? null,
    status: String(r.status ?? 'pending') as ParseTaskRow['status'],
    resultJson: (r.result_json as string | null) ?? null,
    error: (r.error as string | null) ?? null,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0)
  };
}

export function insertParseTask(row: Omit<ParseTaskRow, 'createdAt' | 'updatedAt'>): ParseTaskRow {
  const now = Date.now();
  const full: ParseTaskRow = { ...row, createdAt: now, updatedAt: now };
  getDb()
    .prepare(
      'INSERT INTO parse_task(id, batch_id, source_url, platform, status, result_json, error, created_at, updated_at) VALUES(@id, @batch_id, @source_url, @platform, @status, @result_json, @error, @created_at, @updated_at)'
    )
    .run({
      id: full.id,
      batch_id: full.batchId,
      source_url: full.sourceUrl,
      platform: full.platform,
      status: full.status,
      result_json: full.resultJson,
      error: full.error,
      created_at: full.createdAt,
      updated_at: full.updatedAt
    });
  return full;
}

export function updateParseTask(id: string, patch: Partial<ParseTaskRow>): void {
  getDb()
    .prepare(
      'UPDATE parse_task SET batch_id = COALESCE(@batchId, batch_id), platform = COALESCE(@platform, platform), status = COALESCE(@status, status), result_json = COALESCE(@resultJson, result_json), error = COALESCE(@error, error), updated_at = @updatedAt WHERE id = @id'
    )
    .run({
      id,
      batchId: patch.batchId ?? null,
      platform: patch.platform ?? null,
      status: patch.status ?? null,
      resultJson: patch.resultJson ?? null,
      error: patch.error ?? null,
      updatedAt: Date.now()
    });
}

export function getParseTask(id: string): ParseTaskRow | undefined {
  const r = getDb()
    .prepare('SELECT * FROM parse_task WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return r ? mapParseRow(r) : undefined;
}

export function listParseTasks(limit = 50): ParseTaskRow[] {
  const rows = getDb()
    .prepare('SELECT * FROM parse_task ORDER BY created_at DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map(mapParseRow);
}

// ---------- download_task ----------
type DownloadTaskInsert = Omit<DownloadTaskRow, 'createdAt' | 'updatedAt'>;

export function insertDownloadTask(row: DownloadTaskInsert): DownloadTaskRow {
  const now = Date.now();
  const full: DownloadTaskRow = { ...row, createdAt: now, updatedAt: now };
  getDb()
    .prepare(
      `INSERT INTO download_task(id, master_id, parse_task_id, engine, variant_quality, variant_url,
        title, save_path, file_type, status, progress, downloaded_bytes, total_bytes, speed, eta, error, created_at, updated_at)
       VALUES(@id, @master_id, @parse_task_id, @engine, @variant_quality, @variant_url, @title, @save_path,
        @file_type, @status, @progress, @downloaded_bytes, @total_bytes, @speed, @eta, @error, @created_at, @updated_at)`
    )
    .run({
      id: full.id,
      master_id: full.masterId,
      parse_task_id: full.parseTaskId,
      engine: full.engine,
      variant_quality: full.variantQuality,
      variant_url: full.variantUrl,
      title: full.title,
      save_path: full.savePath,
      file_type: full.fileType,
      status: full.status,
      progress: 0,
      downloaded_bytes: 0,
      total_bytes: full.totalBytes,
      speed: 0,
      eta: 0,
      error: null,
      created_at: full.createdAt,
      updated_at: full.updatedAt
    });
  return full;
}

export function updateDownloadTask(id: string, patch: Partial<DownloadTaskRow>): DownloadTaskRow | undefined {
  const cur = getDownloadTask(id);
  if (!cur) return undefined;
  const merged: DownloadTaskRow = { ...cur, ...patch, updatedAt: Date.now() };
  getDb()
    .prepare(
      `UPDATE download_task SET master_id=@master_id, engine=@engine, variant_quality=@variant_quality,
        variant_url=@variant_url, title=@title, save_path=@save_path, file_type=@file_type, status=@status,
        progress=@progress, downloaded_bytes=@downloaded_bytes, total_bytes=@total_bytes, speed=@speed,
        eta=@eta, error=@error, updated_at=@updated_at WHERE id=@id`
    )
    .run({
      id,
      master_id: merged.masterId,
      engine: merged.engine,
      variant_quality: merged.variantQuality,
      variant_url: merged.variantUrl,
      title: merged.title,
      save_path: merged.savePath,
      file_type: merged.fileType,
      status: merged.status,
      progress: merged.progress,
      downloaded_bytes: merged.downloadedBytes,
      total_bytes: merged.totalBytes,
      speed: merged.speed,
      eta: merged.eta,
      error: merged.error ?? null,
      updated_at: merged.updatedAt
    });
  return merged;
}

function mapDownloadRow(r: Record<string, unknown>): DownloadTaskRow {
  return {
    id: String(r.id),
    masterId: (r.master_id as string | null) ?? null,
    parseTaskId: (r.parse_task_id as string | null) ?? null,
    engine: String(r.engine ?? ''),
    variantQuality: String(r.variant_quality ?? ''),
    variantUrl: String(r.variant_url ?? ''),
    title: String(r.title ?? ''),
    savePath: String(r.save_path ?? ''),
    fileType: String(r.file_type ?? 'video'),
    status: String(r.status ?? 'pending') as DownloadTaskRow['status'],
    progress: Number(r.progress ?? 0),
    downloadedBytes: Number(r.downloaded_bytes ?? 0),
    totalBytes: Number(r.total_bytes ?? 0),
    speed: Number(r.speed ?? 0),
    eta: Number(r.eta ?? 0),
    error: (r.error as string | null) ?? null,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0)
  };
}

export function getDownloadTask(id: string): DownloadTaskRow | undefined {
  const r = getDb()
    .prepare('SELECT * FROM download_task WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return r ? mapDownloadRow(r) : undefined;
}

export function listDownloadTasks(): DownloadTaskRow[] {
  const rows = getDb()
    .prepare('SELECT * FROM download_task ORDER BY created_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapDownloadRow);
}

export function deleteDownloadTask(id: string): void {
  getDb().prepare('DELETE FROM download_task WHERE id = ?').run(id);
}

/** 清空已完成（含取消）任务 */
export function clearFinishedTasks(): number {
  const info = getDb()
    .prepare("DELETE FROM download_task WHERE status IN ('done','canceled')")
    .run();
  return info.changes;
}
