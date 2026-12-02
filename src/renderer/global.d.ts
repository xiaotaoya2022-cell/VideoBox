import type {
  AppSettings,
  DiagnosticsReport,
  DownloadTaskRow,
  NamingPreviewVars,
  ParseTaskRow
} from '../shared/types';

export interface VideoBoxApi {
  parse(url: string): Promise<{ task: ParseTaskRow; result?: ParseResult; error?: string }>;
  listDownloads(): Promise<DownloadTaskRow[]>;
  createDownload(args: {
    parseTaskId: string;
    variantIndex: number;
    masterId?: string;
  }): Promise<DownloadTaskRow | { error: string }>;
  createDownloadBatch(args: {
    parseTaskId: string;
    variantIndexes: number[];
    masterId?: string;
  }): Promise<DownloadTaskRow[] | { error: string }>;
  pause(id: string): Promise<boolean>;
  resume(id: string): Promise<boolean>;
  cancel(id: string): Promise<boolean>;
  removeTask(id: string): Promise<boolean>;
  clearFinished(): Promise<number>;
  getSettings(): Promise<AppSettings>;
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  chooseDirectory(): Promise<string | null>;
  importCookies(): Promise<{ imported: number; cookies?: Record<string, string> }>;
  exportCookies(): Promise<{ ok: boolean; path?: string }>;
  clearCookies(): Promise<{ cookies: Record<string, string> }>;
  openPath(p: string): Promise<{ ok: boolean; error?: string }>;
  showInFolder(p: string): Promise<{ ok: boolean; error?: string }>;
  onTaskUpdate(cb: (row: DownloadTaskRow) => void): () => void;
  onParseUpdate(cb: (row: ParseTaskRow) => void): () => void;
  bridgeInfo(): Promise<{ token: string; port: number; url: string }>;
  sniffedList(): Promise<
    Array<{ url: string; contentType?: string; contentLength?: number; host: string; ts: number }>
  >;
  onSniffedUpdate(cb: (list: Array<{ url: string; host: string; ts: number }>) => void): () => void;
  mediaRun(req: {
    op: string;
    input: string;
    audio2?: string;
    watermarkPath?: string;
    subtitlePath?: string;
    params?: Record<string, unknown>;
  }): Promise<unknown>;
  mediaList(): Promise<unknown[]>;
  mediaCancel(id: string): Promise<boolean>;
  mediaChooseInput(): Promise<string[]>;
  mediaProbe(file: string): Promise<{
    durationSec: number;
    width: number;
    height: number;
    hasVideo: boolean;
    hasAudio: boolean;
  }>;
  onMediaUpdate(cb: (job: unknown) => void): () => void;
  danmaku(url: string): Promise<{ srtPath?: string; count?: number; error?: string }>;
  transcribe(req: {
    file: string;
    provider?: 'local' | 'cloud' | 'auto';
    language?: string;
  }): Promise<{ text?: string; segments?: Array<{ start: number; end: number; text: string }>; provider?: string; language?: string; error?: string }>;
  aiChat(messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>): Promise<{ text?: string; error?: string }>;
  // 第二轮新增
  saveCoverAsset(parseTaskId: string): Promise<DownloadTaskRow | { error: string }>;
  saveTextAsset(req: { title: string; content: string }): Promise<{ ok: boolean; path?: string }>;
  namingPreview(template: string, vars: NamingPreviewVars): Promise<{ path: string }>;
  diagnostics(): Promise<DiagnosticsReport>;
  openExternal(url: string): Promise<{ ok: boolean; error?: string }>;
  redo(id: string): Promise<DownloadTaskRow | { error: string }>;
  listParseHistory(): Promise<ParseTaskRow[]>;
}

declare global {
  interface Window {
    videobox: VideoBoxApi;
  }
}

export {};
