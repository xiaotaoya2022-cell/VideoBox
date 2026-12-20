/**
 * better-sqlite3 封装 + DDL 迁移。直接 SQL，编译期常量语句，严禁拼接用户输入。
 */
import Database from 'better-sqlite3';
import * as path from 'path';
import { app } from 'electron';
import type {
  AiMediaTaskRow,
  CreatorTaskRow,
  DownloadTaskRow,
  ParseTaskRow,
  PromptTemplateRow,
  SubtitleProjectRow,
  SummaryRecordRow
} from '../../shared/types';

let db: Database.Database | null = null;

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
  cover_url TEXT,
  source_url TEXT,
  started_at INTEGER,
  finished_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS prompt_template (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  is_system INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS summary_record (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  video_path TEXT,
  cover_url TEXT,
  platform TEXT,
  duration_sec REAL NOT NULL DEFAULT 0,
  transcript_json TEXT NOT NULL DEFAULT '[]',
  raw_text TEXT NOT NULL DEFAULT '',
  summary_md TEXT NOT NULL DEFAULT '',
  prompt_id TEXT,
  chat_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS subtitle_project (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  media_path TEXT NOT NULL,
  duration_sec REAL NOT NULL DEFAULT 0,
  cues_json TEXT NOT NULL DEFAULT '[]',
  style_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS creator_task (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  creator_url TEXT NOT NULL,
  creator_name TEXT NOT NULL DEFAULT '',
  items_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS ai_media_task (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  source_path TEXT NOT NULL,
  output_path TEXT,
  params_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS idx_download_status ON download_task(status)`,
  `CREATE INDEX IF NOT EXISTS idx_parse_batch ON parse_task(batch_id)`,
  `CREATE INDEX IF NOT EXISTS idx_summary_updated ON summary_record(updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_ai_media_kind ON ai_media_task(kind, created_at DESC)`
];

const SYSTEM_PROMPTS: Array<{ id: string; name: string; description: string; content: string; isDefault?: boolean }> = [
  {
    id: 'sys-general',
    name: '总结',
    description: '结构化全局摘要：内容概要 + 核心观点 + 时间线',
    isDefault: true,
    content: `你是一名专业的内容分析师。请基于给出的视频字幕/逐字稿，输出一份结构清晰的中文 Markdown 总结：
## 一句话结论
## 内容概要（3-5 句）
## 关键要点（条理清晰，必要时标注 [MM:SS] 时间戳）
## 启发与可执行建议`
  },
  {
    id: 'sys-chapter',
    name: '章节总结',
    description: '按视频时间演进拆解章节结构与每节重点',
    content: `请将以下视频内容按逻辑与时间演进划分为若干章节，每章包含：
### [起始时间] 章节标题
- 核心论述（2-4 条）
- 关键案例或数据引用`
  },
  {
    id: 'sys-keypoints',
    name: '核心要点总结',
    description: '极简高密度提炼，适合快速扫读决策',
    content: `请用最高信息密度提炼以下内容的核心要点，拒绝空话：
1. 输出 5-10 条编号要点，每条不超过 40 字，开头用加粗提炼主旨；
2. 最后附「3 个最值得记住的关键词」。`
  },
  {
    id: 'sys-ainote',
    name: 'AI 笔记',
    description: '适合沉淀到 Obsidian / Notion 的结构化学习笔记',
    content: `请将以下视频转化为一份精装学习笔记（Markdown）：
- **主题与背景**
- **核心概念与框架**（使用清晰的分级列表或表格）
- **原话金句摘录**（带时间戳引用）
- **延伸思考问题**（提出 2-3 个深度复盘问题）`
  },
  {
    id: 'sys-market',
    name: '行业市场报告总结',
    description: '提炼市场趋势、竞品格局、数据指标与风险判断',
    content: `请以行业研究员视角解读以下视频，输出研报式纪要：
## 行业判断与趋势信号
## 关键数据与指标汇总（表格化呈现）
## 竞品 / 玩家动态
## 机会点与潜在风险`
  },
  {
    id: 'sys-meeting',
    name: '会议纪要总结助手',
    description: '提取议题结论、分歧点与负责人待办（Action Items）',
    content: `请将以下录音/视频转写整理为标准会议纪要：
## 会议议题与核心结论
## 关键讨论与观点对比
## 行动项（Action Items）
| 事项 | 负责角色/人 | 优先级/节点 |`
  },
  {
    id: 'sys-flashcard',
    name: '抽认卡生成助手',
    description: '生成问答式 Anki / 复习抽认卡，加深记忆',
    content: `请基于以下视频核心知识，生成 8-12 组高质量复习抽认卡（Q&A 格式）：
**Q1:** ...
**A1:** ...
要求问题精准直击概念本质或实战方法，答案简洁准确。`
  }
];

function ensureDownloadTaskColumns(database: Database.Database): void {
  const cols = database
    .prepare("PRAGMA table_info('download_task')")
    .all() as Array<{ name: string }>;
  const existing = new Set(cols.map((c) => c.name));
  const additions: Array<[string, string]> = [
    ['cover_url', 'ALTER TABLE download_task ADD COLUMN cover_url TEXT'],
    ['source_url', 'ALTER TABLE download_task ADD COLUMN source_url TEXT'],
    ['started_at', 'ALTER TABLE download_task ADD COLUMN started_at INTEGER'],
    ['finished_at', 'ALTER TABLE download_task ADD COLUMN finished_at INTEGER']
  ];
  for (const [col, sql] of additions) {
    if (!existing.has(col)) database.prepare(sql).run();
  }
}

function seedSystemPrompts(database: Database.Database): void {
  const now = Date.now();
  const stmt = database.prepare(
    `INSERT OR IGNORE INTO prompt_template(id, name, description, content, is_system, is_default, created_at, updated_at)
     VALUES(@id, @name, @description, @content, 1, @is_default, @now, @now)`
  );
  for (const p of SYSTEM_PROMPTS) {
    stmt.run({
      id: p.id,
      name: p.name,
      description: p.description,
      content: p.content,
      is_default: p.isDefault ? 1 : 0,
      now
    });
  }
}

export function initDb(): void {
  const dir = app.getPath('userData');
  db = new Database(path.join(dir, 'videobox.db'));
  db.prepare('PRAGMA journal_mode = WAL').run();
  for (const stmt of DDL_STATEMENTS) {
    db.prepare(stmt).run();
  }
  ensureDownloadTaskColumns(db);
  seedSystemPrompts(db);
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
  const full: DownloadTaskRow = {
    ...row,
    coverUrl: row.coverUrl ?? null,
    sourceUrl: row.sourceUrl ?? null,
    startedAt: row.startedAt ?? null,
    finishedAt: row.finishedAt ?? null,
    createdAt: now,
    updatedAt: now
  };
  getDb()
    .prepare(
      `INSERT INTO download_task(id, master_id, parse_task_id, engine, variant_quality, variant_url,
        title, save_path, file_type, status, progress, downloaded_bytes, total_bytes, speed, eta, error,
        cover_url, source_url, started_at, finished_at, created_at, updated_at)
       VALUES(@id, @master_id, @parse_task_id, @engine, @variant_quality, @variant_url, @title, @save_path,
        @file_type, @status, @progress, @downloaded_bytes, @total_bytes, @speed, @eta, @error,
        @cover_url, @source_url, @started_at, @finished_at, @created_at, @updated_at)`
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
      cover_url: full.coverUrl ?? null,
      source_url: full.sourceUrl ?? null,
      started_at: full.startedAt ?? null,
      finished_at: full.finishedAt ?? null,
      created_at: full.createdAt,
      updated_at: full.updatedAt
    });
  return full;
}

export function updateDownloadTask(id: string, patch: Partial<DownloadTaskRow>): DownloadTaskRow | undefined {
  const cur = getDownloadTask(id);
  if (!cur) return undefined;
  const now = Date.now();
  const startedAt =
    patch.startedAt !== undefined
      ? patch.startedAt
      : cur.startedAt ?? (patch.status === 'downloading' ? now : null);
  const finishedAt =
    patch.finishedAt !== undefined
      ? patch.finishedAt
      : patch.status === 'done'
        ? now
        : cur.finishedAt ?? null;
  const merged: DownloadTaskRow = { ...cur, ...patch, startedAt, finishedAt, updatedAt: now };
  getDb()
    .prepare(
      `UPDATE download_task SET master_id=@master_id, engine=@engine, variant_quality=@variant_quality,
        variant_url=@variant_url, title=@title, save_path=@save_path, file_type=@file_type, status=@status,
        progress=@progress, downloaded_bytes=@downloaded_bytes, total_bytes=@total_bytes, speed=@speed,
        eta=@eta, error=@error, cover_url=@cover_url, source_url=@source_url, started_at=@started_at,
        finished_at=@finished_at, updated_at=@updated_at WHERE id=@id`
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
      cover_url: merged.coverUrl ?? null,
      source_url: merged.sourceUrl ?? null,
      started_at: merged.startedAt ?? null,
      finished_at: merged.finishedAt ?? null,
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
    coverUrl: (r.cover_url as string | null) ?? null,
    sourceUrl: (r.source_url as string | null) ?? null,
    startedAt: r.started_at ? Number(r.started_at) : null,
    finishedAt: r.finished_at ? Number(r.finished_at) : null,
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

export function clearFinishedTasks(): number {
  const info = getDb()
    .prepare("DELETE FROM download_task WHERE status IN ('done','canceled')")
    .run();
  return info.changes;
}

// ---------- prompt_template ----------
function mapPromptRow(r: Record<string, unknown>): PromptTemplateRow {
  return {
    id: String(r.id),
    name: String(r.name ?? ''),
    description: String(r.description ?? ''),
    content: String(r.content ?? ''),
    isSystem: Number(r.is_system ?? 0) === 1,
    isDefault: Number(r.is_default ?? 0) === 1,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0)
  };
}

export function listPromptTemplates(): PromptTemplateRow[] {
  const rows = getDb()
    .prepare('SELECT * FROM prompt_template ORDER BY is_system DESC, is_default DESC, created_at ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapPromptRow);
}

export function getPromptTemplate(id: string): PromptTemplateRow | undefined {
  const r = getDb()
    .prepare('SELECT * FROM prompt_template WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return r ? mapPromptRow(r) : undefined;
}

export function upsertPromptTemplate(row: Omit<PromptTemplateRow, 'createdAt' | 'updatedAt'>): PromptTemplateRow {
  const now = Date.now();
  if (row.isDefault) {
    getDb().prepare('UPDATE prompt_template SET is_default = 0').run();
  }
  getDb()
    .prepare(
      `INSERT INTO prompt_template(id, name, description, content, is_system, is_default, created_at, updated_at)
       VALUES(@id, @name, @description, @content, @is_system, @is_default, @now, @now)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description,
       content=excluded.content, is_default=excluded.is_default, updated_at=excluded.updated_at`
    )
    .run({
      id: row.id,
      name: row.name,
      description: row.description,
      content: row.content,
      is_system: row.isSystem ? 1 : 0,
      is_default: row.isDefault ? 1 : 0,
      now
    });
  return getPromptTemplate(row.id) ?? { ...row, createdAt: now, updatedAt: now };
}

export function deletePromptTemplate(id: string): boolean {
  const info = getDb().prepare('DELETE FROM prompt_template WHERE id = ? AND is_system = 0').run(id);
  return info.changes > 0;
}

// ---------- summary_record ----------
function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapSummaryRow(r: Record<string, unknown>): SummaryRecordRow {
  return {
    id: String(r.id),
    title: String(r.title ?? ''),
    sourceType: String(r.source_type ?? 'url') as SummaryRecordRow['sourceType'],
    sourceRef: String(r.source_ref ?? ''),
    videoPath: (r.video_path as string | null) ?? null,
    coverUrl: (r.cover_url as string | null) ?? null,
    platform: (r.platform as string | null) ?? null,
    durationSec: Number(r.duration_sec ?? 0),
    transcript: parseJsonSafe(r.transcript_json, []),
    rawText: String(r.raw_text ?? ''),
    summaryMd: String(r.summary_md ?? ''),
    promptId: (r.prompt_id as string | null) ?? null,
    chat: parseJsonSafe(r.chat_json, []),
    status: String(r.status ?? 'pending') as SummaryRecordRow['status'],
    error: (r.error as string | null) ?? null,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0)
  };
}

export function listSummaryRecords(): SummaryRecordRow[] {
  const rows = getDb()
    .prepare('SELECT * FROM summary_record ORDER BY updated_at DESC LIMIT 200')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapSummaryRow);
}

export function getSummaryRecord(id: string): SummaryRecordRow | undefined {
  const r = getDb()
    .prepare('SELECT * FROM summary_record WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return r ? mapSummaryRow(r) : undefined;
}

export function upsertSummaryRecord(rec: SummaryRecordRow): SummaryRecordRow {
  const now = Date.now();
  const full: SummaryRecordRow = { ...rec, updatedAt: now, createdAt: rec.createdAt || now };
  getDb()
    .prepare(
      `INSERT INTO summary_record(id, title, source_type, source_ref, video_path, cover_url, platform, duration_sec,
        transcript_json, raw_text, summary_md, prompt_id, chat_json, status, error, created_at, updated_at)
       VALUES(@id, @title, @source_type, @source_ref, @video_path, @cover_url, @platform, @duration_sec,
        @transcript_json, @raw_text, @summary_md, @prompt_id, @chat_json, @status, @error, @created_at, @updated_at)
       ON CONFLICT(id) DO UPDATE SET title=excluded.title, video_path=excluded.video_path, cover_url=excluded.cover_url,
        platform=excluded.platform, duration_sec=excluded.duration_sec, transcript_json=excluded.transcript_json,
        raw_text=excluded.raw_text, summary_md=excluded.summary_md, prompt_id=excluded.prompt_id,
        chat_json=excluded.chat_json, status=excluded.status, error=excluded.error, updated_at=excluded.updated_at`
    )
    .run({
      id: full.id,
      title: full.title,
      source_type: full.sourceType,
      source_ref: full.sourceRef,
      video_path: full.videoPath,
      cover_url: full.coverUrl,
      platform: full.platform,
      duration_sec: full.durationSec,
      transcript_json: JSON.stringify(full.transcript),
      raw_text: full.rawText,
      summary_md: full.summaryMd,
      prompt_id: full.promptId,
      chat_json: JSON.stringify(full.chat),
      status: full.status,
      error: full.error,
      created_at: full.createdAt,
      updated_at: full.updatedAt
    });
  return full;
}

export function deleteSummaryRecord(id: string): void {
  getDb().prepare('DELETE FROM summary_record WHERE id = ?').run(id);
}

// ---------- subtitle_project ----------
function mapSubtitleProject(r: Record<string, unknown>): SubtitleProjectRow {
  return {
    id: String(r.id),
    title: String(r.title ?? ''),
    mediaPath: String(r.media_path ?? ''),
    durationSec: Number(r.duration_sec ?? 0),
    cues: parseJsonSafe(r.cues_json, []),
    style: parseJsonSafe(r.style_json, {
      fontSize: 24,
      primaryColor: '#FFFFFF',
      translationColor: '#FDE047',
      outlineWidth: 2,
      marginBottom: 28,
      bilingual: true
    }),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0)
  };
}

export function listSubtitleProjects(): SubtitleProjectRow[] {
  const rows = getDb()
    .prepare('SELECT * FROM subtitle_project ORDER BY updated_at DESC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapSubtitleProject);
}

export function upsertSubtitleProject(proj: SubtitleProjectRow): SubtitleProjectRow {
  const now = Date.now();
  const full: SubtitleProjectRow = { ...proj, createdAt: proj.createdAt || now, updatedAt: now };
  getDb()
    .prepare(
      `INSERT INTO subtitle_project(id, title, media_path, duration_sec, cues_json, style_json, created_at, updated_at)
       VALUES(@id, @title, @media_path, @duration_sec, @cues_json, @style_json, @created_at, @updated_at)
       ON CONFLICT(id) DO UPDATE SET title=excluded.title, media_path=excluded.media_path,
        duration_sec=excluded.duration_sec, cues_json=excluded.cues_json, style_json=excluded.style_json,
        updated_at=excluded.updated_at`
    )
    .run({
      id: full.id,
      title: full.title,
      media_path: full.mediaPath,
      duration_sec: full.durationSec,
      cues_json: JSON.stringify(full.cues),
      style_json: JSON.stringify(full.style),
      created_at: full.createdAt,
      updated_at: full.updatedAt
    });
  return full;
}

export function deleteSubtitleProject(id: string): void {
  getDb().prepare('DELETE FROM subtitle_project WHERE id = ?').run(id);
}

// ---------- creator_task ----------
function mapCreatorTask(r: Record<string, unknown>): CreatorTaskRow {
  return {
    id: String(r.id),
    platform: String(r.platform ?? 'douyin'),
    creatorUrl: String(r.creator_url ?? ''),
    creatorName: String(r.creator_name ?? ''),
    items: parseJsonSafe(r.items_json, []),
    status: String(r.status ?? 'pending') as CreatorTaskRow['status'],
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0)
  };
}

export function listCreatorTasks(): CreatorTaskRow[] {
  const rows = getDb()
    .prepare('SELECT * FROM creator_task ORDER BY updated_at DESC LIMIT 100')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapCreatorTask);
}

export function getCreatorTask(id: string): CreatorTaskRow | undefined {
  const r = getDb()
    .prepare('SELECT * FROM creator_task WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return r ? mapCreatorTask(r) : undefined;
}

export function upsertCreatorTask(task: CreatorTaskRow): CreatorTaskRow {
  const now = Date.now();
  const full: CreatorTaskRow = { ...task, createdAt: task.createdAt || now, updatedAt: now };
  getDb()
    .prepare(
      `INSERT INTO creator_task(id, platform, creator_url, creator_name, items_json, status, created_at, updated_at)
       VALUES(@id, @platform, @creator_url, @creator_name, @items_json, @status, @created_at, @updated_at)
       ON CONFLICT(id) DO UPDATE SET creator_name=excluded.creator_name, items_json=excluded.items_json,
        status=excluded.status, updated_at=excluded.updated_at`
    )
    .run({
      id: full.id,
      platform: full.platform,
      creator_url: full.creatorUrl,
      creator_name: full.creatorName,
      items_json: JSON.stringify(full.items),
      status: full.status,
      created_at: full.createdAt,
      updated_at: full.updatedAt
    });
  return full;
}

export function deleteCreatorTask(id: string): void {
  getDb().prepare('DELETE FROM creator_task WHERE id = ?').run(id);
}

// ---------- ai_media_task ----------
function mapAiMediaTask(r: Record<string, unknown>): AiMediaTaskRow {
  return {
    id: String(r.id),
    kind: String(r.kind) as AiMediaTaskRow['kind'],
    title: String(r.title ?? ''),
    sourcePath: String(r.source_path ?? ''),
    outputPath: (r.output_path as string | null) ?? null,
    params: parseJsonSafe(r.params_json, {}),
    status: String(r.status ?? 'pending') as AiMediaTaskRow['status'],
    error: (r.error as string | null) ?? null,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0)
  };
}

export function listAiMediaTasks(kind?: string): AiMediaTaskRow[] {
  const rows = (
    kind
      ? getDb().prepare('SELECT * FROM ai_media_task WHERE kind = ? ORDER BY created_at DESC LIMIT 100').all(kind)
      : getDb().prepare('SELECT * FROM ai_media_task ORDER BY created_at DESC LIMIT 150').all()
  ) as Array<Record<string, unknown>>;
  return rows.map(mapAiMediaTask);
}

export function upsertAiMediaTask(task: AiMediaTaskRow): AiMediaTaskRow {
  const now = Date.now();
  const full: AiMediaTaskRow = { ...task, createdAt: task.createdAt || now, updatedAt: now };
  getDb()
    .prepare(
      `INSERT INTO ai_media_task(id, kind, title, source_path, output_path, params_json, status, error, created_at, updated_at)
       VALUES(@id, @kind, @title, @source_path, @output_path, @params_json, @status, @error, @created_at, @updated_at)
       ON CONFLICT(id) DO UPDATE SET title=excluded.title, output_path=excluded.output_path,
        params_json=excluded.params_json, status=excluded.status, error=excluded.error, updated_at=excluded.updated_at`
    )
    .run({
      id: full.id,
      kind: full.kind,
      title: full.title,
      source_path: full.sourcePath,
      output_path: full.outputPath,
      params_json: JSON.stringify(full.params),
      status: full.status,
      error: full.error,
      created_at: full.createdAt,
      updated_at: full.updatedAt
    });
  return full;
}

export function deleteAiMediaTask(id: string): void {
  getDb().prepare('DELETE FROM ai_media_task WHERE id = ?').run(id);
}
