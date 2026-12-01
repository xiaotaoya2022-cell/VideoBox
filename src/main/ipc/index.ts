/**
 * IPC 控制层：parser / download / settings（payload 一律 zod 校验）。
 */
import { dialog, ipcMain, shell } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import { taskManager } from '../services/taskQueue';
import { getSettings, updateSettings } from '../services/settings';
import { listParseTasks } from '../services/db';
import { parseNetscape, aggregateByDomain, renderNetscape } from '../services/cookies';
import { bridgeToken, recentSniffed } from '../services/bridge';
import { IPC } from '../../shared/types';

function registerParserIpc(): void {
  const parseSchema = z.object({ url: z.string().min(4).max(4096) });
  ipcMain.handle(IPC.parserParse, async (_e, payload: unknown) => {
    const { url } = parseSchema.parse(payload);
    return taskManager.parse(url);
  });
  ipcMain.handle(IPC.parserHistory, () => listParseTasks(100));
}

function registerDownloadIpc(): void {
  const createSchema = z.object({
    parseTaskId: z.string().min(1),
    variantIndex: z.number().int().min(0),
    masterId: z.string().min(1).optional()
  });
  ipcMain.handle(IPC.downloadCreate, (_e, payload: unknown) => {
    const { parseTaskId, variantIndex, masterId } = createSchema.parse(payload);
    return taskManager.enqueueDownload(parseTaskId, variantIndex);
  });
  const createBatchSchema = z.object({
    parseTaskId: z.string().min(1),
    variantIndexes: z.array(z.number().int().min(0)).min(1).max(50),
    masterId: z.string().min(1).optional()
  });
  ipcMain.handle(IPC.downloadCreateBatch, (_e, payload: unknown) => {
    const { parseTaskId, variantIndexes, masterId } = createBatchSchema.parse(payload);
    return taskManager.enqueueDownloadBatch(parseTaskId, variantIndexes, masterId);
  });
  const idSchema = z.object({ id: z.string().min(1) });
  ipcMain.handle(IPC.downloadPause, (_e, payload: unknown) => {
    const { id } = idSchema.parse(payload);
    taskManager.pause(id);
    return true;
  });
  ipcMain.handle(IPC.downloadResume, (_e, payload: unknown) => {
    const { id } = idSchema.parse(payload);
    taskManager.resume(id);
    return true;
  });
  ipcMain.handle(IPC.downloadCancel, (_e, payload: unknown) => {
    const { id } = idSchema.parse(payload);
    taskManager.cancel(id);
    return true;
  });
  ipcMain.handle(IPC.downloadRemove, (_e, payload: unknown) => {
    const { id } = idSchema.parse(payload);
    taskManager.remove(id);
    return true;
  });
  ipcMain.handle(IPC.downloadClearFinished, () => taskManager.clearFinished());
  ipcMain.handle(IPC.downloadList, () => {
    // 从主进程服务层拿列表（避免渲染层直接依赖 db 模块）
    const { listDownloadTasks } = require('../services/db') as typeof import('../services/db');
    return listDownloadTasks();
  });
}

function registerSettingsIpc(): void {
  const settingsSchema = z.object({
    downloadDir: z.string().min(1).optional(),
    tempDir: z.string().min(1).optional(),
    maxDownloadQueue: z.number().int().min(1).max(10).optional(),
    chunkConcurrency: z.number().int().min(1).max(16).optional(),
    namingTemplate: z.string().min(1).max(500).optional(),
    proxyMode: z.enum(['system', 'manual']).optional(),
    proxyUrl: z.string().max(500).optional(),
    parseServiceUrl: z.string().max(500).optional(),
    parseServiceToken: z.string().max(500).optional(),
    uiLang: z.string().max(10).optional(),
    cookies: z.record(z.string(), z.string()).optional()
  });
  ipcMain.handle(IPC.settingsGet, () => getSettings());
  ipcMain.handle(IPC.settingsSet, (_e, payload: unknown) => {
    const patch = settingsSchema.parse(payload);
    return updateSettings(patch);
  });
  ipcMain.handle(IPC.settingsChooseDir, async () => {
    const res = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });
  // Cookie 管理（M2-4）：Netscape 文件导入/导出
  ipcMain.handle(IPC.settingsImportCookies, async () => {
    const res = await dialog.showOpenDialog({
      title: '导入 Netscape cookies.txt',
      filters: [{ name: 'Cookies', extensions: ['txt'] }],
      properties: ['openFile']
    });
    if (res.canceled || res.filePaths.length === 0) return { imported: 0 };
    const text = fs.readFileSync(res.filePaths[0], 'utf-8');
    const lines = parseNetscape(text);
    const aggregated = aggregateByDomain(lines);
    const cur = getSettings();
    const merged = { ...cur.cookies, ...aggregated };
    const next = updateSettings({ cookies: merged });
    return { imported: Object.keys(aggregated).length, cookies: next.cookies };
  });
  ipcMain.handle(IPC.settingsExportCookies, async () => {
    const res = await dialog.showSaveDialog({
      title: '导出 Netscape cookies.txt',
      defaultPath: 'cookies.txt',
      filters: [{ name: 'Cookies', extensions: ['txt'] }]
    });
    if (res.canceled || !res.filePath) return { ok: false };
    const cur = getSettings();
    fs.writeFileSync(res.filePath, renderNetscape(cur.cookies), 'utf-8');
    return { ok: true, path: res.filePath };
  });
  ipcMain.handle(IPC.settingsClearCookies, () => {
    const next = updateSettings({ cookies: {} });
    return { cookies: next.cookies };
  });
}

function registerBridgeIpc(): void {
  ipcMain.handle(IPC.bridgeInfo, () => ({
    token: bridgeToken(),
    port: 8722,
    url: 'http://127.0.0.1:8722'
  }));
  ipcMain.handle(IPC.bridgeSniffedList, () => recentSniffed());
}

function registerAppIpc(): void {
  ipcMain.handle(IPC.appOpenPath, (_e, payload: unknown) => {
    const { p } = z.object({ p: z.string().min(1) }).parse(payload);
    // 路径安全：仅允许打开应用下载目录树内的文件/目录
    const downloadDir = path.resolve(getSettings().downloadDir);
    const abs = path.resolve(p);
    if (!abs.startsWith(downloadDir)) return { ok: false, error: '路径越界' };
    if (!fs.existsSync(abs)) return { ok: false, error: '路径不存在' };
    if (fs.statSync(abs).isDirectory()) void shell.openPath(abs);
    else void shell.openPath(abs);
    return { ok: true };
  });
  ipcMain.handle(IPC.appShowInFolder, (_e, payload: unknown) => {
    const { p } = z.object({ p: z.string().min(1) }).parse(payload);
    const downloadDir = path.resolve(getSettings().downloadDir);
    const abs = path.resolve(p);
    if (!abs.startsWith(downloadDir)) return { ok: false, error: '路径越界' };
    if (fs.existsSync(abs)) shell.showItemInFolder(abs);
    return { ok: true };
  });
}

export function registerIpc(): void {
  registerParserIpc();
  registerDownloadIpc();
  registerSettingsIpc();
  registerBridgeIpc();
  registerAppIpc();
}
