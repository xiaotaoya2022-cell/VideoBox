import type { DownloadTaskRow, ParseTaskRow } from '../shared/types';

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
}

declare global {
  interface Window {
    videobox: VideoBoxApi;
  }
}

export {};
