/**
 * AI 视频总结问答 & 博主主页批量转文字编排服务。
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  getCreatorTask,
  getPromptTemplate,
  getSummaryRecord,
  listPromptTemplates,
  upsertCreatorTask,
  upsertSummaryRecord
} from './db';
import { getSettings } from './settings';
import { summarizeTranscript, chatAbout, streamChat, streamSummarizeTranscript } from './llm';
import { smartExtractUrl } from './subtitles';
import { transcribeCloud, transcribeLocal } from './transcribe';
import { taskManager } from './taskQueue';
import { probeMedia } from './media';
import { detectPlatform } from '../engines/registry';
import type { CreatorTaskRow, SummaryRecordRow, TranscriptSegment } from '../../shared/types';

function formatTimestampedText(segments: TranscriptSegment[], rawText: string): string {
  if (segments.length === 0) return rawText;
  return segments
    .map((seg) => {
      const m = String(Math.floor(seg.start / 60)).padStart(2, '0');
      const s = String(Math.floor(seg.start % 60)).padStart(2, '0');
      return `[${m}:${s}] ${seg.text}`;
    })
    .join('\n');
}

function pickPromptContent(promptId?: string | null): { id: string | null; content?: string } {
  if (promptId) {
    const hit = getPromptTemplate(promptId);
    if (hit) return { id: hit.id, content: hit.content };
  }
  const all = listPromptTemplates();
  const def = all.find((p) => p.isDefault) ?? all[0];
  return def ? { id: def.id, content: def.content } : { id: null, content: undefined };
}

export interface CreateSummaryInput {
  sourceType: 'url' | 'file' | 'text';
  sourceRef: string;
  title?: string;
  promptId?: string | null;
  onlySubtitle?: boolean;
  asrProvider?: 'local' | 'cloud' | 'auto';
  language?: string;
  downloadVideo?: boolean;
  downloadQuality?: 'lowest' | 'medium' | 'best';
}

export interface SummaryStreamHooks {
  onDelta?: (delta: string) => void;
  signal?: AbortSignal;
}

export async function createAndRunSummary(
  input: CreateSummaryInput,
  hooks: SummaryStreamHooks = {}
): Promise<SummaryRecordRow> {
  const prompt = pickPromptContent(input.promptId);
  const id = crypto.randomUUID();
  let partialMd = '';
  const initialTitle =
    input.title?.trim() ||
    (input.sourceType === 'file'
      ? path.basename(input.sourceRef)
      : input.sourceType === 'text'
        ? input.sourceRef.slice(0, 36).replace(/\s+/g, ' ') || '粘贴文本总结'
        : input.sourceRef.slice(0, 60));

  let rec: SummaryRecordRow = upsertSummaryRecord({
    id,
    title: initialTitle,
    sourceType: input.sourceType,
    sourceRef: input.sourceRef,
    videoPath: input.sourceType === 'file' ? input.sourceRef : null,
    coverUrl: null,
    platform: input.sourceType === 'url' ? detectPlatform(input.sourceRef) : 'local',
    durationSec: 0,
    transcript: [],
    rawText: input.sourceType === 'text' ? input.sourceRef : '',
    summaryMd: '',
    promptId: prompt.id,
    chat: [],
    status: 'processing',
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now()
  });

  try {
    if (input.sourceType === 'url') {
      // 1. 先解析元信息（标题/封面/时长），可选同步下载低清视频供播放器与截帧
      try {
        const parsed = await taskManager.parse(input.sourceRef);
        if (parsed.result) {
          rec = upsertSummaryRecord({
            ...rec,
            title: parsed.result.title || rec.title,
            coverUrl: parsed.result.coverUrl ?? null,
            platform: parsed.result.platform || rec.platform,
            durationSec: parsed.result.durationSec ?? 0
          });
          if (input.downloadVideo && parsed.result.variants.length > 0) {
            const videoVariants = parsed.result.variants
              .map((v, idx) => ({ v, idx }))
              .filter((x) => x.v.quality.toLowerCase() !== 'audio');
            let pickIdx = 0;
            if (videoVariants.length > 0) {
              if (input.downloadQuality === 'lowest') pickIdx = videoVariants[videoVariants.length - 1].idx;
              else if (input.downloadQuality === 'medium') pickIdx = videoVariants[Math.floor(videoVariants.length / 2)].idx;
              else pickIdx = videoVariants[0].idx;
            }
            const dl = taskManager.enqueueDownload(parsed.task.id, pickIdx);
            if ('id' in dl) {
              rec = upsertSummaryRecord({ ...rec, videoPath: dl.savePath });
            }
          }
        }
      } catch {
        // 解析元信息失败仍尝试字幕/转写
      }

      // 2. 智能提取（官方字幕优先 → 回退转文字）
      const ext = await smartExtractUrl(input.sourceRef, {
        mode: 'smart',
        asrProvider: input.asrProvider ?? 'auto',
        language: input.language
      });
      if (ext.error && !ext.text) {
        throw new Error(ext.error);
      }
      rec = upsertSummaryRecord({
        ...rec,
        transcript: ext.segments,
        rawText: ext.text,
        videoPath: rec.videoPath || ext.audioPath || null
      });
    } else if (input.sourceType === 'file') {
      const info = await probeMedia(input.sourceRef).catch(() => ({ durationSec: 0 }));
      const s = getSettings();
      const useCloud =
        input.asrProvider === 'cloud' && !!s.asrCloudBaseUrl && !!s.asrCloudApiKey && !!s.asrCloudModel;
      const res = useCloud
        ? await transcribeCloud(input.sourceRef, {
            baseUrl: s.asrCloudBaseUrl,
            apiKey: s.asrCloudApiKey,
            model: s.asrCloudModel,
            language: input.language
          })
        : await transcribeLocal(input.sourceRef, { language: input.language });
      rec = upsertSummaryRecord({
        ...rec,
        durationSec: info.durationSec,
        transcript: res.segments,
        rawText: res.text
      });
    }

    if (input.onlySubtitle) {
      return upsertSummaryRecord({ ...rec, status: 'done', error: null });
    }

    const material = formatTimestampedText(rec.transcript, rec.rawText);
    if (!material.trim()) {
      throw new Error('未获取到可总结的字幕或文本内容');
    }
    let md: string;
    if (hooks.onDelta) {
      md = await streamSummarizeTranscript(
        material,
        prompt.content,
        (d) => {
          partialMd += d;
          hooks.onDelta?.(d);
        },
        { signal: hooks.signal }
      );
    } else {
      md = await summarizeTranscript(material, prompt.content);
    }
    return upsertSummaryRecord({ ...rec, summaryMd: md, status: 'done', error: null });
  } catch (e) {
    // 用户主动停止：保留已生成的半截总结
    if (hooks.signal?.aborted && partialMd.trim()) {
      return upsertSummaryRecord({ ...rec, summaryMd: partialMd, status: 'done', error: null });
    }
    const msg = e instanceof Error ? e.message : String(e);
    return upsertSummaryRecord({ ...rec, status: 'failed', error: msg });
  }
}

export async function regenerateSummary(
  id: string,
  promptId?: string | null,
  hooks: SummaryStreamHooks = {}
): Promise<SummaryRecordRow> {
  const cur = getSummaryRecord(id);
  if (!cur) throw new Error('总结记录不存在');
  const prompt = pickPromptContent(promptId ?? cur.promptId);
  const material = formatTimestampedText(cur.transcript, cur.rawText);
  if (!material.trim()) throw new Error('该记录没有可用文本内容');
  let partial = '';
  try {
    const md = hooks.onDelta
      ? await streamSummarizeTranscript(
          material,
          prompt.content,
          (d) => {
            partial += d;
            hooks.onDelta?.(d);
          },
          { signal: hooks.signal }
        )
      : await summarizeTranscript(material, prompt.content);
    return upsertSummaryRecord({ ...cur, promptId: prompt.id, summaryMd: md, status: 'done', error: null });
  } catch (e) {
    if (hooks.signal?.aborted && partial.trim()) {
      return upsertSummaryRecord({ ...cur, promptId: prompt.id, summaryMd: partial, status: 'done', error: null });
    }
    throw e;
  }
}

export async function askAboutSummary(
  id: string,
  question: string,
  hooks: SummaryStreamHooks = {}
): Promise<SummaryRecordRow> {
  const cur = getSummaryRecord(id);
  if (!cur) throw new Error('总结记录不存在');
  const material = formatTimestampedText(cur.transcript, cur.rawText).slice(0, 20000);
  const messages = [
    {
      role: 'system' as const,
      content:
        '你是精准的视频研究助手。请基于给出的视频逐字稿与摘要回答用户问题；若逐字稿中带有 [MM:SS] 时间戳，请在回答中引用对应时间戳方便用户点击跳转。'
    },
    { role: 'user' as const, content: `视频标题：${cur.title}\n\n逐字稿：\n${material}` },
    ...(cur.summaryMd ? [{ role: 'assistant' as const, content: cur.summaryMd }] : []),
    ...cur.chat.slice(-8).map((c) => ({ role: c.role, content: c.content })),
    { role: 'user' as const, content: question }
  ];
  let answer = '';
  if (hooks.onDelta) {
    try {
      answer = await streamChat(
        messages,
        (d) => {
          answer += d;
          hooks.onDelta?.(d);
        },
        { temperature: 0.4, signal: hooks.signal }
      );
    } catch (e) {
      // 用户主动停止且已有部分回答：保留半截回答入库
      if (!(hooks.signal?.aborted && answer.trim())) throw e;
    }
  } else {
    answer = await chatAbout(messages);
  }
  const nextChat = [
    ...cur.chat,
    { role: 'user' as const, content: question, ts: Date.now() },
    { role: 'assistant' as const, content: answer, ts: Date.now() }
  ];
  return upsertSummaryRecord({ ...cur, chat: nextChat });
}

export function exportSummaryMarkdown(id: string): { ok: boolean; path?: string; error?: string } {
  const cur = getSummaryRecord(id);
  if (!cur) return { ok: false, error: '记录不存在' };
  const dir = path.join(getSettings().downloadDir, 'notes');
  fs.mkdirSync(dir, { recursive: true });
  const safe = cur.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 80) || 'note';
  const outPath = path.join(dir, `${safe}-${Date.now()}.md`);
  const md = [
    `# ${cur.title}`,
    '',
    `- 来源：${cur.sourceRef}`,
    `- 生成时间：${new Date(cur.updatedAt).toLocaleString()}`,
    '',
    '## AI 总结',
    cur.summaryMd || '（暂无总结）',
    '',
    cur.chat.length > 0
      ? '## 对话记录\n' + cur.chat.map((c) => `**${c.role === 'user' ? '提问' : 'AI'}**：${c.content}`).join('\n\n')
      : '',
    '',
    '## 完整逐字稿',
    formatTimestampedText(cur.transcript, cur.rawText)
  ].join('\n');
  fs.writeFileSync(outPath, md, 'utf-8');
  return { ok: true, path: outPath };
}

/** 运行多平台博主批量转文字任务 */
export async function runCreatorBatchTask(
  taskId: string,
  opts: { asrProvider?: 'local' | 'cloud' | 'auto'; language?: string } = {}
): Promise<CreatorTaskRow> {
  let task = getCreatorTask(taskId);
  if (!task) throw new Error('博主任务不存在');
  task = upsertCreatorTask({ ...task, status: 'running' });

  const items = task.items.map((it) => ({ ...it }));
  let anyFailed = false;
  for (let i = 0; i < items.length; i++) {
    if (items[i].status === 'done') continue;
    items[i].status = 'running';
    task = upsertCreatorTask({ ...task, items });
    const res = await smartExtractUrl(items[i].url, {
      mode: 'smart',
      asrProvider: opts.asrProvider ?? 'auto',
      language: opts.language
    });
    if (res.text) {
      items[i].status = 'done';
      items[i].transcriptText = res.text;
      items[i].error = undefined;
    } else {
      items[i].status = 'failed';
      items[i].error = res.error || '提取失败';
      anyFailed = true;
    }
    task = upsertCreatorTask({ ...task, items });
  }
  return upsertCreatorTask({
    ...task,
    items,
    status: anyFailed && items.every((x) => x.status === 'failed') ? 'failed' : 'done'
  });
}
