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
}

declare global {
  interface Window {
    videobox: VideoBoxApi;
  }
}

export {};
