/**
 * contextBridge 白名单 API（不透传 node 能力）。
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  AppSettings,
  DownloadTaskRow,
  ParseResult,
  ParseTaskRow,
  TranscribeResult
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
  }): Promise<(TranscribeResult & { error?: never }) | { error: string }>;
  aiChat(messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>): Promise<{ text?: string; error?: string }>;
  // 第二轮新增（DECISIONS D25/D28/D31/D35）
  saveCoverAsset(parseTaskId: string): Promise<DownloadTaskRow | { error: string }>;
  saveTextAsset(req: { title: string; content: string }): Promise<{ ok: boolean; path?: string }>;
  namingPreview(
    template: string,
    vars: {
      platform: string;
      user_name: string;
      content: string;
      aweme_id?: string;
      quality?: string;
      extension: string;
    }
  ): Promise<{ path: string }>;
  diagnostics(): Promise<{
    items: Array<{ key: string; label: string; ok: boolean; detail: string; hint?: string }>;
    checkedAt: number;
  }>;
  openExternal(url: string): Promise<{ ok: boolean; error?: string }>;
  redo(id: string): Promise<DownloadTaskRow | { error: string }>;
  listParseHistory(): Promise<ParseTaskRow[]>;
}

const api: VideoBoxApi = {
  parse: (url) => ipcRenderer.invoke('parser:parse', { url }),
  listDownloads: () => ipcRenderer.invoke('download:list'),
  createDownload: (args) => ipcRenderer.invoke('download:create', args),
  createDownloadBatch: (args) => ipcRenderer.invoke('download:createBatch', args),
  pause: (id) => ipcRenderer.invoke('download:pause', { id }),
  resume: (id) => ipcRenderer.invoke('download:resume', { id }),
  cancel: (id) => ipcRenderer.invoke('download:cancel', { id }),
  removeTask: (id) => ipcRenderer.invoke('download:remove', { id }),
  clearFinished: () => ipcRenderer.invoke('download:clearFinished'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  chooseDirectory: () => ipcRenderer.invoke('settings:chooseDirectory'),
  importCookies: () => ipcRenderer.invoke('settings:importCookies'),
  exportCookies: () => ipcRenderer.invoke('settings:exportCookies'),
  clearCookies: () => ipcRenderer.invoke('settings:clearCookies'),
  openPath: (p) => ipcRenderer.invoke('app:openPath', { p }),
  showInFolder: (p) => ipcRenderer.invoke('app:showInFolder', { p }),
  onTaskUpdate: (cb) => {
    const handler = (_e: IpcRendererEvent, row: DownloadTaskRow) => cb(row);
    ipcRenderer.on('task:update', handler);
    return () => ipcRenderer.removeListener('task:update', handler);
  },
  onParseUpdate: (cb) => {
    const handler = (_e: IpcRendererEvent, row: ParseTaskRow) => cb(row);
    ipcRenderer.on('parse:update', handler);
    return () => ipcRenderer.removeListener('parse:update', handler);
  },
  bridgeInfo: () => ipcRenderer.invoke('bridge:info'),
  sniffedList: () => ipcRenderer.invoke('bridge:sniffedList'),
  onSniffedUpdate: (cb) => {
    const handler = (_e: IpcRendererEvent, list: Array<{ url: string; host: string; ts: number }>) =>
      cb(list);
    ipcRenderer.on('sniffed:update', handler);
    return () => ipcRenderer.removeListener('sniffed:update', handler);
  },
  mediaRun: (req) => ipcRenderer.invoke('media:run', req),
  mediaList: () => ipcRenderer.invoke('media:list'),
  mediaCancel: (id) => ipcRenderer.invoke('media:cancel', { id }),
  mediaChooseInput: () => ipcRenderer.invoke('media:chooseInput'),
  mediaProbe: (file) => ipcRenderer.invoke('media:probe', { file }),
  onMediaUpdate: (cb) => {
    const handler = (_e: IpcRendererEvent, job: unknown) => cb(job);
    ipcRenderer.on('media:update', handler);
    return () => ipcRenderer.removeListener('media:update', handler);
  },
  danmaku: (url) => ipcRenderer.invoke('subtitle:danmaku', { url }),
  transcribe: (req) => ipcRenderer.invoke('transcribe:run', req),
  aiChat: (messages) => ipcRenderer.invoke('ai:chat', { messages }),
  // 第二轮新增
  saveCoverAsset: (parseTaskId) => ipcRenderer.invoke('asset:cover', { parseTaskId }),
  saveTextAsset: (req) => ipcRenderer.invoke('asset:saveText', req),
  namingPreview: (template, vars) => ipcRenderer.invoke('naming:preview', { template, vars }),
  diagnostics: () => ipcRenderer.invoke('sys:diagnostics'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', { url }),
  redo: (id) => ipcRenderer.invoke('download:redo', { id }),
  listParseHistory: () => ipcRenderer.invoke('parser:history')
};

contextBridge.exposeInMainWorld('videobox', api);
