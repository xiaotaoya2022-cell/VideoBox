/**
 * contextBridge 白名单 API（不透传 node 能力）。
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  AppSettings,
  DownloadTaskRow,
  ParseResult,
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
  }
};

contextBridge.exposeInMainWorld('videobox', api);
