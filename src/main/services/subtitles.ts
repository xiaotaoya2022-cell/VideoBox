/**
 * 字幕工具服务：
 * - SRT / VTT / ASS 解析与多格式导出（SRT / VTT / ASS 双语样式 / TXT / Markdown / JSON）
 * - 官方字幕批量提取（YouTube / B站 / TikTok via yt-dlp + B站弹幕回退）
 * - 智能字幕提取（优先官方字幕 → 无则自动回退下载音频 + Whisper/云端转文字）
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { getSettings } from './settings';
import { resolveProxyForPlatform } from './proxy';
import { pickCookiesForHost, writeTempCookieFile } from './cookies';
import { bvidFromUrl, downloadDanmaku } from './danmaku';
import { bridgeSubtitles, BridgeDownload } from '../engines/ytdlp/bridge';
import { detectPlatform } from '../engines/registry';
import { transcribeCloud, transcribeLocal } from './transcribe';
import type { SubtitleCue, TranscriptSegment } from '../../shared/types';
import {
  formatAssTime,
  formatSrtTime,
  formatVttTime,
  parseSubtitleText,
  serializeSubtitles
} from './subtitleCodec';

export { formatAssTime, formatSrtTime, formatVttTime, parseSubtitleText, serializeSubtitles };

export interface OfficialSubResult {
  ok: boolean;
  provider: 'official' | 'danmaku';
  files: string[];
  cues: SubtitleCue[];
  text: string;
  availableLangs: string[];
  error?: string;
}

/** 提取官方/自动字幕（优先 yt-dlp 官方字幕，B 站无字幕时可回退弹幕） */
export async function extractOfficialSubtitles(
  url: string,
  opts: { langs?: string; includeAuto?: boolean; allowDanmakuFallback?: boolean } = {}
): Promise<OfficialSubResult> {
  const s = getSettings();
  const outDir = path.join(s.downloadDir, 'subtitles');
  fs.mkdirSync(outDir, { recursive: true });
  const base = path.join(outDir, `sub-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
  const platform = detectPlatform(url);
  const proxy = resolveProxyForPlatform(s, platform).ytdlpProxy;
  let cookiesFile: string | undefined;
  try {
    const host = new URL(url).hostname;
    const ck = pickCookiesForHost(s.cookies, host);
    cookiesFile = writeTempCookieFile(ck);
  } catch {
    // ignore
  }

  try {
    const res = await bridgeSubtitles(url, {
      outputBase: base,
      langs: opts.langs || 'zh-Hans,zh-CN,zh,en',
      auto: opts.includeAuto !== false,
      proxy,
      cookiesFile
    });
    const files = res.files ?? [];
    if (files.length > 0) {
      const content = fs.readFileSync(files[0], 'utf-8');
      const cues = parseSubtitleText(content);
      return {
        ok: true,
        provider: 'official',
        files,
        cues,
        text: cues.map((c) => c.text).join('\n'),
        availableLangs: res.availableLangs ?? []
      };
    }
  } catch (e) {
    // 若为 B 站且允许弹幕回退，则尝试弹幕
    const bvid = bvidFromUrl(url);
    if (bvid && opts.allowDanmakuFallback) {
      const dm = await downloadDanmaku(bvid, path.join(outDir, bvid));
      if (dm.srtPath && fs.existsSync(dm.srtPath)) {
        const cues = parseSubtitleText(fs.readFileSync(dm.srtPath, 'utf-8'));
        return {
          ok: true,
          provider: 'danmaku',
          files: [dm.srtPath],
          cues,
          text: cues.map((c) => c.text).join('\n'),
          availableLangs: ['zh-danmaku']
        };
      }
    }
    return {
      ok: false,
      provider: 'official',
      files: [],
      cues: [],
      text: '',
      availableLangs: [],
      error: e instanceof Error ? e.message : String(e)
    };
  }

  return {
    ok: false,
    provider: 'official',
    files: [],
    cues: [],
    text: '',
    availableLangs: [],
    error: '该视频未提供可用官方字幕'
  };
}

/** 从 URL 下载音轨到临时目录，供本地/云端 ASR 转文字 */
export async function downloadAudioForAsr(url: string): Promise<string> {
  const s = getSettings();
  const dir = path.join(s.tempDir, 'asr-audio');
  fs.mkdirSync(dir, { recursive: true });
  const outBase = path.join(dir, `audio-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
  const platform = detectPlatform(url);
  const proxy = resolveProxyForPlatform(s, platform).ytdlpProxy;
  let cookiesFile: string | undefined;
  try {
    const host = new URL(url).hostname;
    const ck = pickCookiesForHost(s.cookies, host);
    cookiesFile = writeTempCookieFile(ck);
  } catch {
    // ignore
  }
  return new Promise((resolve, reject) => {
    const dl = new BridgeDownload();
    let finalFile = '';
    dl.start(
      url,
      {
        formatSelector: 'bestaudio/best',
        outputBase: outBase,
        proxy,
        cookiesFile
      },
      (ev) => {
        if (ev.event === 'done') finalFile = ev.filepath;
      }
    );
    dl.events.on('exit', () => {
      if (finalFile && fs.existsSync(finalFile)) {
        resolve(finalFile);
      } else {
        reject(dl.getError() ?? new Error('音频提取下载失败'));
      }
    });
  });
}

/**
 * 智能提取模式（超越 DataTool 弹窗二选一）：
 * 优先尝试官方字幕；若无官方字幕且开启回退，自动下载音轨并转文字。
 */
export async function smartExtractUrl(
  url: string,
  opts: {
    mode: 'smart' | 'official' | 'asr';
    asrProvider?: 'local' | 'cloud' | 'auto';
    language?: string;
    langs?: string;
  }
): Promise<{
  provider: 'official' | 'local' | 'cloud';
  text: string;
  segments: TranscriptSegment[];
  audioPath?: string;
  error?: string;
}> {
  if (opts.mode === 'smart' || opts.mode === 'official') {
    const off = await extractOfficialSubtitles(url, {
      langs: opts.langs || 'zh-Hans,zh-CN,zh,en',
      includeAuto: true,
      allowDanmakuFallback: false
    });
    if (off.ok && off.cues.length > 0) {
      return {
        provider: 'official',
        text: off.text,
        segments: off.cues.map((c) => ({ start: c.start, end: c.end, text: c.text }))
      };
    }
    if (opts.mode === 'official') {
      return { provider: 'official', text: '', segments: [], error: off.error || '未找到官方字幕' };
    }
  }

  // 回退或直走 ASR 转写
  try {
    const audioPath = await downloadAudioForAsr(url);
    const s = getSettings();
    const useCloud =
      opts.asrProvider === 'cloud' && !!s.asrCloudBaseUrl && !!s.asrCloudApiKey && !!s.asrCloudModel;
    const res = useCloud
      ? await transcribeCloud(audioPath, {
          baseUrl: s.asrCloudBaseUrl,
          apiKey: s.asrCloudApiKey,
          model: s.asrCloudModel,
          language: opts.language
        })
      : await transcribeLocal(audioPath, { language: opts.language });
    return {
      provider: res.provider,
      text: res.text,
      segments: res.segments,
      audioPath
    };
  } catch (e) {
    return {
      provider: 'local',
      text: '',
      segments: [],
      error: e instanceof Error ? e.message : String(e)
    };
  }
}
